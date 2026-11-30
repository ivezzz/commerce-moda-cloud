// backend/lib/pedidos.js - Reglas de negocio compartidas de los pedidos
const crypto = require('crypto');

// Ciclo de vida de un pedido
const ESTADOS = ['PENDIENTE', 'PAGADO', 'ENVIADO', 'ENTREGADO', 'CANCELADO'];

// Métodos de pago. Las tarjetas se cobran en Mercado Pago: la tienda NUNCA ve ni guarda datos de tarjeta.
const METODOS_PAGO = {
  MERCADO_PAGO: 'Tarjeta (Mercado Pago)',
  YAPE_PLIN: 'Yape / Plin',
  TRANSFERENCIA: 'Transferencia bancaria',
  CONTRA_ENTREGA: 'Pago contra entrega',
  TARJETA: 'Tarjeta (demo v3)', // solo para pedidos antiguos
};

const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I para evitar confusiones

function generarCodigo() {
  let codigo = 'KM-';
  for (const byte of crypto.randomBytes(6)) codigo += ALFABETO[byte % ALFABETO.length];
  return codigo;
}

const generarToken = () => crypto.randomBytes(24).toString('hex');

function ocultarEmail(email) {
  const [usuario, dominio] = String(email).split('@');
  if (!dominio) return '***';
  return `${usuario.slice(0, 2)}***@${dominio}`;
}

const SELECT_PEDIDOS = `
  SELECT p.id, p.codigo, p.usuario_id, p.cliente_nombre, p.cliente_email, p.telefono, p.direccion,
         p.metodo_pago, p.referencia_pago, p.mp_pago_id, p.total, p.estado, p.creado_en, p.actualizado_en,
         COALESCE((SELECT json_agg(json_build_object(
                     'producto_id', d.producto_id, 'producto', pr.nombre, 'talla', pr.talla,
                     'color', pr.color, 'color_hex', pr.color_hex, 'cantidad', d.cantidad,
                     'precio_unitario', d.precio_unitario, 'subtotal', d.subtotal) ORDER BY d.id)
                     FROM detalle_pedido d JOIN productos pr ON pr.id = d.producto_id
                    WHERE d.pedido_id = p.id), '[]') AS items,
         COALESCE((SELECT json_agg(json_build_object(
                     'estado', h.estado, 'nota', h.nota, 'fecha', h.creado_en) ORDER BY h.id)
                     FROM pedido_historial h WHERE h.pedido_id = p.id), '[]') AS historial
    FROM pedidos p`;

function normalizar(p) {
  return {
    ...p,
    total: Number(p.total),
    metodo_pago_texto: METODOS_PAGO[p.metodo_pago] || p.metodo_pago,
    items: p.items.map((i) => ({ ...i, precio_unitario: Number(i.precio_unitario), subtotal: Number(i.subtotal) })),
  };
}

// db puede ser el pool o un cliente dentro de una transacción
async function listarPedidos(db, { where = '', params = [], limite = 100 } = {}) {
  const limiteSeguro = Math.min(Math.max(Number(limite) || 100, 1), 500);
  const { rows } = await db.query(`${SELECT_PEDIDOS} ${where} ORDER BY p.id DESC LIMIT ${limiteSeguro}`, params);
  return rows.map(normalizar);
}

async function obtenerPedido(db, id) {
  const [pedido] = await listarPedidos(db, { where: 'WHERE p.id = $1', params: [id], limite: 1 });
  return pedido || null;
}

// Lo que ve el cliente dueño del pedido (sin datos internos)
function vistaCliente(p) {
  return {
    id: p.id,
    codigo: p.codigo,
    cliente_nombre: p.cliente_nombre,
    cliente_email: p.cliente_email,
    telefono: p.telefono,
    direccion: p.direccion,
    referencia_pago: p.referencia_pago,
    metodo_pago: p.metodo_pago,
    metodo_pago_texto: p.metodo_pago_texto,
    total: p.total,
    estado: p.estado,
    creado_en: p.creado_en,
    actualizado_en: p.actualizado_en,
    items: p.items,
    historial: p.historial,
  };
}

async function registrarHistorial(client, pedidoId, estado, nota) {
  await client.query(
    'INSERT INTO pedido_historial (pedido_id, estado, nota) VALUES ($1, $2, $3)',
    [pedidoId, estado, nota ? String(nota).slice(0, 200) : null]
  );
}

// Devuelve al inventario las unidades de un pedido (al cancelarlo o eliminarlo)
async function devolverStock(client, pedidoId) {
  await client.query(
    `UPDATE productos p SET stock = p.stock + d.cantidad
       FROM detalle_pedido d
      WHERE d.pedido_id = $1 AND d.producto_id = p.id`,
    [pedidoId]
  );
}

// Ejecuta una función dentro de una transacción (todo o nada)
async function enTransaccion(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  ESTADOS, METODOS_PAGO, generarCodigo, generarToken, ocultarEmail,
  listarPedidos, obtenerPedido, vistaCliente, registrarHistorial, devolverStock, enTransaccion,
};
