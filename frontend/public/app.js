// frontend/public/app.js - Lógica de la tienda Killa Moda (JavaScript puro, sin frameworks)
'use strict';

const API = '/api'; // mismo dominio: en local lo atiende Nginx; en AWS lo enruta el ALB
const estado = { grupos: [], porId: new Map(), categoria: 'Todas', carrito: [], repintar: [] };
const $ = (selector) => document.querySelector(selector);
const soles = (n) => `S/ ${Number(n).toFixed(2)}`;

// Crea elementos HTML de forma segura (textContent evita inyección de código)
function el(tag, props = {}, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const h of hijos) if (h !== null && h !== undefined) e.append(h);
  return e;
}

async function api(ruta, opciones = {}) {
  const r = await fetch(API + ruta, { headers: { 'Content-Type': 'application/json' }, ...opciones });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
  return data;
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

// Dibujo simple de la prenda, pintado con el color elegido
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
    const productos = await api('/productos');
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
    estado.carrito.push({ producto_id: v.id, nombre: v.nombre, talla: v.talla, color: v.color, precio: v.precio, cantidad: 1 });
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
  estado.carrito = estado.carrito.filter((i) => {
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
      el('div', {}, el('strong', { text: i.nombre }), el('br'), el('small', { text: `Talla ${i.talla} · ${i.color}` })),
      el('strong', { text: soles(i.precio * i.cantidad) }),
      el('div', { class: 'cantidad' },
        el('button', { type: 'button', text: '−', 'aria-label': 'Quitar uno', onclick: () => cambiarCantidad(i.producto_id, -1) }),
        el('span', { text: String(i.cantidad) }),
        el('button', { type: 'button', text: '+', 'aria-label': 'Agregar uno', onclick: () => cambiarCantidad(i.producto_id, 1) })
      )
    )));
  }
  estado.repintar.forEach((f) => f());
}

function abrirCarrito(abrir) {
  $('#carrito').classList.toggle('abierto', abrir);
  $('#carrito').setAttribute('aria-hidden', String(!abrir));
  $('#velo').hidden = !abrir;
}

// ---------- Pedido ----------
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
  mensaje.textContent = 'Enviando pedido...';
  try {
    const pedido = await api('/pedidos', {
      method: 'POST',
      body: JSON.stringify({
        cliente_nombre: datos.get('cliente_nombre'),
        cliente_email: datos.get('cliente_email'),
        items: estado.carrito.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad })),
      }),
    });
    estado.carrito = [];
    form.reset();
    mensaje.textContent = `¡Pedido N.° ${pedido.id} registrado! Total: ${soles(pedido.total)}`;
    mensaje.classList.add('ok');
    await Promise.all([cargarProductos(), cargarPedidos()]);
  } catch (e) {
    mensaje.textContent = e.message;
    mensaje.classList.add('error');
    await cargarProductos();
  } finally {
    boton.disabled = false;
    actualizarCarrito();
  }
}

// ---------- Lista de pedidos ----------
async function cargarPedidos() {
  const tbody = $('#tabla-pedidos');
  try {
    const pedidos = await api('/pedidos');
    if (!pedidos.length) {
      tbody.replaceChildren(el('tr', {}, el('td', { colspan: '6', text: 'Aún no hay pedidos.' })));
      return;
    }
    tbody.replaceChildren(...pedidos.map((p) => el('tr', {},
      el('td', { text: `#${p.id}` }),
      el('td', {}, p.cliente_nombre, el('br'), el('small', { text: p.cliente_email })),
      el('td', { text: p.items.map((i) => `${i.cantidad}× ${i.producto} (${i.talla}, ${i.color})`).join(', ') }),
      el('td', { text: soles(p.total) }),
      el('td', { text: p.estado }),
      el('td', { text: new Date(p.creado_en).toLocaleString('es-PE') })
    )));
  } catch (e) {
    tbody.replaceChildren(el('tr', {}, el('td', { colspan: '6', text: `No se pudieron cargar los pedidos: ${e.message}` })));
  }
}

// ---------- Info del servidor (demuestra el balanceo entre zonas) ----------
async function cargarServidor() {
  try {
    const h = await api('/health');
    $('#info-servidor').textContent = `Atendido por la tarea ${h.tarea} · zona ${h.zona} · base de datos: ${h.db}`;
  } catch (e) {
    $('#info-servidor').textContent = 'Servidor: sin respuesta';
  }
}

// ---------- Inicio ----------
$('#btn-carrito').addEventListener('click', () => abrirCarrito(true));
$('#btn-cerrar').addEventListener('click', () => abrirCarrito(false));
$('#velo').addEventListener('click', () => abrirCarrito(false));
$('#btn-recargar').addEventListener('click', cargarPedidos);
$('#form-pedido').addEventListener('submit', enviarPedido);

actualizarCarrito();
cargarProductos();
cargarPedidos();
cargarServidor();
