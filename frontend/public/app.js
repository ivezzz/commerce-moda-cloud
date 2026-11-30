// frontend/public/app.js - Tienda Killa Moda: catálogo, carrito, cuentas y checkout con pago
// Usa las funciones de comun.js (el, $, soles, api, leerSesion, pintarMenuUsuario, ...)
'use strict';

const estado = { grupos: [], porId: new Map(), categoria: 'Todas', carrito: [], repintar: [], metodos: [] };

// El carrito se conserva al recargar o al ir a "Mi cuenta"
const CLAVE_CARRITO = 'killa_carrito';
function guardarCarrito() {
  try { localStorage.setItem(CLAVE_CARRITO, JSON.stringify(estado.carrito)); } catch { /* sin almacenamiento */ }
}
function cargarCarritoGuardado() {
  try {
    const datos = JSON.parse(localStorage.getItem(CLAVE_CARRITO) || '[]');
    if (Array.isArray(datos)) estado.carrito = datos.filter((i) => Number.isInteger(i.producto_id) && Number.isInteger(i.cantidad));
  } catch { /* datos corruptos: carrito vacío */ }
}

// ---------- Dibujo de la prenda, pintado con el color elegido ----------
const SVG_NS = 'http://www.w3.org/2000/svg';
const FORMAS = {
  Vestidos: 'M38 6 H62 L60 30 L82 94 H18 L40 30 Z',
  defecto: 'M30 10 L40 6 Q50 16 60 6 L70 10 L92 28 L81 43 L72 37 V94 H28 V37 L19 43 L8 28 Z',
};
function prenda(categoria, colorHex) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', FORMAS[categoria] || FORMAS.defecto);
  path.setAttribute('fill', colorHex);
  path.setAttribute('stroke', 'rgba(0,0,0,.25)');
  path.setAttribute('stroke-width', '1.5');
  svg.append(path);
  return svg;
}

// La API devuelve una fila por variante (talla/color); aquí se agrupan por prenda
function agrupar(productos) {
  const mapa = new Map();
  for (const p of productos) {
    if (!mapa.has(p.nombre)) {
      mapa.set(p.nombre, { nombre: p.nombre, descripcion: p.descripcion, categoria: p.categoria, variantes: [] });
    }
    mapa.get(p.nombre).variantes.push(p);
  }
  return [...mapa.values()];
}

// ---------- Tarjeta de producto ----------
function tarjeta(grupo) {
  const colores = [...new Map(grupo.variantes.map((v) => [v.color, v.color_hex])).entries()];
  const conStock = grupo.variantes.find((v) => v.stock > 0);
  const sel = { color: (conStock || grupo.variantes[0]).color, talla: null };

  const imagen = el('div', { class: 'producto__imagen' });
  const etiquetaColor = el('span', { class: 'etiqueta' });
  const cajaColores = el('div', { class: 'opciones' });
  const cajaTallas = el('div', { class: 'opciones' });
  const precio = el('span', { class: 'precio' });
  const stock = el('span', { class: 'stock' });
  const boton = el('button', { class: 'btn', type: 'button', text: 'Agregar' });

  const variante = () => grupo.variantes.find((v) => v.color === sel.color && v.talla === sel.talla);

  function pintar() {
    const delColor = grupo.variantes.filter((v) => v.color === sel.color);
    if (!delColor.some((v) => v.talla === sel.talla)) {
      sel.talla = (delColor.find((v) => v.stock > 0) || delColor[0]).talla;
    }
    const hex = colores.find(([nombre]) => nombre === sel.color)[1];
    imagen.replaceChildren(prenda(grupo.categoria, hex));
    etiquetaColor.textContent = `Color: ${sel.color}`;

    cajaColores.replaceChildren(...colores.map(([nombre, colorHex]) => {
      const b = el('button', {
        class: 'color' + (nombre === sel.color ? ' activo' : ''),
        type: 'button', title: nombre, 'aria-label': `Color ${nombre}`,
        onclick: () => { sel.color = nombre; pintar(); },
      });
      b.style.backgroundColor = colorHex;
      return b;
    }));

    cajaTallas.replaceChildren(...delColor.map((v) => el('button', {
      class: 'talla' + (v.talla === sel.talla ? ' activo' : '') + (v.stock === 0 ? ' agotada' : ''),
      type: 'button', text: v.talla,
      onclick: () => { sel.talla = v.talla; pintar(); },
    })));

    const v = variante();
    const disponible = v.stock - cantidadEnCarrito(v.id);
    precio.textContent = soles(v.precio);
    stock.textContent = v.stock === 0 ? 'Agotado' : `${Math.max(disponible, 0)} disponibles`;
    stock.className = 'stock ' + (disponible > 0 ? 'ok' : 'no');
    boton.disabled = disponible <= 0;
  }

  boton.addEventListener('click', () => agregarAlCarrito(variante()));
  estado.repintar.push(pintar);
  pintar();

  return el('article', { class: 'producto' },
    imagen,
    el('div', { class: 'producto__cuerpo' },
      el('span', { class: 'producto__categoria', text: grupo.categoria }),
      el('h3', { class: 'producto__nombre', text: grupo.nombre }),
      el('p', { class: 'producto__desc', text: grupo.descripcion || '' }),
      etiquetaColor, cajaColores,
      el('span', { class: 'etiqueta', text: 'Talla' }), cajaTallas,
      el('div', { class: 'producto__pie' }, el('div', {}, precio, el('br'), stock), boton)
    )
  );
}

