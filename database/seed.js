require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');

async function seedInitialUsers() {
  const accounts = [
    { name: 'Administrator', username: 'admin', role: 'admin', password: process.env.SEED_ADMIN_PASSWORD },
    { name: 'Pemilik Toko', username: 'owner', role: 'owner', password: process.env.SEED_OWNER_PASSWORD },
    { name: 'Kasir Toko', username: 'kasir', role: 'cashier', password: process.env.SEED_CASHIER_PASSWORD }
  ];

  if (accounts.some((account) => !account.password || account.password.length < 10)) {
    throw new Error('Isi SEED_ADMIN_PASSWORD, SEED_OWNER_PASSWORD, dan SEED_CASHIER_PASSWORD (minimal 10 karakter) di .env.');
  }

  for (const account of accounts) {
    const passwordHash = await bcrypt.hash(account.password, 12);
    await pool.execute(
      `INSERT INTO users (name, username, role, password_hash)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), role = VALUES(role), password_hash = VALUES(password_hash), is_active = TRUE`,
      [account.name, account.username, account.role, passwordHash]
    );
  }
}

async function seed() {
  await seedInitialUsers();
  console.log('Akun admin, owner, dan kasir berhasil disiapkan.');
}

module.exports = { seedInitialUsers };

if (require.main === module) {
  seed()
    .catch((error) => {
      console.error('Gagal menyiapkan akun:', error);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
