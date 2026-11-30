// backend/rutas/tienda.js - Rutas públicas de la tienda
//   GET  /productos                       catálogo
//   GET  /config/pagos                    métodos de pago disponibles
//   POST /pedidos                         crear pedido (requiere sesión de cliente)
//   POST /pagos/webhook/mercadopago       aviso de Mercado Pago cuando cambia un pago
const express = require('express');
const { pool } = require('../db');
const { HttpError } = require('../lib/errores');
const v = require('../lib/validar');
const auth = require('../lib/auth');
const P = require('../lib/pedidos');
const pagos = require('../lib/pagos');

const router = express.Router();
const aCentimos = (valor) => Math.round(Number(valor) * 100);
const aSoles = (centimos) => (centimos / 100).toFixed(2);

// ---------- Catálogo ----------
router.get('/productos', async (req, res, next) => {
  try {
    const params = [];
    let filtro = 'WHERE activo = true';
    if (typeof req.query.categoria === 'string' && req.query.categoria.trim()) {
      params.push(req.query.categoria.trim());
      filtro += ' AND categoria = $1';
    }
    const { rows } = await pool.query(
      `SELECT id, sku, nombre, descripcion, categoria, talla, color, color_hex, precio, stock
         FROM productos ${filtro}
        ORDER BY categoria, nombre, color,
                 array_position(ARRAY['XS','S','M','L','XL','XXL']::varchar[], talla) NULLS LAST, talla`,
      params
    );
    res.json(rows.map((p) => ({ ...p, precio: Number(p.precio) })));
  } catch (err) { next(err); }
});

router.get('/config/pagos', (req, res) => {
  res.json({ metodos: pagos.metodosDisponibles() });
});

// ---------- Crear pedido ----------
function validarPedido(body) {
  const datos = {
    nombre: v.texto(body?.cliente_nombre, 'Nombre', { min: 2, max: 100 }),
    telefono: v.telefono(body?.telefono),
    direccion: v.texto(body?.direccion, 'Dirección', { min: 5, max: 200 }),
    metodo: body?.metodo_pago,
    guardarDatos: body?.guardar_datos !== false,
  };
  if (!pagos.metodoValido(datos.metodo)) throw new HttpError(400, 'Elige un método de pago válido.');
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 20) {
    throw new HttpError(400, 'El pedido debe tener entre 1 y 20 productos.');
  }
  datos.cantidades = new Map();
  for (const item of body.items) {
    const id = v.id(item?.producto_id);
    const cantidad = v.entero(item?.cantidad, 'Cantidad', { min: 1, max: 10 });
    datos.cantidades.set(id, (datos.cantidades.get(id) || 0) + cantidad);
  }
  return datos;
}

router.post('/pedidos', auth.requiereSesion, async (req, res, next) => {
  try {
    const d = validarPedido(req.body);
    const ids = [...d.cantidades.keys()];
    const usuario = req.usuario;

    const pedido = await P.enTransaccion(pool, async (client) => {
      // FOR UPDATE: bloquea el stock para que dos compras simultáneas no vendan lo mismo
      const { rows: productos } = await client.query(
        'SELECT id, nombre, talla, color, precio, stock FROM productos WHERE id = ANY($1::int[]) AND activo = true ORDER BY id FOR UPDATE',
        [ids]
      );
      if (productos.length !== ids.length) throw new HttpError(400, 'Algún producto ya no está disponible.');

      let totalCent = 0;
      const lineas = productos.map((p) => {
        const cantidad = d.cantidades.get(p.id);
        if (p.stock < cantidad) {
          throw new HttpError(409, `Stock insuficiente para ${p.nombre} (${p.color}, ${p.talla}). Disponible: ${p.stock}.`);
        }
        const precioCent = aCentimos(p.precio);
        totalCent += precioCent * cantidad;
        return { ...p, cantidad, precioCent };
      });

      const { rows: [nuevo] } = await client.query(
        `INSERT INTO pedidos (codigo, usuario_id, cliente_nombre, cliente_email, telefono, direccion, metodo_pago, total, estado)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDIENTE') RETURNING id`,
        [P.generarCodigo(), usuario.id, d.nombre, usuario.email, d.telefono, d.direccion, d.metodo, aSoles(totalCent)]
      );
      for (const l of lineas) {
        await client.query(
          'INSERT INTO detalle_pedido (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES ($1, $2, $3, $4, $5)',
          [nuevo.id, l.id, l.cantidad, aSoles(l.precioCent), aSoles(l.precioCent * l.cantidad)]
        );
        await client.query('UPDATE productos SET stock = stock - $1 WHERE id = $2', [l.cantidad, l.id]);
      }
      await P.registrarHistorial(client, nuevo.id, 'PENDIENTE', 'Pedido recibido');

      if (d.guardarDatos) {
        await client.query(
          'UPDATE usuarios SET nombre = $1, telefono = $2, direccion = $3 WHERE id = $4',
          [d.nombre, d.telefono, d.direccion, usuario.id]
        );
      }
      return P.obtenerPedido(client, nuevo.id);
    });

    // Pago con tarjeta: se crea el cobro en Mercado Pago (fuera de la transacción)
    let pago = null;
    let errorPago = null;
    if (pedido.metodo_pago === 'MERCADO_PAGO') {
      try {
        pago = await pagos.crearPreferencia(pedido, pagos.urlPublica(req));
      } catch (err) {
        errorPago = err.message; // el pedido queda pendiente: puede pagar después desde "Mi cuenta"
      }
    }
    res.status(201).json({ pedido: P.vistaCliente(pedido), pago, error_pago: errorPago });
  } catch (err) { next(err); }
});

// ---------- Webhook de Mercado Pago ----------
// Seguridad: no se confía en el contenido del aviso; se consulta el pago en la API con nuestro token.
router.post('/pagos/webhook/mercadopago', async (req, res) => {
  res.sendStatus(200); // responder rápido para que Mercado Pago no reintente
  try {
    if (!pagos.mpConfigurado()) return;
    const tipo = req.body?.type || req.query.type || req.query.topic;
    const id = req.body?.data?.id || req.query['data.id'] || req.query.id;
    if (tipo !== 'payment' || !/^\d{1,20}$/.test(String(id || ''))) return;
    const pago = await pagos.obtenerPagoMP(id);
    const resultado = await pagos.aplicarPagoMP(pago);
    console.log(JSON.stringify({ evento: 'webhook_mp', pago_id: String(id), estado: pago.status, pedido_id: resultado?.pedido_id }));
  } catch (err) {
    console.error(JSON.stringify({ evento: 'webhook_mp_error', detalle: err.message }));
  }
});

module.exports = router;
