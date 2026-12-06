# Pemesanan QR untuk Warteg

Pelanggan duduk, scan QR code di meja, lalu pesan makanan dari HP. Tidak perlu antre dan tidak perlu ambil nomor. Pesanan langsung muncul di layar staf, makanan diantar ke meja, dan pelanggan bayar di kasir setelah selesai makan. Setiap pembayaran mendapat struk.

> Ini adalah **mock-up / contoh kerja** untuk menunjukkan ide. Belum dipakai di warteg sungguhan.

## Alur

**Makan di tempat**
1. Pelanggan duduk dan scan QR code di meja.
2. Pelanggan memilih menu, boleh mengisi nama, lalu menekan **Pesan sekarang**.
3. Pesanan muncul di dashboard staf dengan bunyi notifikasi. Staf menyiapkan dan mengantar makanan ke meja.
4. Selesai makan, pelanggan ke kasir dan menyebutkan meja atau nama, atau menunjukkan **kode tagihan** di HP-nya.
5. Kasir memilih tagihan, menerima uang, lalu menekan **Lunas & cetak struk**. Struk dicetak dan diberikan ke pelanggan.

**Bungkus**
1. Pelanggan langsung bicara dengan pelayan, dan pelayan menyiapkan pesanannya (seperti biasa).
2. Pelayan memberi tahu kasir apa yang dipesan. Kasir menekan **+ Pesanan bungkus**, memilih itemnya, lalu menerima pembayaran dan mencetak struk.

## Fitur

- **Menu untuk pelanggan** (`/t/<kode-meja>`): tampilan untuk HP, tab kategori, keranjang dengan catatan per item, nama pelanggan (opsional), catatan untuk dapur, dan tombol "Pesan lagi"
- **Status pesanan di HP pelanggan**: Diterima → Disiapkan → Diantar → Selamat makan, update otomatis, dengan kode tagihan untuk ditunjukkan ke kasir dan tanda "Sudah lunas" setelah bayar
- **Papan pesanan** (`/admin`): pesanan Baru / Disiapkan / Siap diantar dengan bunyi notifikasi, plus jumlah pesanan, total yang sudah dibayar, dan total yang belum dibayar
- **Kasir**: tagihan belum dibayar dikelompokkan per meja, pencarian berdasarkan meja, nama, atau kode tagihan, bayar sebagian pesanan di satu meja (untuk meja yang dipakai bersama), tunai dengan hitung kembalian atau QRIS, pesanan bungkus, dan daftar pembayaran hari ini dengan tombol cetak ulang
- **Struk**: nomor struk per hari (misalnya `261205-007`), ukuran printer thermal 58 mm
- **Kelola menu**: tambah, ubah, dan hapus item dan kategori, plus tombol "Tersedia" untuk menandai lauk yang habis
- **Foto menu dari kamera HP**: staf cukup memotret lauk di etalase, tanpa perlu mencari foto di internet. Foto otomatis dikecilkan sebelum diupload, lalu langsung tampil di menu pelanggan
- **Kode pesanan yang mudah dibaca**: 6 karakter huruf besar dan angka (misalnya `R3HD9S`), tanpa simbol dan tanpa karakter yang mirip seperti 0/O atau 1/I/L
- **Meja & QR code**: tambah meja, cetak semua QR code dalam satu halaman, dan tombol "Kode baru" untuk mengganti QR code yang bocor

Semua tampilan memakai Bahasa Indonesia. Dibuat dengan Node.js, Express, dan SQLite (sudah bawaan Node), serta HTML, CSS, dan JS biasa. Tidak ada proses build dan hanya ada 2 dependency.

## Tampilan

**Di HP pelanggan**

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/menu.png" width="200" alt="Menu"><br>Menu</td>
    <td align="center"><img src="docs/screenshots/keranjang.png" width="200" alt="Keranjang"><br>Keranjang</td>
    <td align="center"><img src="docs/screenshots/status-pesanan.png" width="200" alt="Status pesanan"><br>Status + kode tagihan</td>
    <td align="center"><img src="docs/screenshots/status-lunas.png" width="200" alt="Sudah lunas"><br>Setelah bayar</td>
  </tr>
