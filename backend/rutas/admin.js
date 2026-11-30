// backend/rutas/admin.js - Panel de administración (requiere usuario con rol ADMIN)
//   GET    /admin/resumen                      dashboard: ventas, gráfico, top productos, stock bajo
//   GET    /pedidos | /admin/pedidos           todos los pedidos (?estado=&q=&usuario_id=)
//   PATCH  /admin/pedidos/:id                  cambiar estado (confirmar pago, enviar, entregar, cancelar)
//   POST   /admin/pedidos/:id/verificar-pago   consultar el pago en Mercado Pago
//   DELETE /admin/pedidos/:id                  eliminar pedido (devuelve stock)
//   GET    /admin/productos                    todos los productos
//   POST   /admin/productos                    crear producto
//   PATCH  /admin/productos/:id                editar producto
//   DELETE /admin/productos/:id                eliminar (si tiene ventas, se oculta)
//   GET    /admin/usuarios                     clientes y administradores (?q=)
//   PATCH  /admin/usuarios/:id                 activar/bloquear o cambiar rol
const express = require('express');
const { pool } = require('../db');
const { HttpError } = require('../lib/errores');
const v = require('../lib/validar');
const P = require('../lib/pedidos');
const pagos = require('../lib/pagos');
const { requiereAdmin } = require('../lib/auth');

const router = express.Router();
const ZONA = "'America/Lima'";

// ---------- Dashboard ----------
router.get('/admin/resumen', requiereAdmin, async (req, res, next) => {
  try {
    const [ventas, mes, hoy, estados, clientes, serie, top, stockBajo, productos, ultimos] = await Promise.all([
      pool.query("SELECT COALESCE(SUM(total), 0) AS total, COUNT(*)::int AS cantidad FROM pedidos WHERE estado <> 'CANCELADO'"),
      pool.query(`SELECT COALESCE(SUM(total), 0) AS total FROM pedidos WHERE estado <> 'CANCELADO'
                    AND date_trunc('month', creado_en AT TIME ZONE ${ZONA}) = date_trunc('month', now() AT TIME ZONE ${ZONA})`),
      pool.query(`SELECT COUNT(*)::int AS cantidad FROM pedidos
                   WHERE (creado_en AT TIME ZONE ${ZONA})::date = (now() AT TIME ZONE ${ZONA})::date`),
      pool.query('SELECT estado, COUNT(*)::int AS cantidad FROM pedidos GROUP BY estado'),
      pool.query(`SELECT COUNT(*) FILTER (WHERE rol = 'CLIENTE')::int AS total,
                         COUNT(*) FILTER (WHERE rol = 'CLIENTE' AND creado_en > now() - interval '30 days')::int AS nuevos
                    FROM usuarios`),
      pool.query(`SELECT to_char(d, 'YYYY-MM-DD') AS dia, COALESCE(SUM(p.total), 0) AS total, COUNT(p.id)::int AS pedidos
                    FROM generate_series((now() AT TIME ZONE ${ZONA})::date - 13, (now() AT TIME ZONE ${ZONA})::date, interval '1 day') AS d
                    LEFT JOIN pedidos p ON (p.creado_en AT TIME ZONE ${ZONA})::date = d::date AND p.estado <> 'CANCELADO'
                   GROUP BY d ORDER BY d`),
      pool.query(`SELECT pr.nombre, SUM(d.cantidad)::int AS unidades, SUM(d.subtotal) AS ingresos
                    FROM detalle_pedido d
                    JOIN pedidos p ON p.id = d.pedido_id
                    JOIN productos pr ON pr.id = d.producto_id
                   WHERE p.estado <> 'CANCELADO'
                   GROUP BY pr.nombre ORDER BY unidades DESC LIMIT 5`),
      pool.query('SELECT id, sku, nombre, talla, color, stock FROM productos WHERE activo = true AND stock <= 3 ORDER BY stock, nombre LIMIT 10'),
      pool.query('SELECT COUNT(*) FILTER (WHERE activo)::int AS activos, COUNT(*)::int AS total FROM productos'),
      P.listarPedidos(pool, { limite: 6 }),
    ]);
    const porEstado = Object.fromEntries(P.ESTADOS.map((e) => [e, 0]));
    for (const fila of estados.rows) porEstado[fila.estado] = fila.cantidad;
    const totalVentas = Number(ventas.rows[0].total);
    const cantidad = ventas.rows[0].cantidad;
    res.json({
      ventas_total: totalVentas,
      ventas_mes: Number(mes.rows[0].total),
      pedidos_validos: cantidad,
      ticket_promedio: cantidad ? totalVentas / cantidad : 0,
      pedidos_hoy: hoy.rows[0].cantidad,
      por_estado: porEstado,
      clientes_total: clientes.rows[0].total,
      clientes_nuevos_30d: clientes.rows[0].nuevos,
      ventas_14_dias: serie.rows.map((r) => ({ dia: r.dia, total: Number(r.total), pedidos: r.pedidos })),
      top_productos: top.rows.map((r) => ({ ...r, ingresos: Number(r.ingresos) })),
      stock_bajo: stockBajo.rows,
      productos_activos: productos.rows[0].activos,
      productos_total: productos.rows[0].total,
      ultimos_pedidos: ultimos,
      pagos_mercadopago: pagos.mpConfigurado(),
    });
  } catch (err) { next(err); }
});

