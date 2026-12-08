const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { isAuthenticated, hasPermission } = require('../middleware/auth');

async function generateKodeSupplier() {
  const [[{ count }]] = await db.query("SELECT COUNT(*) AS count FROM supplier WHERE kode_supplier LIKE 'SUP-%'");
  const num = (count + 1).toString().padStart(3, '0');
  return `SUP-${num}`;
}

router.get('/supplier', isAuthenticated, hasPermission('supplier.view'), async (req, res) => {
  try {
    const [suppliers] = await db.query(
      `SELECT s.*, COUNT(tb.id) AS total_transaksi
       FROM supplier s
       LEFT JOIN transaksi_beli tb ON s.id = tb.supplier_id
       WHERE s.is_active = 1
       GROUP BY s.id
       ORDER BY s.nama_supplier ASC`
    );
    const autoKode = await generateKodeSupplier();

    res.render('supplier/index', {
      title: 'Mitra Distributor & Supplier',
      activeMenu: 'supplier',
      suppliers,
      autoKode
    });
  } catch (err) {
    console.error('Supplier Error:', err);
    res.status(500).send('Error loading supplier: ' + err.message);
  }
});

router.post('/supplier', isAuthenticated, hasPermission('supplier.create'), async (req, res) => {
  let { kode_supplier, nama_supplier, alamat, telepon, email } = req.body;
  if (!kode_supplier) kode_supplier = await generateKodeSupplier();

  if (!nama_supplier) {
    req.session.flash = { type: 'error', message: 'Nama supplier wajib diisi!' };
    return res.redirect('/supplier');
  }

  try {
    await db.query(
      'INSERT INTO supplier (kode_supplier, nama_supplier, alamat, telepon, email, is_active) VALUES (?, ?, ?, ?, ?, 1)',
      [kode_supplier, nama_supplier, alamat || '', telepon || '', email || '']
    );
    req.session.flash = { type: 'success', message: `Supplier "${nama_supplier}" berhasil ditambahkan!` };
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal menambahkan supplier: ' + err.message };
  }
  res.redirect('/supplier');
});

router.post('/supplier/:id/edit', isAuthenticated, hasPermission('supplier.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  const { kode_supplier, nama_supplier, alamat, telepon, email } = req.body;

  try {
    await db.query(
      'UPDATE supplier SET kode_supplier = ?, nama_supplier = ?, alamat = ?, telepon = ?, email = ? WHERE id = ?',
      [kode_supplier, nama_supplier, alamat || '', telepon || '', email || '', id]
    );
    req.session.flash = { type: 'success', message: 'Data supplier berhasil diperbarui!' };
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal memperbarui supplier: ' + err.message };
  }
  res.redirect('/supplier');
});

router.post('/supplier/:id/delete', isAuthenticated, hasPermission('supplier.delete'), async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const [[{ count }]] = await db.query('SELECT COUNT(*) AS count FROM transaksi_beli WHERE supplier_id = ?', [id]);
    if (count > 0) {
      await db.query('UPDATE supplier SET is_active = 0 WHERE id = ?', [id]);
      req.session.flash = { type: 'warning', message: 'Supplier memiliki riwayat pembelian, sehingga dinonaktifkan.' };
    } else {
      await db.query('DELETE FROM supplier WHERE id = ?', [id]);
      req.session.flash = { type: 'success', message: 'Supplier berhasil dihapus!' };
    }
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal menghapus supplier: ' + err.message };
  }
  res.redirect('/supplier');
});

module.exports = router;
