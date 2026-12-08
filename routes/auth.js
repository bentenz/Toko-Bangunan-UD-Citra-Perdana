const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { isGuest } = require('../middleware/auth');

// Halaman Login
router.get('/login', isGuest, (req, res) => {
  res.render('auth/login', {
    title: 'Masuk - Toko Bangunan Citra Perdana',
    flash: req.session.flash || null
  });
  delete req.session.flash;
});

// Proses Login
router.post('/login', isGuest, async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    req.session.flash = { type: 'error', message: 'Email dan password wajib diisi.' };
    return res.redirect('/login');
  }

  try {
    const [users] = await db.query(
      `SELECT u.id, u.nama, u.email, u.password, u.is_active, u.role_id,
              r.nama_role, r.slug AS role_slug
       FROM users u
       INNER JOIN roles r ON u.role_id = r.id
       WHERE u.email = ?
       LIMIT 1`,
      [email.trim()]
    );

    if (users.length === 0) {
      req.session.flash = { type: 'error', message: 'Email atau kata sandi salah.' };
      return res.redirect('/login');
    }

    const user = users[0];

    const isMatch = bcrypt.compareSync(password, user.password);
    if (!isMatch) {
      req.session.flash = { type: 'error', message: 'Email atau kata sandi salah.' };
      return res.redirect('/login');
    }

    if (!user.is_active) {
      req.session.flash = { type: 'error', message: 'Akun Anda sedang dinonaktifkan oleh Administrator.' };
      return res.redirect('/login');
    }

    // Ambil daftar permissions untuk role user
    const [perms] = await db.query(
      `SELECT p.slug
       FROM role_permissions rp
       INNER JOIN permissions p ON rp.permission_id = p.id
       WHERE rp.role_id = ?`,
      [user.role_id]
    );

    const permissionSlugs = perms.map(p => p.slug);

    req.session.user = {
      id: user.id,
      nama: user.nama,
      email: user.email,
      role_id: user.role_id,
      role_name: user.nama_role,
      role_slug: user.role_slug,
      permissions: permissionSlugs
    };

    req.session.flash = {
      type: 'success',
      message: `Selamat datang kembali, ${user.nama}! Anda login sebagai ${user.nama_role}.`
    };

    res.redirect('/dashboard');
  } catch (err) {
    console.error('Login error:', err);
    req.session.flash = { type: 'error', message: 'Terjadi kesalahan sistem saat login: ' + err.message };
    res.redirect('/login');
  }
});

// Logout
router.get('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

module.exports = router;