// ---------- Pedidos ----------
async function listarPedidosAdmin(req, res, next) {
  try {
    const condiciones = [];
    const params = [];
    if (typeof req.query.estado === 'string' && P.ESTADOS.includes(req.query.estado)) {
      params.push(req.query.estado);
      condiciones.push(`p.estado = $${params.length}`);
    }
    if (req.query.usuario_id) {
      params.push(v.id(req.query.usuario_id));
      condiciones.push(`p.usuario_id = $${params.length}`);
    }
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      params.push(`%${req.query.q.trim().slice(0, 100)}%`);
      const n = params.length;
      condiciones.push(`(p.codigo ILIKE $${n} OR p.cliente_nombre ILIKE $${n} OR p.cliente_email ILIKE $${n} OR p.referencia_pago ILIKE $${n})`);
    }
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    res.json(await P.listarPedidos(pool, { where, params, limite: 300 }));
  } catch (err) { next(err); }
}

router.get('/pedidos', requiereAdmin, listarPedidosAdmin);
router.get('/admin/pedidos', requiereAdmin, listarPedidosAdmin);

const TEXTOS_ESTADO = {
  PENDIENTE: 'Pedido devuelto a pendiente',
  PAGADO: 'Pago confirmado por el administrador',
  ENVIADO: 'Pedido enviado',
  ENTREGADO: 'Pedido entregado',
  CANCELADO: 'Cancelado por el administrador',
};

router.patch('/admin/pedidos/:id', requiereAdmin, async (req, res, next) => {
  try {
    const id = v.id(req.params.id);
    const nuevo = req.body?.estado;
    if (!P.ESTADOS.includes(nuevo)) throw new HttpError(400, 'Estado no válido.');
    const nota = v.texto(req.body?.nota, 'Nota', { max: 200, opcional: true });

    const pedido = await P.enTransaccion(pool, async (client) => {
      const { rows } = await client.query('SELECT estado FROM pedidos WHERE id = $1 FOR UPDATE', [id]);
      if (!rows.length) throw new HttpError(404, 'Pedido no encontrado.');
      const actual = rows[0].estado;
      if (actual === nuevo) throw new HttpError(400, `El pedido ya está en estado ${nuevo}.`);
      if (actual === 'CANCELADO') throw new HttpError(409, 'Un pedido cancelado no se puede reabrir (su stock ya fue devuelto).');
      if (nuevo === 'CANCELADO') await P.devolverStock(client, id);
      await client.query('UPDATE pedidos SET estado = $1, actualizado_en = now() WHERE id = $2', [nuevo, id]);
      await P.registrarHistorial(client, id, nuevo, nota || `${TEXTOS_ESTADO[nuevo]} (${req.usuario.nombre})`);
      return P.obtenerPedido(client, id);
    });
    res.json(pedido);
  } catch (err) { next(err); }
});