// ---------- Catálogo ----------
function pintarFiltros() {
  const categorias = ['Todas', ...new Set(estado.grupos.map((g) => g.categoria))];
  $('#filtros').replaceChildren(...categorias.map((c) => el('button', {
    class: 'btn btn--claro' + (c === estado.categoria ? ' activo' : ''),
    type: 'button', text: c,
    onclick: () => { estado.categoria = c; pintarFiltros(); pintarCatalogo(); },
  })));
}

function pintarCatalogo() {
  estado.repintar = [];
  const grupos = estado.grupos.filter((g) => estado.categoria === 'Todas' || g.categoria === estado.categoria);
  $('#grilla').replaceChildren(...grupos.map(tarjeta));
}

async function cargarProductos() {
  const aviso = $('#estado-catalogo');
  try {
    const productos = await pedirApi('/productos');
    estado.porId = new Map(productos.map((p) => [p.id, p]));
    estado.grupos = agrupar(productos);
    aviso.hidden = true;
    pintarFiltros();
    pintarCatalogo();
  } catch (e) {
    aviso.hidden = false;
    aviso.textContent = `No se pudo cargar el catálogo: ${e.message}`;
  }
}

// ---------- Carrito ----------
function cantidadEnCarrito(id) {
  const item = estado.carrito.find((x) => x.producto_id === id);
  return item ? item.cantidad : 0;
}

function agregarAlCarrito(v) {
  const item = estado.carrito.find((x) => x.producto_id === v.id);
  if (item) {
    if (item.cantidad < Math.min(v.stock, 10)) item.cantidad++;
  } else if (v.stock > 0) {
    estado.carrito.push({ producto_id: v.id, nombre: v.nombre, talla: v.talla, color: v.color, color_hex: v.color_hex, precio: v.precio, cantidad: 1 });
  }
  actualizarCarrito();
}

function cambiarCantidad(id, delta) {
  const item = estado.carrito.find((x) => x.producto_id === id);
  if (!item) return;
  const producto = estado.porId.get(id);
  const maximo = Math.min(producto ? producto.stock : 0, 10);
  item.cantidad = Math.min(item.cantidad + delta, maximo);
  if (item.cantidad <= 0) estado.carrito = estado.carrito.filter((x) => x.producto_id !== id);
  actualizarCarrito();
}

function actualizarCarrito() {
  // Quita del carrito lo que ya no tiene stock (por ejemplo, tras recargar el catálogo)
  if (estado.porId.size) estado.carrito = estado.carrito.filter((i) => {
    const p = estado.porId.get(i.producto_id);
    if (!p || p.stock === 0) return false;
    i.cantidad = Math.min(i.cantidad, p.stock, 10);
    return true;
  });

  const unidades = estado.carrito.reduce((s, i) => s + i.cantidad, 0);
  const total = estado.carrito.reduce((s, i) => s + i.precio * i.cantidad, 0);
  $('#contador').textContent = String(unidades);
  $('#total').textContent = soles(total);

  const lista = $('#lista-carrito');
  if (!estado.carrito.length) {
    lista.replaceChildren(el('li', { class: 'aviso', text: 'Tu carrito está vacío.' }));
  } else {
    lista.replaceChildren(...estado.carrito.map((i) => el('li', { class: 'carrito__item' },
      el('div', {}, el('strong', { text: i.nombre }), el('br'),
        el('small', {}, puntoColor(i.color_hex), ` Talla ${i.talla} · ${i.color}`)),
      el('strong', { text: soles(i.precio * i.cantidad) }),
      el('div', { class: 'cantidad' },
        el('button', { type: 'button', text: '−', 'aria-label': 'Quitar uno', onclick: () => cambiarCantidad(i.producto_id, -1) }),
        el('span', { text: String(i.cantidad) }),
        el('button', { type: 'button', text: '+', 'aria-label': 'Agregar uno', onclick: () => cambiarCantidad(i.producto_id, 1) })
      )
    )));
  }
  estado.repintar.forEach((f) => f());
  guardarCarrito();
}

