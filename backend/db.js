// backend/db.js - Conexión a PostgreSQL (local con Docker o RDS en AWS)
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

// En AWS (RDS) la conexión va cifrada con TLS y se verifica el certificado de Amazon.
// El certificado se descarga dentro de la imagen Docker (ver Dockerfile).
function configurarSSL() {
  if (process.env.DB_SSL !== 'true') return false;
  const caPath = path.join(__dirname, 'certs', 'rds-global-bundle.pem');
  if (fs.existsSync(caPath)) {
    return { ca: fs.readFileSync(caPath, 'utf8'), rejectUnauthorized: true };
  }
  console.warn('[db] No se encontró el certificado de RDS; se usa TLS sin verificar.');
  return { rejectUnauthorized: false };
}

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'tienda',
  user: process.env.DB_USER || 'tienda',
  password: process.env.DB_PASSWORD, // viene de .env (local) o de Secrets Manager (AWS)
  ssl: configurarSSL(),
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => console.error('[db] Error inesperado en el pool:', err.message));

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Crea tablas y datos de ejemplo. Usa un "candado" de PostgreSQL para que,
// si arrancan 2 contenedores a la vez (alta disponibilidad), no choquen.
async function initDb({ intentos = 10, pausaMs = 3000 } = {}) {
  const sql = fs.readFileSync(path.join(__dirname, 'sql', 'init.sql'), 'utf8');
  for (let i = 1; i <= intentos; i++) {
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(20261129)');
      await client.query(sql);
      await client.query('COMMIT');
      console.log('[db] Esquema y datos iniciales listos.');
      return;
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error(`[db] Intento ${i}/${intentos} falló: ${err.message}`);
      if (i === intentos) throw err;
      await esperar(pausaMs);
    } finally {
      if (client) client.release();
    }
  }
}

module.exports = { pool, initDb };
