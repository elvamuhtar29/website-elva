const express = require('express');
const { pool } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler, httpError, positiveInteger } = require('../utils/http');
const {
  handleProductImageUpload,
  publicImagePath,
  removeProductImage,
  removeNewUpload
} = require('../middleware/product-image');

const router = express.Router();
const managers = [requireAuth, requireRole('admin', 'owner')];

function validateProduct(body) {
  if (!body || typeof body.name !== 'string' || !body.name.trim() ||
      body.name.trim().length > 160 || typeof body.category !== 'string' ||
      !body.category.trim() || body.category.trim().length > 100) {
    throw httpError(400, 'Nama produk dan kategori wajib diisi.');
  }
  if (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 1000)) {
    throw httpError(400, 'Deskripsi produk maksimal 1000 karakter.');
  }
}

function validateVariant(variant, creating) {
  if (!variant || typeof variant.sku !== 'string' || !variant.sku.trim() ||
      typeof variant.size !== 'string' || !variant.size.trim() ||
      typeof variant.color !== 'string' || !variant.color.trim() ||
      variant.sku.trim().length > 80 || variant.size.trim().length > 40 || variant.color.trim().length > 60) {
    throw httpError(400, 'SKU, ukuran, dan warna setiap variasi wajib diisi.');
  }
  const price = Number(variant.price);
  if (!Number.isSafeInteger(price) || price < 0 || price > 9999999999) {
    throw httpError(400, 'Harga variasi harus berupa bilangan bulat rupiah yang valid.');
  }
  const minStock = variant.minStock === undefined ? 5 : Number(variant.minStock);
  if (!Number.isSafeInteger(minStock) || minStock < 0) throw httpError(400, 'Batas stok minimum tidak valid.');
  if (creating) {
    const initialStock = variant.initialStock === undefined ? 0 : Number(variant.initialStock);
    if (!Number.isSafeInteger(initialStock) || initialStock < 0 || initialStock > 100000) {
      throw httpError(400, 'Stok awal harus berada di antara 0 dan 100.000.');
    }
  }
}

function parseVariants(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return null;
  try {
    const variants = JSON.parse(value);
    return Array.isArray(variants) ? variants : null;
  } catch {
    throw httpError(400, 'Data variasi produk tidak valid.');
  }
}

router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const [rows] = await pool.execute(
    `SELECT p.id AS product_id, p.name, p.category, p.description, p.image_path,
            v.id AS variant_id, v.sku, v.size, v.color, v.price, v.stock, v.min_stock
     FROM products p
     LEFT JOIN product_variants v ON v.product_id = p.id AND v.is_active = TRUE
     WHERE p.is_active = TRUE AND (? = '' OR p.name LIKE ? OR p.category LIKE ? OR v.sku LIKE ?)
     ORDER BY p.name, v.size, v.color`,
    [search, `%${search}%`, `%${search}%`, `%${search}%`]
  );
  const products = new Map();
  for (const row of rows) {
    if (!products.has(row.product_id)) {
      products.set(row.product_id, {
        id: row.product_id, name: row.name, category: row.category,
        description: row.description, imagePath: row.image_path, variants: []
      });
    }
    if (row.variant_id) {
      products.get(row.product_id).variants.push({
        id: row.variant_id, sku: row.sku, size: row.size, color: row.color,
        price: row.price, stock: row.stock, minStock: row.min_stock
      });
    }
  }
  res.json({ products: Array.from(products.values()) });
}));