function abrirCarrito(abrir) {
  if (abrir) pintarCheckout();
  $('#carrito').classList.toggle('abierto', abrir);
  $('#carrito').setAttribute('aria-hidden', String(!abrir));
  $('#velo').hidden = !abrir;
}

// ---------- Ingresar / Crear cuenta ----------
function abrirAcceso(pestana = 'ingresar') {
  cambiarAcceso(pestana);
  $('#modal-acceso').hidden = false;
  $(`#form-${pestana} input`).focus();
}
const cerrarAcceso = () => { $('#modal-acceso').hidden = true; };

function cambiarAcceso(pestana) {
  document.querySelectorAll('[data-acceso]').forEach((b) => b.classList.toggle('activo', b.dataset.acceso === pestana));
  $('#form-ingresar').hidden = pestana !== 'ingresar';
  $('#form-registro').hidden = pestana !== 'registro';
}

function sesionIniciada(datos) {
  guardarSesion(datos);
  cerrarAcceso();
  pintarMenuUsuario($('#menu-usuario'), { alIngresar: () => abrirAcceso() });
  pintarCheckout();
}

async function enviarAcceso(evento, ruta, armarCuerpo) {
  evento.preventDefault();
  const form = evento.target;
  const mensaje = form.querySelector('.mensaje');
  const boton = form.querySelector('button[type="submit"]');
  mensaje.className = 'mensaje';
  mensaje.textContent = '';
  try {
    const cuerpo = armarCuerpo(new FormData(form));
    boton.disabled = true;
    const datos = await pedirApi(ruta, { method: 'POST', body: JSON.stringify(cuerpo) });
    form.reset();
    sesionIniciada(datos);
    if (datos.usuario.rol === 'ADMIN' && !estado.carrito.length) location.href = 'admin.html';
  } catch (e) {
    mensaje.textContent = e.message;
    mensaje.classList.add('error');
  } finally {
    boton.disabled = false;
  }
}

// ---------- Checkout ----------
async function cargarMetodosPago() {
  try {
    estado.metodos = (await pedirApi('/config/pagos')).metodos;
  } catch {
    estado.metodos = [{ id: 'CONTRA_ENTREGA', icono: '🚚', nombre: 'Pago contra entrega', detalle: 'Pagas al recibir tu pedido.' }];
  }
  $('#metodos-pago').replaceChildren(...estado.metodos.map((m, i) => el('label', { class: 'pago' },
    el('input', { type: 'radio', name: 'metodo_pago', value: m.id, required: true, checked: i === 0 }),
    el('span', { class: 'pago__icono', 'aria-hidden': 'true', text: m.icono }),
    el('span', {}, el('strong', { text: m.nombre }), el('small', { text: m.detalle }))
  )));
}

function pintarCheckout() {
  const s = leerSesion();
  $('#checkout-invitado').hidden = Boolean(s);
  const form = $('#form-pedido');
  form.hidden = !s;
  if (!s) return;
  const u = s.usuario;
  $('#checkout-email').textContent = `Comprando como ${u.email}`;
  // Autocompletar con los datos de la cuenta (sin pisar lo que el cliente ya escribió)
  for (const [campo, valor] of [['cliente_nombre', u.nombre], ['telefono', u.telefono], ['direccion', u.direccion]]) {
    if (!form.elements[campo].value && valor) form.elements[campo].value = valor;
  }
}

const INSTRUCCIONES = {
  YAPE_PLIN: 'Realiza tu pago por Yape o Plin y registra el N° de operación en "Mis pedidos". Lo confirmaremos y despacharemos tu pedido.',
  TRANSFERENCIA: 'Haz la transferencia y registra el N° de operación en "Mis pedidos". La confirmaremos en un máximo de 24 horas.',
  CONTRA_ENTREGA: 'Pagarás al recibir tu pedido. Te recomendamos tener el monto exacto.',
  MERCADO_PAGO: 'Tu pedido quedó registrado. Puedes completar el pago con tarjeta desde "Mis pedidos".',
};

function mostrarConfirmacion(pedido, extra) {
  $('#modal-codigo').textContent = pedido.codigo;
  $('#modal-detalle').textContent = `Total ${soles(pedido.total)} · ${pedido.metodo_pago_texto}`;
  $('#modal-instrucciones').textContent = extra || INSTRUCCIONES[pedido.metodo_pago] || '';
  $('#modal').hidden = false;
}

