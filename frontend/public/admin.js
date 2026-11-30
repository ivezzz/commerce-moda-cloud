// frontend/public/admin.js - Panel de administración de Killa Moda
// Requiere una cuenta con rol ADMIN (misma sesión que la tienda). El servidor valida el rol en cada petición.
'use strict';

const estadoAdmin = { pedidos: [], productos: [], usuarios: [], usuarioFiltro: null, productoEditando: null };
const pedidosAbiertos = new Set();
const temporizadores = {};

function avisar(texto, tipo = 'ok') {
  const toast = $('#aviso-flotante');
  toast.textContent = texto;
  toast.className = `toast toast--${tipo}`;
  toast.hidden = false;
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => { toast.hidden = true; }, 3500);
}

function conRetraso(clave, fn, ms = 300) {
  clearTimeout(temporizadores[clave]);
  temporizadores[clave] = setTimeout(fn, ms);
}

// Llamadas del panel: si la sesión venció o no es admin, vuelve al login
async function apiAdmin(ruta, opciones = {}) {
  try {
    return await api(ruta, opciones);
  } catch (e) {
    if (e.status === 401 || e.status === 403) mostrarLogin(e.message);
    throw e;
  }
}

// ---------- Acceso ----------
function mostrarLogin(motivo) {
  $('#vista-panel').hidden = true;
  $('#vista-login').hidden = false;
  pintarMenuUsuario($('#menu-usuario'), { alIngresar: () => $('#form-login input').focus() });
  if (motivo) {
    $('#mensaje-login').textContent = motivo;
    $('#mensaje-login').className = 'mensaje error';
  }
}

function mostrarPanel() {
  $('#vista-login').hidden = true;
  $('#vista-panel').hidden = false;
  pintarMenuUsuario($('#menu-usuario'));
  mostrarSeccion();
  cargarTodo();
}

async function iniciarSesion(evento) {
  evento.preventDefault();
  const datos = new FormData(evento.target);
  const mensaje = $('#mensaje-login');
  mensaje.className = 'mensaje';
  mensaje.textContent = '';
  const boton = evento.target.querySelector('button');
  boton.disabled = true;
  try {
    const sesion = await pedirApi('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: datos.get('email'), password: datos.get('password') }),
    });
    if (sesion.usuario.rol !== 'ADMIN') {
      throw new Error('Esta cuenta no tiene permisos de administrador.');
    }
    guardarSesion(sesion);
    evento.target.reset();
    mostrarPanel();
  } catch (e) {
    mensaje.textContent = e.message;
    mensaje.classList.add('error');
  } finally {
    boton.disabled = false;
  }
}

// ---------- Navegación ----------
const SECCIONES = ['dashboard', 'pedidos', 'productos', 'clientes'];
function mostrarSeccion() {
  const actual = SECCIONES.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'dashboard';
  for (const s of SECCIONES) $(`#sec-${s}`).hidden = s !== actual;
  document.querySelectorAll('[data-seccion]').forEach((a) => a.classList.toggle('activo', a.dataset.seccion === actual));
}

async function cargarTodo() {
  await Promise.allSettled([cargarResumen(), cargarPedidos(), cargarProductos(), cargarUsuarios()]);
}

// =====================================================================
// Dashboard
// =====================================================================
function kpi(titulo, valor, detalle, destacado) {
  return el('div', { class: `kpi${destacado ? ' kpi--destacado' : ''}` },
    el('span', { class: 'kpi__titulo', text: titulo }),
    el('strong', { class: 'kpi__valor', text: valor }),
    detalle && el('small', { class: 'kpi__detalle', text: detalle })
  );
}

function graficoVentas(serie) {
  const maximo = Math.max(...serie.map((d) => d.total), 1);
  return serie.map((d) => {
    const barra = el('div', { class: 'grafico__barra', title: `${d.dia}: ${soles(d.total)} (${d.pedidos} pedidos)` });
    barra.style.height = `${Math.max((d.total / maximo) * 100, d.total > 0 ? 4 : 1)}%`;
    const fecha = new Date(`${d.dia}T12:00:00`);
    return el('div', { class: 'grafico__columna' },
      el('span', { class: 'grafico__valor', text: d.total > 0 ? `S/${Math.round(d.total)}` : '' }),
      el('div', { class: 'grafico__area' }, barra),
      el('span', { class: 'grafico__dia', text: fecha.toLocaleDateString('es-PE', { day: '2-digit', month: 'short' }) })
    );
  });
}

