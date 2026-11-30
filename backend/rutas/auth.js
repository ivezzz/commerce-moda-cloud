// backend/rutas/auth.js - Registro, inicio de sesión y datos del usuario actual
//   POST /auth/registro   crear cuenta de cliente
//   POST /auth/login      iniciar sesión (clientes y administradores, mismo formulario)
//   GET  /auth/yo         datos del usuario con sesión activa
const express = require('express');
const { pool } = require('../db');
const { HttpError } = require('../lib/errores');
const v = require('../lib/validar');
const auth = require('../lib/auth');

const router = express.Router();

router.post('/auth/registro', async (req, res, next) => {
  try {
    const ip = req.ip || 'desconocida';
    if (!auth.intentoPermitido(`registro:${ip}`)) {
      throw new HttpError(429, 'Demasiados registros desde tu conexión. Espera unos minutos.');
    }
    const nombre = v.texto(req.body?.nombre, 'Nombre', { min: 2, max: 100 });
    const email = v.email(req.body?.email);
    const password = v.password(req.body?.password);
    const telefono = req.body?.telefono ? v.telefono(req.body.telefono) : null;

    const hash = await auth.hashPassword(password);
    let usuario;
    try {
      const { rows } = await pool.query(
        `INSERT INTO usuarios (nombre, email, telefono, password_hash, rol, ultimo_acceso)
         VALUES ($1, $2, $3, $4, 'CLIENTE', now())
         RETURNING id, nombre, email, telefono, direccion, rol, creado_en`,
        [nombre, email, telefono, hash]
      );
      usuario = rows[0];
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'Ya existe una cuenta con ese correo. Inicia sesión.');
      throw err;
    }
    auth.registrarFallo(`registro:${ip}`); // cuenta registros por IP (máx. 5 cada 15 min)
    console.log(JSON.stringify({ evento: 'registro', usuario_id: usuario.id }));
    res.status(201).json(auth.crearSesion(usuario));
  } catch (err) { next(err); }
});

router.post('/auth/login', async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body?.password;
    const clave = `login:${req.ip}:${email}`;
    if (!auth.intentoPermitido(clave)) {
      throw new HttpError(429, 'Demasiados intentos fallidos. Espera 15 minutos e inténtalo de nuevo.');
    }
    const { rows } = await pool.query(
      'SELECT id, nombre, email, telefono, direccion, rol, activo, password_hash, creado_en FROM usuarios WHERE email = $1',
      [email]
    );
    const usuario = rows[0];
    const valida = usuario
      ? await auth.verificarPassword(String(password || ''), usuario.password_hash)
      : await auth.compararSinUsuario(password);
    if (!valida) {
      auth.registrarFallo(clave);
      console.warn(JSON.stringify({ evento: 'login_fallido', ip: req.ip }));
      throw new HttpError(401, 'Correo o contraseña incorrectos.');
    }
    if (!usuario.activo) throw new HttpError(403, 'Tu cuenta está desactivada. Comunícate con la tienda.');
    auth.limpiarIntentos(clave);
    await pool.query('UPDATE usuarios SET ultimo_acceso = now() WHERE id = $1', [usuario.id]);
    console.log(JSON.stringify({ evento: 'login_ok', usuario_id: usuario.id, rol: usuario.rol }));
    res.json(auth.crearSesion(usuario));
  } catch (err) { next(err); }
});

router.get('/auth/yo', auth.requiereSesion, (req, res) => {
  res.json(auth.usuarioPublico(req.usuario));
});

module.exports = router;