router.post('/admin/pedidos/:id/verificar-pago', requiereAdmin, async (req, res, next) => {
  try {
    const pedido = await P.obtenerPedido(pool, v.id(req.params.id));
    if (!pedido) throw new HttpError(404, 'Pedido no encontrado.');
    if (pedido.metodo_pago !== 'MERCADO_PAGO') throw new HttpError(400, 'Este pedido no usa Mercado Pago.');
    const resultado = await pagos.verificarPagoPedido(pedido, null);
    res.json({ ...resultado, pedido: await P.obtenerPedido(pool, pedido.id) });
  } catch (err) { next(err); }
});

router.delete('/admin/pedidos/:id', requiereAdmin, async (req, res, next) => {
  try {
    const id = v.id(req.params.id);
    await P.enTransaccion(pool, async (client) => {
      const { rows } = await client.query('SELECT estado FROM pedidos WHERE id = $1 FOR UPDATE', [id]);
      if (!rows.length) throw new HttpError(404, 'Pedido no encontrado.');
      if (rows[0].estado !== 'CANCELADO') await P.devolverStock(client, id);
      await client.query('DELETE FROM pedidos WHERE id = $1', [id]); // borra también detalle e historial
    });
    console.log(JSON.stringify({ evento: 'pedido_eliminado', pedido_id: id, admin_id: req.usuario.id }));
    res.json({ eliminado: true });
  } catch (err) { next(err); }
});

// ---------- Productos ----------
const ORDEN_PRODUCTOS = `ORDER BY categoria, nombre, color,
  array_position(ARRAY['XS','S','M','L','XL','XXL']::varchar[], talla) NULLS LAST, talla`;

router.get('/admin/productos', requiereAdmin, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT pr.id, pr.sku, pr.nombre, pr.descripcion, pr.categoria, pr.talla, pr.color, pr.color_hex,
              pr.precio, pr.stock, pr.activo,
              COALESCE((SELECT SUM(d.cantidad) FROM detalle_pedido d JOIN pedidos p ON p.id = d.pedido_id
                         WHERE d.producto_id = pr.id AND p.estado <> 'CANCELADO'), 0)::int AS vendidos
         FROM productos pr ${ORDEN_PRODUCTOS}`
    );
    res.json(rows.map((p) => ({ ...p, precio: Number(p.precio) })));
  } catch (err) { next(err); }
});

function datosProducto(b, parcial) {
  const campos = {
    sku: (x) => v.texto(x, 'SKU', { min: 3, max: 40 }).toUpperCase(),
    nombre: (x) => v.texto(x, 'Nombre', { min: 2, max: 120 }),
    descripcion: (x) => v.texto(x, 'Descripción', { max: 500, opcional: true }),
    categoria: (x) => v.texto(x, 'Categoría', { min: 2, max: 40 }),
    talla: (x) => v.texto(x, 'Talla', { min: 1, max: 5 }).toUpperCase(),
    color: (x) => v.texto(x, 'Color', { min: 2, max: 30 }),
    color_hex: (x) => v.colorHex(x),
    precio: (x) => v.precio(x),
    stock: (x) => v.entero(x, 'Stock', { min: 0, max: 100000 }),
    activo: (x) => x === true,
  };
  const datos = {};
  for (const [campo, validar] of Object.entries(campos)) {
    if (b[campo] === undefined) {
      if (!parcial && !['descripcion', 'activo'].includes(campo)) throw new HttpError(400, `Falta el campo ${campo}.`);
      continue;
    }
    datos[campo] = validar(b[campo]);
  }
  return datos;
}

router.post('/admin/productos', requiereAdmin, async (req, res, next) => {
  try {
    const d = datosProducto(req.body || {}, false);
    const { rows } = await pool.query(
      `INSERT INTO productos (sku, nombre, descripcion, categoria, talla, color, color_hex, precio, stock, activo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [d.sku, d.nombre, d.descripcion ?? null, d.categoria, d.talla, d.color, d.color_hex, d.precio, d.stock, d.activo ?? true]
    );
    res.status(201).json({ ...rows[0], precio: Number(rows[0].precio) });
  } catch (err) {
    if (err.code === '23505') return next(new HttpError(409, 'Ya existe un producto con ese SKU.'));
    next(err);
  }
});

