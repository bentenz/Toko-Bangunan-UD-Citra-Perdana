const express = require('express');
const session = require('express-session');
const path = require('path');
require('dotenv').config();

const { formatRupiah, formatTanggal, formatTanggalInput } = require('./helpers/formatters');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware Body Parser
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Session
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'uas_pemrograman_web_2026',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 } // 1 day
  })
);

// Static files
app.use(express.static(path.join(__dirname, 'public')));

// View Engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Global View Helpers
app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;

  res.locals.appName = process.env.APP_NAME || 'TB Citra Perdana';
  res.locals.formatRupiah = formatRupiah;
  res.locals.formatTanggal = formatTanggal;
  res.locals.formatTanggalInput = formatTanggalInput;

  res.locals.hasPermission = (slug) => {
    if (!req.session.user) return false;
    if (req.session.user.role_slug === 'admin') return true;
    return (req.session.user.permissions || []).includes(slug);
  };

  next();
});

// Root Route
app.get('/', (req, res) => {
  if (req.session.user) {
    res.redirect('/dashboard');
  } else {
    res.redirect('/login');
  }
});

// Register Routes
app.use(require('./routes/auth'));
app.use(require('./routes/dashboard'));
app.use(require('./routes/barang'));
app.use(require('./routes/kategori'));
app.use(require('./routes/satuan'));
app.use(require('./routes/supplier'));
app.use(require('./routes/penjualan'));
app.use(require('./routes/pembelian'));
app.use(require('./routes/user'));
app.use(require('./routes/laporan'));

// 404 Not Found Page
app.use((req, res) => {
  res.status(404).render('404', {
    title: '404 - Halaman Tidak Ditemukan',
    activeMenu: ''
  });
});

app.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`🏗️  Sistem Informasi Toko Bahan Bangunan (TB Citra Perdana)`);
  console.log(`📡 Server berjalan di: http://localhost:${PORT}`);
  console.log(`======================================================\n`);
});
