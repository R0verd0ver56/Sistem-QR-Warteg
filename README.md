# Pemesanan QR untuk Warteg

Pelanggan duduk, scan QR code di meja, lalu pesan makanan dari HP. Tidak perlu antre dan tidak perlu ambil nomor. Pesanan langsung muncul di layar staf, makanan diantar ke meja, dan pelanggan bayar di kasir setelah selesai makan. Status pesanan bisa dilihat langsung di HP pelanggan (Diterima → Dimasak → Siap → Disajikan).

**Fitur yang sudah ada**

- **Menu untuk pelanggan** (`/t/<kode-meja>`): tampilan untuk HP, tab kategori, keranjang dengan catatan per item, catatan untuk dapur, halaman status pesanan yang update otomatis, dan tombol "Pesan lagi"
- **Dashboard staf** (`/admin`): papan pesanan langsung (Baru / Disiapkan / Siap) dengan bunyi notifikasi, jumlah pesanan dan penjualan hari ini, serta riwayat pesanan
- **Kelola menu**: tambah, ubah, dan hapus item dan kategori, plus tombol "habis" yang bisa dipakai dengan sekali tekan
- **Meja & QR code**: tambah meja, cetak semua QR code dalam satu halaman, dan tombol "Kode baru" untuk mengganti QR code yang bocor

Dibuat dengan Node.js, Express, dan SQLite (sudah bawaan Node), serta HTML, CSS, dan JS biasa. Tidak ada proses build dan hanya ada 2 dependency.

> Catatan: tampilan aplikasi saat ini masih berbahasa Inggris. Versi Bahasa Indonesia ada di daftar rencana.

## Tampilan

**Di HP pelanggan**

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/menu.png" width="240" alt="Menu"><br>Menu</td>
    <td align="center"><img src="docs/screenshots/keranjang.png" width="240" alt="Keranjang"><br>Keranjang</td>
    <td align="center"><img src="docs/screenshots/status-pesanan.png" width="240" alt="Status pesanan"><br>Status pesanan</td>
  </tr>
</table>

**Dashboard staf**

![Papan pesanan](docs/screenshots/dashboard-pesanan.png)
*Papan pesanan: pesanan baru langsung muncul dengan bunyi notifikasi*

![Kelola menu](docs/screenshots/kelola-menu.png)
*Kelola menu: matikan tombol "Available" saat lauk habis*

![Meja dan QR code](docs/screenshots/meja-qr.png)
*Meja & QR code: siap dicetak dan ditempel di meja*

---

## 1. Menjalankan aplikasi

Butuh **Node.js versi 22.13 atau lebih baru** (cek dengan `node --version`).

```bash
npm install
npm start
```

Buka http://localhost:3000/admin dan login dengan password **`admin123`**.

Saat pertama kali dijalankan, aplikasi membuat `data/restaurant.db` berisi contoh menu (pempek, tekwan, minuman, dan lain-lain) dan 6 meja. Untuk mulai dari awal, matikan server lalu hapus folder `data/`.

Saat coding, pakai `npm run dev` supaya server restart otomatis setiap kali file disimpan.

## 2. Mencoba di HP

QR code berisi alamat web, dan HP harus bisa membuka alamat itu. Di HP, `localhost` artinya HP itu sendiri, jadi QR code yang dibuat dari `localhost` tidak akan bisa dibuka.

1. Sambungkan komputer dan HP ke **Wi-Fi yang sama**.
2. Cari alamat IP lokal komputer:
   - Windows: jalankan `ipconfig` lalu lihat "IPv4 Address" (misalnya `192.168.1.20`)
   - Mac/Linux: `ipconfig getifaddr en0` atau `hostname -I`
3. Di komputer, buka `http://192.168.1.20:3000/admin` (pakai IP kamu), bukan localhost. Lalu buka menu **Tables & QR**.
4. Scan salah satu QR code dengan HP. Buat pesanan, lalu lihat pesanan muncul di dashboard.

Kalau HP tidak bisa terhubung, izinkan Node di firewall (biasanya Windows akan bertanya saat pertama kali dijalankan).

## 3. Pengaturan

Atur lewat environment variable:

| Variable | Default | Fungsi |
|---|---|---|
| `ADMIN_PASSWORD` | `admin123` | Password login staf. **Wajib diganti.** |
| `RESTAURANT_NAME` | `Warung Pempek Demo` | Nama yang tampil di setiap halaman |
| `PUBLIC_URL` | *(alamat yang dipakai untuk membuka /admin)* | Alamat dasar yang dimasukkan ke QR code, misalnya `https://pesan.wartegku.com` |
| `CURRENCY` / `LOCALE` | `IDR` / `id-ID` | Format harga |
| `UTC_OFFSET_HOURS` | `7` | Zona waktu untuk statistik "hari ini" (7 = WIB) |
| `PORT` | `3000` | Port server |
| `DATA_DIR` | `./data` | Lokasi file database |

