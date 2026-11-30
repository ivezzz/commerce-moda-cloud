// backend/db.js - Conexión a PostgreSQL (local con Docker o Azure Database for PostgreSQL)
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

// DB_SSL controla el cifrado (TLS) de la conexión a PostgreSQL:
//   "false"     -> sin TLS (solo local con docker-compose)
//   "true"      -> TLS verificando el certificado del servidor (Azure)
//   "no-verify" -> TLS sin verificar el certificado (solo si "true" diera error)
function configurarSSL() {
  const modo = process.env.DB_SSL || 'false';
  if (modo === 'true') return { rejectUnauthorized: true };
  if (modo === 'no-verify') return { rejectUnauthorized: false };
  return false;
}

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'tienda',
  user: process.env.DB_USER || 'tienda',
  password: process.env.DB_PASSWORD, // viene de .env (local) o de Azure Key Vault (nube)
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
