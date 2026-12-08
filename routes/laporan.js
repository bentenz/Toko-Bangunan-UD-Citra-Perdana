const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { isAuthenticated, hasPermission } = require('../middleware/auth');
const { getLocalDate } = require('../helpers/formatters');

router.get('/laporan/penjualan', isAuthenticated, hasPermission('laporan.view'), async (req, res) => {
  const d = new Date();
  const firstDay = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-01`;
  const today = getLocalDate(d);

  const dateFrom = req.query.date_from || firstDay;
  const dateTo   = req.query.date_to || today;
  const isExport = req.query.export === 'csv';

  try {
    const [laporan] = await db.query(
      `SELECT tj.*, u.nama AS nama_kasir,
              (SELECT COUNT(*) FROM detail_jual dj WHERE dj.transaksi_id = tj.id) AS total_item
       FROM transaksi_jual tj
       LEFT JOIN users u ON tj.user_id = u.id
       WHERE tj.tanggal BETWEEN ? AND ?
       ORDER BY tj.tanggal DESC, tj.id DESC`,
      [dateFrom, dateTo]
    );

    if (isExport) {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=Laporan_Penjualan_${dateFrom}_sd_${dateTo}.csv`);
      let csv = 'No,No Faktur,Tanggal,Nama Pembeli,Kasir,Total Item,Total Transaksi\n';
      laporan.forEach((r, idx) => {
        csv += `${idx + 1},"${r.no_faktur}","${r.tanggal}","${r.nama_pembeli}","${r.nama_kasir || '-'}",${r.total_item},${r.total}\n`;
      });
      return res.send(csv);
    }

    const [[{ total_omset }]] = await db.query(
      'SELECT COALESCE(SUM(total), 0) AS total_omset FROM transaksi_jual WHERE tanggal BETWEEN ? AND ?',
      [dateFrom, dateTo]
    );

    res.render('laporan/penjualan', {
      title: 'Laporan Rekap Penjualan',
      activeMenu: 'laporan_penjualan',
      laporan,
      totalOmset: total_omset,
      dateFrom,
      dateTo
    });
  } catch (err) {
    console.error('Laporan Penjualan Error:', err);
    res.status(500).send('Error: ' + err.message);
  }
});

router.get('/laporan/pembelian', isAuthenticated, hasPermission('laporan.view'), async (req, res) => {
  const d = new Date();
  const firstDay = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-01`;
  const today = getLocalDate(d);

  const dateFrom = req.query.date_from || firstDay;
  const dateTo   = req.query.date_to || today;
  const isExport = req.query.export === 'csv';

  try {
    const [laporan] = await db.query(
      `SELECT tb.*, s.nama_supplier, u.nama AS nama_petugas,
              (SELECT COUNT(*) FROM detail_beli db WHERE db.transaksi_id = tb.id) AS total_item
       FROM transaksi_beli tb
       LEFT JOIN supplier s ON tb.supplier_id = s.id
       LEFT JOIN users u ON tb.user_id = u.id
       WHERE tb.tanggal BETWEEN ? AND ?
       ORDER BY tb.tanggal DESC, tb.id DESC`,
      [dateFrom, dateTo]
    );

    if (isExport) {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=Laporan_Pembelian_${dateFrom}_sd_${dateTo}.csv`);
      let csv = 'No,No Faktur,Tanggal,Supplier,Petugas,Total Item,Total Pembelian\n';
      laporan.forEach((r, idx) => {
        csv += `${idx + 1},"${r.no_faktur}","${r.tanggal}","${r.nama_supplier || '-'}",${r.nama_petugas || '-'},${r.total_item},${r.total}\n`;
      });
      return res.send(csv);
    }

    const [[{ total_pembelian }]] = await db.query(
      'SELECT COALESCE(SUM(total), 0) AS total_pembelian FROM transaksi_beli WHERE tanggal BETWEEN ? AND ?',
      [dateFrom, dateTo]
    );

    res.render('laporan/pembelian', {
      title: 'Laporan Rekap Pembelian Stok',
      activeMenu: 'laporan_pembelian',
      laporan,
      totalPembelian: total_pembelian,
      dateFrom,
      dateTo
    });
  } catch (err) {
    console.error('Laporan Pembelian Error:', err);
    res.status(500).send('Error: ' + err.message);
  }
});

router.get('/laporan/stok', isAuthenticated, hasPermission('laporan.view'), async (req, res) => {
  const filter = req.query.filter || 'all';
  const isExport = req.query.export === 'csv';

  let where = 'WHERE b.is_active = 1';
  if (filter === 'menipis') {
    where += ' AND b.stok > 0 AND b.stok <= b.stok_minimum';
  } else if (filter === 'habis') {
    where += ' AND b.stok <= 0';
  }

  try {
    const [barangList] = await db.query(
      `SELECT b.*, k.nama_kategori, s.nama_satuan, s.singkatan
       FROM barang b
       LEFT JOIN kategori k ON b.kategori_id = k.id
       LEFT JOIN satuan s ON b.satuan_id = s.id
       ${where}
       ORDER BY b.stok ASC`
    );

    if (isExport) {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=Laporan_Stok_Material_${Date.now()}.csv`);
      let csv = 'No,Kode Barang,Nama Barang,Kategori,Satuan,Harga Beli,Harga Jual,Stok Fisik,Batas Minimum,Status\n';
      barangList.forEach((r, idx) => {
        const status = r.stok <= 0 ? 'Habis' : (r.stok <= r.stok_minimum ? 'Menipis' : 'Aman');
        csv += `${idx + 1},"${r.kode_barang}","${r.nama_barang}","${r.nama_kategori || '-'}","${r.singkatan || '-'}","${r.harga_beli}","${r.harga_jual}",${r.stok},${r.stok_minimum},"${status}"\n`;
      });
      return res.send(csv);
    }

    const [[{ total_aman }]]    = await db.query('SELECT COUNT(*) AS total_aman FROM barang WHERE is_active = 1 AND stok > stok_minimum');
    const [[{ total_menipis }]] = await db.query('SELECT COUNT(*) AS total_menipis FROM barang WHERE is_active = 1 AND stok > 0 AND stok <= stok_minimum');
    const [[{ total_habis }]]   = await db.query('SELECT COUNT(*) AS total_habis FROM barang WHERE is_active = 1 AND stok <= 0');

    res.render('laporan/stok', {
      title: 'Laporan Audit & Status Stok Material',
      activeMenu: 'laporan_stok',
      barangList,
      filter,
      stats: {
        totalAman: total_aman,
        totalMenipis: total_menipis,
        totalHabis: total_habis
      }
    });
  } catch (err) {
    console.error('Laporan Stok Error:', err);
    res.status(500).send('Error: ' + err.message);
  }
});

module.exports = router;
