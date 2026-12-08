const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { isAuthenticated, hasPermission } = require('../middleware/auth');

router.get('/user', isAuthenticated, hasPermission('user.view'), async (req, res) => {
  try {
    const [users] = await db.query(
      `SELECT u.*, r.nama_role, r.slug AS role_slug
       FROM users u
       INNER JOIN roles r ON u.role_id = r.id
       ORDER BY u.id ASC`
    );

    const [roles] = await db.query('SELECT * FROM roles ORDER BY id ASC');
    const [permissions] = await db.query('SELECT * FROM permissions ORDER BY id ASC');
    const [rolePerms] = await db.query('SELECT role_id, permission_id FROM role_permissions');

    const rolePermMap = {};
    roles.forEach(r => { rolePermMap[r.id] = new Set(); });
    rolePerms.forEach(rp => {
      if (rolePermMap[rp.role_id]) rolePermMap[rp.role_id].add(rp.permission_id);
    });

    res.render('user/index', {
      title: 'Manajemen Pengguna & Hak Akses (RBAC)',
      activeMenu: 'user',
      users,
      roles,
      permissions,
      rolePermMap
    });
  } catch (err) {
    console.error('User List Error:', err);
    res.status(500).send('Error loading users: ' + err.message);
  }
});

router.get('/user/create', isAuthenticated, hasPermission('user.create'), async (req, res) => {
  try {
    const [roles] = await db.query('SELECT * FROM roles ORDER BY id ASC');
    res.render('user/create', {
      title: 'Tambah Pengguna Baru',
      activeMenu: 'user',
      roles
    });
  } catch (err) {
    res.status(500).send('Error loading form: ' + err.message);
  }
});

router.post('/user', isAuthenticated, hasPermission('user.create'), async (req, res) => {
  const { nama, email, password, role_id } = req.body;

  if (!nama || !email || !password || !role_id) {
    req.session.flash = { type: 'error', message: 'Semua kolom wajib diisi!' };
    return res.redirect('/user/create');
  }

  try {
    const [[{ exists }]] = await db.query('SELECT COUNT(*) AS exists FROM users WHERE email = ?', [email.trim()]);
    if (exists > 0) {
      req.session.flash = { type: 'error', message: `Email ${email} sudah terdaftar!` };
      return res.redirect('/user/create');
    }

    const salt = bcrypt.genSaltSync(10);
    const hash = bcrypt.hashSync(password, salt);

    await db.query(
      'INSERT INTO users (nama, email, password, role_id, is_active) VALUES (?, ?, ?, ?, 1)',
      [nama.trim(), email.trim(), hash, parseInt(role_id)]
    );

    req.session.flash = { type: 'success', message: `Pengguna "${nama}" berhasil ditambahkan!` };
    res.redirect('/user');
  } catch (err) {
    console.error('User Store Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal menambahkan pengguna: ' + err.message };
    res.redirect('/user/create');
  }
});

router.post('/user/rbac', isAuthenticated, hasPermission('user.edit'), async (req, res) => {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [roles] = await conn.query('SELECT id, slug FROM roles');

    for (const role of roles) {
      if (role.slug === 'admin') continue; // Admin always retains full access
      await conn.query('DELETE FROM role_permissions WHERE role_id = ?', [role.id]);
      const rawPerms = req.body[`perms_${role.id}`];
      const permIds = Array.isArray(rawPerms) ? rawPerms : (rawPerms ? [rawPerms] : []);
      if (permIds.length > 0) {
        const values = permIds.map(pid => [role.id, parseInt(pid)]);
        await conn.query('INSERT INTO role_permissions (role_id, permission_id) VALUES ?', [values]);
      }
    }

    await conn.commit();
    req.session.flash = { type: 'success', message: 'Konfigurasi Hak Akses (RBAC) berhasil disimpan!' };
  } catch (err) {
    await conn.rollback();
    console.error('RBAC Update Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal menyimpan konfigurasi RBAC: ' + err.message };
  } finally {
    conn.release();
  }
  res.redirect('/user');
});

router.get('/user/:id/edit', isAuthenticated, hasPermission('user.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const [rows] = await db.query('SELECT * FROM users WHERE id = ?', [id]);
    if (rows.length === 0) {
      req.session.flash = { type: 'error', message: 'Pengguna tidak ditemukan!' };
      return res.redirect('/user');
    }

    const [roles] = await db.query('SELECT * FROM roles ORDER BY id ASC');
    res.render('user/edit', {
      title: 'Edit Pengguna: ' + rows[0].nama,
      activeMenu: 'user',
      userData: rows[0],
      roles
    });
  } catch (err) {
    res.status(500).send('Error loading edit form: ' + err.message);
  }
});

router.post('/user/:id/edit', isAuthenticated, hasPermission('user.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  const { nama, email, password, role_id } = req.body;

  try {
    const [[{ exists }]] = await db.query('SELECT COUNT(*) AS exists FROM users WHERE email = ? AND id != ?', [email.trim(), id]);
    if (exists > 0) {
      req.session.flash = { type: 'error', message: `Email ${email} sudah dipakai akun lain!` };
      return res.redirect(`/user/${id}/edit`);
    }

    if (password && password.trim()) {
      const salt = bcrypt.genSaltSync(10);
      const hash = bcrypt.hashSync(password.trim(), salt);
      await db.query(
        'UPDATE users SET nama = ?, email = ?, password = ?, role_id = ? WHERE id = ?',
        [nama.trim(), email.trim(), hash, parseInt(role_id), id]
      );
    } else {
      await db.query(
        'UPDATE users SET nama = ?, email = ?, role_id = ? WHERE id = ?',
        [nama.trim(), email.trim(), parseInt(role_id), id]
      );
    }

    req.session.flash = { type: 'success', message: `Data pengguna "${nama}" berhasil diperbarui!` };
    res.redirect('/user');
  } catch (err) {
    console.error('User Update Error:', err);
    req.session.flash = { type: 'error', message: 'Gagal memperbarui pengguna: ' + err.message };
    res.redirect(`/user/${id}/edit`);
  }
});

router.post('/user/:id/toggle', isAuthenticated, hasPermission('user.edit'), async (req, res) => {
  const id = parseInt(req.params.id);

  if (req.session.user && req.session.user.id === id) {
    req.session.flash = { type: 'error', message: 'Anda tidak dapat menonaktifkan akun sendiri!' };
    return res.redirect('/user');
  }

  try {
    const [rows] = await db.query('SELECT is_active, nama FROM users WHERE id = ?', [id]);
    if (rows.length > 0) {
      const newStatus = rows[0].is_active ? 0 : 1;
      await db.query('UPDATE users SET is_active = ? WHERE id = ?', [newStatus, id]);
      req.session.flash = {
        type: 'info',
        message: `Status akun "${rows[0].nama}" berhasil diubah menjadi ${newStatus ? 'Aktif' : 'Non-Aktif'}.`
      };
    }
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal mengubah status: ' + err.message };
  }
  res.redirect('/user');
});

router.post('/user/:id/delete', isAuthenticated, hasPermission('user.delete'), async (req, res) => {
  const id = parseInt(req.params.id);

  if (req.session.user && req.session.user.id === id) {
    req.session.flash = { type: 'error', message: 'Anda tidak dapat menghapus akun Anda sendiri!' };
    return res.redirect('/user');
  }

  try {
    await db.query('DELETE FROM users WHERE id = ?', [id]);
    req.session.flash = { type: 'success', message: 'Pengguna berhasil dihapus secara permanen!' };
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Gagal menghapus pengguna: ' + err.message };
  }
  res.redirect('/user');
});

module.exports = router;
