const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { isAuthenticated, hasPermission } = require('../middleware/auth');

router.get('/kategori', isAuthenticated, hasPermission('kategori.view'), async (req, res) => {
  try {
    const [kategoriList] = await db.query(
      `SELECT k.*, COUNT(b.id) AS total_barang
       FROM kategori k
       LEFT JOIN barang b ON k.id = b.kategori_id AND b.is_active = 1
       GROUP BY k.id
       ORDER BY k.nama_kategori ASC`
    );

    res.render('kategori/index', {
      title: 'Kategori Material',
      activeMenu: 'kategori',
      kategoriList
    });
  } catch (err) {
    console.error('Kategori Error:', err);
    res.status(500).send('Error loading kategori: ' + err.message);
  }
});

router.post('/kategori', isAuthenticated, hasPermission('kategori.create'), async (req, res) => {
  const { nama_kategori, deskripsi } = req.body;
  if (!nama_kategori) {
    req.session.flash = { type: 'error', message: 'Nama kategori wajib diisi!' };
    return res.redirect('/kategori');
  }

  try {
    await db.query('INSERT INTO kategori (nama_kategori, deskripsi) VALUES (?, ?)', [nama_kategori.trim(), deskripsi || '']);
    req.session.flash = { type: 'success', message: `Kategori "${nama_kategori}" berhasil ditambahkan!` };
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal menambahkan kategori: ' + err.message };
  }
  res.redirect('/kategori');
});

router.post('/kategori/:id/edit', isAuthenticated, hasPermission('kategori.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  const { nama_kategori, deskripsi } = req.body;

  try {
    await db.query('UPDATE kategori SET nama_kategori = ?, deskripsi = ? WHERE id = ?', [nama_kategori.trim(), deskripsi || '', id]);
    req.session.flash = { type: 'success', message: 'Kategori berhasil diperbarui!' };
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal mengupdate kategori: ' + err.message };
  }
  res.redirect('/kategori');
});

router.post('/kategori/:id/delete', isAuthenticated, hasPermission('kategori.delete'), async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const [[{ count }]] = await db.query('SELECT COUNT(*) AS count FROM barang WHERE kategori_id = ?', [id]);
    if (count > 0) {
      req.session.flash = { type: 'warning', message: `Kategori tidak bisa dihapus karena masih digunakan oleh ${count} barang!` };
    } else {
      await db.query('DELETE FROM kategori WHERE id = ?', [id]);
      req.session.flash = { type: 'success', message: 'Kategori berhasil dihapus!' };
    }
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal menghapus kategori: ' + err.message };
  }
  res.redirect('/kategori');
});

module.exports = router;
