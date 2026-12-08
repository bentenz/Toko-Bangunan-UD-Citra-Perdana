/**
 * Middleware Autentikasi & RBAC (Role-Based Access Control)
 */

function isAuthenticated(req, res, next) {
  if (req.session && req.session.user) {
    return next();
  }
  req.session.flash = { type: 'error', message: 'Silakan login terlebih dahulu untuk mengakses sistem.' };
  return res.redirect('/login');
}

function isGuest(req, res, next) {
  if (req.session && req.session.user) {
    return res.redirect('/dashboard');
  }
  return next();
}

function hasPermission(permissionSlug) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      req.session.flash = { type: 'error', message: 'Silakan login terlebih dahulu.' };
      return res.redirect('/login');
    }

    const user = req.session.user;
    // Admin memiliki semua hak akses
    if (user.role_slug === 'admin') {
      return next();
    }

    // Cek apakah permissionSlug ada di daftar permissions user
    const perms = user.permissions || [];
    if (perms.includes(permissionSlug)) {
      return next();
    }

    req.session.flash = {
      type: 'error',
      message: `Akses ditolak! Anda tidak memiliki izin untuk fitur: ${permissionSlug}`
    };
    return res.redirect('/dashboard');
  };
}

module.exports = {
  isAuthenticated,
  isGuest,
  hasPermission
};
