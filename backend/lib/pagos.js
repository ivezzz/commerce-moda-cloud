// backend/lib/pagos.js - Métodos de pago y pasarela Mercado Pago (Checkout Pro)
// Flujo con tarjeta:
//   1) La tienda crea una "preferencia" de cobro en Mercado Pago (API).
//   2) El cliente paga en la página segura de Mercado Pago (la tienda nunca ve la tarjeta).
//   3) Mercado Pago avisa (webhook) y/o el cliente vuelve a la tienda.
//   4) El backend CONSULTA el pago en la API de Mercado Pago con su token secreto y, si está
//      aprobado y el monto coincide, marca el pedido como PAGADO. Nunca se confía en el navegador.
const { pool } = require('../db');
const { HttpError } = require('./errores');
const P = require('./pedidos');

const API_MP = 'https://api.mercadopago.com';
const mpConfigurado = () => Boolean(process.env.MP_ACCESS_TOKEN);

// ---------- Métodos disponibles (según lo configurado en el servidor) ----------
function metodosDisponibles() {
  const metodos = [];
  if (mpConfigurado()) {
    metodos.push({
      id: 'MERCADO_PAGO', icono: '💳', nombre: 'Tarjeta de crédito o débito',
      detalle: process.env.MP_MODO === 'produccion'
        ? 'Pago seguro con Mercado Pago.'
        : 'Pago seguro con Mercado Pago (modo de prueba: usa tarjetas de prueba).',
      online: true,
    });
  }
  if (process.env.TIENDA_YAPE_NUMERO) {
    const titular = process.env.TIENDA_YAPE_TITULAR ? ` a nombre de ${process.env.TIENDA_YAPE_TITULAR}` : '';
    metodos.push({
      id: 'YAPE_PLIN', icono: '📱', nombre: 'Yape / Plin',
      detalle: `Yapea al ${process.env.TIENDA_YAPE_NUMERO}${titular} y registra tu N° de operación.`,
    });
  }
  if (process.env.TIENDA_CUENTA_BANCARIA) {
    metodos.push({
      id: 'TRANSFERENCIA', icono: '🏦', nombre: 'Transferencia bancaria',
      detalle: `${process.env.TIENDA_CUENTA_BANCARIA}. Luego registra tu N° de operación.`,
    });
  }
  metodos.push({
    id: 'CONTRA_ENTREGA', icono: '🚚', nombre: 'Pago contra entrega',
    detalle: 'Pagas en efectivo o Yape al recibir tu pedido.',
  });
  return metodos;
}

const metodoValido = (id) => metodosDisponibles().some((m) => m.id === id);

// ---------- URL pública de la tienda (para volver desde Mercado Pago) ----------
const HOST_PERMITIDO = /^(localhost(:\d+)?|127\.0\.0\.1(:\d+)?|[a-z0-9.-]+\.azurecontainerapps\.io)$/i;

function urlPublica(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  if (!HOST_PERMITIDO.test(host)) throw new HttpError(400, 'No se pudo determinar la dirección de la tienda.');
  const protocolo = /^(localhost|127\.0\.0\.1)/.test(host) ? 'http' : 'https';
  return `${protocolo}://${host}`;
}

