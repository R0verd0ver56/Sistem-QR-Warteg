const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const { db, newToken } = require('./db');

// ---------- Config (override with environment variables) ----------
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const RESTAURANT_NAME = process.env.RESTAURANT_NAME || 'Warung Pempek Demo';
const CURRENCY = process.env.CURRENCY || 'IDR';
const LOCALE = process.env.LOCALE || 'id-ID';
// Hours ahead of UTC, used to decide what "today" means for stats. 7 = WIB (Jakarta/Palembang).
const UTC_OFFSET_HOURS = Number(process.env.UTC_OFFSET_HOURS ?? 7);
const DAY_SHIFT = `${UTC_OFFSET_HOURS >= 0 ? '+' : ''}${UTC_OFFSET_HOURS} hours`;
// The address phones will open when they scan. Must be reachable from the phone,
// e.g. http://192.168.1.20:3000 on shop Wi-Fi, or your real domain once deployed.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');

const STATUSES = ['new', 'preparing', 'ready', 'served', 'cancelled'];

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public'), { index: false, redirect: false }));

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

// ---------- Live updates (Server-Sent Events) ----------
const staffClients = new Set();          // kitchen dashboards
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

function broadcastOrder(order, event) {
  for (const res of staffClients) send(res, event, order);
  const subs = customerClients.get(order.public_id);
  if (subs) for (const res of subs) send(res, 'status', { status: order.status });
}

// ---------- Staff authentication (simple session cookie) ----------
const sessions = new Map(); // token -> expiry ms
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
    return res.status(401).json({ error: 'Not logged in' });
  }
  next();
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// ---------- Pages ----------
const page = (file) => (req, res) => res.sendFile(path.join(__dirname, 'public', file));
app.get('/', page('index.html'));
app.get('/t/:token', page('menu.html'));
app.get('/order/:publicId', page('order.html'));
app.get('/admin', page('admin/index.html'));
app.get('/admin/qr', page('admin/qr.html'));

// ---------- Public API (customers) ----------
app.get('/api/config', (req, res) => {
  res.json({ restaurantName: RESTAURANT_NAME, currency: CURRENCY, locale: LOCALE });
});

