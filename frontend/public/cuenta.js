// frontend/public/cuenta.js - Panel del cliente: resumen, mis pedidos (pagos y seguimiento), datos y seguridad
'use strict';

if (!leerSesion()) location.replace('index.html#ingresar');

const estadoCuenta = { pedidos: [], metodos: [], filtro: 'TODOS' };

function avisar(texto, tipo = 'ok') {
  const toast = $('#aviso-flotante');
  toast.textContent = texto;
  toast.className = `toast toast--${tipo}`;
  toast.hidden = false;
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => { toast.hidden = true; }, 4000);
}

// ---------- Navegación entre secciones ----------
const SECCIONES = ['resumen', 'pedidos', 'perfil', 'seguridad'];
function mostrarSeccion() {
  const actual = SECCIONES.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'resumen';
  for (const s of SECCIONES) $(`#sec-${s}`).hidden = s !== actual;
  document.querySelectorAll('[data-seccion]').forEach((a) => a.classList.toggle('activo', a.dataset.seccion === actual));
}

// ---------- Cabecera y datos del usuario ----------
function pintarUsuario() {
  const u = leerSesion().usuario;
  pintarMenuUsuario($('#menu-usuario'));
  $('#avatar').textContent = iniciales(u.nombre);
  $('#nombre-usuario').textContent = u.nombre;
  $('#email-usuario').textContent = u.email;
  $('#saludo').textContent = `Hola, ${u.nombre.split(' ')[0]} 👋`;
  $('#enlace-admin').hidden = u.rol !== 'ADMIN';
  $('#nota-admin').hidden = u.rol !== 'ADMIN';
  $('#form-password').hidden = u.rol === 'ADMIN';
  const f = $('#form-perfil');
  f.elements.nombre.value = u.nombre;
  f.elements.email.value = u.email;
  f.elements.telefono.value = u.telefono || '';
  f.elements.direccion.value = u.direccion || '';
}

// ---------- Tarjeta de pedido ----------
const ETAPAS = [
  { estado: 'PENDIENTE', texto: 'Recibido' },
  { estado: 'PAGADO', texto: 'Pago confirmado' },
  { estado: 'ENVIADO', texto: 'Enviado' },
  { estado: 'ENTREGADO', texto: 'Entregado' },
];

function progreso(estadoActual) {
  const indice = ETAPAS.findIndex((e) => e.estado === estadoActual);
  return el('ol', { class: 'etapas' },
    ...ETAPAS.map((e, i) => el('li', { class: i < indice ? 'hecho' : i === indice ? 'actual' : '', text: e.texto }))
  );
}

function cajaPago(p) {
  if (p.estado !== 'PENDIENTE') {
    return p.referencia_pago ? el('p', { class: 'pago-info pago-info--ok', text: `✓ Pago registrado · Ref. ${p.referencia_pago}` }) : null;
  }
  if (p.metodo_pago === 'MERCADO_PAGO') {
    return el('div', { class: 'pago-info' },
      el('p', {}, el('strong', { text: 'Pago pendiente con tarjeta. ' }), 'Complétalo en la página segura de Mercado Pago.'),
      el('div', { class: 'pago-info__acciones' },
        el('button', { class: 'btn', type: 'button', text: '💳 Pagar ahora', onclick: () => pagarAhora(p) }),
        el('button', { class: 'btn btn--claro', type: 'button', text: 'Ya pagué, verificar', onclick: () => verificarPago(p) })
      )
    );
  }
  if (['YAPE_PLIN', 'TRANSFERENCIA'].includes(p.metodo_pago)) {
    if (p.referencia_pago) {
      return el('p', { class: 'pago-info', text: `⏳ Reportaste tu pago (operación ${p.referencia_pago}). Lo estamos verificando.` });
    }
    const metodo = estadoCuenta.metodos.find((m) => m.id === p.metodo_pago);
    const input = el('input', { type: 'text', maxlength: '40', placeholder: 'N° de operación', 'aria-label': 'Número de operación' });
    return el('div', { class: 'pago-info' },
      el('p', {}, el('strong', { text: 'Pago pendiente. ' }), metodo ? metodo.detalle : 'Realiza tu pago y registra el N° de operación.'),
      el('div', { class: 'pago-info__acciones' },
        input,
        el('button', { class: 'btn', type: 'button', text: 'Reportar pago', onclick: () => reportarPago(p, input.value) })
      )
    );
  }
  if (p.metodo_pago === 'CONTRA_ENTREGA') {
    return el('p', { class: 'pago-info', text: '🚚 Pagarás al recibir tu pedido.' });
  }
  return null;
}

