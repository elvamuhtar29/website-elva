const express = require('express');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const { pool } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler, httpError } = require('../utils/http');

const router = express.Router();

router.get('/dashboard', requireAuth, asyncHandler(async (req, res) => {
  const manager = ['admin', 'owner'].includes(req.session.user.role);
  const dateCondition = manager ? '' : ' AND user_id = ?';
  const dateArgs = manager ? [] : [req.session.user.id];
  const [[productRow]] = await pool.execute(
    `SELECT COUNT(DISTINCT p.id) AS products, COALESCE(SUM(v.stock), 0) AS stock
     FROM products p LEFT JOIN product_variants v ON v.product_id = p.id AND v.is_active = TRUE
     WHERE p.is_active = TRUE`
  );
  const [[lowRow]] = await pool.execute(
    `SELECT COUNT(*) AS lowStock FROM product_variants v JOIN products p ON p.id = v.product_id
     WHERE v.is_active = TRUE AND p.is_active = TRUE AND v.stock <= v.min_stock`
  );
  const [[today]] = await pool.execute(
    `SELECT COUNT(*) AS transactions, COALESCE(SUM(total), 0) AS revenue FROM sales
     WHERE DATE(created_at) = CURRENT_DATE()${dateCondition}`,
    dateArgs
  );
  const [recent] = await pool.execute(
    `SELECT s.id, s.invoice_number, s.total, s.created_at, s.cashier_name
     FROM sales s
     ${manager ? '' : 'WHERE s.user_id = ?'}
     ORDER BY s.created_at DESC LIMIT 5`,
    manager ? [] : [req.session.user.id]
  );
  res.json({
    stats: {
      products: productRow.products, stock: productRow.stock, lowStock: lowRow.lowStock,
      transactions: today.transactions, revenue: today.revenue
    },
    recent
  });
}));

