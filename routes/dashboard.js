const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { isAuthenticated } = require('../middleware/auth');

router.get('/dashboard', isAuthenticated, async (req, res) => {
  try {
    // 1. KPI Stats
    const [[{ total_barang }]] = await db.query('SELECT COUNT(*) AS total_barang FROM barang WHERE is_active = 1');
    const [[{ total_stok }]]   = await db.query('SELECT COALESCE(SUM(stok), 0) AS total_stok FROM barang WHERE is_active = 1');
    const [[{ omset_hari_ini }]] = await db.query(
      'SELECT COALESCE(SUM(total), 0) AS omset_hari_ini FROM transaksi_jual WHERE DATE(tanggal) = CURDATE()'
    );
    const [[{ pembelian_bulan_ini }]] = await db.query(
      'SELECT COALESCE(SUM(total), 0) AS pembelian_bulan_ini FROM transaksi_beli WHERE MONTH(tanggal) = MONTH(CURDATE()) AND YEAR(tanggal) = YEAR(CURDATE())'
    );

    // 2. Low Stock Items (stok <= stok_minimum)
    const [stokMenipis] = await db.query(
      `SELECT b.id, b.kode_barang, b.nama_barang, b.stok, b.stok_minimum,
              k.nama_kategori, s.singkatan
       FROM barang b
       LEFT JOIN kategori k ON b.kategori_id = k.id
       LEFT JOIN satuan s ON b.satuan_id = s.id
       WHERE b.is_active = 1 AND b.stok <= b.stok_minimum
       ORDER BY b.stok ASC
       LIMIT 6`
    );

    // 3. Recent Sales Transactions
    const [penjualanTerbaru] = await db.query(
      `SELECT tj.id, tj.no_faktur, tj.tanggal, tj.nama_pembeli, tj.total,
              u.nama AS nama_kasir
       FROM transaksi_jual tj
       LEFT JOIN users u ON tj.user_id = u.id
       ORDER BY tj.id DESC
       LIMIT 5`
    );

    // 4. Data Penjualan 7 Hari Terakhir untuk Chart
    const [chartData] = await db.query(
      `SELECT DATE(tanggal) AS tgl, COALESCE(SUM(total), 0) AS total
       FROM transaksi_jual
       WHERE tanggal >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
       GROUP BY DATE(tanggal)
       ORDER BY DATE(tanggal) ASC`
    );

    res.render('dashboard/index', {
      title: 'Dashboard Ringkasan',
      activeMenu: 'dashboard',
      stats: {
        totalBarang: total_barang,
        totalStok: total_stok,
        omsetHariIni: omset_hari_ini,
        pembelianBulanIni: pembelian_bulan_ini
      },
      stokMenipis,
      penjualanTerbaru,
      chartData: JSON.stringify(chartData)
    });
  } catch (err) {
    console.error('Dashboard Error:', err);
    res.status(500).send('Error loading dashboard: ' + err.message);
  }
});

module.exports = router;