Contoh:

```bash
# Mac/Linux
ADMIN_PASSWORD=rahasia RESTAURANT_NAME="Warteg Bahari" npm start
```

```powershell
# Windows PowerShell
$env:ADMIN_PASSWORD="rahasia"; $env:RESTAURANT_NAME="Warteg Bahari"; npm start
```

## 4. Cara kerjanya

```
server.js            Server Express: halaman, API JSON, update langsung, pembuatan QR
db.js                Struktur database SQLite + data contoh
public/
  menu.html          Menu + keranjang pelanggan   (/t/:tableToken)
  order.html         Status pesanan pelanggan     (/order/:publicId)
  admin/index.html   Dashboard staf               (/admin)
  admin/qr.html      Halaman cetak QR             (/admin/qr)
  js/admin.js        Logika dashboard
  js/common.js       Fungsi bersama (format harga, fetch, escaping)
  css/style.css      Semua style
```

- **Setiap meja punya kode acak** (misalnya `/t/s3eHAqTqiZsF`), bukan `/t/1`. Jadi orang tidak bisa menebak link meja lain lalu memesan atas nama meja itu. Kalau ada QR code yang difoto dan disalahgunakan, tekan **New code**. Kode lama langsung tidak berlaku, lalu cetak ulang QR-nya.
- **Harga selalu dihitung ulang di server.** Browser hanya mengirim ID item dan jumlahnya, jadi tidak ada yang bisa mengubah harga lewat browser.
- **Update langsung memakai Server-Sent Events (SSE).** Ini koneksi HTTP biasa yang dipakai server untuk mengirim pesan, jadi tidak perlu library WebSocket dan tidak perlu polling. Dashboard otomatis menyambung ulang kalau koneksi terputus.
- **Pesanan menyimpan salinan** nama dan harga item. Kalau menu diubah atau dihapus nanti, pesanan lama tidak ikut berubah.
- **Login staf** memakai satu password bersama, dengan cookie sesi HttpOnly yang berlaku 12 jam. Sesi disimpan di memori, jadi kalau server di-restart semua staf harus login ulang.
- **Pelanggan tidak perlu membuat akun.** Meja dikenali dari QR code, dan HP pelanggan menyimpan daftar pesanannya sendiri di browser.

### Ringkasan API

| Method & path | Untuk | Fungsi |
|---|---|---|
| `GET /api/menu` | publik | Item yang tersedia, dikelompokkan per kategori |
| `GET /api/table/:token` | publik | Cek kode meja |
| `POST /api/orders` | publik | `{ tableToken, note, items: [{ id, qty, note }] }` |
| `GET /api/orders/:publicId` (`/stream`) | publik | Detail pesanan / status langsung |
| `POST /api/admin/login` | — | `{ password }` |
| `GET /api/admin/orders` (`?scope=all`) | staf | Pesanan aktif / pesanan hari ini |
| `PATCH /api/admin/orders/:id` | staf | `{ status: new / preparing / ready / served / cancelled }` |
| `GET /api/admin/stream` | staf | Event pesanan baru dan perubahan status |
| `/api/admin/items`, `/categories`, `/tables` | staf | Kelola menu & meja |

## 5. Menaruh aplikasi online

Supaya pelanggan bisa memakai data seluler, aplikasi perlu alamat publik dengan HTTPS:

- **VPS kecil** (provider apa saja) dengan Node, di belakang Caddy atau Nginx untuk HTTPS. Ini cara paling sederhana supaya file SQLite aman.
- **Railway / Render / Fly.io** juga bisa. Pasang **persistent volume** dan arahkan `DATA_DIR` ke sana, kalau tidak data akan hilang setiap kali deploy.

Atur `PUBLIC_URL` ke domain kamu **sebelum** mencetak QR code.

## 6. Rencana selanjutnya

- **Antrean yang adil**: pesanan paling lama selalu di atas, timer yang berubah warna, dan posisi antrean ("Antrian ke-3") di HP pelanggan
- **Layar kasir**: tagihan per meja atau per nama, tombol "Lunas", dan kode tagihan di HP pelanggan
- **Nama pelanggan** saat checkout, karena meja warteg sering dipakai bersama
- **Stok porsi harian** yang otomatis jadi "habis" saat mencapai 0
- **Pesanan bungkus** dengan QR code terpisah di kasir dan nomor ambil
- **Tampilan Bahasa Indonesia** dan **upload foto menu** langsung dari HP
- **Input pesanan oleh staf** untuk pelanggan yang tidak memakai HP
- **Pembayaran QRIS** lewat payment gateway seperti Midtrans atau Xendit
