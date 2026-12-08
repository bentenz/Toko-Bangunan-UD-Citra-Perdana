const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { isAuthenticated, hasPermission } = require('../middleware/auth');

router.get('/satuan', isAuthenticated, hasPermission('barang.view'), async (req, res) => {
  try {
    const [satuanList] = await db.query(
      `SELECT s.*, COUNT(b.id) AS total_barang
       FROM satuan s
       LEFT JOIN barang b ON s.id = b.satuan_id AND b.is_active = 1
       GROUP BY s.id
       ORDER BY s.nama_satuan ASC`
    );

    res.render('satuan/index', {
      title: 'Satuan Ukuran Material',
      activeMenu: 'satuan',
      satuanList
    });
  } catch (err) {
    console.error('Satuan Error:', err);
    res.status(500).send('Error loading satuan: ' + err.message);
  }
});

router.post('/satuan', isAuthenticated, hasPermission('barang.create'), async (req, res) => {
  const { nama_satuan, singkatan } = req.body;
  if (!nama_satuan || !singkatan) {
    req.session.flash = { type: 'error', message: 'Nama dan singkatan satuan wajib diisi!' };
    return res.redirect('/satuan');
  }

  try {
    await db.query('INSERT INTO satuan (nama_satuan, singkatan) VALUES (?, ?)', [nama_satuan.trim(), singkatan.trim()]);
    req.session.flash = { type: 'success', message: `Satuan "${nama_satuan}" berhasil ditambahkan!` };
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal menambahkan satuan: ' + err.message };
  }
  res.redirect('/satuan');
});

router.post('/satuan/:id/edit', isAuthenticated, hasPermission('barang.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  const { nama_satuan, singkatan } = req.body;

  try {
    await db.query('UPDATE satuan SET nama_satuan = ?, singkatan = ? WHERE id = ?', [nama_satuan.trim(), singkatan.trim(), id]);
    req.session.flash = { type: 'success', message: 'Satuan berhasil diperbarui!' };
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal mengupdate satuan: ' + err.message };
  }
  res.redirect('/satuan');
});

router.post('/satuan/:id/delete', isAuthenticated, hasPermission('barang.delete'), async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const [[{ count }]] = await db.query('SELECT COUNT(*) AS count FROM barang WHERE satuan_id = ?', [id]);
    if (count > 0) {
      req.session.flash = { type: 'warning', message: `Satuan tidak bisa dihapus karena masih digunakan oleh ${count} barang!` };
    } else {
      await db.query('DELETE FROM satuan WHERE id = ?', [id]);
      req.session.flash = { type: 'success', message: 'Satuan berhasil dihapus!' };
    }
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal menghapus satuan: ' + err.message };
  }
  res.redirect('/satuan');
});

module.exports = router;
