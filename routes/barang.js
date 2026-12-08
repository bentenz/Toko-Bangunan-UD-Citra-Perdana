const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { isAuthenticated, hasPermission } = require('../middleware/auth');

// Generator kode barang otomatis
async function generateKodeBarang() {
  const [[{ count }]] = await db.query("SELECT COUNT(*) AS count FROM barang WHERE kode_barang LIKE 'BRG-%'");
  const num = (count + 1).toString().padStart(3, '0');
  return `BRG-${num}`;
}

// Read - List Barang
router.get('/barang', isAuthenticated, hasPermission('barang.view'), async (req, res) => {
  const search   = (req.query.search || '').trim();
  const kategori = parseInt(req.query.kategori) || 0;
  const status   = (req.query.status || 'all').trim();

  let where = 'WHERE b.is_active = 1';
  const params = [];

  if (search) {
    where += ' AND (b.kode_barang LIKE ? OR b.nama_barang LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }

  if (kategori > 0) {
    where += ' AND b.kategori_id = ?';
    params.push(kategori);
  }

  if (status === 'menipis') {
    where += ' AND b.stok > 0 AND b.stok <= b.stok_minimum';
  } else if (status === 'habis') {
    where += ' AND b.stok <= 0';
  }

  try {
    const [barangList] = await db.query(
      `SELECT b.*, k.nama_kategori, s.nama_satuan, s.singkatan
       FROM barang b
       LEFT JOIN kategori k ON b.kategori_id = k.id
       LEFT JOIN satuan s ON b.satuan_id = s.id
       ${where}
       ORDER BY b.nama_barang ASC`,
      params
    );

    const [kategoriList] = await db.query('SELECT * FROM kategori ORDER BY nama_kategori ASC');
    const [satuanList]   = await db.query('SELECT * FROM satuan ORDER BY nama_satuan ASC');

    res.render('barang/index', {
      title: 'Katalog Material & Bahan Bangunan',
      activeMenu: 'barang',
      barangList,
      kategoriList,
      satuanList,
      filter: { search, kategori, status }
    });
  } catch (err) {
    console.error('Barang List Error:', err);
    res.status(500).send('Error retrieving barang: ' + err.message);
  }
});

// Create - Form Tambah
router.get('/barang/create', isAuthenticated, hasPermission('barang.create'), async (req, res) => {
  try {
    const [kategoriList] = await db.query('SELECT * FROM kategori ORDER BY nama_kategori ASC');
    const [satuanList]   = await db.query('SELECT * FROM satuan ORDER BY nama_satuan ASC');
    const autoKode       = await generateKodeBarang();

    res.render('barang/create', {
      title: 'Tambah Material Baru',
      activeMenu: 'barang',
      kategoriList,
      satuanList,
      autoKode
    });
  } catch (err) {
    console.error('Barang Create Form Error:', err);
    res.status(500).send('Error loading form: ' + err.message);
  }
});

// Create - Store POST
router.post('/barang', isAuthenticated, hasPermission('barang.create'), async (req, res) => {
  let { kode_barang, nama_barang, kategori_id, satuan_id, harga_beli, harga_jual, stok, stok_minimum, deskripsi } = req.body;

  if (!kode_barang) kode_barang = await generateKodeBarang();
  if (!nama_barang) {
    req.session.flash = { type: 'error', message: 'Nama material wajib diisi!' };
    return res.redirect('/barang/create');
  }

  try {
    const [[{ exists }]] = await db.query('SELECT COUNT(*) AS exists FROM barang WHERE kode_barang = ?', [kode_barang]);
    if (exists > 0) {
      req.session.flash = { type: 'error', message: `Kode barang ${kode_barang} sudah digunakan!` };
      return res.redirect('/barang/create');
    }

    await db.query(
      `INSERT INTO barang (kode_barang, nama_barang, kategori_id, satuan_id, harga_beli, harga_jual, stok, stok_minimum, deskripsi, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        kode_barang,
        nama_barang,
        kategori_id || null,
        satuan_id || null,
        Number(harga_beli) || 0,
        Number(harga_jual) || 0,
        parseInt(stok) || 0,
        parseInt(stok_minimum) || 5,
        deskripsi || ''
      ]
    );

    req.session.flash = { type: 'success', message: `Material "${nama_barang}" berhasil ditambahkan ke inventori!` };
    res.redirect('/barang');
  } catch (err) {
    console.error('Barang Store Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal menambahkan material: ' + err.message };
    res.redirect('/barang/create');
  }
});

// Update - Form Edit
router.get('/barang/:id/edit', isAuthenticated, hasPermission('barang.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const [rows] = await db.query('SELECT * FROM barang WHERE id = ?', [id]);
    if (rows.length === 0) {
      req.session.flash = { type: 'error', message: 'Material tidak ditemukan!' };
      return res.redirect('/barang');
    }

    const [kategoriList] = await db.query('SELECT * FROM kategori ORDER BY nama_kategori ASC');
    const [satuanList]   = await db.query('SELECT * FROM satuan ORDER BY nama_satuan ASC');

    res.render('barang/edit', {
      title: 'Edit Material: ' + rows[0].nama_barang,
      activeMenu: 'barang',
      barang: rows[0],
      kategoriList,
      satuanList
    });
  } catch (err) {
    console.error('Barang Edit Error:', err);
    res.status(500).send('Error loading edit form: ' + err.message);
  }
});

// Update - Store PUT/POST
router.post('/barang/:id/edit', isAuthenticated, hasPermission('barang.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  const { kode_barang, nama_barang, kategori_id, satuan_id, harga_beli, harga_jual, stok, stok_minimum, deskripsi } = req.body;

  try {
    const [[{ duplikat }]] = await db.query('SELECT COUNT(*) AS duplikat FROM barang WHERE kode_barang = ? AND id != ?', [kode_barang, id]);
    if (duplikat > 0) {
      req.session.flash = { type: 'error', message: `Kode barang ${kode_barang} sudah dipakai barang lain!` };
      return res.redirect(`/barang/${id}/edit`);
    }

    await db.query(
      `UPDATE barang 
       SET kode_barang = ?, nama_barang = ?, kategori_id = ?, satuan_id = ?,
           harga_beli = ?, harga_jual = ?, stok = ?, stok_minimum = ?, deskripsi = ?
       WHERE id = ?`,
      [
        kode_barang,
        nama_barang,
        kategori_id || null,
        satuan_id || null,
        Number(harga_beli) || 0,
        Number(harga_jual) || 0,
        parseInt(stok) || 0,
        parseInt(stok_minimum) || 5,
        deskripsi || '',
        id
      ]
    );

    req.session.flash = { type: 'success', message: `Data material "${nama_barang}" berhasil diperbarui!` };
    res.redirect('/barang');
  } catch (err) {
    console.error('Barang Update Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal memperbarui material: ' + err.message };
    res.redirect(`/barang/${id}/edit`);
  }
});

// Delete
router.post('/barang/:id/delete', isAuthenticated, hasPermission('barang.delete'), async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const [[{ jualCount }]] = await db.query('SELECT COUNT(*) AS jualCount FROM detail_jual WHERE barang_id = ?', [id]);
    const [[{ beliCount }]] = await db.query('SELECT COUNT(*) AS beliCount FROM detail_beli WHERE barang_id = ?', [id]);

    if (jualCount > 0 || beliCount > 0) {
      // Soft-delete to preserve history
      await db.query('UPDATE barang SET is_active = 0 WHERE id = ?', [id]);
      req.session.flash = { type: 'warning', message: 'Material memiliki riwayat transaksi penjualan/pembelian, sehingga diarsipkan (non-aktif).' };
    } else {
      await db.query('DELETE FROM barang WHERE id = ?', [id]);
      req.session.flash = { type: 'success', message: 'Material berhasil dihapus secara permanen!' };
    }
  } catch (err) {
    console.error('Barang Delete Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal menghapus material: ' + err.message };
  }
  res.redirect('/barang');
});

module.exports = router;