function tarjetaPedido(p) {
  const cancelable = ['PENDIENTE', 'PAGADO'].includes(p.estado);
  return el('article', { class: `pedido pedido--${(ESTADOS_INFO[p.estado] || {}).clase || ''}` },
    el('header', { class: 'pedido__cabecera' },
      el('div', {},
        el('strong', { class: 'pedido__codigo', text: p.codigo }),
        el('small', { text: ` · ${fechaCorta(p.creado_en)}` })
      ),
      insigniaEstado(p.estado)
    ),
    p.estado === 'CANCELADO'
      ? el('p', { class: 'pedido__cancelado', text: 'Este pedido fue cancelado. Las prendas volvieron al stock.' })
      : progreso(p.estado),
    cajaPago(p),
    el('ul', { class: 'pedido__items' },
      ...p.items.map((i) => el('li', {},
        el('span', {}, puntoColor(i.color_hex), ` ${i.cantidad}× ${i.producto} · ${i.talla}, ${i.color}`),
        el('span', { text: soles(i.subtotal) })
      ))
    ),
    el('div', { class: 'pedido__pie' },
      el('div', {},
        el('p', {}, el('strong', { text: 'Total: ' }), soles(p.total)),
        el('p', { class: 'aviso', text: `${p.metodo_pago_texto} · Entrega: ${p.direccion || '—'}` })
      ),
      cancelable && el('button', {
        class: 'btn btn--peligro', type: 'button', text: 'Cancelar pedido',
        onclick: () => cancelarPedido(p),
      })
    ),
    el('details', { class: 'pedido__historial' },
      el('summary', { text: 'Ver seguimiento' }),
      lineaDeTiempo(p.historial)
    )
  );
}

// ---------- Acciones sobre pedidos ----------
async function pagarAhora(p) {
  try {
    const { url } = await api(`/cuenta/pedidos/${p.id}/pagar`, { method: 'POST', body: '{}' });
    location.href = url;
  } catch (e) { avisar(e.message, 'error'); }
}

async function verificarPago(p, paymentId) {
  try {
    const r = await api(`/cuenta/pedidos/${p.id}/verificar-pago`, {
      method: 'POST', body: JSON.stringify(paymentId ? { payment_id: paymentId } : {}),
    });
    const mensajes = {
      approved: ['✓ ¡Pago aprobado! Ya estamos preparando tu pedido.', 'ok'],
      pending: ['⏳ Tu pago está en proceso. Te avisaremos cuando se confirme.', 'info'],
      in_process: ['⏳ Tu pago está en revisión por Mercado Pago.', 'info'],
      rejected: ['✕ El pago fue rechazado. Puedes intentarlo de nuevo con "Pagar ahora".', 'error'],
      sin_pago: ['Aún no encontramos un pago para este pedido.', 'info'],
    };
    const [texto, tipo] = mensajes[r.estado_pago] || [`Estado del pago: ${r.estado_pago}`, 'info'];
    avisar(texto, tipo);
    await cargarPedidos();
    return r;
  } catch (e) { avisar(e.message, 'error'); return null; }
}

async function reportarPago(p, operacion) {
  try {
    await api(`/cuenta/pedidos/${p.id}/comprobante`, { method: 'POST', body: JSON.stringify({ operacion }) });
    avisar('¡Gracias! Registramos tu N° de operación. Lo verificaremos pronto.');
    await cargarPedidos();
  } catch (e) { avisar(e.message, 'error'); }
}

