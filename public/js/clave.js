// Política de contraseñas (Disp. 1/2025 DNSISA): 10+ caracteres con mayúscula, minúscula, número y símbolo
window.problemaClave = function (p) {
  p = String(p || '');
  if (p.length < 10) return 'La contraseña tiene que tener al menos 10 caracteres';
  if (!/[A-ZÁÉÍÓÚÑ]/.test(p)) return 'La contraseña necesita al menos una mayúscula';
  if (!/[a-záéíóúñ]/.test(p)) return 'La contraseña necesita al menos una minúscula';
  if (!/[0-9]/.test(p)) return 'La contraseña necesita al menos un número';
  if (!/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]/.test(p)) return 'La contraseña necesita al menos un símbolo (por ejemplo ! # $ % & * ?)';
  return '';
};
window.CLAVE_AYUDA = '10+ caracteres, con mayúscula, número y símbolo';