async function cargarResumen() {
  const r = await apiAdmin('/admin/resumen');
  const pe = r.por_estado;
  $('#kpis').replaceChildren(
    kpi('Ventas totales', soles(r.ventas_total), `${r.pedidos_validos} pedidos válidos`, true),
    kpi('Ventas del mes', soles(r.ventas_mes)),
    kpi('Ticket promedio', soles(r.ticket_promedio)),
    kpi('Pedidos hoy', String(r.pedidos_hoy)),
    kpi('Por confirmar pago', String(pe.PENDIENTE), 'Estado: pendiente'),
    kpi('Por enviar', String(pe.PAGADO), 'Estado: pagado'),
    kpi('Clientes', String(r.clientes_total), `+${r.clientes_nuevos_30d} en 30 días`),
    kpi('Productos activos', `${r.productos_activos} / ${r.productos_total}`, r.pagos_mercadopago ? 'Mercado Pago: activo' : 'Mercado Pago: no configurado')
  );
  const badge = $('#badge-pendientes');
  badge.hidden = !(pe.PENDIENTE + pe.PAGADO);
  badge.textContent = String(pe.PENDIENTE + pe.PAGADO);

  $('#alerta-stock').replaceChildren(...(r.stock_bajo.length ? [
    el('div', { class: 'alerta' },
      el('strong', { text: '⚠ Stock bajo: ' }),
      r.stock_bajo.map((p) => `${p.nombre} (${p.color}, ${p.talla}): ${p.stock}`).join(' · ')
    ),
  ] : []));

  $('#grafico-ventas').replaceChildren(...graficoVentas(r.ventas_14_dias));

  const totalPedidos = Object.values(pe).reduce((a, b) => a + b, 0) || 1;
  $('#estados-dashboard').replaceChildren(...Object.entries(pe).map(([estado, cantidad]) => {
    const barra = el('span', { class: `estado-barra estado-barra--${ESTADOS_INFO[estado].clase}` });
    barra.style.width = `${(cantidad / totalPedidos) * 100}%`;
    return el('a', {
      class: 'estado-fila', href: '#pedidos',
      onclick: () => { $('#filtro-estado').value = estado; cargarPedidos(); },
    }, insigniaEstado(estado), el('span', { class: 'estado-pista' }, barra), el('strong', { text: String(cantidad) }));
  }));

  const maxUnidades = Math.max(...r.top_productos.map((p) => p.unidades), 1);
  $('#top-productos').replaceChildren(...(r.top_productos.length ? r.top_productos.map((p, i) => {
    const barra = el('span', { class: 'top-barra' });
    barra.style.width = `${(p.unidades / maxUnidades) * 100}%`;
    return el('div', { class: 'top-fila' },
      el('span', { class: 'top-pos', text: `${i + 1}` }),
      el('div', {}, el('strong', { text: p.nombre }), el('span', { class: 'top-pista' }, barra)),
      el('small', { text: `${p.unidades} u. · ${soles(p.ingresos)}` })
    );
  }) : [el('p', { class: 'aviso', text: 'Aún no hay ventas.' })]));

  $('#ultimos-pedidos').replaceChildren(...(r.ultimos_pedidos.length ? r.ultimos_pedidos.map((p) => el('a', {
    class: 'mini-fila', href: '#pedidos',
    onclick: () => { pedidosAbiertos.add(p.id); $('#filtro-texto').value = p.codigo; cargarPedidos(); },
  },
  el('span', { class: 'mono', text: p.codigo }),
  el('span', { text: p.cliente_nombre }),
  el('strong', { text: soles(p.total) }),
  insigniaEstado(p.estado))) : [el('p', { class: 'aviso', text: 'Aún no hay pedidos.' })]));
}

// =====================================================================
// Pedidos
// =====================================================================
const SIGUIENTE = {
  PENDIENTE: { estado: 'PAGADO', texto: '✓ Confirmar pago' },
  PAGADO: { estado: 'ENVIADO', texto: '🚚 Marcar como enviado' },
  ENVIADO: { estado: 'ENTREGADO', texto: '📦 Marcar como entregado' },
};

async function refrescarDespuesDeCambio() {
  await Promise.allSettled([cargarPedidos(), cargarResumen(), cargarProductos(), cargarUsuarios()]);
}

