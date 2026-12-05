# Syakila Shop

Aplikasi web manajemen stok dan kasir dengan HTML, CSS, JavaScript, Node.js, Express, dan MySQL. Antarmuka berbahasa Indonesia dan responsif untuk desktop maupun ponsel.

## Fitur

- Login berbasis sesi untuk Admin, Owner, dan Kasir.
- Owner dapat menambah, mengubah, dan menonaktifkan akun kasir; setiap transaksi menyimpan nama kasir untuk dicetak pada struk.
- Ringkasan produk, unit stok, stok menipis, transaksi, dan pendapatan.
- CRUD produk dan variasi SKU, ukuran, warna, harga, serta stok awal.
- Unggah foto untuk setiap produk (JPG, PNG, WebP; maksimal 5 MB) dengan pratinjau foto dan gambar kategori sebagai pengganti.
- Stok masuk tercatat di riwayat; transaksi penjualan mengurangi stok secara atomik.
- Kasir dengan keranjang, validasi pembayaran, diskon, kembalian, dan cetak struk.
- Laporan penjualan harian, mingguan, dan bulanan dalam format PDF atau Excel.
- Password disimpan sebagai hash bcrypt; sesi disimpan di MySQL; endpoint perubahan data dilindungi token CSRF.

## Persyaratan

- Node.js 18 atau lebih baru dan npm.
- MySQL 8.0 atau lebih baru, berjalan secara lokal atau pada server yang dapat dijangkau aplikasi.
- MySQL Workbench direkomendasikan untuk menjalankan file skema.

## Menyiapkan database

1. Buat database dan tabel dengan membuka `database/schema.sql` di MySQL Workbench, lalu jalankan seluruh script. Script membuat database `syakila_shop` dan tabel yang diperlukan.
2. Pastikan pengguna MySQL yang akan dipakai aplikasi memiliki hak akses pada database itu.
3. Saat aplikasi mulai, kolom `products.image_path` dan `sales.cashier_name` akan disiapkan otomatis jika belum ada. Migrasi nama kasir juga mengisi nama pada transaksi lama dari akun yang tercatat. Pengguna MySQL perlu memiliki izin `ALTER` untuk migrasi. Alternatif migrasi foto produk dapat dijalankan melalui `database/add-product-images.sql`.

## Menjalankan di VS Code (Windows PowerShell)

1. Buka folder proyek di VS Code, lalu buka terminal PowerShell pada folder tersebut.
2. Salin konfigurasi lingkungan:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Buat secret sesi acak:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

   Masukkan hasilnya pada `SESSION_SECRET` di `.env`, lalu isi `DB_USER`, `DB_PASSWORD`, dan konfigurasi MySQL yang sesuai. Untuk `NODE_ENV=production`, sajikan aplikasi melalui HTTPS agar cookie sesi aman.

4. Tetapkan tiga kata sandi awal yang berbeda dan minimal 10 karakter pada `SEED_ADMIN_PASSWORD`, `SEED_OWNER_PASSWORD`, dan `SEED_CASHIER_PASSWORD`. Jangan menyimpan `.env` ke Git atau membagikan kata sandi.
5. Pasang paket:

   ```powershell
   npm install
   ```

   Jika tabel pengguna masih kosong, server membuat akun awal Admin, Owner, dan Kasir dari variabel `SEED_*_PASSWORD` saat pertama kali dijalankan. Anda juga dapat membuat ulang akun awal secara manual dengan `npm run seed`; perintah itu akan mengganti kata sandi akun awal sesuai `.env`.

6. Jalankan aplikasi:

   ```powershell
   npm run dev
   ```

   Buka `http://localhost:3000`. Untuk menjalankan tanpa watcher, gunakan `npm start`.

   ## Cara masuk ke website

   1. Pastikan MySQL sedang berjalan dan langkah pemasangan di atas sudah selesai.
   2. Jalankan `npm run dev` dari terminal VS Code dan buka `http://localhost:3000` di peramban.
   3. Masukkan salah satu nama pengguna awal berikut:
      - `admin` untuk mengelola produk, stok, penjualan, dan laporan.
      - `owner` untuk mengelola katalog, persediaan, kasir, dan laporan.
      - `kasir` untuk membuat transaksi dan mencetak struk.
   4. Masukkan kata sandi yang sebelumnya Anda tetapkan sendiri pada `SEED_ADMIN_PASSWORD`, `SEED_OWNER_PASSWORD`, atau `SEED_CASHIER_PASSWORD` di `.env`. Kata sandi ini **tidak memiliki nilai bawaan** dan tidak ditampilkan di halaman login.

   Jika lupa kata sandi, pemilik/pengelola dapat mengubah variabel `SEED_*_PASSWORD` di `.env`, lalu jalankan kembali `npm run seed` untuk mengganti kata sandi akun awal. Jangan bagikan kredensial melalui halaman publik.

   Jika data masuk salah, halaman menampilkan peringatan berbahasa Indonesia dan meminta Anda memeriksa nama pengguna serta kata sandi. Jika server atau MySQL tidak tersedia, peringatan login menyarankan untuk memastikan aplikasi dan MySQL sedang berjalan, kemudian mencoba kembali.

   Perintah seed dapat dijalankan lagi untuk mengganti kata sandi akun awal. Hapus kredensial seed dari environment setelah akun operasional disiapkan sesuai kebijakan toko.

