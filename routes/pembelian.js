const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { isAuthenticated, hasPermission } = require('../middleware/auth');
const { getLocalDate } = require('../helpers/formatters');

async function generateNoFakturBeli() {
  const d = new Date();
  const ym = `${d.getFullYear()}${(d.getMonth() + 1).toString().padStart(2, '0')}`;
  const [[{ count }]] = await db.query(
    "SELECT COUNT(*) AS count FROM transaksi_beli WHERE no_faktur LIKE ?",
    [`BLI-${ym}-%`]
  );
  const num = (count + 1).toString().padStart(4, '0');
  return `BLI-${ym}-${num}`;
}

router.get('/pembelian', isAuthenticated, hasPermission('pembelian.view'), async (req, res) => {
  try {
    const [transaksiList] = await db.query(
      `SELECT tb.*, s.nama_supplier, u.nama AS nama_petugas,
              (SELECT COUNT(*) FROM detail_beli db WHERE db.transaksi_id = tb.id) AS total_item
       FROM transaksi_beli tb
       LEFT JOIN supplier s ON tb.supplier_id = s.id
       LEFT JOIN users u ON tb.user_id = u.id
       ORDER BY tb.id DESC`
    );

    const [[{ total_pengeluaran }]] = await db.query(
      'SELECT COALESCE(SUM(total), 0) AS total_pengeluaran FROM transaksi_beli'
    );

    res.render('pembelian/index', {
      title: 'Restock Pembelian Masuk',
      activeMenu: 'pembelian',
      transaksiList,
      totalPengeluaran: total_pengeluaran
    });
  } catch (err) {
    console.error('Pembelian List Error:', err);
    res.status(500).send('Error loading pembelian: ' + err.message);
  }
});

router.get('/pembelian/create', isAuthenticated, hasPermission('pembelian.create'), async (req, res) => {
  try {
    const [suppliers] = await db.query('SELECT * FROM supplier WHERE is_active = 1 ORDER BY nama_supplier ASC');
    const [barangList] = await db.query(
      `SELECT b.id, b.kode_barang, b.nama_barang, b.harga_beli, b.stok, s.singkatan
       FROM barang b
       LEFT JOIN satuan s ON b.satuan_id = s.id
       WHERE b.is_active = 1
       ORDER BY b.nama_barang ASC`
    );
    const noFaktur = await generateNoFakturBeli();
    const preselectedBarangId = parseInt(req.query.barang_id) || 0;

    res.render('pembelian/create', {
      title: 'Input Barang Masuk / Restock',
      activeMenu: 'pembelian',
      suppliers,
      barangList,
      noFaktur,
      preselectedBarangId
    });
  } catch (err) {
    console.error('Pembelian Form Error:', err);
    res.status(500).send('Error loading form: ' + err.message);
  }
});

