// Database setup using Node's built-in SQLite (Node 22.13+). No native build needed.
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'restaurant.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS tables (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  token      TEXT NOT NULL UNIQUE,              -- random string put in the QR code
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS menu_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL,                 -- whole Rupiah
  image_url   TEXT NOT NULL DEFAULT '',
  available   INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);

-- One row per payment at the cashier. Every payment gets a receipt number.
CREATE TABLE IF NOT EXISTS payments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no    TEXT NOT NULL UNIQUE,           -- e.g. 261205-007
  table_name    TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  total         INTEGER NOT NULL,
  method        TEXT NOT NULL,                  -- tunai | qris
  cash_given    INTEGER NOT NULL DEFAULT 0,
  change_given  INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id     TEXT NOT NULL UNIQUE,           -- secret part of the customer's status URL
  code          TEXT NOT NULL DEFAULT '',       -- short code shown to people, e.g. K7PX3M
  table_id      INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  table_name    TEXT NOT NULL,                  -- snapshot, survives table deletion ("Bungkus" for takeaway)
  customer_name TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'new',    -- new | preparing | ready | served | cancelled
  note          TEXT NOT NULL DEFAULT '',
  total         INTEGER NOT NULL,
  payment_id    INTEGER REFERENCES payments(id),-- NULL until paid at the cashier
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
  name         TEXT NOT NULL,                   -- snapshot of name/price at order time
  price        INTEGER NOT NULL,
  qty          INTEGER NOT NULL,
  note         TEXT NOT NULL DEFAULT ''
);
`);

// Upgrade databases created by the first version of the app.
const orderCols = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
if (!orderCols.includes('customer_name')) {
  db.exec(`ALTER TABLE orders ADD COLUMN customer_name TEXT NOT NULL DEFAULT ''`);
}
if (!orderCols.includes('payment_id')) {
  db.exec('ALTER TABLE orders ADD COLUMN payment_id INTEGER REFERENCES payments(id)');
}
if (!orderCols.includes('code')) {
  db.exec(`ALTER TABLE orders ADD COLUMN code TEXT NOT NULL DEFAULT ''`);
}
db.exec(`
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_unpaid ON orders(payment_id);
`);

function newToken(bytes = 9) {
  return crypto.randomBytes(bytes).toString('base64url');
}

// Kode pendek untuk pesanan: 6 karakter, hanya huruf besar dan angka yang tidak mirip satu sama lain
// (tanpa 0/O, 1/I/L, dan tanpa simbol seperti _ atau -), supaya mudah dibaca dan diucapkan ke kasir.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newOrderCode() {
  const exists = db.prepare('SELECT 1 FROM orders WHERE code = ?');
  for (;;) {
    let code = '';
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!exists.get(code)) return code;
  }
}

// Beri kode baru untuk pesanan lama yang belum punya kode (dari versi sebelumnya).
for (const { id } of db.prepare(`SELECT id FROM orders WHERE code = ''`).all()) {
  db.prepare('UPDATE orders SET code = ? WHERE id = ?').run(newOrderCode(), id);
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_code ON orders(code)');

// Seed a sample warteg menu the first time the app runs.
function seedIfEmpty() {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM categories').get();
  if (n > 0) return;

  const addCat = db.prepare('INSERT INTO categories (name, sort) VALUES (?, ?)');
  const addItem = db.prepare(
    'INSERT INTO menu_items (category_id, name, description, price, sort) VALUES (?, ?, ?, ?, ?)'
  );
  const addTable = db.prepare('INSERT INTO tables (name, token) VALUES (?, ?)');

  const menu = [
    ['Nasi', [
      ['Nasi Putih', 'Satu porsi penuh', 5000],
      ['Nasi Setengah', 'Setengah porsi', 3000],
    ]],
    ['Lauk', [
      ['Ayam Goreng', 'Paha atau dada, digoreng garing', 12000],
      ['Ayam Balado', 'Ayam goreng dengan sambal balado', 13000],
      ['Rendang Sapi', 'Daging sapi bumbu rendang', 15000],
      ['Ikan Tongkol Balado', 'Tongkol goreng dengan sambal merah', 8000],
      ['Telur Balado', 'Telur rebus goreng, sambal balado', 5000],
      ['Telur Dadar', 'Dadar tebal dengan daun bawang', 5000],
      ['Tempe Orek', 'Tempe kering manis pedas', 3000],
      ['Perkedel Kentang', '', 3000],
    ]],
    ['Sayur', [
      ['Sayur Asem', 'Kuah asam segar', 4000],
      ['Sayur Sop', 'Wortel, kol, kentang', 4000],
      ['Tumis Kangkung', '', 4000],
      ['Terong Balado', '', 4000],
    ]],
    ['Gorengan', [
      ['Tempe Goreng', 'Per potong', 1500],
      ['Tahu Goreng', 'Per potong', 1500],
      ['Bakwan Sayur', 'Per potong', 1500],
    ]],
    ['Minuman', [
      ['Es Teh Manis', '', 4000],
      ['Teh Tawar Hangat', '', 2000],
      ['Es Jeruk', 'Jeruk peras', 6000],
      ['Kopi Hitam', '', 4000],
      ['Air Mineral', 'Botol 600 ml', 4000],
    ]],
  ];

  db.exec('BEGIN');
  try {
    menu.forEach(([cat, items], ci) => {
      const { lastInsertRowid: catId } = addCat.run(cat, ci);
      items.forEach(([name, desc, price], ii) => addItem.run(catId, name, desc, price, ii));
    });
    for (let i = 1; i <= 8; i++) addTable.run(`Meja ${i}`, newToken());
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

seedIfEmpty();

module.exports = { db, newToken, newOrderCode, DATA_DIR };