</table>

**Dashboard staf**

![Papan pesanan](docs/screenshots/dashboard-pesanan.png)
*Papan pesanan: pesanan baru langsung muncul dengan bunyi notifikasi*

![Kasir](docs/screenshots/kasir.png)
*Kasir: tagihan per meja. Di meja yang dipakai bersama, kasir bisa memilih pesanan siapa yang dibayar*

![Pembayaran](docs/screenshots/pembayaran.png)
*Pembayaran: tunai dengan hitung kembalian, atau QRIS*

![Struk](docs/screenshots/struk.png)
*Struk: dicetak untuk setiap pembayaran*

![Pesanan bungkus](docs/screenshots/bungkus.png)
*Pesanan bungkus: kasir memasukkan item yang disebutkan pelayan*

![Kelola menu](docs/screenshots/kelola-menu.png)
*Kelola menu: matikan "Tersedia" saat lauk habis, atau tekan 📷 Foto untuk memotret lauknya*

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/kelola-menu-hp.png" width="220" alt="Kelola menu di HP"><br>Kelola menu di HP</td>
    <td align="center"><img src="docs/screenshots/foto-menu-hp.png" width="220" alt="Ambil foto menu"><br>Ambil foto atau pilih dari galeri</td>
  </tr>
</table>

![Meja dan QR code](docs/screenshots/meja-qr.png)
*Meja & QR code: siap dicetak dan ditempel di meja*

---

## 1. Menjalankan aplikasi

Butuh **Node.js versi 22.13 atau lebih baru** (cek dengan `node --version`).

```bash
npm install
npm run dev
```

Buka http://localhost:3000/admin dan login dengan password **`admin123`**.

Saat pertama kali dijalankan, aplikasi membuat `data/restaurant.db` berisi contoh menu warteg (nasi, lauk, sayur, gorengan, minuman) dan 8 meja. Untuk mulai dari awal, matikan server lalu hapus folder `data/`.

> Kalau sebelumnya sudah pernah menjalankan versi lama (menu pempek), hapus folder `data/` supaya menu warteg yang baru muncul.

Saat coding, pakai `npm run dev` supaya server restart otomatis setiap kali file disimpan.

## 2. Mencoba di HP

QR code berisi alamat web, dan HP harus bisa membuka alamat itu. Di HP, `localhost` artinya HP itu sendiri, jadi QR code yang dibuat dari `localhost` tidak akan bisa dibuka.

1. Sambungkan komputer dan HP ke **Wi-Fi yang sama**.
2. Cari alamat IP lokal komputer:
   - Windows: jalankan `ipconfig` lalu lihat "IPv4 Address" (misalnya `192.168.1.20`)
   - Mac/Linux: `ipconfig getifaddr en0` atau `hostname -I`
3. Di komputer, buka `http://192.168.1.20:3000/admin` (pakai IP kamu), bukan localhost. Lalu buka menu **Meja & QR**.
4. Scan salah satu QR code dengan HP. Buat pesanan, lalu lihat pesanan muncul di dashboard.
5. Buka tab **Kasir**, bayar tagihannya, dan lihat struknya. Status di HP berubah jadi "Sudah lunas".

Kalau HP tidak bisa terhubung, izinkan Node di firewall (biasanya Windows akan bertanya saat pertama kali dijalankan).

**Tips untuk demo:** buka dashboard di laptop, lalu pesan dari 2 HP di meja yang sama dengan nama berbeda. Di tab Kasir terlihat bagaimana kasir bisa membayar pesanan satu orang saja.

## 3. Mencetak struk

Struk dibuka di browser dan dicetak lewat menu cetak biasa (tombol **Cetak struk**). Ukurannya untuk printer thermal 58 mm.

- **Tablet Android:** pasang aplikasi print service untuk printer thermal (biasanya disediakan oleh merek printernya), supaya printer muncul di menu cetak Android.
- **Kertas 80 mm:** ubah ukuran `58mm` / `48mm` di `public/admin/receipt.html` menjadi `80mm` / `72mm`.