async function enviarPedido(evento) {
  evento.preventDefault();
  const form = evento.target;
  const mensaje = $('#mensaje');
  mensaje.className = 'mensaje';
  if (!estado.carrito.length) {
    mensaje.textContent = 'Tu carrito está vacío.';
    mensaje.classList.add('error');
    return;
  }
  const datos = new FormData(form);
  const boton = form.querySelector('button[type="submit"]');
  boton.disabled = true;
  mensaje.textContent = 'Procesando tu pedido...';
  try {
    const r = await api('/pedidos', {
      method: 'POST',
      body: JSON.stringify({
        cliente_nombre: datos.get('cliente_nombre'),
        telefono: datos.get('telefono'),
        direccion: datos.get('direccion'),
        metodo_pago: datos.get('metodo_pago'),
        guardar_datos: datos.get('guardar_datos') === 'on',
        items: estado.carrito.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad })),
      }),
    });
    estado.carrito = [];
    actualizarCarrito();
    if (r.pedido && datos.get('guardar_datos') === 'on') {
      const s = leerSesion();
      actualizarUsuario({ ...s.usuario, nombre: datos.get('cliente_nombre'), telefono: datos.get('telefono'), direccion: datos.get('direccion') });
    }
    if (r.pago && r.pago.url) {
      mensaje.textContent = 'Te llevamos a Mercado Pago para completar el pago de forma segura...';
      location.href = r.pago.url; // página segura de Mercado Pago
      return;
    }
    mensaje.textContent = '';
    abrirCarrito(false);
    mostrarConfirmacion(r.pedido, r.error_pago ? `${r.error_pago} Tu pedido quedó registrado: puedes pagarlo desde "Mis pedidos".` : null);
    await cargarProductos();
  } catch (e) {
    if (e.status === 401) {
      pintarMenuUsuario($('#menu-usuario'), { alIngresar: () => abrirAcceso() });
      pintarCheckout();
      abrirAcceso();
    }
    mensaje.textContent = e.message;
    mensaje.classList.add('error');
    await cargarProductos();
  } finally {
    boton.disabled = false;
    actualizarCarrito();
  }
}

// ---------- Info del servidor (demuestra el balanceo entre réplicas) ----------
async function cargarServidor() {
  try {
    const h = await pedirApi('/health');
    $('#info-servidor').textContent = `Atendido por la réplica ${h.tarea} · ${h.zona} · base de datos: ${h.db}`;
  } catch (e) {
    $('#info-servidor').textContent = 'Servidor: sin respuesta';
  }
}

// ---------- Inicio ----------
$('#btn-carrito').addEventListener('click', () => abrirCarrito(true));
$('#btn-cerrar').addEventListener('click', () => abrirCarrito(false));
$('#velo').addEventListener('click', () => abrirCarrito(false));
$('#btn-checkout-ingresar').addEventListener('click', () => abrirAcceso());
$('#form-pedido').addEventListener('submit', enviarPedido);
$('#modal-cerrar').addEventListener('click', () => { $('#modal').hidden = true; });
$('#acceso-cerrar').addEventListener('click', cerrarAcceso);
document.querySelectorAll('[data-acceso]').forEach((b) => b.addEventListener('click', () => cambiarAcceso(b.dataset.acceso)));

$('#form-ingresar').addEventListener('submit', (e) => enviarAcceso(e, '/auth/login', (d) => ({
  email: d.get('email'), password: d.get('password'),
})));
$('#form-registro').addEventListener('submit', (e) => enviarAcceso(e, '/auth/registro', (d) => {
  if (d.get('password') !== d.get('password2')) throw new Error('Las contraseñas no coinciden.');
  return { nombre: d.get('nombre'), email: d.get('email'), telefono: d.get('telefono') || undefined, password: d.get('password') };
}));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('#modal').hidden = true; cerrarAcceso(); abrirCarrito(false); }
});

(async function iniciar() {
  cargarCarritoGuardado();
  pintarMenuUsuario($('#menu-usuario'), { alIngresar: () => abrirAcceso() });
  actualizarCarrito();
  if (location.hash === '#ingresar') abrirAcceso();
  if (location.hash === '#registro') abrirAcceso('registro');
  await Promise.all([cargarProductos(), cargarMetodosPago(), validarSesion()]);
  pintarMenuUsuario($('#menu-usuario'), { alIngresar: () => abrirAcceso() });
  actualizarCarrito();
  cargarServidor();
})();