async function cambiarEstado(pedido, nuevoEstado, nota) {
  if (nuevoEstado === 'CANCELADO' && !confirm(`¿Cancelar el pedido ${pedido.codigo}? Las prendas volverán al stock.`)) return;
  try {
    await apiAdmin(`/admin/pedidos/${pedido.id}`, { method: 'PATCH', body: JSON.stringify({ estado: nuevoEstado, nota }) });
    avisar(`Pedido ${pedido.codigo}: ${ESTADOS_INFO[nuevoEstado].texto}`);
    await refrescarDespuesDeCambio();
  } catch (e) { avisar(e.message, 'error'); }
}

async function verificarPagoMP(pedido) {
  try {
    const r = await apiAdmin(`/admin/pedidos/${pedido.id}/verificar-pago`, { method: 'POST', body: '{}' });
    avisar(`Mercado Pago: ${r.estado_pago}`, r.estado_pago === 'approved' ? 'ok' : 'info');
    await refrescarDespuesDeCambio();
  } catch (e) { avisar(e.message, 'error'); }
}

async function eliminarPedido(pedido) {
  if (!confirm(`¿Eliminar definitivamente el pedido ${pedido.codigo}? Esta acción no se puede deshacer.`)) return;
  try {
    await apiAdmin(`/admin/pedidos/${pedido.id}`, { method: 'DELETE' });
    pedidosAbiertos.delete(pedido.id);
    avisar(`Pedido ${pedido.codigo} eliminado`);
    await refrescarDespuesDeCambio();
  } catch (e) { avisar(e.message, 'error'); }
}

function tarjetaPedidoAdmin(p) {
  const siguiente = SIGUIENTE[p.estado];
  const selector = el('select', { 'aria-label': 'Nuevo estado' },
    ...Object.keys(ESTADOS_INFO).filter((e) => e !== p.estado)
      .map((e) => el('option', { value: e, text: ESTADOS_INFO[e].texto })));
  const nota = el('input', { type: 'text', maxlength: '200', placeholder: 'Nota opcional (ej. N° de guía del envío)' });

  const detalles = el('details', { class: `pedido pedido--admin pedido--${ESTADOS_INFO[p.estado].clase}` },
    el('summary', { class: 'pedido__resumen' },
      el('strong', { class: 'pedido__codigo', text: p.codigo }),
      el('span', { class: 'pedido__cliente', text: p.cliente_nombre }),
      el('span', { class: 'pedido__metodo', text: p.metodo_pago_texto }),
      el('strong', { text: soles(p.total) }),
      insigniaEstado(p.estado),
      el('time', { text: fechaCorta(p.creado_en) })
    ),
    el('div', { class: 'pedido__detalle' },
      el('div', { class: 'detalle__col' },
        el('h4', { text: 'Cliente' }),
        el('p', { text: p.cliente_nombre }),
        el('p', { text: `✉ ${p.cliente_email}` }),
        el('p', { text: `☎ ${p.telefono || '—'}` }),
        el('p', { text: `📍 ${p.direccion || '—'}` }),
        p.usuario_id && el('button', {
          class: 'enlace', type: 'button', text: 'Ver todos los pedidos de este cliente',
          onclick: () => filtrarPorCliente(p.usuario_id, p.cliente_nombre),
        }),
        el('h4', { text: 'Pago' }),
        el('p', { text: p.metodo_pago_texto }),
        el('p', { class: p.referencia_pago ? 'referencia' : 'aviso', text: p.referencia_pago ? `Ref.: ${p.referencia_pago}` : 'Sin referencia de pago' })
      ),
      el('div', { class: 'detalle__col' },
        el('h4', { text: 'Productos' }),
        el('ul', { class: 'pedido__items' },
          ...p.items.map((i) => el('li', {},
            el('span', {}, puntoColor(i.color_hex), ` ${i.cantidad}× ${i.producto} · ${i.talla}, ${i.color}`),
            el('span', { text: soles(i.subtotal) })
          ))),
        el('p', { class: 'pedido__total' }, el('strong', { text: `Total: ${soles(p.total)}` }))
      ),
      el('div', { class: 'detalle__col' },
        el('h4', { text: 'Seguimiento' }),
        lineaDeTiempo(p.historial)
      )
    ),
    el('div', { class: 'pedido__acciones' },
      siguiente && el('button', {
        class: 'btn', type: 'button', text: siguiente.texto,
        onclick: () => cambiarEstado(p, siguiente.estado, nota.value.trim()),
      }),
      p.metodo_pago === 'MERCADO_PAGO' && p.estado === 'PENDIENTE' && el('button', {
        class: 'btn btn--claro', type: 'button', text: '🔎 Verificar en Mercado Pago',
        onclick: () => verificarPagoMP(p),
      }),
      p.estado !== 'CANCELADO' && el('div', { class: 'cambio-manual' },
        selector, nota,
        el('button', {
          class: 'btn btn--claro', type: 'button', text: 'Aplicar estado',
          onclick: () => cambiarEstado(p, selector.value, nota.value.trim()),
        })
      ),
      el('button', { class: 'btn btn--peligro', type: 'button', text: '🗑 Eliminar', onclick: () => eliminarPedido(p) })
    )
  );
  detalles.open = pedidosAbiertos.has(p.id);
  detalles.addEventListener('toggle', () => {
    if (detalles.open) pedidosAbiertos.add(p.id); else pedidosAbiertos.delete(p.id);
  });
  return detalles;
}

