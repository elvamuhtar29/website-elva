require('dotenv').config();
const { app, pool } = require('./app');
const { seedInitialUsers } = require('../database/seed');

const port = Number(process.env.PORT || 3000);
let server;

async function prepareDatabase() {
  await pool.query('SELECT 1');
  const [tables] = await pool.execute(
    `SELECT table_name AS table_name FROM information_schema.tables
     WHERE table_schema = DATABASE()
       AND table_name IN ('users', 'products', 'product_variants', 'sales', 'sale_items', 'stock_movements')`
  );
  const found = new Set(tables.map((table) => table.table_name));
  const required = ['users', 'products', 'product_variants', 'sales', 'sale_items', 'stock_movements'];
  const missing = required.filter((table) => !found.has(table));
  if (missing.length) {
    throw new Error(`Tabel database belum tersedia (${missing.join(', ')}). Jalankan database/schema.sql pada database ${process.env.DB_NAME || 'syakila_shop'}.`);
  }

  const [imageColumns] = await pool.execute(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'products' AND column_name = 'image_path'`
  );
  if (!imageColumns.length) {
    await pool.query('ALTER TABLE products ADD COLUMN image_path VARCHAR(255) NULL AFTER description');
    console.log('Kolom foto produk berhasil disiapkan.');
  }

  const [cashierNameColumns] = await pool.execute(
    `SELECT column_name, is_nullable FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'sales' AND column_name = 'cashier_name'`
  );
  if (!cashierNameColumns.length) {
    await pool.query('ALTER TABLE sales ADD COLUMN cashier_name VARCHAR(120) NULL AFTER user_id');
  }
  if (!cashierNameColumns.length || cashierNameColumns[0].is_nullable === 'YES') {
    await pool.query(
      `UPDATE sales s JOIN users u ON u.id = s.user_id
       SET s.cashier_name = u.name
       WHERE s.cashier_name IS NULL OR s.cashier_name = ''`
    );
    await pool.query('ALTER TABLE sales MODIFY cashier_name VARCHAR(120) NOT NULL');
  }

  const [[{ accountCount }]] = await pool.query('SELECT COUNT(*) AS accountCount FROM users');
  if (accountCount === 0) {
    await seedInitialUsers();
    console.log('Akun awal admin, owner, dan kasir berhasil disiapkan dari konfigurasi .env.');
  }
}

async function shutdown() {
  if (server) server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  else {
    await pool.end();
    process.exit(0);
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

prepareDatabase()
  .then(() => {
    server = app.listen(port, () => {
      console.log(`Syakila Shop berjalan di http://localhost:${port}`);
    });
  })
  .catch(async (error) => {
    if (error.code === 'ER_ACCESS_DENIED_ERROR') {
      console.error('Syakila Shop belum dijalankan: MySQL menolak DB_USER/DB_PASSWORD di .env. Isi kredensial MySQL yang benar; nilai ini berbeda dari kata sandi login website.');
    } else if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      console.error('Syakila Shop belum dijalankan: MySQL tidak dapat dijangkau. Pastikan layanan MySQL aktif dan DB_HOST/DB_PORT di .env benar.');
    } else {
      console.error(`Syakila Shop belum dijalankan: ${error.message}`);
    }
    await pool.end();
    process.exitCode = 1;
  });