app.get('/api/table/:token', (req, res) => {
  const table = q('SELECT name FROM tables WHERE token = ?').get(req.params.token);
  if (!table) return res.status(404).json({ error: 'Unknown table. Please ask a staff member.' });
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
  const { tableToken, items, note } = req.body || {};
  const table = q('SELECT id, name FROM tables WHERE token = ?').get(String(tableToken || ''));
  if (!table) return badRequest(res, 'Unknown table. Please scan the QR code again.');
  if (!Array.isArray(items) || items.length === 0) return badRequest(res, 'Your cart is empty.');
  if (items.length > 40) return badRequest(res, 'Too many different items in one order.');

  // Never trust prices from the browser: look everything up again.
  const getItem = q('SELECT id, name, price, available FROM menu_items WHERE id = ?');
  const lines = [];
  for (const raw of items) {
    const item = getItem.get(Number(raw?.id));
    const qty = Number(raw?.qty);
    if (!item) return badRequest(res, 'An item in your cart no longer exists. Please refresh.');
    if (!item.available) return badRequest(res, `Sorry, "${item.name}" just sold out.`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) return badRequest(res, 'Invalid quantity.');
    lines.push({ ...item, qty, note: cleanText(raw.note, 140) });
  }
  const total = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  const publicId = newToken(12);

  db.exec('BEGIN');
  try {
    const { lastInsertRowid: orderId } = q(
      'INSERT INTO orders (public_id, table_id, table_name, note, total) VALUES (?, ?, ?, ?, ?)'
    ).run(publicId, table.id, table.name, cleanText(note, 300), total);
    const addLine = q(
      'INSERT INTO order_items (order_id, menu_item_id, name, price, qty, note) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const l of lines) addLine.run(orderId, l.id, l.name, l.price, l.qty, l.note);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  broadcastOrder(loadOrder('public_id', publicId), 'new-order');
  res.status(201).json({ publicId });
});

app.get('/api/orders/:publicId', (req, res) => {
  const order = loadOrder('public_id', req.params.publicId);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  const { id, table_id, ...publicOrder } = order;
  res.json(publicOrder);
});

app.get('/api/orders/:publicId/stream', (req, res) => {
  const order = q('SELECT public_id, status FROM orders WHERE public_id = ?').get(req.params.publicId);
  if (!order) return res.status(404).end();
  sseOpen(req, res);
  send(res, 'status', { status: order.status });
  if (!customerClients.has(order.public_id)) customerClients.set(order.public_id, new Set());
  customerClients.get(order.public_id).add(res);
  req.on('close', () => {
    const subs = customerClients.get(order.public_id);
    subs.delete(res);
    if (subs.size === 0) customerClients.delete(order.public_id);
  });
});

// ---------- Staff API ----------
app.post('/api/admin/login', (req, res) => {
  if (!safeEqual(req.body?.password || '', ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'Wrong password' });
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

// Orders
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
  if (!STATUSES.includes(status)) return badRequest(res, 'Invalid status');
  const info = q(`UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(
    status,
    Number(req.params.id)
  );
  if (info.changes === 0) return res.status(404).json({ error: 'Order not found' });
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
  res.json(
    q(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(total), 0) AS revenue
         FROM orders WHERE status != 'cancelled' AND date(created_at, ?) = date('now', ?)`
    ).get(DAY_SHIFT, DAY_SHIFT)
  );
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
  if (!item.name) return { error: 'Name is required' };
  if (!Number.isInteger(item.price) || item.price < 0) return { error: 'Price must be a whole number' };
  if (!q('SELECT 1 FROM categories WHERE id = ?').get(item.category_id)) return { error: 'Pick a category' };
  if (item.image_url && !/^https?:\/\//i.test(item.image_url)) return { error: 'Image URL must start with http(s)://' };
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
  const info = q(
    `UPDATE menu_items SET category_id=?, name=?, description=?, price=?, image_url=?, available=?
     WHERE id = ?`
  ).run(item.category_id, item.name, item.description, item.price, item.image_url, item.available, Number(req.params.id));
  if (info.changes === 0) return res.status(404).json({ error: 'Item not found' });
  res.json(q('SELECT * FROM menu_items WHERE id = ?').get(Number(req.params.id)));
});

admin.patch('/items/:id/availability', (req, res) => {
  const available = req.body?.available ? 1 : 0;
  q('UPDATE menu_items SET available = ? WHERE id = ?').run(available, Number(req.params.id));
  res.json({ ok: true, available });
});

admin.delete('/items/:id', (req, res) => {
  q('DELETE FROM menu_items WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

admin.post('/categories', (req, res) => {
  const name = cleanText(req.body?.name, 60);
  if (!name) return badRequest(res, 'Name is required');
  const { m } = q('SELECT COALESCE(MAX(sort), -1) AS m FROM categories').get();
  const { lastInsertRowid } = q('INSERT INTO categories (name, sort) VALUES (?, ?)').run(name, m + 1);
  res.status(201).json({ id: lastInsertRowid, name });
});

admin.delete('/categories/:id', (req, res) => {
  const { n } = q('SELECT COUNT(*) AS n FROM menu_items WHERE category_id = ?').get(Number(req.params.id));
  if (n > 0) return badRequest(res, 'Move or delete the items in this category first.');
  q('DELETE FROM categories WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// Tables & QR codes
admin.get('/tables', (req, res) => {
  const base = baseUrl(req);
  const tables = q('SELECT id, name, token FROM tables ORDER BY id').all();
  res.json(tables.map((t) => ({ ...t, url: `${base}/t/${t.token}` })));
});

admin.post('/tables', (req, res) => {
  const name = cleanText(req.body?.name, 40);
  if (!name) return badRequest(res, 'Name is required');
  const { lastInsertRowid } = q('INSERT INTO tables (name, token) VALUES (?, ?)').run(name, newToken());
  res.status(201).json({ id: lastInsertRowid, name });
});

admin.post('/tables/:id/regenerate', (req, res) => {
  // Use this if a QR code leaks (e.g. someone photographs it and orders from home).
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

// ---------- Errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

app.listen(PORT, () => {
  console.log(`\n  ${RESTAURANT_NAME} is running`);
  console.log(`  Staff dashboard: http://localhost:${PORT}/admin`);
  if (ADMIN_PASSWORD === 'admin123') {
    console.log('  ⚠  Using the default password "admin123". Set ADMIN_PASSWORD before real use.');
  }
  if (!PUBLIC_URL) {
    console.log('  ℹ  PUBLIC_URL not set: QR codes will use whatever address you open /admin with.');
  }
  console.log('');
});