Untuk mock-up ini, pratinjau struk di layar sudah cukup. Dukungan printer langsung (tanpa menu cetak) bisa dibuat nanti kalau warteg setuju, dengan menyesuaikan merek dan model printernya.

## 4. Foto menu dari HP

Pelanggan warteg memilih makanan dengan melihat, jadi foto lauk sangat membantu. Staf bisa memotret langsung dari HP:

1. Login ke `/admin` dari HP (pakai alamat IP komputer, sama seperti saat scan QR).
2. Buka tab **Menu**, lalu tekan **📷 Foto** di samping item. Kamera HP langsung terbuka.
3. Foto lauknya. Foto langsung tersimpan dan tampil di menu pelanggan.

Bisa juga lewat tombol **Ubah**: di sana ada **Ambil foto**, **Pilih dari galeri**, dan **Hapus foto**.

- Foto dari kamera HP biasanya 3–10 MB. Sebelum diupload, browser mengecilkannya menjadi JPEG sekitar 100–300 KB (sisi terpanjang 1000 px), jadi tetap cepat walau pakai data seluler.
- Foto disimpan di `data/uploads/`, bersama database. Foto lama otomatis dihapus kalau diganti atau itemnya dihapus.
- Kamera bisa dipakai lewat alamat `http://192.168.x.x` di Wi-Fi warung, tidak perlu HTTPS.

## 5. Pengaturan

Atur lewat environment variable:

| Variable | Default | Fungsi |
|---|---|---|
| `ADMIN_PASSWORD` | `admin123` | Password login staf. **Wajib diganti.** |
| `RESTAURANT_NAME` | `Warteg Demo` | Nama yang tampil di setiap halaman dan di struk |
| `RESTAURANT_ADDRESS` | `Jl. Contoh No. 1, Palembang` | Alamat di struk |
| `PUBLIC_URL` | *(alamat yang dipakai untuk membuka /admin)* | Alamat dasar yang dimasukkan ke QR code, misalnya `https://pesan.wartegku.com` |
| `CURRENCY` / `LOCALE` | `IDR` / `id-ID` | Format harga |
| `UTC_OFFSET_HOURS` | `7` | Zona waktu untuk statistik "hari ini" dan nomor struk (7 = WIB) |
| `PORT` | `3000` | Port server |
| `DATA_DIR` | `./data` | Lokasi file database dan foto menu |

Contoh:

```bash
# Mac/Linux
ADMIN_PASSWORD=rahasia RESTAURANT_NAME="Warteg Sari Rasa" npm start
```

```powershell
# Windows PowerShell
$env:ADMIN_PASSWORD="rahasia"; $env:RESTAURANT_NAME="Warteg Sari Rasa"; npm start
```

## 6. Cara kerjanya

```
server.js            Server Express: halaman, API JSON, update langsung, pembayaran, pembuatan QR
db.js                Struktur database SQLite + contoh menu warteg
public/
  menu.html          Menu + keranjang pelanggan   (/t/:tableToken)
  order.html         Status pesanan pelanggan     (/order/:publicId)
  admin/index.html   Dashboard staf & kasir       (/admin)
  admin/receipt.html Struk 58 mm                  (/admin/receipt/:id)
  admin/qr.html      Halaman cetak QR             (/admin/qr)
  js/admin.js        Logika dashboard dan kasir
  js/common.js       Fungsi bersama (format harga, fetch, escaping)
  css/style.css      Semua style
```

