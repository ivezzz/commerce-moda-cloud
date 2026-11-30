// backend/server.js - API REST de Killa Moda (Node.js + Express)
// rutas/auth.js    registro e inicio de sesión (roles CLIENTE / ADMIN)
// rutas/tienda.js  catálogo, métodos de pago, crear pedido, webhook de Mercado Pago
// rutas/cuenta.js  panel del cliente: perfil, contraseña, mis pedidos, pagos
// rutas/admin.js   panel del administrador: dashboard, pedidos, productos, usuarios
// Todo se publica en "/" y en "/api" (Nginx reenvía /api/* al backend).
const os = require('os');
const express = require('express');
const { pool, initDb } = require('./db');
const { HttpError } = require('./lib/errores');
const { asegurarAdmin } = require('./lib/auth');
const rutasAuth = require('./rutas/auth');
const rutasTienda = require('./rutas/tienda');
const rutasCuenta = require('./rutas/cuenta');
const rutasAdmin = require('./rutas/admin');

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true); // detrás de Nginx / Azure: la IP real viene en X-Forwarded-For
app.use(express.json({ limit: '100kb' }));

// ---------- Info de la réplica (para demostrar alta disponibilidad y balanceo) ----------
// En Azure Container Apps cada réplica tiene un nombre distinto (CONTAINER_APP_REPLICA_NAME).
const instancia = {
  tarea: process.env.CONTAINER_APP_REPLICA_NAME || os.hostname(),
  zona: process.env.ZONA || 'local',
};

// ---------- Log simple en JSON (Log Analytics lo recoge de la salida estándar) ----------
app.use((req, res, next) => {
  const inicio = Date.now();
  res.on('finish', () => {
    if (req.path.endsWith('/health')) return; // no llenar logs con health checks
    console.log(JSON.stringify({ metodo: req.method, ruta: req.originalUrl, estado: res.statusCode, ms: Date.now() - inicio }));
  });
  next();
});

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

router.use(rutasAuth);
router.use(rutasTienda);
router.use(rutasCuenta);
router.use(rutasAdmin);

app.use('/api', router);
app.use('/', router);

// ---------- Errores ----------
app.use((req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
  const status = err instanceof HttpError ? err.status : 500;
  if (status >= 500) console.error('[error]', err);
  res.status(status).json({ error: status >= 500 ? 'Error interno del servidor.' : err.message });
});

// ---------- Arranque y apagado ordenado ----------
async function main() {
  await initDb();
  await asegurarAdmin();
  const server = app.listen(PORT, () => console.log(`[api] Escuchando en puerto ${PORT} (zona: ${instancia.zona})`));

  // Azure/Docker envían SIGTERM antes de detener una réplica: terminamos lo pendiente y cerramos.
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

module.exports = { app };