function filtrarPorCliente(usuarioId, nombre) {
  estadoAdmin.usuarioFiltro = usuarioId ? { id: usuarioId, nombre } : null;
  const chip = $('#filtro-cliente');
  chip.hidden = !usuarioId;
  if (usuarioId) {
    chip.replaceChildren(`Cliente: ${nombre} `, el('button', {
      type: 'button', 'aria-label': 'Quitar filtro', text: '✕', onclick: () => filtrarPorCliente(null),
    }));
  }
  if (location.hash !== '#pedidos') location.hash = '#pedidos';
  cargarPedidos();
}

async function cargarPedidos() {
  const parametros = new URLSearchParams();
  if ($('#filtro-estado').value) parametros.set('estado', $('#filtro-estado').value);
  if ($('#filtro-texto').value.trim()) parametros.set('q', $('#filtro-texto').value.trim());
  if (estadoAdmin.usuarioFiltro) parametros.set('usuario_id', estadoAdmin.usuarioFiltro.id);
  const contenedor = $('#lista-admin-pedidos');
  try {
    estadoAdmin.pedidos = await apiAdmin(`/admin/pedidos?${parametros}`);
    contenedor.replaceChildren(...(estadoAdmin.pedidos.length
      ? estadoAdmin.pedidos.map(tarjetaPedidoAdmin)
      : [el('p', { class: 'vacio', text: 'No hay pedidos con estos filtros.' })]));
  } catch (e) {
    contenedor.replaceChildren(el('p', { class: 'mensaje error', text: e.message }));
  }
}

// Exporta los pedidos filtrados a un archivo CSV (se abre en Excel)
function exportarCSV() {
  const celda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const filas = [['Código', 'Fecha', 'Cliente', 'Correo', 'Celular', 'Dirección', 'Método de pago', 'Referencia', 'Estado', 'Total (S/)', 'Productos']];
  for (const p of estadoAdmin.pedidos) {
    filas.push([
      p.codigo, new Date(p.creado_en).toLocaleString('es-PE'), p.cliente_nombre, p.cliente_email, p.telefono,
      p.direccion, p.metodo_pago_texto, p.referencia_pago, p.estado, p.total.toFixed(2),
      p.items.map((i) => `${i.cantidad}x ${i.producto} (${i.talla}, ${i.color})`).join(' | '),
    ]);
  }
  const contenido = '﻿' + filas.map((f) => f.map(celda).join(';')).join('\r\n');
  const enlace = el('a', {
    href: URL.createObjectURL(new Blob([contenido], { type: 'text/csv;charset=utf-8' })),
    download: `pedidos-killa-moda-${new Date().toISOString().slice(0, 10)}.csv`,
  });
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  avisar(`${estadoAdmin.pedidos.length} pedidos exportados`);
}

// =====================================================================
// Productos
// =====================================================================
async function cambiarVisibilidad(p) {
  try {
    await apiAdmin(`/admin/productos/${p.id}`, { method: 'PATCH', body: JSON.stringify({ activo: !p.activo }) });
    avisar(`${p.sku} ${p.activo ? 'oculto de' : 'visible en'} la tienda`);
    await Promise.allSettled([cargarProductos(), cargarResumen()]);
  } catch (e) { avisar(e.message, 'error'); }
}

