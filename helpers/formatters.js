function formatRupiah(number) {
  const num = Number(number) || 0;
  return 'Rp ' + num.toLocaleString('id-ID');
}

function getLocalDate(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return getLocalDate(new Date());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTanggal(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function formatTanggalInput(dateStr) {
  if (!dateStr) return getLocalDate();
  return getLocalDate(dateStr);
}

module.exports = {
  formatRupiah,
  formatTanggal,
  formatTanggalInput,
  getLocalDate
};