// ---------- API de Mercado Pago ----------
async function llamarMP(ruta, opciones = {}) {
  let respuesta;
  try {
    respuesta = await fetch(API_MP + ruta, {
      ...opciones,
      headers: {
        Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
        ...(opciones.headers || {}),
      },
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    console.error(JSON.stringify({ evento: 'mp_sin_conexion', ruta, detalle: err.message }));
    throw new HttpError(502, 'No se pudo conectar con Mercado Pago. Intenta nuevamente.');
  }
  const datos = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) {
    console.error(JSON.stringify({ evento: 'mp_error', ruta, estado: respuesta.status, detalle: datos.message || datos.error }));
    throw new HttpError(502, 'Mercado Pago rechazó la solicitud. Intenta nuevamente en unos minutos.');
  }
  return datos;
}

async function crearPreferencia(pedido, baseUrl) {
  if (!mpConfigurado()) throw new HttpError(400, 'El pago con tarjeta no está disponible.');
  const conHttps = baseUrl.startsWith('https://');
  const cuerpo = {
    items: pedido.items.map((i) => ({
      id: String(i.producto_id),
      title: `${i.producto} (${i.talla}, ${i.color})`.slice(0, 250),
      quantity: i.cantidad,
      unit_price: Number(i.precio_unitario),
      currency_id: 'PEN',
    })),
    external_reference: pedido.codigo,
    statement_descriptor: 'KILLAMODA',
    back_urls: {
      success: `${baseUrl}/cuenta.html?pago=aprobado`,
      pending: `${baseUrl}/cuenta.html?pago=pendiente`,
      failure: `${baseUrl}/cuenta.html?pago=rechazado`,
    },
  };
  // En producción se envía el comprador. En modo de prueba NO: Mercado Pago exige que quien paga sea
  // una "cuenta de prueba" y el correo real del cliente provocaría el error "una de las partes es de prueba".
  if (process.env.MP_MODO === 'produccion') {
    cuerpo.payer = { name: pedido.cliente_nombre, email: pedido.cliente_email };
  }
  // Mercado Pago solo acepta retorno automático y avisos (webhook) hacia direcciones HTTPS públicas
  if (conHttps) {
    cuerpo.auto_return = 'approved';
    cuerpo.notification_url = `${baseUrl}/api/pagos/webhook/mercadopago`;
  }
  const preferencia = await llamarMP('/checkout/preferences', { method: 'POST', body: JSON.stringify(cuerpo) });
  // Con las credenciales de prueba actuales de Mercado Pago también se usa init_point
  // (el antiguo sandbox_init_point ya no funciona con las apps nuevas)
  const url = preferencia.init_point || preferencia.sandbox_init_point;
  await pool.query('UPDATE pedidos SET mp_preferencia_id = $1 WHERE id = $2', [preferencia.id, pedido.id]);
  return { url, preferencia_id: preferencia.id };
}

const obtenerPagoMP = (id) => llamarMP(`/v1/payments/${encodeURIComponent(id)}`);

async function buscarPagosMP(codigo) {
  const datos = await llamarMP(`/v1/payments/search?external_reference=${encodeURIComponent(codigo)}&sort=date_created&criteria=desc`);
  return Array.isArray(datos.results) ? datos.results : [];
}

// Aplica a la BD el resultado de un pago consultado en Mercado Pago
async function aplicarPagoMP(pago) {
  const codigo = pago?.external_reference;
  if (!codigo) return null;
  return P.enTransaccion(pool, async (client) => {
    const { rows } = await client.query('SELECT id, estado, total FROM pedidos WHERE codigo = $1 FOR UPDATE', [codigo]);
    if (!rows.length) return null;
    const pedido = rows[0];
    await client.query('UPDATE pedidos SET mp_pago_id = $1 WHERE id = $2', [String(pago.id), pedido.id]);

    if (pago.status === 'approved' && pedido.estado === 'PENDIENTE') {
      const montoOk = Math.abs(Number(pago.transaction_amount) - Number(pedido.total)) < 0.01;
      if (!montoOk) {
        await P.registrarHistorial(client, pedido.id, 'PENDIENTE',
          `Pago ${pago.id} aprobado por un monto distinto (S/ ${pago.transaction_amount}). Revisar.`);
        return { pedido_id: pedido.id, estado_pago: 'monto_distinto' };
      }
      await client.query(
        "UPDATE pedidos SET estado = 'PAGADO', referencia_pago = $1, actualizado_en = now() WHERE id = $2",
        [`MP-${pago.id}`, pedido.id]
      );
      await P.registrarHistorial(client, pedido.id, 'PAGADO', `Pago aprobado por Mercado Pago (operación ${pago.id})`);
    }
    return { pedido_id: pedido.id, estado_pago: pago.status };
  });
}

// Verifica un pedido: con el payment_id que trajo el navegador o buscando por código
async function verificarPagoPedido(pedido, paymentId) {
  if (!mpConfigurado()) throw new HttpError(400, 'Mercado Pago no está configurado.');
  let pago = null;
  if (paymentId && /^\d{1,20}$/.test(String(paymentId))) {
    pago = await obtenerPagoMP(paymentId);
    if (pago.external_reference !== pedido.codigo) throw new HttpError(400, 'El pago no corresponde a este pedido.');
  } else {
    const pagos = await buscarPagosMP(pedido.codigo);
    pago = pagos.find((p) => p.status === 'approved') || pagos[0] || null;
  }
  if (!pago) return { estado_pago: 'sin_pago' };
  return (await aplicarPagoMP(pago)) || { estado_pago: pago.status };
}

module.exports = {
  mpConfigurado, metodosDisponibles, metodoValido, urlPublica,
  crearPreferencia, obtenerPagoMP, aplicarPagoMP, verificarPagoPedido,
};
