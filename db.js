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
  price       INTEGER NOT NULL,                 -- whole currency units (e.g. Rupiah)
  image_url   TEXT NOT NULL DEFAULT '',
  available   INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id  TEXT NOT NULL UNIQUE,              -- what the customer sees in their status URL
  table_id   INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  table_name TEXT NOT NULL,                     -- snapshot, survives table deletion
  status     TEXT NOT NULL DEFAULT 'new',       -- new | preparing | ready | served | cancelled
  note       TEXT NOT NULL DEFAULT '',
  total      INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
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

CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
`);

function newToken(bytes = 9) {
  return crypto.randomBytes(bytes).toString('base64url');
}

// Seed sample data the first time the app runs.
function seedIfEmpty() {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM categories').get();
  if (n > 0) return;

  const addCat = db.prepare('INSERT INTO categories (name, sort) VALUES (?, ?)');
  const addItem = db.prepare(
    'INSERT INTO menu_items (category_id, name, description, price, sort) VALUES (?, ?, ?, ?, ?)'
  );
  const addTable = db.prepare('INSERT INTO tables (name, token) VALUES (?, ?)');

  const menu = [
    ['Pempek', [
      ['Pempek Kapal Selam', 'Fish cake filled with egg, served with cuko', 25000],
      ['Pempek Lenjer', 'Classic long fish cake, sliced, with cuko', 18000],
      ['Pempek Adaan', 'Round fried fish balls with shallots', 15000],
      ['Pempek Campur (5 pcs)', 'Mixed assortment, perfect for sharing', 40000],
    ]],
    ['Mains', [
      ['Tekwan', 'Fish ball soup with mushrooms and glass noodles', 22000],
      ['Model', 'Fish cake stuffed with tofu in clear broth', 22000],
      ['Mie Celor', 'Noodles in coconut-shrimp broth with egg', 25000],
      ['Pindang Patin', 'Sour-spicy catfish soup', 45000],
      ['Nasi Goreng Spesial', 'Fried rice with egg, chicken and crackers', 28000],
    ]],
    ['Drinks', [
      ['Es Teh Manis', 'Sweet iced tea', 6000],
      ['Es Jeruk', 'Fresh iced orange', 10000],
      ['Es Kacang Merah', 'Red bean ice with condensed milk', 15000],
      ['Kopi Hitam', 'Hot black coffee', 8000],
    ]],
  ];

  db.exec('BEGIN');
  try {
    menu.forEach(([cat, items], ci) => {
      const { lastInsertRowid: catId } = addCat.run(cat, ci);
      items.forEach(([name, desc, price], ii) => addItem.run(catId, name, desc, price, ii));
    });
    for (let i = 1; i <= 6; i++) addTable.run(`Table ${i}`, newToken());
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

seedIfEmpty();

module.exports = { db, newToken };