router.post('/', ...managers, handleProductImageUpload, asyncHandler(async (req, res) => {
  let variants;
  try {
    validateProduct(req.body);
    variants = parseVariants(req.body.variants);
    if (!variants || variants.length === 0 || variants.length > 100) {
      throw httpError(400, 'Tambahkan minimal satu variasi produk.');
    }
    for (const variant of variants) validateVariant(variant, true);
  } catch (error) {
    await removeNewUpload(req);
    throw error;
  }

  let connection;
  let committed = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [productResult] = await connection.execute(
      'INSERT INTO products (name, category, description, image_path) VALUES (?, ?, ?, ?)',
      [req.body.name.trim(), req.body.category.trim(), req.body.description || null, publicImagePath(req.file)]
    );
    for (const variant of variants) {
      const initialStock = Number(variant.initialStock || 0);
      const [result] = await connection.execute(
        `INSERT INTO product_variants (product_id, sku, size, color, price, stock, min_stock)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [productResult.insertId, variant.sku.trim(), variant.size.trim(), variant.color.trim(),
          Number(variant.price), initialStock, Number(variant.minStock === undefined ? 5 : variant.minStock)]
      );
      if (initialStock > 0) {
        await connection.execute(
          `INSERT INTO stock_movements
           (variant_id, user_id, movement_type, quantity, stock_before, stock_after, note)
           VALUES (?, ?, 'IN', ?, 0, ?, 'Stok awal produk')`,
          [result.insertId, req.session.user.id, initialStock, initialStock]
        );
      }
    }
    await connection.commit();
    committed = true;
    res.status(201).json({ message: 'Produk berhasil ditambahkan.', id: productResult.insertId });
  } catch (error) {
    if (!committed) {
      try {
        if (connection) await connection.rollback();
      } finally {
        await removeNewUpload(req);
      }
    }
    if (error.code === 'ER_DUP_ENTRY') throw httpError(409, 'SKU sudah digunakan produk lain.');
    throw error;
  } finally {
    if (connection) connection.release();
  }
}));

router.put('/:id', ...managers, handleProductImageUpload, asyncHandler(async (req, res) => {
  let id;
  let variants;
  try {
    id = positiveInteger(req.params.id, 'ID produk');
    validateProduct(req.body);
    variants = parseVariants(req.body.variants);
    if (!variants || variants.length === 0 || variants.length > 100) {
      throw httpError(400, 'Produk harus memiliki minimal satu variasi.');
    }
    for (const variant of variants) validateVariant(variant, false);
  } catch (error) {
    await removeNewUpload(req);
    throw error;
  }

  let connection;
  let previousImagePath;
  let committed = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [products] = await connection.execute(
      'SELECT id, image_path FROM products WHERE id = ? AND is_active = TRUE FOR UPDATE',
      [id]
    );
    if (!products.length) throw httpError(404, 'Produk tidak ditemukan.');
    previousImagePath = products[0].image_path;
    if (req.file) {
      await connection.execute(
        'UPDATE products SET name = ?, category = ?, description = ?, image_path = ? WHERE id = ?',
        [req.body.name.trim(), req.body.category.trim(), req.body.description || null, publicImagePath(req.file), id]
      );
    } else {
      await connection.execute(
        'UPDATE products SET name = ?, category = ?, description = ? WHERE id = ?',
        [req.body.name.trim(), req.body.category.trim(), req.body.description || null, id]
      );
    }

    const [current] = await connection.execute(
      'SELECT id, stock FROM product_variants WHERE product_id = ? AND is_active = TRUE FOR UPDATE',
      [id]
    );
    const currentById = new Map(current.map((item) => [String(item.id), item]));
    const retainedIds = new Set();
    for (const variant of variants) {
      const values = [variant.sku.trim(), variant.size.trim(), variant.color.trim(),
        Number(variant.price), Number(variant.minStock === undefined ? 5 : variant.minStock)];
      if (variant.id) {
        const existing = currentById.get(String(variant.id));
        if (!existing) throw httpError(400, 'Variasi yang diperbarui bukan milik produk ini.');
        retainedIds.add(String(existing.id));
        await connection.execute(
          'UPDATE product_variants SET sku = ?, size = ?, color = ?, price = ?, min_stock = ? WHERE id = ?',
          [...values, existing.id]
        );
      } else {
        const [result] = await connection.execute(
          `INSERT INTO product_variants (product_id, sku, size, color, price, min_stock)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, ...values]
        );
        retainedIds.add(String(result.insertId));
      }
    }
    for (const existing of current) {
      if (!retainedIds.has(String(existing.id))) {
        if (existing.stock > 0) throw httpError(409, 'Variasi dengan stok tersisa tidak dapat dihapus. Kosongkan stok terlebih dahulu.');
        await connection.execute('UPDATE product_variants SET is_active = FALSE WHERE id = ?', [existing.id]);
      }
    }
    await connection.commit();
    committed = true;
  } catch (error) {
    if (!committed) {
      try {
        if (connection) await connection.rollback();
      } finally {
        await removeNewUpload(req);
      }
    }
    if (error.code === 'ER_DUP_ENTRY') throw httpError(409, 'SKU sudah digunakan produk lain.');
    throw error;
  } finally {
    if (connection) connection.release();
  }

  let message = 'Produk berhasil diperbarui.';
  if (req.file && previousImagePath) {
    try {
      await removeProductImage(previousImagePath);
    } catch (error) {
      console.error('Produk berhasil diperbarui, tetapi foto lama gagal dihapus:', error);
      message = 'Produk berhasil diperbarui, tetapi foto lama gagal dibersihkan. Hubungi pengelola.';
    }
  }
  res.json({ message });
}));

router.delete('/:id', requireAuth, requireRole('admin'), asyncHandler(async (req, res) => {
  const id = positiveInteger(req.params.id, 'ID produk');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [variants] = await connection.execute(
      'SELECT id, stock FROM product_variants WHERE product_id = ? AND is_active = TRUE FOR UPDATE',
      [id]
    );
    if (!variants.length) throw httpError(404, 'Produk tidak ditemukan.');
    if (variants.some((variant) => variant.stock > 0)) {
      throw httpError(409, 'Produk masih memiliki stok. Habiskan atau jual stok sebelum menghapus produk.');
    }
    await connection.execute('UPDATE products SET is_active = FALSE WHERE id = ?', [id]);
    await connection.execute('UPDATE product_variants SET is_active = FALSE WHERE product_id = ?', [id]);
    await connection.commit();
    res.json({ message: 'Produk berhasil dihapus.' });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

module.exports = router;