async function cancelarPedido(p) {
  if (!confirm(`¿Seguro que quieres cancelar el pedido ${p.codigo}?`)) return;
  try {
    await api(`/cuenta/pedidos/${p.id}/cancelar`, { method: 'POST', body: '{}' });
    avisar(`Pedido ${p.codigo} cancelado.`);
    await cargarPedidos();
  } catch (e) { avisar(e.message, 'error'); }
}

// ---------- Listados ----------
const FILTROS = [
  { id: 'TODOS', texto: 'Todos', incluye: () => true },
  { id: 'CURSO', texto: 'En curso', incluye: (p) => ['PENDIENTE', 'PAGADO', 'ENVIADO'].includes(p.estado) },
  { id: 'ENTREGADO', texto: 'Entregados', incluye: (p) => p.estado === 'ENTREGADO' },
  { id: 'CANCELADO', texto: 'Cancelados', incluye: (p) => p.estado === 'CANCELADO' },
];

function pintarPedidos() {
  $('#filtro-pedidos').replaceChildren(...FILTROS.map((f) => el('button', {
    class: 'btn btn--claro' + (f.id === estadoCuenta.filtro ? ' activo' : ''), type: 'button',
    text: `${f.texto} (${estadoCuenta.pedidos.filter(f.incluye).length})`,
    onclick: () => { estadoCuenta.filtro = f.id; pintarPedidos(); },
  })));
  const filtro = FILTROS.find((f) => f.id === estadoCuenta.filtro);
  const lista = estadoCuenta.pedidos.filter(filtro.incluye);
  $('#lista-pedidos').replaceChildren(...(lista.length ? lista.map(tarjetaPedido) : [
    el('div', { class: 'vacio' },
      el('p', { text: estadoCuenta.pedidos.length ? 'No hay pedidos en esta categoría.' : 'Aún no has hecho pedidos.' }),
      el('a', { class: 'btn btn--claro', href: 'index.html#catalogo', text: 'Ir al catálogo' })
    ),
  ]));
}

function pintarResumen() {
  const validos = estadoCuenta.pedidos.filter((p) => p.estado !== 'CANCELADO');
  const enCurso = estadoCuenta.pedidos.filter((p) => ['PENDIENTE', 'PAGADO', 'ENVIADO'].includes(p.estado));
  const total = validos.reduce((s, p) => s + p.total, 0);
  const u = leerSesion().usuario;
  const kpi = (titulo, valor, detalle) => el('div', { class: 'kpi' },
    el('span', { class: 'kpi__titulo', text: titulo }), el('strong', { class: 'kpi__valor', text: valor }),
    detalle && el('small', { class: 'kpi__detalle', text: detalle }));
  $('#kpis-cliente').replaceChildren(
    kpi('Pedidos realizados', String(validos.length)),
    kpi('En curso', String(enCurso.length), enCurso.length ? 'Revisa su estado en "Mis pedidos"' : null),
    kpi('Total comprado', soles(total)),
    kpi('Miembro desde', u.creado_en ? new Date(u.creado_en).toLocaleDateString('es-PE', { month: 'long', year: 'numeric' }) : '—')
  );
  const ultimo = estadoCuenta.pedidos[0];
  $('#ultimo-pedido').replaceChildren(ultimo ? tarjetaPedido(ultimo) : el('div', { class: 'vacio' },
    el('p', { text: 'Todavía no tienes pedidos. ¡Descubre nuestra colección!' }),
    el('a', { class: 'btn', href: 'index.html#catalogo', text: 'Ver catálogo' })
  ));
}

async function cargarPedidos() {
  try {
    estadoCuenta.pedidos = await api('/cuenta/pedidos');
    pintarPedidos();
    pintarResumen();
  } catch (e) {
    if (e.status === 401) return location.replace('index.html#ingresar');
    $('#lista-pedidos').replaceChildren(el('p', { class: 'mensaje error', text: e.message }));
  }
}