router.patch('/admin/productos/:id', requiereAdmin, async (req, res, next) => {
  try {
    const id = v.id(req.params.id);
    const d = datosProducto(req.body || {}, true);
    const columnas = Object.keys(d);
    if (!columnas.length) throw new HttpError(400, 'No hay cambios para guardar.');
    const sets = columnas.map((c, i) => `${c} = $${i + 1}`);
    const { rows } = await pool.query(
      `UPDATE productos SET ${sets.join(', ')} WHERE id = $${columnas.length + 1} RETURNING *`,
      [...columnas.map((c) => d[c]), id]
    );
    if (!rows.length) throw new HttpError(404, 'Producto no encontrado.');
    res.json({ ...rows[0], precio: Number(rows[0].precio) });
  } catch (err) {
    if (err.code === '23505') return next(new HttpError(409, 'Ya existe un producto con ese SKU.'));
    next(err);
  }
});

router.delete('/admin/productos/:id', requiereAdmin, async (req, res, next) => {
  try {
    const id = v.id(req.params.id);
    try {
      const { rowCount } = await pool.query('DELETE FROM productos WHERE id = $1', [id]);
      if (!rowCount) throw new HttpError(404, 'Producto no encontrado.');
      res.json({ eliminado: true });
    } catch (err) {
      if (err.code !== '23503') throw err;
      // Tiene ventas registradas: no se borra (se perdería el historial), solo se oculta
      await pool.query('UPDATE productos SET activo = false WHERE id = $1', [id]);
      res.json({ eliminado: false, ocultado: true, mensaje: 'El producto tiene ventas registradas: se ocultó del catálogo.' });
    }
  } catch (err) { next(err); }
});

// ---------- Usuarios / clientes ----------
router.get('/admin/usuarios', requiereAdmin, async (req, res, next) => {
  try {
    const params = [];
    let where = '';
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      params.push(`%${req.query.q.trim().slice(0, 100)}%`);
      where = 'WHERE u.nombre ILIKE $1 OR u.email ILIKE $1 OR u.telefono ILIKE $1';
    }
    const { rows } = await pool.query(
      `SELECT u.id, u.nombre, u.email, u.telefono, u.direccion, u.rol, u.activo, u.creado_en, u.ultimo_acceso,
              COUNT(p.id) FILTER (WHERE p.estado <> 'CANCELADO')::int AS pedidos,
              COALESCE(SUM(p.total) FILTER (WHERE p.estado <> 'CANCELADO'), 0) AS total_gastado,
              MAX(p.creado_en) AS ultima_compra
         FROM usuarios u
         LEFT JOIN pedidos p ON p.usuario_id = u.id
         ${where}
        GROUP BY u.id
        ORDER BY u.creado_en DESC
        LIMIT 500`,
      params
    );
    res.json(rows.map((u) => ({ ...u, total_gastado: Number(u.total_gastado) })));
  } catch (err) { next(err); }
});

router.patch('/admin/usuarios/:id', requiereAdmin, async (req, res, next) => {
  try {
    const id = v.id(req.params.id);
    if (id === req.usuario.id) throw new HttpError(400, 'No puedes cambiar el rol ni bloquear tu propia cuenta.');
    const cambios = [];
    const params = [];
    if (req.body?.activo !== undefined) { params.push(req.body.activo === true); cambios.push(`activo = $${params.length}`); }
    if (req.body?.rol !== undefined) {
      if (!['CLIENTE', 'ADMIN'].includes(req.body.rol)) throw new HttpError(400, 'Rol no válido.');
      params.push(req.body.rol);
      cambios.push(`rol = $${params.length}`);
    }
    if (!cambios.length) throw new HttpError(400, 'No hay cambios para guardar.');
    params.push(id);
    const { rows } = await pool.query(
      `UPDATE usuarios SET ${cambios.join(', ')} WHERE id = $${params.length}
       RETURNING id, nombre, email, rol, activo`,
      params
    );
    if (!rows.length) throw new HttpError(404, 'Usuario no encontrado.');
    console.log(JSON.stringify({ evento: 'usuario_actualizado', usuario_id: id, admin_id: req.usuario.id, ...req.body }));
    res.json(rows[0]);
  } catch (err) { next(err); }
});

module.exports = router;