function periodRange(period, dateValue) {
  if (!['daily', 'weekly', 'monthly'].includes(period)) throw httpError(400, 'Periode laporan tidak valid.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateValue || '') ? new Date(`${dateValue}T00:00:00.000Z`) : new Date();
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== (dateValue || date.toISOString().slice(0, 10))) {
    throw httpError(400, 'Tanggal laporan tidak valid.');
  }
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (period === 'weekly') {
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  } else if (period === 'monthly') {
    start.setUTCDate(1);
  }
  const end = new Date(start);
  if (period === 'daily') end.setUTCDate(end.getUTCDate() + 1);
  if (period === 'weekly') end.setUTCDate(end.getUTCDate() + 7);
  if (period === 'monthly') end.setUTCMonth(end.getUTCMonth() + 1);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

async function getSales(period, dateValue) {
  const { start, end } = periodRange(period, dateValue);
  const dateArgs = [`${start} 00:00:00`, `${end} 00:00:00`];
  const [[sales], [products], [productSummary]] = await Promise.all([
    pool.execute(
      `SELECT s.invoice_number, s.created_at, s.cashier_name,
              s.subtotal, s.discount, s.total, s.payment, s.change_amount,
              COUNT(si.id) AS item_count
       FROM sales s
       LEFT JOIN sale_items si ON si.sale_id = s.id
       WHERE s.created_at >= ? AND s.created_at < ?
       GROUP BY s.id ORDER BY s.created_at DESC`,
      dateArgs
    ),
    pool.execute(
      `SELECT si.product_name, SUM(si.quantity) AS units_sold,
              SUM(si.line_total) AS revenue, COUNT(DISTINCT si.sale_id) AS transactions
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.created_at >= ? AND s.created_at < ?
       GROUP BY si.product_name
       ORDER BY units_sold DESC, revenue DESC, si.product_name ASC
       LIMIT 10`,
      dateArgs
    ),
    pool.execute(
      `SELECT COALESCE(SUM(si.quantity), 0) AS units_sold,
              COUNT(DISTINCT si.product_name) AS products_sold
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.created_at >= ? AND s.created_at < ?`,
      dateArgs
    )
  ]);
  return { period, start, end, sales, products, productSummary: productSummary[0] };
}

router.get('/sales', requireAuth, requireRole('admin', 'owner'), asyncHandler(async (req, res) => {
  res.json(await getSales(String(req.query.period || 'daily'), String(req.query.date || '')));
}));

router.get('/export', requireAuth, requireRole('admin', 'owner'), asyncHandler(async (req, res) => {
  const format = String(req.query.format || '').toLowerCase();
  const report = await getSales(String(req.query.period || 'daily'), String(req.query.date || ''));
  if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Penjualan');
    sheet.columns = [
      { header: 'Invoice', key: 'invoice_number', width: 28 },
      { header: 'Tanggal', key: 'created_at', width: 24 },
      { header: 'Kasir', key: 'cashier_name', width: 22 },
      { header: 'Jumlah item', key: 'item_count', width: 14 },
      { header: 'Subtotal', key: 'subtotal', width: 16 },
      { header: 'Diskon', key: 'discount', width: 16 },
      { header: 'Total', key: 'total', width: 16 },
      { header: 'Pembayaran', key: 'payment', width: 16 },
      { header: 'Kembalian', key: 'change_amount', width: 16 }
    ];
    sheet.addRows(report.sales);
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF172554' } };
    const productSheet = workbook.addWorksheet('Produk Terlaris');
    productSheet.columns = [
      { header: 'Peringkat', key: 'rank', width: 12 },
      { header: 'Nama produk', key: 'product_name', width: 32 },
      { header: 'Unit terjual', key: 'units_sold', width: 16 },
      { header: 'Nilai barang (sebelum diskon)', key: 'revenue', width: 30 },
      { header: 'Jumlah transaksi', key: 'transactions', width: 20 }
    ];
    productSheet.addRows(report.products.map((product, index) => ({ ...product, rank: index + 1 })));
    productSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    productSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF172554' } };
    const buffer = await workbook.xlsx.writeBuffer();
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.attachment(`laporan-${report.period}-${report.start}.xlsx`).send(Buffer.from(buffer));
    return;
  }
  if (format === 'pdf') {
    res.type('application/pdf');
    res.attachment(`laporan-${report.period}-${report.start}.pdf`);
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    doc.pipe(res);
    doc.fontSize(20).fillColor('#172554').text('Syakila Shop', { continued: true });
    doc.fontSize(12).fillColor('#334155').text('  Laporan Penjualan');
    doc.moveDown(0.5).fontSize(10).text(`Periode: ${report.start} sampai ${report.end}`);
    doc.moveDown().fontSize(9).fillColor('#0f172a');
    doc.text('Invoice                 Tanggal             Kasir             Item       Total', { continued: false });
    doc.moveDown(0.4);
    for (const sale of report.sales) {
      if (doc.y > 740) doc.addPage();
      doc.text(
        `${sale.invoice_number}  ${new Date(sale.created_at).toLocaleDateString('id-ID')}  ${sale.cashier_name}  ${sale.item_count}  Rp ${Number(sale.total).toLocaleString('id-ID')}`,
        { width: 515 }
      );
    }
    const total = report.sales.reduce((sum, sale) => sum + Number(sale.total), 0);
    doc.moveDown().font('Helvetica-Bold').text(`Jumlah transaksi: ${report.sales.length}`);
    doc.text(`Total pendapatan: Rp ${total.toLocaleString('id-ID')}`);
    doc.moveDown().fontSize(13).text('Produk Terlaris');
    doc.moveDown(0.4).font('Helvetica').fontSize(9);
    if (report.products.length) {
      report.products.forEach((product, index) => {
        if (doc.y > 740) doc.addPage();
        doc.text(
          `${index + 1}. ${product.product_name}  -  ${product.units_sold} unit  -  nilai barang sebelum diskon Rp ${Number(product.revenue).toLocaleString('id-ID')}  -  ${product.transactions} transaksi`,
          { width: 515 }
        );
      });
    } else {
      doc.text('Belum ada produk terjual pada periode ini.');
    }
    doc.end();
    return;
  }
  throw httpError(400, 'Format ekspor harus pdf atau xlsx.');
}));

module.exports = router;
