const express = require('express');
const router = express.Router();
const midtransClient = require('midtrans-client');
const db = require('../config/db');
const { isAuthenticated, hasPermission } = require('../middleware/auth');
const { getLocalDate } = require('../helpers/formatters');

function getMidtransConfig() {
  const serverKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  const clientKey = (process.env.MIDTRANS_CLIENT_KEY || '').trim();
  const isProduction = process.env.MIDTRANS_IS_PRODUCTION === 'true';
  const enabled = Boolean(
    serverKey &&
    clientKey &&
    !serverKey.includes('ISI_SERVER_KEY') &&
    !clientKey.includes('ISI_CLIENT_KEY')
  );
  return { serverKey, clientKey, isProduction, enabled };
}

function createSnapClient() {
  const cfg = getMidtransConfig();
  if (!cfg.enabled) return null;
  return new midtransClient.Snap({
    isProduction: cfg.isProduction,
    serverKey: cfg.serverKey,
    clientKey: cfg.clientKey
  });
}

async function generateNoFakturJual() {
  const d = new Date();
  const ym = `${d.getFullYear()}${(d.getMonth() + 1).toString().padStart(2, '0')}`;
  const [[{ count }]] = await db.query(
    "SELECT COUNT(*) AS count FROM transaksi_jual WHERE no_faktur LIKE ?",
    [`TRJ-${ym}-%`]
  );
  const num = (count + 1).toString().padStart(4, '0');
  return `TRJ-${ym}-${num}`;
}

// Riwayat Penjualan
router.get('/penjualan', isAuthenticated, hasPermission('penjualan.view'), async (req, res) => {
  const search   = (req.query.search || '').trim();
  const dateFrom = (req.query.date_from || '').trim();
  const dateTo   = (req.query.date_to || '').trim();

  let where = 'WHERE 1=1';
  const params = [];

  if (search) {
    where += ' AND (tj.no_faktur LIKE ? OR tj.nama_pembeli LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }
  if (dateFrom) {
    where += ' AND tj.tanggal >= ?';
    params.push(dateFrom);
  }
  if (dateTo) {
    where += ' AND tj.tanggal <= ?';
    params.push(dateTo);
  }

  try {
    const [transaksiList] = await db.query(
      `SELECT tj.*, u.nama AS nama_kasir,
              (SELECT COUNT(*) FROM detail_jual dj WHERE dj.transaksi_id = tj.id) AS total_item
       FROM transaksi_jual tj
       LEFT JOIN users u ON tj.user_id = u.id
       ${where}
       ORDER BY tj.id DESC`,
      params
    );

    const [[{ total_omset }]] = await db.query(
      `SELECT COALESCE(SUM(total), 0) AS total_omset FROM transaksi_jual tj ${where}`,
      params
    );

    res.render('penjualan/index', {
      title: 'Riwayat Transaksi Penjualan Kasir',
      activeMenu: 'penjualan',
      transaksiList,
      totalOmset: total_omset,
      filter: { search, dateFrom, dateTo }
    });
  } catch (err) {
    console.error('Penjualan List Error:', err);
    res.status(500).send('Error loading penjualan: ' + err.message);
  }
});

// Modern POS Cashier Interface
router.get('/penjualan/pos', isAuthenticated, hasPermission('penjualan.create'), async (req, res) => {
  try {
    const [barangList] = await db.query(
      `SELECT b.id, b.kode_barang, b.nama_barang, b.harga_jual, b.stok, b.stok_minimum,
              k.nama_kategori, s.singkatan
       FROM barang b
       LEFT JOIN kategori k ON b.kategori_id = k.id
       LEFT JOIN satuan s ON b.satuan_id = s.id
       WHERE b.is_active = 1
       ORDER BY b.nama_barang ASC`
    );

    const [kategoriList] = await db.query('SELECT * FROM kategori ORDER BY nama_kategori ASC');
    const noFaktur = await generateNoFakturJual();
    const midtransCfg = getMidtransConfig();

    res.render('penjualan/pos', {
      title: 'Point of Sale (Kasir)',
      activeMenu: 'pos',
      barangList,
      kategoriList,
      noFaktur,
      midtransEnabled: midtransCfg.enabled,
      midtransClientKey: midtransCfg.clientKey,
      midtransIsProduction: midtransCfg.isProduction
    });
  } catch (err) {
    console.error('POS Error:', err);
    res.status(500).send('Error loading POS: ' + err.message);
  }
});

// Midtrans Snap: Generate Token
router.post('/penjualan/midtrans/token', isAuthenticated, hasPermission('penjualan.create'), async (req, res) => {
  const snap = createSnapClient();
  if (!snap) {
    return res.status(400).json({
      success: false,
      message: 'Midtrans belum dikonfigurasi. Isi MIDTRANS_SERVER_KEY dan MIDTRANS_CLIENT_KEY di file .env lalu restart server.'
    });
  }

  let { no_faktur, nama_pembeli, items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, message: 'Keranjang belanja masih kosong!' });
  }

  try {
    let totalBelanja = 0;
    const itemDetails = [];

    for (const item of items) {
      const barangId = parseInt(item.barang_id);
      const qty = parseInt(item.qty);
      if (!barangId || qty <= 0) continue;

      const [rows] = await db.query('SELECT id, kode_barang, nama_barang, harga_jual, stok FROM barang WHERE id = ?', [barangId]);
      if (rows.length === 0) {
        return res.status(404).json({ success: false, message: `Material ID ${barangId} tidak ditemukan.` });
      }
      const brg = rows[0];
      if (brg.stok < qty) {
        return res.status(400).json({ success: false, message: `Stok "${brg.nama_barang}" tidak mencukupi (sisa: ${brg.stok}).` });
      }

      const price = Math.round(Number(brg.harga_jual));
      totalBelanja += price * qty;
      itemDetails.push({
        id: brg.kode_barang || String(brg.id),
        price,
        quantity: qty,
        name: (brg.nama_barang || 'Material').slice(0, 50)
      });
    }

    if (totalBelanja <= 0) {
      return res.status(400).json({ success: false, message: 'Total transaksi tidak valid.' });
    }

    const baseFaktur = no_faktur || (await generateNoFakturJual());
    const orderId = `${baseFaktur}-${Date.now().toString().slice(-4)}`;

    const parameter = {
      transaction_details: {
        order_id: orderId,
        gross_amount: totalBelanja
      },
      item_details: itemDetails,
      customer_details: {
        first_name: (nama_pembeli || 'Pelanggan Umum').slice(0, 50)
      }
    };

    const transaction = await snap.createTransaction(parameter);
    return res.json({
      success: true,
      token: transaction.token,
      orderId,
      noFaktur: baseFaktur,
      total: totalBelanja
    });
  } catch (err) {
    console.error('Midtrans Token Error:', err);
    return res.status(500).json({ success: false, message: 'Gagal membuat transaksi Midtrans: ' + err.message });
  }
});

