// backend/rutas/cuenta.js - Panel del cliente (requiere sesión)
//   PATCH /cuenta/perfil                        editar nombre, celular y dirección
//   POST  /cuenta/password                      cambiar contraseña
//   GET   /cuenta/pedidos                       mis pedidos
//   POST  /cuenta/pedidos/:id/cancelar          cancelar (si aún no se envió)
//   POST  /cuenta/pedidos/:id/pagar             pagar con Mercado Pago (reintentar)
//   POST  /cuenta/pedidos/:id/verificar-pago    confirmar pago con Mercado Pago
//   POST  /cuenta/pedidos/:id/comprobante       registrar N° de operación Yape/transferencia
const express = require('express');
const { pool } = require('../db');
const { HttpError } = require('../lib/errores');
const v = require('../lib/validar');
const auth = require('../lib/auth');
const P = require('../lib/pedidos');
const pagos = require('../lib/pagos');

const router = express.Router();
router.use('/cuenta', auth.requiereSesion);

// ---------- Perfil ----------
router.patch('/cuenta/perfil', async (req, res, next) => {
  try {
    const nombre = v.texto(req.body?.nombre, 'Nombre', { min: 2, max: 100 });
    const telefono = req.body?.telefono ? v.telefono(req.body.telefono) : null;
    const direccion = v.texto(req.body?.direccion, 'Dirección', { min: 5, max: 200, opcional: true });
    const { rows } = await pool.query(
      `UPDATE usuarios SET nombre = $1, telefono = $2, direccion = $3 WHERE id = $4
       RETURNING id, nombre, email, telefono, direccion, rol, creado_en`,
      [nombre, telefono, direccion, req.usuario.id]
    );
    res.json(auth.usuarioPublico(rows[0]));
  } catch (err) { next(err); }
});

router.post('/cuenta/password', async (req, res, next) => {
  try {
    if (req.usuario.rol === 'ADMIN' && process.env.ADMIN_PASSWORD) {
      throw new HttpError(400, 'La contraseña del administrador se gestiona en Azure Key Vault.');
    }
    const nueva = v.password(req.body?.nueva, 'La nueva contraseña');
    const { rows } = await pool.query('SELECT password_hash FROM usuarios WHERE id = $1', [req.usuario.id]);
    if (!await auth.verificarPassword(String(req.body?.actual || ''), rows[0].password_hash)) {
      throw new HttpError(400, 'Tu contraseña actual no es correcta.');
    }
    await pool.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2', [await auth.hashPassword(nueva), req.usuario.id]);
    console.log(JSON.stringify({ evento: 'cambio_password', usuario_id: req.usuario.id }));
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// ---------- Pedidos ----------
router.get('/cuenta/pedidos', async (req, res, next) => {
  try {
    const pedidos = await P.listarPedidos(pool, { where: 'WHERE p.usuario_id = $1', params: [req.usuario.id], limite: 100 });
    res.json(pedidos.map(P.vistaCliente));
  } catch (err) { next(err); }
});

// Busca un pedido que pertenezca al usuario (si no, 404: no revela pedidos ajenos)
async function pedidoPropio(req) {
  const id = v.id(req.params.id);
  const pedido = await P.obtenerPedido(pool, id);
  if (!pedido || pedido.usuario_id !== req.usuario.id) throw new HttpError(404, 'Pedido no encontrado.');
  return pedido;
}

router.post('/cuenta/pedidos/:id/cancelar', async (req, res, next) => {
  try {
    const { id } = await pedidoPropio(req);
    const pedido = await P.enTransaccion(pool, async (client) => {
      const { rows } = await client.query('SELECT estado FROM pedidos WHERE id = $1 FOR UPDATE', [id]);
      const estado = rows[0].estado;
      if (!['PENDIENTE', 'PAGADO'].includes(estado)) {
        throw new HttpError(409, `No se puede cancelar un pedido ${estado.toLowerCase()}.`);
      }
      await P.devolverStock(client, id);
      await client.query("UPDATE pedidos SET estado = 'CANCELADO', actualizado_en = now() WHERE id = $1", [id]);
      await P.registrarHistorial(client, id, 'CANCELADO',
        estado === 'PAGADO' ? 'Cancelado por el cliente (reembolso pendiente)' : 'Cancelado por el cliente');
      return P.obtenerPedido(client, id);
    });
    res.json(P.vistaCliente(pedido));
  } catch (err) { next(err); }
});

router.post('/cuenta/pedidos/:id/pagar', async (req, res, next) => {
  try {
    const pedido = await pedidoPropio(req);
    if (pedido.metodo_pago !== 'MERCADO_PAGO') throw new HttpError(400, 'Este pedido no usa pago con tarjeta.');
    if (pedido.estado !== 'PENDIENTE') throw new HttpError(409, 'Este pedido ya no está pendiente de pago.');
    res.json(await pagos.crearPreferencia(pedido, pagos.urlPublica(req)));
  } catch (err) { next(err); }
});

router.post('/cuenta/pedidos/:id/verificar-pago', async (req, res, next) => {
  try {
    const pedido = await pedidoPropio(req);
    if (pedido.metodo_pago !== 'MERCADO_PAGO') throw new HttpError(400, 'Este pedido no usa pago con tarjeta.');
    const resultado = await pagos.verificarPagoPedido(pedido, req.body?.payment_id);
    res.json({ ...resultado, pedido: P.vistaCliente(await P.obtenerPedido(pool, pedido.id)) });
  } catch (err) { next(err); }
});

router.post('/cuenta/pedidos/:id/comprobante', async (req, res, next) => {
  try {
    const pedido = await pedidoPropio(req);
    if (!['YAPE_PLIN', 'TRANSFERENCIA'].includes(pedido.metodo_pago)) {
      throw new HttpError(400, 'Este pedido no requiere comprobante.');
    }
    if (pedido.estado !== 'PENDIENTE') throw new HttpError(409, 'Este pedido ya no está pendiente de pago.');
    const operacion = v.texto(req.body?.operacion, 'N° de operación', { min: 4, max: 40 });
    await P.enTransaccion(pool, async (client) => {
      await client.query('UPDATE pedidos SET referencia_pago = $1, actualizado_en = now() WHERE id = $2', [operacion, pedido.id]);
      await P.registrarHistorial(client, pedido.id, 'PENDIENTE', `Cliente reportó su pago (operación ${operacion}). En verificación.`);
    });
    res.json(P.vistaCliente(await P.obtenerPedido(pool, pedido.id)));
  } catch (err) { next(err); }
});

module.exports = router;