router.post('/pembelian', isAuthenticated, hasPermission('pembelian.create'), async (req, res) => {
  let { no_faktur, tanggal, supplier_id, keterangan, barang_id, qty, harga_satuan } = req.body;

  if (!no_faktur) no_faktur = await generateNoFakturBeli();
  if (!tanggal) tanggal = getLocalDate();

  // Pastikan array
  const barangIds = Array.isArray(barang_id) ? barang_id : [barang_id];
  const qtys      = Array.isArray(qty) ? qty : [qty];
  const hargas    = Array.isArray(harga_satuan) ? harga_satuan : [harga_satuan];

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    let totalBeli = 0;
    const items = [];

    for (let i = 0; i < barangIds.length; i++) {
      const bId = parseInt(barangIds[i]);
      const q   = parseInt(qtys[i]);
      const h   = Number(hargas[i]) || 0;

      if (!bId || q <= 0) continue;

      const [rows] = await connection.query('SELECT nama_barang FROM barang WHERE id = ?', [bId]);
      if (rows.length === 0) continue;

      const subtotal = h * q;
      totalBeli += subtotal;

      items.push({
        barang_id: bId,
        nama_barang: rows[0].nama_barang,
        qty: q,
        harga_satuan: h,
        subtotal
      });
    }

    if (items.length === 0) {
      throw new Error('Minimal satu barang valid harus dimasukkan.');
    }

    const userId = req.session.user ? req.session.user.id : null;

    const [tbResult] = await connection.query(
      `INSERT INTO transaksi_beli (no_faktur, tanggal, supplier_id, user_id, total, keterangan)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [no_faktur, tanggal, supplier_id || null, userId, totalBeli, keterangan || '']
    );

    const transaksiId = tbResult.insertId;

    for (const it of items) {
      await connection.query(
        `INSERT INTO detail_beli (transaksi_id, barang_id, nama_barang, qty, harga_satuan, subtotal)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [transaksiId, it.barang_id, it.nama_barang, it.qty, it.harga_satuan, it.subtotal]
      );

      // Tambah stok fisik dan update harga modal beli
      await connection.query(
        'UPDATE barang SET stok = stok + ?, harga_beli = ? WHERE id = ?',
        [it.qty, it.harga_satuan, it.barang_id]
      );
    }

    await connection.commit();
    req.session.flash = { type: 'success', message: `Pembelian stok ${no_faktur} berhasil dicatat dan stok fisik bertambah!` };
    res.redirect(`/pembelian/${transaksiId}/detail`);
  } catch (err) {
    await connection.rollback();
    console.error('Pembelian Store Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal mencatat pembelian: ' + err.message };
    res.redirect('/pembelian/create');
  } finally {
    connection.release();
  }
});

router.get('/pembelian/:id/detail', isAuthenticated, hasPermission('pembelian.view'), async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const [transaksiRows] = await db.query(
      `SELECT tb.*, s.nama_supplier, s.telepon, s.alamat, u.nama AS nama_petugas
       FROM transaksi_beli tb
       LEFT JOIN supplier s ON tb.supplier_id = s.id
       LEFT JOIN users u ON tb.user_id = u.id
       WHERE tb.id = ?`,
      [id]
    );

    if (transaksiRows.length === 0) {
      req.session.flash = { type: 'error', message: 'Data pembelian tidak ditemukan!' };
      return res.redirect('/pembelian');
    }

    const [details] = await db.query(
      `SELECT db.*, b.kode_barang, s.singkatan
       FROM detail_beli db
       LEFT JOIN barang b ON db.barang_id = b.id
       LEFT JOIN satuan s ON b.satuan_id = s.id
       WHERE db.transaksi_id = ?`,
      [id]
    );

    res.render('pembelian/detail', {
      title: 'Bukti Restock ' + transaksiRows[0].no_faktur,
      activeMenu: 'pembelian',
      transaksi: transaksiRows[0],
      details
    });
  } catch (err) {
    console.error('Detail Pembelian Error:', err);
    res.status(500).send('Error loading detail: ' + err.message);
  }
});

router.post('/pembelian/:id/delete', isAuthenticated, hasPermission('pembelian.delete'), async (req, res) => {
  const id = parseInt(req.params.id);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [details] = await connection.query('SELECT barang_id, qty FROM detail_beli WHERE transaksi_id = ?', [id]);
    for (const d of details) {
      if (d.barang_id) {
        await connection.query('UPDATE barang SET stok = GREATEST(0, stok - ?) WHERE id = ?', [d.qty, d.barang_id]);
      }
    }

    await connection.query('DELETE FROM detail_beli WHERE transaksi_id = ?', [id]);
    await connection.query('DELETE FROM transaksi_beli WHERE id = ?', [id]);

    await connection.commit();
    req.session.flash = { type: 'success', message: 'Transaksi pembelian berhasil dibatalkan dan stok dikurangi kembali.' };
  } catch (err) {
    await connection.rollback();
    console.error('Delete Pembelian Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal membatalkan pembelian: ' + err.message };
  } finally {
    connection.release();
  }
  res.redirect('/pembelian');
});

module.exports = router;
