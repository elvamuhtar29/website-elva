const express = require('express');
const crypto = require('node:crypto');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler, httpError, positiveInteger } = require('../utils/http');

const router = express.Router();

router.post('/', requireAuth, asyncHandler(async (req, res) => {
  const { items, discount = 0, payment } = req.body || {};
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
    throw httpError(400, 'Keranjang belanja kosong atau terlalu banyak item.');
  }
  const quantities = new Map();
  for (const item of items) {
    const id = positiveInteger(item.variantId, 'Variasi produk');
    const quantity = positiveInteger(item.quantity, 'Jumlah produk');
    quantities.set(id, (quantities.get(id) || 0) + quantity);
  }
  if ([...quantities.values()].some((quantity) => quantity > 10000)) throw httpError(400, 'Jumlah produk terlalu besar.');
  const discountAmount = Number(discount);
  const paymentAmount = Number(payment);
  if (!Number.isFinite(discountAmount) || discountAmount < 0 ||
      !Number.isFinite(paymentAmount) || paymentAmount < 0) {
    throw httpError(400, 'Diskon atau pembayaran tidak valid.');
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const ids = [...quantities.keys()].sort((a, b) => a - b);
    const placeholders = ids.map(() => '?').join(',');
    const [variants] = await connection.execute(
      `SELECT v.id, v.sku, v.size, v.color, v.price, v.stock, p.name AS product_name
       FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.id IN (${placeholders}) AND v.is_active = TRUE AND p.is_active = TRUE
       ORDER BY v.id FOR UPDATE`,
      ids
    );
    if (variants.length !== ids.length) throw httpError(400, 'Ada produk yang sudah tidak tersedia.');
    let subtotal = 0;
    const saleItems = variants.map((variant) => {
      const quantity = quantities.get(variant.id);
      if (variant.stock < quantity) throw httpError(409, `Stok ${variant.product_name} (${variant.size}/${variant.color}) tidak mencukupi.`);
      const lineTotal = Math.round(variant.price * quantity * 100) / 100;
      subtotal += lineTotal;
      return { ...variant, quantity, lineTotal };
    });
    subtotal = Math.round(subtotal * 100) / 100;
    if (discountAmount > subtotal) throw httpError(400, 'Diskon tidak boleh melebihi subtotal.');
    const total = Math.round((subtotal - discountAmount) * 100) / 100;
    if (paymentAmount < total) throw httpError(400, 'Pembayaran kurang dari total transaksi.');

    const invoice = `SS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const change = Math.round((paymentAmount - total) * 100) / 100;
    const [result] = await connection.execute(
      `INSERT INTO sales (invoice_number, user_id, cashier_name, subtotal, discount, total, payment, change_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [invoice, req.session.user.id, req.session.user.name, subtotal, discountAmount, total, paymentAmount, change]
    );

    for (const item of saleItems) {
      const after = item.stock - item.quantity;
      await connection.execute('UPDATE product_variants SET stock = ? WHERE id = ?', [after, item.id]);
      await connection.execute(
        `INSERT INTO sale_items
         (sale_id, variant_id, product_name, sku, size, color, quantity, unit_price, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [result.insertId, item.id, item.product_name, item.sku, item.size, item.color, item.quantity, item.price, item.lineTotal]
      );
      await connection.execute(
        `INSERT INTO stock_movements
         (variant_id, user_id, movement_type, quantity, stock_before, stock_after, note, sale_id)
         VALUES (?, ?, 'SALE', ?, ?, ?, ?, ?)`,
        [item.id, req.session.user.id, item.quantity, item.stock, after, `Penjualan ${invoice}`, result.insertId]
      );
    }
    await connection.commit();
    res.status(201).json({
      sale: {
        id: result.insertId, invoiceNumber: invoice, cashier: req.session.user.name,
        items: saleItems.map((item) => ({
          productName: item.product_name, sku: item.sku, size: item.size, color: item.color,
          quantity: item.quantity, unitPrice: item.price, lineTotal: item.lineTotal
        })),
        subtotal, discount: discountAmount, total, payment: paymentAmount, change,
        createdAt: new Date().toISOString()
      }
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

router.get('/recent', requireAuth, asyncHandler(async (req, res) => {
  const isManager = ['admin', 'owner'].includes(req.session.user.role);
  const [rows] = await pool.execute(
    `SELECT s.id, s.invoice_number, s.subtotal, s.discount, s.total, s.payment, s.change_amount,
            s.created_at, s.cashier_name
     FROM sales s
     ${isManager ? '' : 'WHERE s.user_id = ?'}
     ORDER BY s.created_at DESC LIMIT 20`,
    isManager ? [] : [req.session.user.id]
  );
  res.json({ sales: rows });
}));

router.get('/:id', requireAuth, asyncHandler(async (req, res) => {
  const id = positiveInteger(req.params.id, 'ID transaksi');
  const isManager = ['admin', 'owner'].includes(req.session.user.role);
  const [sales] = await pool.execute(
    `SELECT s.* FROM sales s
     WHERE s.id = ? ${isManager ? '' : 'AND s.user_id = ?'}`,
    isManager ? [id] : [id, req.session.user.id]
  );
  if (!sales.length) throw httpError(404, 'Transaksi tidak ditemukan.');
  const [items] = await pool.execute(
    'SELECT product_name AS productName, sku, size, color, quantity, unit_price AS unitPrice, line_total AS lineTotal FROM sale_items WHERE sale_id = ?',
    [id]
  );
  res.json({ sale: { ...sales[0], items } });
}));

module.exports = router;