- **Setiap meja punya kode acak** (misalnya `/t/s3eHAqTqiZsF`), bukan `/t/1`. Jadi orang tidak bisa menebak link meja lain lalu memesan atas nama meja itu. Kalau ada QR code yang difoto dan disalahgunakan, tekan **Kode baru**. Kode lama langsung tidak berlaku, lalu cetak ulang QR-nya.
- **Harga selalu dihitung ulang di server.** Browser hanya mengirim ID item dan jumlahnya, jadi tidak ada yang bisa mengubah harga lewat browser.
- **Satu pembayaran bisa mencakup beberapa pesanan** (misalnya pelanggan yang pesan lagi), dan pesanan di meja yang sama bisa dibayar terpisah. Pesanan yang sudah dibayar tidak bisa dibayar dua kali atau dibatalkan.
- **Kode pesanan** (yang ditunjukkan ke kasir) dibuat acak dari 31 karakter yang jelas dibedakan: huruf A–Z tanpa I, L, O, dan angka 2–9. Link status pesanan memakai kode rahasia yang lebih panjang, jadi orang lain tidak bisa membuka pesanan hanya dengan menebak kode pendek.
- **Nomor struk** dibuat per hari: `YYMMDD-urutan`, misalnya `261205-007` untuk pembayaran ke-7 tanggal 5 Desember 2026.
- **Update langsung memakai Server-Sent Events (SSE).** Ini koneksi HTTP biasa yang dipakai server untuk mengirim pesan, jadi tidak perlu library WebSocket dan tidak perlu polling. Dashboard otomatis menyambung ulang kalau koneksi terputus.
- **Pesanan menyimpan salinan** nama dan harga item. Kalau menu diubah atau dihapus nanti, pesanan lama dan struk tidak ikut berubah.
- **Login staf** memakai satu password bersama, dengan cookie sesi HttpOnly yang berlaku 12 jam. Sesi disimpan di memori, jadi kalau server di-restart semua staf harus login ulang.
- **Pelanggan tidak perlu membuat akun.** Meja dikenali dari QR code, dan HP pelanggan menyimpan daftar pesanannya sendiri di browser.

### Ringkasan API

| Method & path | Untuk | Fungsi |
|---|---|---|
| `GET /api/menu` | publik | Item yang tersedia, dikelompokkan per kategori |
| `GET /api/table/:token` | publik | Cek kode meja |
| `POST /api/orders` | publik | `{ tableToken, customerName, note, items: [{ id, qty, note }] }` |
| `GET /api/orders/:publicId` (`/stream`) | publik | Detail pesanan / status langsung |
| `POST /api/admin/login` | — | `{ password }` |
| `GET /api/admin/orders` (`?scope=all`) | staf | Pesanan aktif / pesanan hari ini |
| `PATCH /api/admin/orders/:id` | staf | `{ status: new / preparing / ready / served / cancelled }` |
| `GET /api/admin/bills` | staf | Tagihan belum dibayar, per meja |
| `POST /api/admin/takeaway` | staf | `{ customerName, items: [{ id, qty }] }` |
| `POST /api/admin/payments` | staf | `{ orderIds: [..], method: tunai / qris, cashGiven }` |
| `GET /api/admin/payments` (`/:id`) | staf | Pembayaran hari ini / detail struk |
| `GET /api/admin/stream` | staf | Event pesanan baru, perubahan status, dan pembayaran |
| `POST /api/admin/upload` | staf | Upload foto menu (body: JPEG), hasilnya `{ url }` |
| `/api/admin/items`, `/categories`, `/tables` | staf | Kelola menu & meja |

## 7. Menaruh aplikasi online

Supaya pelanggan bisa memakai data seluler, aplikasi perlu alamat publik dengan HTTPS:

- **VPS kecil** (provider apa saja) dengan Node, di belakang Caddy atau Nginx untuk HTTPS. Ini cara paling sederhana supaya file SQLite aman.
- **Railway / Render / Fly.io** juga bisa. Pasang **persistent volume** dan arahkan `DATA_DIR` ke sana, kalau tidak data dan foto menu akan hilang setiap kali deploy.

Atur `PUBLIC_URL` ke domain kamu **sebelum** mencetak QR code.

## 8. Rencana selanjutnya

- **Antrean yang adil**: timer yang berubah warna di papan pesanan, dan posisi antrean ("Antrian ke-3") di HP pelanggan
- **Cetak langsung ke printer thermal** tanpa menu cetak, sesuai printer yang dipakai warteg
- **Stok porsi harian** yang otomatis jadi "habis" saat mencapai 0
- **Laporan penjualan harian** (per item dan per metode bayar)
- **Pembayaran QRIS otomatis** lewat payment gateway seperti Midtrans atau Xendit