### Jika login selalu gagal

- Buka alamat sesuai nilai `PORT` di `.env`. Jika `PORT=3000`, gunakan `http://localhost:3000`, bukan port uji seperti `3107`.
- Pastikan MySQL aktif dan `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, serta `DB_NAME` sesuai konfigurasi MySQL lokal. `DB_PASSWORD` adalah kata sandi MySQL, bukan kata sandi Admin/Owner/Kasir website.
- Jika terminal Node menampilkan `ER_ACCESS_DENIED_ERROR` atau `Access denied for user`, MySQL menolak akun atau kata sandi database. Perbarui `DB_PASSWORD` dengan kata sandi MySQL yang benar, atau siapkan pengguna MySQL dengan izin pada database `syakila_shop`, lalu mulai ulang server.
- Pastikan `database/schema.sql` sudah dijalankan dan akun website sudah dibuat menggunakan `npm run seed`. Masuk menggunakan username `admin`, `owner`, atau `kasir` serta kata sandi website dari variabel `SEED_*_PASSWORD`.
- Jangan membagikan isi `.env` atau kata sandi. Jika perlu bantuan, cukup bagikan jenis pesan error tanpa nilai rahasia.

## Hak akses

| Fitur | Admin | Owner | Kasir |
|---|---:|---:|---:|
| Dashboard ringkasan | Ya | Ya | Ya, transaksi akun sendiri |
| Lihat katalog dan peringatan stok | Ya | Ya | Ya |
| Tambah/edit produk dan variasi | Ya | Ya | Tidak |
| Hapus/nonaktifkan produk | Ya | Tidak | Tidak |
| Catat stok masuk dan lihat riwayat | Ya | Ya | Tidak |
| Transaksi kasir dan cetak struk | Ya | Ya | Ya |
| Laporan dan ekspor | Ya | Ya | Tidak |
| Manajemen akun kasir | Tidak | Ya | Tidak |

Penghapusan produk dan akun kasir bersifat nonaktifkan agar data transaksi lama tetap utuh. Akun kasir yang dinonaktifkan tidak dapat masuk lagi; sesi aktifnya akan dihentikan pada permintaan berikutnya.

## Mengunggah foto produk

Saat menambah atau mengubah produk, pilih foto pada bagian **Foto produk**. Pratinjau akan muncul sebelum disimpan. Foto pilihan disimpan sebagai berkas pada `public/uploads/products/`, sedangkan alamatnya disimpan di MySQL. Saat mengubah produk, foto sebelumnya tetap digunakan kecuali Anda memilih foto baru. Jika foto tidak dipilih, katalog memakai gambar kategori; kategori celana/jeans/rok memiliki ilustrasi bawaan.

## Uji alur fitur

1. Masuk sebagai Admin atau Owner dan tambahkan produk berisi SKU, ukuran, warna, harga, batas minimum, dan stok awal.
2. Periksa dashboard serta menu Stok barang; stok awal harus muncul sebagai pergerakan stok masuk.
3. Catat stok masuk, lalu verifikasi jumlah dan riwayat pergerakan.
4. Buka Kasir, pilih variasi, isi pembayaran, lalu proses transaksi. Stok berkurang dan struk dapat dicetak.
5. Masuk sebagai Kasir untuk memastikan transaksi tetap tersedia tetapi katalog, stok masuk, dan laporan tidak dapat dikelola.
6. Buka Laporan sebagai Admin/Owner, pilih periode, lalu uji unduhan PDF dan Excel.

## Struktur proyek

```text
database/
  schema.sql             Skema MySQL
  add-product-images.sql Migrasi kolom foto untuk database lama
  seed.js                Membuat akun awal dengan hash bcrypt
public/
  index.html             Kerangka halaman web
  styles.css             Gaya responsif navy-putih
  app.js                 Antarmuka dan integrasi API
  uploads/products/      Foto produk yang diunggah
src/
  app.js                 Middleware, sesi, keamanan, dan router
  server.js              Server HTTP
  db.js                  Pool koneksi MySQL
  middleware/auth.js     Autentikasi, peran, dan perlindungan CSRF
  routes/                Endpoint auth, produk, stok, penjualan, laporan, akun kasir
  utils/http.js          Helper validasi dan error HTTP
.env.example             Template konfigurasi
```

## Catatan operasional

- Session store menggunakan tabel `sessions` yang dibuat otomatis oleh `express-mysql-session`; tabel ini terpisah dari skema aplikasi.
- Transaksi penjualan mengunci variasi yang dibeli dan mengurangi stok di dalam transaksi MySQL, sehingga dua kasir tidak dapat menjual stok yang sama secara berlebihan.
- Semua query data menggunakan parameter terikat. Batas percobaan login, cookie `httpOnly`/`sameSite`, Helmet, serta token CSRF digunakan untuk memperkuat keamanan aplikasi.
- Tidak ada akun atau kata sandi default yang ditanam di kode. Simpan nilai rahasia hanya di `.env`.
