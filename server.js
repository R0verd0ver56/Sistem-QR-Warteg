const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const fs = require('node:fs');
const { db, newToken, newOrderCode, DATA_DIR } = require('./db');

// ---------- Pengaturan (bisa diganti lewat environment variable) ----------
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const RESTAURANT_NAME = process.env.RESTAURANT_NAME || 'Warteg Demo';
const RESTAURANT_ADDRESS = process.env.RESTAURANT_ADDRESS || 'Jl. Contoh No. 1, Palembang';
const CURRENCY = process.env.CURRENCY || 'IDR';
const LOCALE = process.env.LOCALE || 'id-ID';
// Selisih jam dari UTC, dipakai untuk menentukan "hari ini" di statistik dan nomor struk. 7 = WIB.
const UTC_OFFSET_HOURS = Number(process.env.UTC_OFFSET_HOURS ?? 7);
const DAY_SHIFT = `${UTC_OFFSET_HOURS >= 0 ? '+' : ''}${UTC_OFFSET_HOURS} hours`;
// Alamat yang dibuka HP saat scan QR. Harus bisa dijangkau dari HP,
// misalnya http://192.168.1.20:3000 di Wi-Fi warung, atau domain asli setelah online.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');

const STATUSES = ['new', 'preparing', 'ready', 'served', 'cancelled'];
const TAKEAWAY_NAME = 'Bungkus';

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public'), { index: false, redirect: false }));

// Foto menu yang diambil staf disimpan di folder data, bersama database.
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use('/uploads', express.static(UPLOAD_DIR, { index: false, redirect: false, maxAge: '30d' }));
const UPLOAD_URL = /^\/uploads\/[A-Za-z0-9_-]+\.jpg$/;

// Hapus file foto kalau sudah tidak dipakai item mana pun.
function removeUnusedPhoto(url) {
  if (!UPLOAD_URL.test(url || '')) return;
  if (db.prepare('SELECT 1 FROM menu_items WHERE image_url = ?').get(url)) return;
  fs.unlink(path.join(UPLOAD_DIR, path.basename(url)), () => {});
}

// ---------- Helpers ----------
const q = (sql) => db.prepare(sql);

function badRequest(res, msg) {
  return res.status(400).json({ error: msg });
}

function cleanText(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function baseUrl(req) {
  return PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}

function loadOrder(where, value) {
  const order = q(`SELECT * FROM orders WHERE ${where} = ?`).get(value);
  if (!order) return null;
  order.items = q('SELECT name, price, qty, note FROM order_items WHERE order_id = ?').all(order.id);
  return order;
}

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Check items against the menu. Prices always come from the database, never from the browser.
function readLines(items) {
  if (!Array.isArray(items) || items.length === 0) return { error: 'Keranjang masih kosong.' };
  if (items.length > 40) return { error: 'Terlalu banyak jenis item dalam satu pesanan.' };
  const getItem = q('SELECT id, name, price, available FROM menu_items WHERE id = ?');
  const lines = [];
  for (const raw of items) {
    const item = getItem.get(Number(raw?.id));
    const qty = Number(raw?.qty);
    if (!item) return { error: 'Ada item yang sudah tidak ada di menu. Silakan muat ulang halaman.' };
    if (!item.available) return { error: `Maaf, "${item.name}" baru saja habis.` };
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) return { error: 'Jumlah tidak valid.' };
    lines.push({ ...item, qty, note: cleanText(raw.note, 140) });
  }
  return { lines, total: lines.reduce((sum, l) => sum + l.price * l.qty, 0) };
}

