// backend/server.js - API REST de Killa Moda (Node.js + Express)
// Endpoints: GET /health, GET /productos, POST /pedidos, GET /pedidos
// Se publican en "/" y en "/api" (el ALB de AWS envía /api/* al backend).
const os = require('os');
const express = require('express');
const { pool, initDb } = require('./db');

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

// ---------- Info de la instancia (para demostrar alta disponibilidad) ----------
const instancia = { tarea: os.hostname(), zona: 'local' };
async function cargarMetadataECS() {
  // En ECS Fargate existe esta variable; devuelve la zona de disponibilidad de la tarea.
  const uri = process.env.ECS_CONTAINER_METADATA_URI_V4;
  if (!uri) return;
  try {
    const r = await fetch(`${uri}/task`);
    const data = await r.json();
    instancia.zona = data.AvailabilityZone || 'desconocida';
    instancia.tarea = (data.TaskARN || '').split('/').pop().slice(0, 8) || instancia.tarea;
  } catch (err) {
    console.warn('[ecs] No se pudo leer la metadata:', err.message);
  }
}

// ---------- Log simple en JSON (CloudWatch lo recoge de la salida estándar) ----------
app.use((req, res, next) => {
  const inicio = Date.now();
  res.on('finish', () => {
    if (req.path.endsWith('/health')) return; // no llenar logs con health checks
    console.log(JSON.stringify({ metodo: req.method, ruta: req.originalUrl, estado: res.statusCode, ms: Date.now() - inicio }));
  });
  next();
});

// ---------- Utilidades ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const aCentimos = (v) => Math.round(Number(v) * 100);
const aSoles = (c) => (c / 100).toFixed(2);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function ocultarEmail(email) {
  const [usuario, dominio] = String(email).split('@');
  if (!dominio) return '***';
  return `${usuario.slice(0, 2)}***@${dominio}`;
}

function validarPedido(body) {
  const nombre = typeof body?.cliente_nombre === 'string' ? body.cliente_nombre.trim() : '';
  const email = typeof body?.cliente_email === 'string' ? body.cliente_email.trim().toLowerCase() : '';
  if (nombre.length < 2 || nombre.length > 100) throw new HttpError(400, 'El nombre debe tener entre 2 y 100 caracteres.');
  if (!EMAIL_RE.test(email) || email.length > 150) throw new HttpError(400, 'El correo no es válido.');
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 20) {
    throw new HttpError(400, 'El pedido debe tener entre 1 y 20 productos.');
  }
  // Junta cantidades si el mismo producto viene repetido
  const cantidades = new Map();
  for (const item of body.items) {
    const id = Number(item?.producto_id);
    const cant = Number(item?.cantidad);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'producto_id inválido.');
    if (!Number.isInteger(cant) || cant < 1 || cant > 10) throw new HttpError(400, 'La cantidad debe ser de 1 a 10.');
    cantidades.set(id, (cantidades.get(id) || 0) + cant);
  }
  return { nombre, email, cantidades };
}

// ---------- Rutas ----------
const router = express.Router();

router.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'ok', ...instancia });
  } catch (err) {
    res.status(503).json({ status: 'error', db: 'sin conexión', ...instancia });
  }
});

router.get('/productos', async (req, res, next) => {
  try {
    const params = [];
    let filtro = '';
    if (typeof req.query.categoria === 'string' && req.query.categoria.trim()) {
      params.push(req.query.categoria.trim());
      filtro = 'WHERE categoria = $1';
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

router.post('/pedidos', async (req, res, next) => {
  let client;
  try {
    const { nombre, email, cantidades } = validarPedido(req.body);
    const ids = [...cantidades.keys()];
    client = await pool.connect();
    await client.query('BEGIN');

    // Bloquea las filas para que dos compras simultáneas no vendan el mismo stock
    const { rows: productos } = await client.query(
      'SELECT id, nombre, talla, color, precio, stock FROM productos WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
      [ids]
    );
    if (productos.length !== ids.length) throw new HttpError(400, 'Algún producto no existe.');

    let totalCent = 0;
    const lineas = productos.map((p) => {
      const cantidad = cantidades.get(p.id);
      if (p.stock < cantidad) {
        throw new HttpError(409, `Stock insuficiente para ${p.nombre} (${p.color}, ${p.talla}). Disponible: ${p.stock}.`);
      }
      const precioCent = aCentimos(p.precio);
      totalCent += precioCent * cantidad;
      return { ...p, cantidad, precioCent };
    });

    const { rows: [pedido] } = await client.query(
      'INSERT INTO pedidos (cliente_nombre, cliente_email, total) VALUES ($1, $2, $3) RETURNING id, estado, creado_en',
      [nombre, email, aSoles(totalCent)]
    );
    for (const l of lineas) {
      await client.query(
        'INSERT INTO detalle_pedido (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES ($1, $2, $3, $4, $5)',
        [pedido.id, l.id, l.cantidad, aSoles(l.precioCent), aSoles(l.precioCent * l.cantidad)]
      );
      await client.query('UPDATE productos SET stock = stock - $1 WHERE id = $2', [l.cantidad, l.id]);
    }
    await client.query('COMMIT');

    res.status(201).json({
      id: pedido.id,
      estado: pedido.estado,
      creado_en: pedido.creado_en,
      total: Number(aSoles(totalCent)),
      items: lineas.map((l) => ({ producto_id: l.id, nombre: l.nombre, talla: l.talla, color: l.color, cantidad: l.cantidad })),
    });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    if (client) client.release();
  }
});

router.get('/pedidos', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT p.id, p.cliente_nombre, p.cliente_email, p.total, p.estado, p.creado_en,
              COALESCE(json_agg(json_build_object(
                  'producto', pr.nombre, 'talla', pr.talla, 'color', pr.color,
                  'cantidad', d.cantidad, 'precio_unitario', d.precio_unitario, 'subtotal', d.subtotal
              ) ORDER BY d.id) FILTER (WHERE d.id IS NOT NULL), '[]') AS items
         FROM pedidos p
         LEFT JOIN detalle_pedido d ON d.pedido_id = p.id
         LEFT JOIN productos pr     ON pr.id = d.producto_id
        GROUP BY p.id
        ORDER BY p.id DESC
        LIMIT 50`
    );
    // Por privacidad, el correo se devuelve parcialmente oculto
    res.json(rows.map((p) => ({ ...p, total: Number(p.total), cliente_email: ocultarEmail(p.cliente_email) })));
  } catch (err) { next(err); }
});

app.use('/api', router);
app.use('/', router);

// ---------- Errores ----------
app.use((req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
  const status = err.status || 500;
  if (status >= 500) console.error('[error]', err);
  res.status(status).json({ error: status >= 500 ? 'Error interno del servidor.' : err.message });
});

// ---------- Arranque y apagado ordenado ----------
async function main() {
  await cargarMetadataECS();
  await initDb();
  const server = app.listen(PORT, () => console.log(`[api] Escuchando en puerto ${PORT} (zona: ${instancia.zona})`));

  // ECS envía SIGTERM antes de detener una tarea: terminamos lo pendiente y cerramos.
  const apagar = (senal) => {
    console.log(`[api] ${senal} recibido, cerrando...`);
    server.close(() => pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => apagar('SIGTERM'));
  process.on('SIGINT', () => apagar('SIGINT'));
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[api] No se pudo iniciar:', err.message);
    process.exit(1);
  });
}

module.exports = { app, validarPedido, ocultarEmail };