async function eliminarProducto(p) {
  if (!confirm(`¿Eliminar ${p.nombre} (${p.color}, ${p.talla})?`)) return;
  try {
    const r = await apiAdmin(`/admin/productos/${p.id}`, { method: 'DELETE' });
    avisar(r.mensaje || `${p.sku} eliminado`, r.ocultado ? 'info' : 'ok');
    await Promise.allSettled([cargarProductos(), cargarResumen()]);
  } catch (e) { avisar(e.message, 'error'); }
}

function filaProducto(p) {
  return el('tr', { class: p.activo ? '' : 'inactivo' },
    el('td', { class: 'mono', text: p.sku }),
    el('td', {}, el('strong', { text: p.nombre }), el('br'), el('small', { text: p.categoria })),
    el('td', {}, puntoColor(p.color_hex), ` ${p.color} · ${p.talla}`),
    el('td', { text: soles(p.precio) }),
    el('td', { class: p.stock <= 3 ? 'stock-bajo' : '' }, el('strong', { text: String(p.stock) })),
    el('td', { text: String(p.vendidos) }),
    el('td', {}, el('span', { class: `insignia insignia--${p.activo ? 'entregado' : 'cancelado'}`, text: p.activo ? 'Visible' : 'Oculto' })),
    el('td', { class: 'acciones' },
      el('button', { class: 'btn btn--chico', type: 'button', text: 'Editar', onclick: () => abrirProducto(p) }),
      el('button', { class: 'btn btn--chico btn--claro', type: 'button', text: p.activo ? 'Ocultar' : 'Mostrar', onclick: () => cambiarVisibilidad(p) }),
      el('button', { class: 'btn btn--chico btn--peligro', type: 'button', text: 'Eliminar', onclick: () => eliminarProducto(p) })
    )
  );
}

function pintarProductos() {
  const q = $('#filtro-producto').value.trim().toLowerCase();
  const lista = estadoAdmin.productos.filter((p) => !q ||
    [p.sku, p.nombre, p.categoria, p.color, p.talla].some((x) => String(x).toLowerCase().includes(q)));
  $('#tabla-productos').replaceChildren(...(lista.length ? lista.map(filaProducto)
    : [el('tr', {}, el('td', { colspan: '8', class: 'aviso', text: 'Sin resultados.' }))]));
}

async function cargarProductos() {
  estadoAdmin.productos = await apiAdmin('/admin/productos');
  pintarProductos();
  $('#categorias').replaceChildren(...[...new Set(estadoAdmin.productos.map((p) => p.categoria))]
    .map((c) => el('option', { value: c })));
}

function abrirProducto(p = null) {
  estadoAdmin.productoEditando = p;
  const f = $('#form-producto');
  f.reset();
  f.querySelector('.mensaje').textContent = '';
  $('#producto-titulo').textContent = p ? `Editar ${p.sku}` : 'Nuevo producto';
  if (p) {
    for (const campo of ['sku', 'nombre', 'categoria', 'talla', 'color', 'descripcion']) f.elements[campo].value = p[campo] || '';
    f.elements.color_hex.value = p.color_hex;
    f.elements.precio.value = p.precio.toFixed(2);
    f.elements.stock.value = p.stock;
    f.elements.activo.checked = p.activo;
  }
  $('#modal-producto').hidden = false;
  f.elements.sku.focus();
}

async function guardarProducto(evento) {
  evento.preventDefault();
  const f = evento.target;
  const mensaje = f.querySelector('.mensaje');
  mensaje.className = 'mensaje';
  const datos = {
    sku: f.elements.sku.value, nombre: f.elements.nombre.value, categoria: f.elements.categoria.value,
    talla: f.elements.talla.value, color: f.elements.color.value, color_hex: f.elements.color_hex.value,
    precio: Number(f.elements.precio.value), stock: Number(f.elements.stock.value),
    descripcion: f.elements.descripcion.value, activo: f.elements.activo.checked,
  };
  const editando = estadoAdmin.productoEditando;
  try {
    await apiAdmin(editando ? `/admin/productos/${editando.id}` : '/admin/productos', {
      method: editando ? 'PATCH' : 'POST', body: JSON.stringify(datos),
    });
    $('#modal-producto').hidden = true;
    avisar(editando ? `${datos.sku.toUpperCase()} actualizado` : 'Producto creado');
    await Promise.allSettled([cargarProductos(), cargarResumen()]);
  } catch (e) {
    mensaje.textContent = e.message;
    mensaje.classList.add('error');
  }
}