// Midtrans Snap: Konfirmasi & Simpan Transaksi setelah Pembayaran Berhasil
router.post('/penjualan/midtrans/confirm', isAuthenticated, hasPermission('penjualan.create'), async (req, res) => {
  const snap = createSnapClient();
  if (!snap) {
    return res.status(400).json({ success: false, message: 'Midtrans belum dikonfigurasi.' });
  }

  let { order_id, no_faktur, nama_pembeli, items } = req.body;
  if (!order_id || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, message: 'Data konfirmasi transaksi tidak lengkap.' });
  }

  const connection = await db.getConnection();
  try {
    // Verifikasi status ke server Midtrans
    const statusRes = await snap.transaction.status(order_id);
    const txStatus = statusRes.transaction_status;
    const isPaid = txStatus === 'settlement' || (txStatus === 'capture' && statusRes.fraud_status !== 'deny');

    if (!isPaid) {
      return res.status(400).json({
        success: false,
        message: `Pembayaran Midtrans belum selesai (status: ${txStatus}).`
      });
    }

    await connection.beginTransaction();

    let totalBelanja = 0;
    const validatedItems = [];

    for (const item of items) {
      const barangId = parseInt(item.barang_id);
      const qty = parseInt(item.qty);
      if (!barangId || qty <= 0) continue;

      const [rows] = await connection.query('SELECT * FROM barang WHERE id = ? FOR UPDATE', [barangId]);
      if (rows.length === 0) throw new Error(`Material ID ${barangId} tidak ditemukan.`);
      const brg = rows[0];
      if (brg.stok < qty) {
        throw new Error(`Stok untuk "${brg.nama_barang}" tidak mencukupi (sisa: ${brg.stok}).`);
      }

      const hargaSatuan = Number(brg.harga_jual);
      const subtotal = hargaSatuan * qty;
      totalBelanja += subtotal;

      validatedItems.push({
        barang_id: barangId,
        nama_barang: brg.nama_barang,
        qty,
        harga_satuan: hargaSatuan,
        subtotal
      });
    }

    const tanggal = getLocalDate();
    const finalFaktur = no_faktur || (await generateNoFakturJual());
    const userId = req.session.user ? req.session.user.id : null;
    const payType = (statusRes.payment_type || 'online').toUpperCase();
    const ketFinal = `Metode: Midtrans (${payType}) | Ref: ${order_id}`;

    const [transaksiResult] = await connection.query(
      `INSERT INTO transaksi_jual (no_faktur, tanggal, nama_pembeli, user_id, total, bayar, kembalian, keterangan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [finalFaktur, tanggal, nama_pembeli || 'Pelanggan Umum', userId, totalBelanja, totalBelanja, 0, ketFinal]
    );

    const transaksiId = transaksiResult.insertId;

    for (const it of validatedItems) {
      await connection.query(
        `INSERT INTO detail_jual (transaksi_id, barang_id, nama_barang, qty, harga_satuan, subtotal)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [transaksiId, it.barang_id, it.nama_barang, it.qty, it.harga_satuan, it.subtotal]
      );
      await connection.query('UPDATE barang SET stok = stok - ? WHERE id = ?', [it.qty, it.barang_id]);
    }

    await connection.commit();
    req.session.flash = { type: 'success', message: `Pembayaran Midtrans (${payType}) untuk faktur ${finalFaktur} berhasil!` };
    return res.json({ success: true, transaksiId, redirectUrl: `/penjualan/${transaksiId}/receipt` });
  } catch (err) {
    await connection.rollback();
    console.error('Midtrans Confirm Error:', err);
    return res.status(500).json({ success: false, message: 'Gagal menyimpan transaksi Midtrans: ' + err.message });
  } finally {
    connection.release();
  }
});