// ---------- Regreso desde Mercado Pago ----------
async function procesarRetornoDePago() {
  const q = new URLSearchParams(location.search);
  if (!q.has('pago')) return;
  history.replaceState(null, '', `${location.pathname}#pedidos`);
  mostrarSeccion();
  const codigo = q.get('external_reference');
  const pedido = estadoCuenta.pedidos.find((p) => p.codigo === codigo);
  const aviso = $('#aviso-pago');
  aviso.hidden = false;
  if (!pedido) {
    aviso.className = 'aviso-pago aviso-pago--info';
    aviso.textContent = 'Volviste de Mercado Pago. Revisa el estado de tu pedido abajo.';
    return;
  }
  aviso.className = 'aviso-pago aviso-pago--info';
  aviso.textContent = `Verificando el pago del pedido ${pedido.codigo} con Mercado Pago...`;
  const r = await verificarPago(pedido, q.get('payment_id') || q.get('collection_id'));
  const textos = {
    approved: [`✓ ¡Pago aprobado! Tu pedido ${pedido.codigo} está confirmado.`, 'ok'],
    rejected: ['✕ El pago fue rechazado. Puedes intentarlo nuevamente con "Pagar ahora".', 'error'],
  };
  const [texto, tipo] = textos[r && r.estado_pago] || [`Tu pago está en proceso (${(r && r.estado_pago) || 'pendiente'}).`, 'info'];
  aviso.className = `aviso-pago aviso-pago--${tipo}`;
  aviso.textContent = texto;
}

// ---------- Formularios ----------
async function guardarPerfil(evento) {
  evento.preventDefault();
  const f = evento.target;
  const mensaje = f.querySelector('.mensaje');
  mensaje.className = 'mensaje';
  try {
    const u = await api('/cuenta/perfil', {
      method: 'PATCH',
      body: JSON.stringify({ nombre: f.elements.nombre.value, telefono: f.elements.telefono.value, direccion: f.elements.direccion.value }),
    });
    actualizarUsuario(u);
    pintarUsuario();
    mensaje.textContent = 'Datos guardados.';
    mensaje.classList.add('ok');
  } catch (e) {
    mensaje.textContent = e.message;
    mensaje.classList.add('error');
  }
}

async function cambiarPassword(evento) {
  evento.preventDefault();
  const f = evento.target;
  const mensaje = f.querySelector('.mensaje');
  mensaje.className = 'mensaje';
  if (f.elements.nueva.value !== f.elements.nueva2.value) {
    mensaje.textContent = 'Las contraseñas nuevas no coinciden.';
    mensaje.classList.add('error');
    return;
  }
  try {
    await api('/cuenta/password', {
      method: 'POST',
      body: JSON.stringify({ actual: f.elements.actual.value, nueva: f.elements.nueva.value }),
    });
    f.reset();
    mensaje.textContent = 'Contraseña actualizada.';
    mensaje.classList.add('ok');
  } catch (e) {
    mensaje.textContent = e.message;
    mensaje.classList.add('error');
  }
}

// ---------- Inicio ----------
window.addEventListener('hashchange', mostrarSeccion);
$('#btn-salir').addEventListener('click', () => cerrarSesion('index.html'));
$('#btn-recargar').addEventListener('click', cargarPedidos);
$('#form-perfil').addEventListener('submit', guardarPerfil);
$('#form-password').addEventListener('submit', cambiarPassword);

(async function iniciar() {
  if (!leerSesion()) return;
  pintarUsuario();
  mostrarSeccion();
  const sesion = await validarSesion();
  if (!sesion) return location.replace('index.html#ingresar');
  pintarUsuario();
  try { estadoCuenta.metodos = (await pedirApi('/config/pagos')).metodos; } catch { /* sin métodos */ }
  await cargarPedidos();
  await procesarRetornoDePago();
})();
