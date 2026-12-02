# QR Table Ordering

Customers scan the QR code on their table, browse the menu on their phone and place an order. The kitchen sees it appear live on a dashboard, and the customer's phone shows the status as it changes (Received → Cooking → Ready → Served).

**What's included**

- **Customer menu** (`/t/<table-code>`): mobile-first, category tabs, cart with per-item notes, kitchen note, live order status page, "Order more"
- **Staff dashboard** (`/admin`): live order board (New / Preparing / Ready) with a sound alert, today's orders and sales, order history
- **Menu management**: add, edit and delete items and categories, plus a one-tap "sold out" switch
- **Tables & QR codes**: add tables, a printable QR sheet, and "New code" to retire a QR code that has leaked

It uses Node.js, Express and SQLite (built into Node), with plain HTML, CSS and JS. There's no build step and only 2 dependencies.

---

## 1. Run it

You need **Node.js 22.13 or newer** (`node --version`).

```bash
npm install
npm start
```

Open http://localhost:3000/admin and log in with **`admin123`**.

On first run it creates `data/restaurant.db` with a sample menu (pempek, tekwan, drinks…) and 6 tables. To start fresh, stop the server and delete the `data/` folder.

Use `npm run dev` while coding to restart automatically when you save a file.

## 2. Try it on your phone

QR codes contain a web address, and your phone has to be able to reach it. `localhost` on a phone means the phone itself, so codes generated from `localhost` won't work.

1. Connect your computer and phone to the **same Wi-Fi**.
2. Find your computer's local IP address:
   - Windows: `ipconfig` → "IPv4 Address" (e.g. `192.168.1.20`)
   - Mac/Linux: `ipconfig getifaddr en0` or `hostname -I`
3. On the computer, open `http://192.168.1.20:3000/admin` (your IP) instead of localhost. Go to **Tables & QR**.
4. Scan a code with your phone. Place an order and watch it pop up on the dashboard.

If the phone can't connect, allow Node through your firewall (Windows usually asks the first time).

## 3. Settings

Set these as environment variables:

| Variable | Default | What it does |
|---|---|---|
| `ADMIN_PASSWORD` | `admin123` | Staff login password. **Change this.** |
| `RESTAURANT_NAME` | `Warung Pempek Demo` | Shown on every page |
| `PUBLIC_URL` | *(address you opened /admin with)* | Base address put into the QR codes, e.g. `https://order.myresto.com` |
| `CURRENCY` / `LOCALE` | `IDR` / `id-ID` | Price formatting (e.g. `USD` / `en-US`) |
| `UTC_OFFSET_HOURS` | `7` | Your timezone, used for "today" stats (7 = WIB) |
| `PORT` | `3000` | |
| `DATA_DIR` | `./data` | Where the database file lives |

Examples:

```bash
# Mac/Linux
ADMIN_PASSWORD=rahasia RESTAURANT_NAME="Pempek Bu Ani" npm start
```

```powershell
# Windows PowerShell
$env:ADMIN_PASSWORD="rahasia"; $env:RESTAURANT_NAME="Pempek Bu Ani"; npm start
```

## 4. How it works

```
server.js            Express server: pages, JSON API, live updates, QR generation
db.js                SQLite schema + sample data
public/
  menu.html          Customer menu + cart          (/t/:tableToken)
  order.html         Customer order status         (/order/:publicId)
  admin/index.html   Staff dashboard               (/admin)
  admin/qr.html      Printable QR sheet            (/admin/qr)
  js/admin.js        Dashboard logic
  js/common.js       Shared helpers (money format, fetch, escaping)
  css/style.css      All styles
```

- **Each table has a random token** (e.g. `/t/s3eHAqTqiZsF`) instead of `/t/1`. That makes it hard to guess another table's link and order for them. If a code gets photographed and abused, press **New code**. The old one stops working, and you reprint.
- **Prices are always recalculated on the server.** The browser only sends item IDs and quantities, so nobody can edit the price in their browser.
- **Live updates use Server-Sent Events (SSE).** These are plain HTTP connections the server pushes messages down, so there's no WebSocket library and no polling. The dashboard re-syncs automatically if the connection drops.
- **Orders keep a snapshot** of item names and prices. Editing or deleting a menu item later doesn't change old orders.
- **Staff login** is a single shared password, with an HttpOnly session cookie that lasts 12 hours. Sessions live in memory, so restarting the server logs everyone out.

### API at a glance

| Method & path | Who | Purpose |
|---|---|---|
| `GET /api/menu` | public | Available items grouped by category |
| `GET /api/table/:token` | public | Check a table code |
| `POST /api/orders` | public | `{ tableToken, note, items: [{ id, qty, note }] }` |
| `GET /api/orders/:publicId` (`/stream`) | public | Order details / live status |
| `POST /api/admin/login` | — | `{ password }` |
| `GET /api/admin/orders` (`?scope=all`) | staff | Active orders / today's orders |
| `PATCH /api/admin/orders/:id` | staff | `{ status: new / preparing / ready / served / cancelled }` |
| `GET /api/admin/stream` | staff | Live new-order and update events |
| `/api/admin/items`, `/categories`, `/tables` | staff | Menu & table management |

## 5. Putting it online

For real customers on mobile data, the app needs a public address with HTTPS:

- **A small VPS** (any provider) with Node, behind Caddy or Nginx for HTTPS. This is the simplest way to keep the SQLite file safe.
- **Railway / Render / Fly.io** also work. Attach a **persistent volume** and point `DATA_DIR` at it, or your data disappears on every deploy.

Set `PUBLIC_URL` to your domain **before** printing the QR codes.

## 6. Ideas for what to build next

- **Online payment**: QRIS via a payment gateway such as Midtrans or Xendit, so customers pay when they order
- **"Call waiter" / "Request bill"** buttons, which can reuse the same live-update stream
- **Indonesian / English language toggle** on the customer menu
- **Item options**: spice level, size, add-ons (needs an `item_options` table)
- **Image uploads** instead of pasting photo URLs
- **Separate staff accounts** (kitchen vs cashier) and end-of-day sales reports
- **Kitchen ticket printing** to a thermal printer