// Proses Checkout Transaksi (POST)
router.post('/penjualan', isAuthenticated, hasPermission('penjualan.create'), async (req, res) => {
  let { no_faktur, tanggal, nama_pembeli, bayar, keterangan, metode_pembayaran, referensi_pembayaran, items } = req.body;

  // Handle both form submission and JSON fetch
  if (typeof items === 'string') {
    try {
      items = JSON.parse(items);
    } catch {
      items = [];
    }
  }

  if (!Array.isArray(items) || items.length === 0) {
    req.session.flash = { type: 'error', message: 'Keranjang belanja masih kosong! Pilih minimal satu material.' };
    return res.redirect('/penjualan/pos');
  }

  if (!no_faktur) no_faktur = await generateNoFakturJual();
  if (!tanggal) tanggal = getLocalDate();
  if (!nama_pembeli) nama_pembeli = 'Pelanggan Umum';

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    let totalBelanja = 0;
    const validatedItems = [];

    for (const item of items) {
      const barangId = parseInt(item.barang_id);
      const qty      = parseInt(item.qty);

      if (!barangId || qty <= 0) continue;

      const [rows] = await connection.query('SELECT * FROM barang WHERE id = ? FOR UPDATE', [barangId]);
      if (rows.length === 0) throw new Error(`Material dengan ID ${barangId} tidak ditemukan.`);

      const brg = rows[0];
      if (brg.stok < qty) {
        throw new Error(`Stok untuk "${brg.nama_barang}" tidak mencukupi (sisa: ${brg.stok}).`);
      }

      const hargaSatuan = Number(brg.harga_jual);
      const subtotal    = hargaSatuan * qty;
      totalBelanja += subtotal;

      validatedItems.push({
        barang_id: barangId,
        nama_barang: brg.nama_barang,
        qty,
        harga_satuan: hargaSatuan,
        subtotal
      });
    }

    const bayarNominal = Number(bayar) || 0;
    if (bayarNominal < totalBelanja) {
      throw new Error(`Jumlah pembayaran (${bayarNominal}) kurang dari total tagihan (${totalBelanja}).`);
    }

    const kembalian = bayarNominal - totalBelanja;
    const userId    = req.session.user ? req.session.user.id : null;
    const metode    = (metode_pembayaran || 'Tunai').trim();
    const ref       = (referensi_pembayaran || '').trim();
    const ketFinal  = keterangan && keterangan.trim()
      ? keterangan.trim()
      : (ref ? `Metode: ${metode} (Ref: ${ref})` : `Metode: ${metode}`);

    // Insert master transaksi_jual
    const [transaksiResult] = await connection.query(
      `INSERT INTO transaksi_jual (no_faktur, tanggal, nama_pembeli, user_id, total, bayar, kembalian, keterangan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [no_faktur, tanggal, nama_pembeli, userId, totalBelanja, bayarNominal, kembalian, ketFinal]
    );

    const transaksiId = transaksiResult.insertId;

    // Insert detail & potong stok
    for (const it of validatedItems) {
      await connection.query(
        `INSERT INTO detail_jual (transaksi_id, barang_id, nama_barang, qty, harga_satuan, subtotal)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [transaksiId, it.barang_id, it.nama_barang, it.qty, it.harga_satuan, it.subtotal]
      );

      await connection.query('UPDATE barang SET stok = stok - ? WHERE id = ?', [it.qty, it.barang_id]);
    }

    await connection.commit();

    // Check if JSON request (AJAX)
    if (req.xhr || req.headers.accept?.includes('json')) {
      return res.json({ success: true, transaksiId, noFaktur: no_faktur });
    }

    req.session.flash = { type: 'success', message: `Transaksi ${no_faktur} berhasil diproses!` };
    res.redirect(`/penjualan/${transaksiId}/receipt`);
  } catch (err) {
    await connection.rollback();
    console.error('Checkout error:', err);
    if (req.xhr || req.headers.accept?.includes('json')) {
      return res.status(400).json({ success: false, message: err.message });
    }
    req.session.flash = { type: 'error', message: 'Gagal memproses transaksi: ' + err.message };
    res.redirect('/penjualan/pos');
  } finally {
    connection.release();
  }
});

