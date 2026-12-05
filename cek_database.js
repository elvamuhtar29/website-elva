
require('dotenv').config();
const { pool } = require('./src/db');

async function cekDatabase() {
  try {
    const [db] = await pool.query(
      'SELECT DATABASE() AS database_aktif'
    );

    console.log('Database aktif:', db[0].database_aktif);

    const [rows] = await pool.query(
      "SELECT username, role, is_active FROM users WHERE username IN ('admin', 'owner', 'kasir')"
    );

    console.table(rows);
  } catch (error) {
    console.error('ERROR:', error.message);
  } finally {
    await pool.end();
  }
}

cekDatabase();