// =====================================================================
// Clientes
// =====================================================================
async function actualizarUsuarioAdmin(u, cambios, texto) {
  try {
    await apiAdmin(`/admin/usuarios/${u.id}`, { method: 'PATCH', body: JSON.stringify(cambios) });
    avisar(texto);
    await cargarUsuarios();
  } catch (e) {
    avisar(e.message, 'error');
    await cargarUsuarios();
  }
}

function filaUsuario(u) {
  const yo = leerSesion().usuario.id === u.id;
  const rol = el('select', { 'aria-label': 'Rol', disabled: yo },
    el('option', { value: 'CLIENTE', text: 'Cliente' }),
    el('option', { value: 'ADMIN', text: 'Administrador' }));
  rol.value = u.rol;
  rol.addEventListener('change', () => {
    if (!confirm(`¿Cambiar el rol de ${u.nombre} a ${rol.value === 'ADMIN' ? 'Administrador' : 'Cliente'}?`)) { rol.value = u.rol; return; }
    actualizarUsuarioAdmin(u, { rol: rol.value }, `Rol de ${u.nombre} actualizado`);
  });
  const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
  return el('tr', { class: u.activo ? '' : 'inactivo' },
    el('td', {},
      el('div', { class: 'usuario-celda' },
        el('span', { class: 'avatar', text: iniciales(u.nombre) }),
        el('div', {}, el('strong', { text: u.nombre + (yo ? ' (tú)' : '') }), el('br'), el('small', { text: u.email }))
      )),
    el('td', { text: u.telefono || '—' }),
    el('td', { text: String(u.pedidos) }),
    el('td', { text: soles(u.total_gastado) }),
    el('td', { text: fecha(u.creado_en) }),
    el('td', { text: fecha(u.ultimo_acceso) }),
    el('td', {}, rol),
    el('td', {}, el('span', { class: `insignia insignia--${u.activo ? 'entregado' : 'cancelado'}`, text: u.activo ? 'Activo' : 'Bloqueado' })),
    el('td', { class: 'acciones' },
      el('button', {
        class: 'btn btn--chico btn--claro', type: 'button', text: 'Pedidos',
        onclick: () => filtrarPorCliente(u.id, u.nombre),
      }),
      !yo && el('button', {
        class: `btn btn--chico ${u.activo ? 'btn--peligro' : ''}`, type: 'button', text: u.activo ? 'Bloquear' : 'Activar',
        onclick: () => {
          if (u.activo && !confirm(`¿Bloquear a ${u.nombre}? No podrá iniciar sesión.`)) return;
          actualizarUsuarioAdmin(u, { activo: !u.activo }, `${u.nombre} ${u.activo ? 'bloqueado' : 'activado'}`);
        },
      })
    )
  );
}

async function cargarUsuarios() {
  const q = $('#filtro-usuario').value.trim();
  estadoAdmin.usuarios = await apiAdmin(`/admin/usuarios${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  $('#tabla-usuarios').replaceChildren(...(estadoAdmin.usuarios.length ? estadoAdmin.usuarios.map(filaUsuario)
    : [el('tr', {}, el('td', { colspan: '9', class: 'aviso', text: 'Sin resultados.' }))]));
}

// ---------- Inicio ----------
window.addEventListener('hashchange', mostrarSeccion);
$('#form-login').addEventListener('submit', iniciarSesion);
$('#btn-salir').addEventListener('click', () => cerrarSesion('admin.html'));
document.querySelectorAll('.js-refrescar').forEach((b) => b.addEventListener('click', cargarTodo));
$('#filtro-estado').addEventListener('change', cargarPedidos);
$('#filtro-texto').addEventListener('input', () => conRetraso('pedidos', cargarPedidos));
$('#filtro-producto').addEventListener('input', pintarProductos);
$('#filtro-usuario').addEventListener('input', () => conRetraso('usuarios', cargarUsuarios));
$('#btn-csv').addEventListener('click', exportarCSV);
$('#btn-nuevo-producto').addEventListener('click', () => abrirProducto());
$('#producto-cerrar').addEventListener('click', () => { $('#modal-producto').hidden = true; });
$('#form-producto').addEventListener('submit', guardarProducto);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#modal-producto').hidden = true; });

(async function iniciar() {
  const sesion = await validarSesion();
  if (sesion && sesion.usuario.rol === 'ADMIN') mostrarPanel();
  else mostrarLogin(sesion ? 'Tu cuenta no tiene permisos de administrador.' : null);
})();
