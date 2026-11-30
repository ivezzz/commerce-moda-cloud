// frontend/public/comun.js - Funciones compartidas por la tienda y el panel de administración
'use strict';

const API = '/api'; // mismo dominio: Nginx reenvía /api/* al backend
const $ = (selector, raiz = document) => raiz.querySelector(selector);
const soles = (n) => `S/ ${Number(n).toFixed(2)}`;

// Crea elementos HTML de forma segura (textContent evita inyección de código / XSS)
function el(tag, props = {}, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const h of hijos) if (h !== null && h !== undefined && h !== false) e.append(h);
  return e;
}

// Llamada a la API. Si se pasa un token, se envía como "Authorization: Bearer ..."
async function pedirApi(ruta, opciones = {}, token = null) {
  const cabeceras = { 'Content-Type': 'application/json' };
  if (token) cabeceras.Authorization = `Bearer ${token}`;
  const r = await fetch(API + ruta, { ...opciones, headers: cabeceras });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const error = new Error(data.error || `Error ${r.status}`);
    error.status = r.status;
    throw error;
  }
  return data;
}

const ESTADOS_INFO = {
  PENDIENTE: { texto: 'Pendiente', clase: 'pendiente' },
  PAGADO: { texto: 'Pagado', clase: 'pagado' },
  ENVIADO: { texto: 'Enviado', clase: 'enviado' },
  ENTREGADO: { texto: 'Entregado', clase: 'entregado' },
  CANCELADO: { texto: 'Cancelado', clase: 'cancelado' },
};

function insigniaEstado(estado) {
  const info = ESTADOS_INFO[estado] || { texto: estado, clase: 'pendiente' };
  return el('span', { class: `insignia insignia--${info.clase}`, text: info.texto });
}

function fechaCorta(iso) {
  return new Date(iso).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' });
}

function puntoColor(hex) {
  const punto = el('span', { class: 'punto', 'aria-hidden': 'true' });
  punto.style.backgroundColor = hex; // CSSOM: permitido por la política de seguridad (CSP)
  return punto;
}

// Línea de tiempo del pedido (historial de estados)
function lineaDeTiempo(historial) {
  return el('ol', { class: 'historial' },
    ...historial.map((h) => el('li', {},
      insigniaEstado(h.estado),
      el('span', { text: h.nota || '' }),
      el('time', { text: fechaCorta(h.fecha) })
    ))
  );
}

// =====================================================================
// Sesión del usuario (clientes y administradores usan la misma cuenta)
// =====================================================================
const CLAVE_SESION = 'killa_sesion';

function leerSesion() {
  try {
    const s = JSON.parse(localStorage.getItem(CLAVE_SESION) || 'null');
    if (!s || !s.token || !s.usuario) return null;
    if (s.expira && new Date(s.expira) < new Date()) { borrarSesion(); return null; }
    return s;
  } catch { return null; }
}

function guardarSesion(datos) {
  try {
    localStorage.setItem(CLAVE_SESION, JSON.stringify({ token: datos.token, expira: datos.expira, usuario: datos.usuario }));
  } catch { /* navegador sin almacenamiento */ }
}

function actualizarUsuario(usuario) {
  const s = leerSesion();
  if (s) guardarSesion({ ...s, usuario });
}

function borrarSesion() {
  try { localStorage.removeItem(CLAVE_SESION); } catch { /* sin almacenamiento */ }
}

// Llamada a la API con la sesión actual. Si el servidor responde 401, la sesión se borra.
async function api(ruta, opciones = {}) {
  const s = leerSesion();
  try {
    return await pedirApi(ruta, opciones, s && s.token);
  } catch (e) {
    if (e.status === 401 && s) borrarSesion();
    throw e;
  }
}

// Confirma con el servidor que la sesión sigue válida (y refresca los datos del usuario)
async function validarSesion() {
  const s = leerSesion();
  if (!s) return null;
  try {
    actualizarUsuario(await pedirApi('/auth/yo', {}, s.token));
    return leerSesion();
  } catch (e) {
    if (e.status === 401) { borrarSesion(); return null; }
    return s; // sin conexión: se mantiene la sesión local
  }
}

function cerrarSesion(destino = 'index.html') {
  borrarSesion();
  location.href = destino;
}

function iniciales(nombre) {
  return String(nombre || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

// Menú de la cabecera: "Ingresar" o el usuario con sus opciones
function pintarMenuUsuario(contenedor, { alIngresar } = {}) {
  const s = leerSesion();
  if (!s) {
    contenedor.replaceChildren(el('button', {
      class: 'btn btn--claro', type: 'button', text: 'Ingresar',
      onclick: alIngresar || (() => { location.href = 'index.html#ingresar'; }),
    }));
    return;
  }
  const u = s.usuario;
  const menu = el('details', { class: 'menu-usuario' },
    el('summary', { 'aria-label': 'Menú de usuario' },
      el('span', { class: 'avatar', text: iniciales(u.nombre) }),
      el('span', { class: 'menu-usuario__nombre', text: u.nombre.split(' ')[0] })
    ),
    el('div', { class: 'menu-usuario__lista' },
      el('p', { class: 'menu-usuario__quien' },
        el('strong', { text: u.nombre }), el('small', { text: u.email }),
        u.rol === 'ADMIN' && el('span', { class: 'insignia insignia--enviado', text: 'Administrador' })
      ),
      el('a', { href: 'cuenta.html#resumen', text: '👤 Mi cuenta' }),
      el('a', { href: 'cuenta.html#pedidos', text: '📦 Mis pedidos' }),
      u.rol === 'ADMIN' && el('a', { href: 'admin.html', text: '⚙️ Panel de administración' }),
      el('button', { type: 'button', text: '↩ Cerrar sesión', onclick: () => cerrarSesion('index.html') })
    )
  );
  contenedor.replaceChildren(menu);
}

// Cierra el menú de usuario al hacer clic fuera
document.addEventListener('click', (e) => {
  document.querySelectorAll('details.menu-usuario[open]').forEach((d) => {
    if (!d.contains(e.target)) d.open = false;
  });
});
