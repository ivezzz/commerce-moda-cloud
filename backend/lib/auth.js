// backend/lib/auth.js - Cuentas, contraseñas y sesiones
// - Contraseñas: se guarda solo un hash scrypt con sal aleatoria (nunca la contraseña).
// - Sesiones: token firmado con HMAC-SHA256 (vence: cliente 7 días, admin 8 horas).
// - Cada petición vuelve a leer el usuario en la BD: si el admin lo bloquea, pierde acceso al instante.
// - Límite de intentos fallidos de inicio de sesión (fuerza bruta).
const crypto = require('crypto');
const { promisify } = require('util');
const { pool } = require('../db');

const scrypt = promisify(crypto.scrypt);
const DURACION_MS = { CLIENTE: 7 * 24 * 60 * 60 * 1000, ADMIN: 8 * 60 * 60 * 1000 };
const MAX_INTENTOS = 5;
const VENTANA_MS = 15 * 60 * 1000;

// ---------- Contraseñas ----------
async function hashPassword(password) {
  const sal = crypto.randomBytes(16);
  const hash = await scrypt(password, sal, 64);
  return `scrypt$${sal.toString('hex')}$${hash.toString('hex')}`;
}

async function verificarPassword(password, guardado) {
  if (typeof password !== 'string' || typeof guardado !== 'string') return false;
  const [algoritmo, salHex, hashHex] = guardado.split('$');
  if (algoritmo !== 'scrypt' || !salHex || !hashHex) return false;
  const esperado = Buffer.from(hashHex, 'hex');
  const calculado = await scrypt(password, Buffer.from(salHex, 'hex'), esperado.length);
  return crypto.timingSafeEqual(calculado, esperado);
}

// Hash de relleno: si el correo no existe igual se calcula un hash (mismo tiempo de respuesta)
let hashDeRelleno = null;
async function compararSinUsuario(password) {
  if (!hashDeRelleno) hashDeRelleno = await hashPassword('relleno-no-valido-123');
  await verificarPassword(String(password || ''), hashDeRelleno);
  return false;
}

// ---------- Tokens de sesión ----------
function secreto() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  // Respaldo (solo local): derivado de otras claves para que todas las réplicas coincidan
  return crypto.createHash('sha256')
    .update(`killa-moda:${process.env.ADMIN_PASSWORD || ''}:${process.env.DB_PASSWORD || ''}`)
    .digest('hex');
}

function firmar(payload) {
  const datos = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const firma = crypto.createHmac('sha256', secreto()).update(datos).digest('base64url');
  return `${datos}.${firma}`;
}

function verificarToken(token) {
  if (typeof token !== 'string') return null;
  const [datos, firma] = token.split('.');
  if (!datos || !firma) return null;
  const esperada = Buffer.from(crypto.createHmac('sha256', secreto()).update(datos).digest('base64url'));
  const recibida = Buffer.from(firma);
  if (recibida.length !== esperada.length || !crypto.timingSafeEqual(recibida, esperada)) return null;
  try {
    const payload = JSON.parse(Buffer.from(datos, 'base64url').toString('utf8'));
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

function crearSesion(usuario) {
  const exp = Date.now() + (DURACION_MS[usuario.rol] || DURACION_MS.CLIENTE);
  return {
    token: firmar({ uid: usuario.id, rol: usuario.rol, exp }),
    expira: new Date(exp).toISOString(),
    usuario: usuarioPublico(usuario),
  };
}

function usuarioPublico(u) {
  return {
    id: u.id, nombre: u.nombre, email: u.email, telefono: u.telefono || '',
    direccion: u.direccion || '', rol: u.rol, creado_en: u.creado_en,
  };
}

// ---------- Límite de intentos ----------
const intentos = new Map();

function intentoPermitido(clave) {
  const reg = intentos.get(clave);
  if (!reg || Date.now() - reg.desde > VENTANA_MS) return true;
  return reg.fallos < MAX_INTENTOS;
}

function registrarFallo(clave) {
  const ahora = Date.now();
  const reg = intentos.get(clave);
  if (!reg || ahora - reg.desde > VENTANA_MS) intentos.set(clave, { fallos: 1, desde: ahora });
  else reg.fallos += 1;
  if (intentos.size > 10000) intentos.clear(); // evita crecer sin límite
}

const limpiarIntentos = (clave) => intentos.delete(clave);

// ---------- Middlewares ----------
async function requiereSesion(req, res, next) {
  try {
    const cabecera = req.headers.authorization || '';
    const payload = verificarToken(cabecera.startsWith('Bearer ') ? cabecera.slice(7) : null);
    if (!payload) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
    const { rows } = await pool.query(
      'SELECT id, nombre, email, telefono, direccion, rol, activo, creado_en FROM usuarios WHERE id = $1',
      [payload.uid]
    );
    const usuario = rows[0];
    if (!usuario || !usuario.activo) {
      return res.status(401).json({ error: 'Tu sesión ya no es válida. Vuelve a iniciar sesión.' });
    }
    req.usuario = usuario;
    next();
  } catch (err) { next(err); }
}

function soloAdmin(req, res, next) {
  if (req.usuario?.rol !== 'ADMIN') return res.status(403).json({ error: 'No tienes permisos de administrador.' });
  next();
}

const requiereAdmin = [requiereSesion, soloAdmin];

// ---------- Cuenta del administrador (se crea/actualiza al arrancar) ----------
// La contraseña del admin vive en Azure Key Vault (variable ADMIN_PASSWORD): es la fuente de verdad.
async function asegurarAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    console.warn('[admin] ADMIN_EMAIL o ADMIN_PASSWORD no definidos: no se creó la cuenta de administrador.');
    return;
  }
  const { rows } = await pool.query('SELECT password_hash, rol, activo FROM usuarios WHERE email = $1', [email]);
  if (rows.length && rows[0].rol === 'ADMIN' && rows[0].activo && await verificarPassword(password, rows[0].password_hash)) {
    return; // ya está al día
  }
  const hash = await hashPassword(password);
  await pool.query(
    `INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ('Administrador', $1, $2, 'ADMIN')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, rol = 'ADMIN', activo = true`,
    [email, hash]
  );
  console.log(`[admin] Cuenta de administrador lista: ${email}`);
}

module.exports = {
  hashPassword, verificarPassword, compararSinUsuario, crearSesion, usuarioPublico, verificarToken, firmar,
  intentoPermitido, registrarFallo, limpiarIntentos, requiereSesion, requiereAdmin, asegurarAdmin,
};