function insertOrder({ tableId, tableName, customerName, note, lines, total, status = 'new' }) {
  const publicId = newToken(12);
  transaction(() => {
    const { lastInsertRowid: orderId } = q(
      `INSERT INTO orders (public_id, code, table_id, table_name, customer_name, note, total, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(publicId, newOrderCode(), tableId, tableName, customerName, note, total, status);
    const addLine = q(
      'INSERT INTO order_items (order_id, menu_item_id, name, price, qty, note) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const l of lines) addLine.run(orderId, l.id, l.name, l.price, l.qty, l.note);
  });
  return loadOrder('public_id', publicId);
}

// ---------- Update langsung (Server-Sent Events) ----------
const staffClients = new Set();          // dashboard staf & kasir
const customerClients = new Map();       // publicId -> Set(res)

function sseOpen(req, res) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => clearInterval(ping));
}

function send(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcastStaff(event, data) {
  for (const res of staffClients) send(res, event, data);
}

function broadcastOrder(order, event) {
  broadcastStaff(event, order);
  const subs = customerClients.get(order.public_id);
  if (subs) for (const res of subs) send(res, 'status', { status: order.status, paid: !!order.payment_id });
}

// ---------- Login staf (cookie sesi sederhana) ----------
const sessions = new Map(); // token -> waktu kedaluwarsa (ms)
const SESSION_MS = 12 * 60 * 60 * 1000;

function getCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function requireStaff(req, res, next) {
  const token = getCookie(req, 'staff');
  const exp = token && sessions.get(token);
  if (!exp || exp < Date.now()) {
    if (token) sessions.delete(token);
    return res.status(401).json({ error: 'Belum login' });
  }
  next();
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// ---------- Halaman ----------
const page = (file) => (req, res) => res.sendFile(path.join(__dirname, 'public', file));
app.get('/', page('index.html'));
app.get('/t/:token', page('menu.html'));
app.get('/order/:publicId', page('order.html'));
app.get('/admin', page('admin/index.html'));
app.get('/admin/qr', page('admin/qr.html'));
app.get('/admin/receipt/:id', page('admin/receipt.html'));

// ---------- API publik (pelanggan) ----------
app.get('/api/config', (req, res) => {
  res.json({ restaurantName: RESTAURANT_NAME, address: RESTAURANT_ADDRESS, currency: CURRENCY, locale: LOCALE });
});

app.get('/api/table/:token', (req, res) => {
  const table = q('SELECT name FROM tables WHERE token = ?').get(req.params.token);
  if (!table) return res.status(404).json({ error: 'Meja tidak dikenali. Silakan tanya staf.' });
  res.json(table);
});

app.get('/api/menu', (req, res) => {
  const categories = q('SELECT id, name FROM categories ORDER BY sort, id').all();
  const items = q(
    `SELECT id, category_id, name, description, price, image_url
       FROM menu_items WHERE available = 1 ORDER BY sort, id`
  ).all();
  res.json(
    categories
      .map((c) => ({ ...c, items: items.filter((i) => i.category_id === c.id) }))
      .filter((c) => c.items.length > 0)
  );
});

app.post('/api/orders', (req, res) => {
  const { tableToken, items, note, customerName } = req.body || {};
  const table = q('SELECT id, name FROM tables WHERE token = ?').get(String(tableToken || ''));
  if (!table) return badRequest(res, 'Meja tidak dikenali. Silakan scan ulang QR code.');
  const { lines, total, error } = readLines(items);
  if (error) return badRequest(res, error);

  const order = insertOrder({
    tableId: table.id,
    tableName: table.name,
    customerName: cleanText(customerName, 40),
    note: cleanText(note, 300),
    lines,
    total,
  });
  broadcastOrder(order, 'new-order');
  res.status(201).json({ publicId: order.public_id, code: order.code });
});

app.get('/api/orders/:publicId', (req, res) => {
  const order = loadOrder('public_id', req.params.publicId);
  if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
  const { id, table_id, payment_id, ...publicOrder } = order;
  res.json({ ...publicOrder, paid: !!payment_id });
});

app.get('/api/orders/:publicId/stream', (req, res) => {
  const order = q('SELECT public_id, status, payment_id FROM orders WHERE public_id = ?').get(req.params.publicId);
  if (!order) return res.status(404).end();
  sseOpen(req, res);
  send(res, 'status', { status: order.status, paid: !!order.payment_id });
  if (!customerClients.has(order.public_id)) customerClients.set(order.public_id, new Set());
  customerClients.get(order.public_id).add(res);
  req.on('close', () => {
    const subs = customerClients.get(order.public_id);
    subs.delete(res);
    if (subs.size === 0) customerClients.delete(order.public_id);
  });
});

// ---------- API staf ----------
app.post('/api/admin/login', (req, res) => {
  if (!safeEqual(req.body?.password || '', ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'Password salah' });
  }
  const token = newToken(24);
  sessions.set(token, Date.now() + SESSION_MS);
  res.set(
    'Set-Cookie',
    `staff=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`
  );
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  sessions.delete(getCookie(req, 'staff'));
  res.set('Set-Cookie', 'staff=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
});

const admin = express.Router();
admin.use(requireStaff);
app.use('/api/admin', admin);

admin.get('/me', (req, res) => res.json({ ok: true }));

// Pesanan
admin.get('/orders', (req, res) => {
  const active = req.query.scope !== 'all';
  const rows = q(
    active
      ? `SELECT id FROM orders WHERE status IN ('new','preparing','ready') ORDER BY id`
      : `SELECT id FROM orders WHERE date(created_at, ?) = date('now', ?) ORDER BY id DESC`
  ).all(...(active ? [] : [DAY_SHIFT, DAY_SHIFT]));
  res.json(rows.map((r) => loadOrder('id', r.id)));
});

admin.patch('/orders/:id', (req, res) => {
  const { status } = req.body || {};
  if (!STATUSES.includes(status)) return badRequest(res, 'Status tidak valid');
  const current = q('SELECT payment_id FROM orders WHERE id = ?').get(Number(req.params.id));
  if (!current) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
  if (status === 'cancelled' && current.payment_id) return badRequest(res, 'Pesanan yang sudah dibayar tidak bisa dibatalkan.');
  q(`UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, Number(req.params.id));
  const order = loadOrder('id', Number(req.params.id));
  broadcastOrder(order, 'order-updated');
  res.json(order);
});

admin.get('/stream', (req, res) => {
  sseOpen(req, res);
  staffClients.add(res);
  req.on('close', () => staffClients.delete(res));
});

admin.get('/summary', (req, res) => {
  const orders = q(
    `SELECT COUNT(*) AS n FROM orders
      WHERE status != 'cancelled' AND date(created_at, ?) = date('now', ?)`
  ).get(DAY_SHIFT, DAY_SHIFT).n;
  const paid = q(
    `SELECT COALESCE(SUM(total), 0) AS s FROM payments WHERE date(created_at, ?) = date('now', ?)`
  ).get(DAY_SHIFT, DAY_SHIFT).s;
  const unpaid = q(
    `SELECT COALESCE(SUM(total), 0) AS s FROM orders WHERE payment_id IS NULL AND status != 'cancelled'`
  ).get().s;
  res.json({ orders, paid, unpaid });
});

// Kasir: tagihan yang belum dibayar, dikelompokkan per meja
admin.get('/bills', (req, res) => {
  const rows = q(
    `SELECT id FROM orders WHERE payment_id IS NULL AND status != 'cancelled' ORDER BY id`
  ).all();
  const groups = new Map();
  for (const { id } of rows) {
    const o = loadOrder('id', id);
    const key = o.table_id ? `t${o.table_id}` : `x${o.table_name}`;
    if (!groups.has(key)) groups.set(key, { key, table_name: o.table_name, orders: [], total: 0 });
    const g = groups.get(key);
    g.orders.push(o);
    g.total += o.total;
  }
  res.json([...groups.values()]);
});

// Pesanan bungkus yang dimasukkan kasir (pelanggan pesan langsung ke pelayan)
admin.post('/takeaway', (req, res) => {
  const { lines, total, error } = readLines(req.body?.items);
  if (error) return badRequest(res, error);
  const order = insertOrder({
    tableId: null,
    tableName: TAKEAWAY_NAME,
    customerName: cleanText(req.body?.customerName, 40),
    note: '',
    lines,
    total,
    status: 'served',
  });
  res.status(201).json(order);
});

// Bayar satu atau beberapa pesanan sekaligus. Selalu menghasilkan nomor struk.
admin.post('/payments', (req, res) => {
  const ids = [...new Set((req.body?.orderIds || []).map(Number))].filter(Number.isInteger);
  const method = req.body?.method === 'qris' ? 'qris' : 'tunai';
  if (ids.length === 0) return badRequest(res, 'Pilih pesanan yang mau dibayar.');

  const orders = ids.map((id) => q('SELECT * FROM orders WHERE id = ?').get(id));
  if (orders.some((o) => !o)) return badRequest(res, 'Ada pesanan yang tidak ditemukan.');
  if (orders.some((o) => o.payment_id)) return badRequest(res, 'Ada pesanan yang sudah dibayar.');
  if (orders.some((o) => o.status === 'cancelled')) return badRequest(res, 'Ada pesanan yang sudah dibatalkan.');

  const total = orders.reduce((s, o) => s + o.total, 0);
  let cashGiven = total;
  if (method === 'tunai' && req.body?.cashGiven !== undefined && req.body?.cashGiven !== '') {
    cashGiven = Number(req.body.cashGiven);
    if (!Number.isInteger(cashGiven) || cashGiven < total) return badRequest(res, 'Uang yang diterima kurang dari total.');
  }
  const tableName = [...new Set(orders.map((o) => o.table_name))].join(', ');
  const customerName = [...new Set(orders.map((o) => o.customer_name).filter(Boolean))].join(', ');

  const paymentId = transaction(() => {
    const { day, n } = q(
      `SELECT substr(strftime('%Y%m%d', 'now', ?), 3) AS day,
              (SELECT COUNT(*) FROM payments WHERE date(created_at, ?) = date('now', ?)) AS n`
    ).get(DAY_SHIFT, DAY_SHIFT, DAY_SHIFT);
    const receiptNo = `${day}-${String(n + 1).padStart(3, '0')}`;
    const { lastInsertRowid } = q(
      `INSERT INTO payments (receipt_no, table_name, customer_name, total, method, cash_given, change_given)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(receiptNo, tableName, customerName, total, method, cashGiven, cashGiven - total);
    const mark = q(
      `UPDATE orders SET payment_id = ?,
              status = CASE WHEN status IN ('new','preparing','ready') THEN 'served' ELSE status END,
              updated_at = datetime('now')
        WHERE id = ?`
    );
    for (const o of orders) mark.run(lastInsertRowid, o.id);
    return lastInsertRowid;
  });

  for (const o of orders) broadcastOrder(loadOrder('id', o.id), 'order-updated');
  broadcastStaff('payment', { id: paymentId });
  res.status(201).json({ id: paymentId });
});

admin.get('/payments', (req, res) => {
  res.json(
    q(
      `SELECT * FROM payments WHERE date(created_at, ?) = date('now', ?) ORDER BY id DESC`
    ).all(DAY_SHIFT, DAY_SHIFT)
  );
});

admin.get('/payments/:id', (req, res) => {
  const payment = q('SELECT * FROM payments WHERE id = ?').get(Number(req.params.id));
  if (!payment) return res.status(404).json({ error: 'Pembayaran tidak ditemukan' });
  const orders = q('SELECT id FROM orders WHERE payment_id = ? ORDER BY id').all(payment.id);
  // Gabungkan item yang sama (nama + harga) supaya struk lebih ringkas.
  const lines = new Map();
  for (const { id } of orders) {
    for (const i of loadOrder('id', id).items) {
      const key = `${i.name}|${i.price}`;
      if (!lines.has(key)) lines.set(key, { name: i.name, price: i.price, qty: 0 });
      lines.get(key).qty += i.qty;
    }
  }
  res.json({ ...payment, lines: [...lines.values()] });
});

// Menu
admin.get('/menu', (req, res) => {
  res.json({
    categories: q('SELECT * FROM categories ORDER BY sort, id').all(),
    items: q('SELECT * FROM menu_items ORDER BY sort, id').all(),
  });
});

function readItem(body) {
  const item = {
    category_id: Number(body?.category_id),
    name: cleanText(body?.name, 80),
    description: cleanText(body?.description, 300),
    price: Number(body?.price),
    image_url: cleanText(body?.image_url, 500),
    available: body?.available === false || body?.available === 0 ? 0 : 1,
  };
  if (!item.name) return { error: 'Nama wajib diisi' };
  if (!Number.isInteger(item.price) || item.price < 0) return { error: 'Harga harus angka bulat' };
  if (!q('SELECT 1 FROM categories WHERE id = ?').get(item.category_id)) return { error: 'Pilih kategori' };
  if (item.image_url && !/^https?:\/\//i.test(item.image_url) && !UPLOAD_URL.test(item.image_url)) {
    return { error: 'Link foto harus diawali http(s)://' };
  }
  return { item };
}

admin.post('/items', (req, res) => {
  const { item, error } = readItem(req.body);
  if (error) return badRequest(res, error);
  const { lastInsertRowid } = q(
    `INSERT INTO menu_items (category_id, name, description, price, image_url, available)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(item.category_id, item.name, item.description, item.price, item.image_url, item.available);
  res.status(201).json(q('SELECT * FROM menu_items WHERE id = ?').get(lastInsertRowid));
});

admin.put('/items/:id', (req, res) => {
  const { item, error } = readItem(req.body);
  if (error) return badRequest(res, error);
  const old = q('SELECT image_url FROM menu_items WHERE id = ?').get(Number(req.params.id));
  if (!old) return res.status(404).json({ error: 'Item tidak ditemukan' });
  q(
    `UPDATE menu_items SET category_id=?, name=?, description=?, price=?, image_url=?, available=?
     WHERE id = ?`
  ).run(item.category_id, item.name, item.description, item.price, item.image_url, item.available, Number(req.params.id));
  if (old.image_url !== item.image_url) removeUnusedPhoto(old.image_url);
  res.json(q('SELECT * FROM menu_items WHERE id = ?').get(Number(req.params.id)));
});

admin.patch('/items/:id/availability', (req, res) => {
  const available = req.body?.available ? 1 : 0;
  q('UPDATE menu_items SET available = ? WHERE id = ?').run(available, Number(req.params.id));
  res.json({ ok: true, available });
});

admin.delete('/items/:id', (req, res) => {
  const old = q('SELECT image_url FROM menu_items WHERE id = ?').get(Number(req.params.id));
  q('DELETE FROM menu_items WHERE id = ?').run(Number(req.params.id));
  if (old) removeUnusedPhoto(old.image_url);
  res.json({ ok: true });
});

// Upload foto menu. Browser sudah mengecilkan foto jadi JPEG sebelum dikirim.
admin.post('/upload', express.raw({ type: 'image/jpeg', limit: '3mb' }), (req, res) => {
  const buf = req.body;
  const isJpeg = Buffer.isBuffer(buf) && buf.length > 100 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (!isJpeg) return badRequest(res, 'File harus berupa foto JPEG.');
  const name = `${newToken(12)}.jpg`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  res.status(201).json({ url: `/uploads/${name}` });
});

admin.post('/categories', (req, res) => {
  const name = cleanText(req.body?.name, 60);
  if (!name) return badRequest(res, 'Nama wajib diisi');
  const { m } = q('SELECT COALESCE(MAX(sort), -1) AS m FROM categories').get();
  const { lastInsertRowid } = q('INSERT INTO categories (name, sort) VALUES (?, ?)').run(name, m + 1);
  res.status(201).json({ id: lastInsertRowid, name });
});

admin.delete('/categories/:id', (req, res) => {
  const { n } = q('SELECT COUNT(*) AS n FROM menu_items WHERE category_id = ?').get(Number(req.params.id));
  if (n > 0) return badRequest(res, 'Pindahkan atau hapus dulu item di kategori ini.');
  q('DELETE FROM categories WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// Meja & QR code
admin.get('/tables', (req, res) => {
  const base = baseUrl(req);
  const tables = q('SELECT id, name, token FROM tables ORDER BY id').all();
  res.json(tables.map((t) => ({ ...t, url: `${base}/t/${t.token}` })));
});

admin.post('/tables', (req, res) => {
  const name = cleanText(req.body?.name, 40);
  if (!name) return badRequest(res, 'Nama wajib diisi');
  const { lastInsertRowid } = q('INSERT INTO tables (name, token) VALUES (?, ?)').run(name, newToken());
  res.status(201).json({ id: lastInsertRowid, name });
});

admin.post('/tables/:id/regenerate', (req, res) => {
  // Dipakai kalau QR code bocor (misalnya difoto lalu dipakai pesan dari rumah).
  q('UPDATE tables SET token = ? WHERE id = ?').run(newToken(), Number(req.params.id));
  res.json({ ok: true });
});

admin.delete('/tables/:id', (req, res) => {
  q('DELETE FROM tables WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

admin.get('/tables/:id/qr.svg', async (req, res) => {
  const table = q('SELECT token FROM tables WHERE id = ?').get(Number(req.params.id));
  if (!table) return res.status(404).end();
  const svg = await QRCode.toString(`${baseUrl(req)}/t/${table.token}`, {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
  });
  res.type('image/svg+xml').send(svg);
});

// ---------- Error ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Tidak ditemukan' }));
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Foto terlalu besar.' });
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan di server' });
});

app.listen(PORT, () => {
  console.log(`\n  ${RESTAURANT_NAME} sudah berjalan`);
  console.log(`  Dashboard staf: http://localhost:${PORT}/admin`);
  if (ADMIN_PASSWORD === 'admin123') {
    console.log('  ⚠  Masih memakai password default "admin123". Ganti ADMIN_PASSWORD sebelum dipakai sungguhan.');
  }
  if (!PUBLIC_URL) {
    console.log('  ℹ  PUBLIC_URL belum diatur: QR code memakai alamat yang dipakai untuk membuka /admin.');
  }
  console.log('');
});