// Struk Nota Penjualan
router.get('/penjualan/:id/receipt', isAuthenticated, hasPermission('penjualan.view'), async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const [transaksiRows] = await db.query(
      `SELECT tj.*, u.nama AS nama_kasir
       FROM transaksi_jual tj
       LEFT JOIN users u ON tj.user_id = u.id
       WHERE tj.id = ?`,
      [id]
    );

    if (transaksiRows.length === 0) {
      req.session.flash = { type: 'error', message: 'Transaksi tidak ditemukan!' };
      return res.redirect('/penjualan');
    }

    const [details] = await db.query(
      `SELECT dj.*, b.kode_barang, s.singkatan
       FROM detail_jual dj
       LEFT JOIN barang b ON dj.barang_id = b.id
       LEFT JOIN satuan s ON b.satuan_id = s.id
       WHERE dj.transaksi_id = ?`,
      [id]
    );

    res.render('penjualan/receipt', {
      title: 'Nota Struk ' + transaksiRows[0].no_faktur,
      activeMenu: 'penjualan',
      transaksi: transaksiRows[0],
      details
    });
  } catch (err) {
    console.error('Receipt Error:', err);
    res.status(500).send('Error loading receipt: ' + err.message);
  }
});

// Batalkan Transaksi (Kembalikan stok)
router.post('/penjualan/:id/delete', isAuthenticated, hasPermission('penjualan.delete'), async (req, res) => {
  const id = parseInt(req.params.id);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [details] = await connection.query('SELECT barang_id, qty FROM detail_jual WHERE transaksi_id = ?', [id]);
    for (const d of details) {
      if (d.barang_id) {
        await connection.query('UPDATE barang SET stok = stok + ? WHERE id = ?', [d.qty, d.barang_id]);
      }
    }

    await connection.query('DELETE FROM detail_jual WHERE transaksi_id = ?', [id]);
    await connection.query('DELETE FROM transaksi_jual WHERE id = ?', [id]);

    await connection.commit();
    req.session.flash = { type: 'success', message: 'Transaksi berhasil dibatalkan dan stok telah dikembalikan!' };
  } catch (err) {
    await connection.rollback();
    console.error('Batal Penjualan Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal membatalkan transaksi: ' + err.message };
  } finally {
    connection.release();
  }
  res.redirect('/penjualan');
});

module.exports = router;
