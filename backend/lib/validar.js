// backend/lib/validar.js - Validación de datos de entrada (nunca confiar en el navegador)
const { HttpError } = require('./errores');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function texto(valor, campo, { min = 1, max = 200, opcional = false } = {}) {
  const t = typeof valor === 'string' ? valor.trim() : '';
  if (!t && opcional) return null;
  if (t.length < min || t.length > max) {
    throw new HttpError(400, `${campo}: debe tener entre ${min} y ${max} caracteres.`);
  }
  return t;
}

function email(valor) {
  const e = texto(valor, 'Correo', { min: 5, max: 150 }).toLowerCase();
  if (!EMAIL_RE.test(e)) throw new HttpError(400, 'El correo no es válido.');
  return e;
}

function telefono(valor) {
  const t = texto(valor, 'Teléfono', { min: 6, max: 20 });
  if (!/^\+?[\d\s-]{6,19}$/.test(t)) throw new HttpError(400, 'El teléfono no es válido.');
  return t;
}

function entero(valor, campo, { min = 0, max = 1000000 } = {}) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${campo}: debe ser un número entero entre ${min} y ${max}.`);
  }
  return n;
}

function precio(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0 || n > 100000) throw new HttpError(400, 'El precio no es válido.');
  return Math.round(n * 100) / 100;
}

function colorHex(valor) {
  const c = texto(valor, 'Color (hex)', { min: 7, max: 7 });
  if (!COLOR_RE.test(c)) throw new HttpError(400, 'El color debe tener el formato #RRGGBB.');
  return c.toUpperCase();
}

const id = (valor) => entero(valor, 'id', { min: 1, max: 2147483647 });

// Política de contraseñas: 8 a 100 caracteres, con letras y números
function password(valor, campo = 'La contraseña') {
  if (typeof valor !== 'string' || valor.length < 8 || valor.length > 100) {
    throw new HttpError(400, `${campo} debe tener entre 8 y 100 caracteres.`);
  }
  if (!/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(valor) || !/\d/.test(valor)) {
    throw new HttpError(400, `${campo} debe incluir letras y números.`);
  }
  return valor;
}

module.exports = { texto, email, telefono, entero, precio, colorHex, id, password };
