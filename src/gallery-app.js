'use strict'

// ========================================
// SISTEMA DE NOTIFICACIONES
// ========================================

// Crear contenedor de notificaciones
const notificationContainer = document.createElement('div');
notificationContainer.className = 'notification-container';
document.body.appendChild(notificationContainer);

// Función para mostrar notificaciones
function showNotification(message, type = 'info', icon = '📢') {
  const notification = document.createElement('div');
  notification.className = `notification ${type}`;
  notification.innerHTML = `
    <span class="notification-icon">${icon}</span>
    <span class="notification-message">${message}</span>
    <button class="notification-close" onclick="this.parentElement.remove()">×</button>
  `;
  
  notificationContainer.appendChild(notification);
  
  // Animar entrada
  setTimeout(() => notification.classList.add('show'), 10);
  
  // Auto-eliminar después de 4 segundos
  setTimeout(() => {
    notification.classList.remove('show');
    setTimeout(() => notification.remove(), 300);
  }, 4000);
}

// Notificación de altas/bajas con singular/plural correcto.
// Se llama UNA vez por lote de cambios (el main agrupa los eventos del
// watcher), así copiar 50 fotos muestra un solo aviso con el total.
function notificarDiferencia(diferencia) {
  if (diferencia > 0) {
    showNotification(
      diferencia === 1 ? 'Se agregó 1 nueva imagen' : `Se agregaron ${diferencia} nuevas imágenes`,
      'success', '✅'
    );
  } else if (diferencia < 0) {
    const n = Math.abs(diferencia);
    showNotification(
      n === 1 ? 'Se eliminó 1 imagen' : `Se eliminaron ${n} imágenes`,
      'danger', '🗑️'
    );
  }
}

// Coalescencia de avisos: si una operación llega partida en varios lotes
// (copia muy larga), se acumulan y se muestra UN solo toast con el total
// tras un momento de quietud. Los datos y el contador se aplican al
// instante en cada lote; solo el aviso espera.
let avisoAcumulado = { agregadas: 0, eliminadas: 0, timer: null };
const AVISO_QUIETO_MS = 2000;

function notificarDiferenciaSuave(diferencia) {
  if (diferencia > 0) {
    avisoAcumulado.agregadas += diferencia;
  } else if (diferencia < 0) {
    avisoAcumulado.eliminadas += Math.abs(diferencia);
  } else {
    return;
  }
  if (avisoAcumulado.timer) clearTimeout(avisoAcumulado.timer);
  avisoAcumulado.timer = setTimeout(() => {
    avisoAcumulado.timer = null;
    const dif = avisoAcumulado.agregadas - avisoAcumulado.eliminadas;
    avisoAcumulado.agregadas = 0;
    avisoAcumulado.eliminadas = 0;
    notificarDiferencia(dif);
  }, AVISO_QUIETO_MS);
}

 const content = document.getElementById('content'); // Elemento donde se mostrarán las imágenes

// Placeholder liviano mientras llega el thumbnail. Evita cargar el archivo
// completo por asset:// para cada tarjeta nueva del scroll.
const IMG_PLACEHOLDER = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMDAiIGhlaWdodD0iMTUwIj48cmVjdCB3aWR0aD0iMTAwJSIgaGVpZ2h0PSIxMDAlIiBmaWxsPSIjZWVlZWVlIi8+PC9zdmc+';

// Cache en memoria de las imágenes (fuente de verdad para la UI)
// NOTA: localStorage tiene límite ~10MB; con 200k+ imágenes NO cabe ahí.
// Por eso lo guardamos en memoria y solo lo intentamos persistir de forma
// best-effort (si falla por cuota, la app sigue funcionando con el escaneo).
let imagenesEnMemoria = [];

function leerImagenesPersistidas() {
  try {
    const raw = localStorage.getItem('imagenes-galeria');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistirImagenes() {
  try {
    localStorage.setItem('imagenes-galeria', JSON.stringify(imagenesEnMemoria));
  } catch {
    // Sin espacio en localStorage: ignorar, la memoria es la fuente de verdad
  }
}

// ========================================
// POSICIÓN DE SCROLL
// Al volver a la galería desde un álbum (la página se recarga entera),
// el scroll volvía arriba. Se guarda { y, count } en sessionStorage
// (vive mientras la app está abierta) y se restaura al cargar.
// ========================================

const SCROLL_SAVE_KEY = 'galeria-scroll';
let scrollRestaurado = false;
let scrollSaveTimer = null;

// Estado del scroll infinito: SIEMPRE hay ~20 nodos (las 20 imágenes
// cercanas a la posición actual). Al mover el scroll se repinta esa
// ventanita y lo no visible es padding que conserva la altura total.
const LOTE = 20;
let listaGrid = null;
let vistaStart = -1;
let vistaEnd = -1;
let vistaTotal = -1;
let vistaFirstRuta = null;
let rafPintar = null;

// Nodos vivos por ruta para REUTILIZAR (no se destruyen al repintar: el
// <img> ya cargado se conserva y no hay parpadeo ni recargas). Se poda lo
// que lleva fuera de la ventana para no acumular.
const nodosVivos = new Map();
const MAX_NODOS_VIVOS = 120;

// Geometría fija de las tarjetas (ver css/styles.css: img 150px + gap 20px)
const ITEM_H = 150;
const GRID_GAP = 20;
const MIN_COL_W = 200;
const ROW_H = ITEM_H + GRID_GAP;

// Geometría MEDIDA del DOM real (el modelo teórico puede diferir en una
// columna según viewport/gaps: eso recortaba el final de la galería).
// Se calibran solas tras cada render y prevalecen sobre el modelo.
let medCols = 0;
let medRowH = ROW_H;

// Lee del DOM cuántas tarjetas comparten fila y la distancia entre filas.
// Solo acepta la medición si las dos primeras filas están completas e
// iguales (una última fila parcial daría un conteo falso).
function medirGrid() {
  if (!listaGrid || !listaGrid.isConnected) return;
  const items = [];
  const hijos = listaGrid.children;
  const LIM = Math.min(hijos.length, 64);
  for (let k = 0; k < LIM; k++) {
    const el = hijos[k];
    if (el.classList && el.classList.contains('img-container') && el.offsetParent !== null) {
      items.push(el);
    }
  }
  if (items.length < 2) return;

  const porFila = new Map();
  for (const el of items) {
    const t = el.offsetTop;
    porFila.set(t, (porFila.get(t) || 0) + 1);
  }
  const filas = [...porFila.entries()].sort((a, b) => a[0] - b[0]);
  if (filas.length < 2) return;
  if (filas[0][1] !== filas[1][1]) return; // filas incompletas: no medir

  medCols = Math.max(1, filas[0][1]);
  const dh = filas[1][0] - filas[0][0];
  if (dh > 50 && dh < 1000) medRowH = dh;
}

// Diagnóstico (consola: window.__galeriaInfo())
window.__galeriaInfo = () => ({
  total: imagenesEnMemoria.length,
  colsModelo: (listaGrid && listaGrid.isConnected) ? calcularColumnas() : null,
  colsMedidos: medCols || null,
  altoFila: medRowH,
  ventana: [vistaStart, vistaEnd],
  nodos: listaGrid ? listaGrid.children.length : 0,
  scrollY: Math.round(window.scrollY || 0),
  scrollMax: Math.round(document.documentElement.scrollHeight - window.innerHeight)
});

function guardarPosicionScroll() {
  if (!listaGrid || !listaGrid.isConnected) return;
  try {
    sessionStorage.setItem(SCROLL_SAVE_KEY, JSON.stringify({
      y: window.scrollY || 0,
      ts: Date.now()
    }));
  } catch {}
}

function leerPosicionGuardada() {
  try {
    const r = JSON.parse(sessionStorage.getItem(SCROLL_SAVE_KEY) || 'null');
    if (r && typeof r.y === 'number') return r;
  } catch {}
  return null;
}

function olvidarPosicionScroll() {
  try {
    sessionStorage.removeItem(SCROLL_SAVE_KEY);
  } catch {}
}

// Columnas reales del grid auto-fill (minmax 200px + gap 20px)
function calcularColumnas() {
  const w = (listaGrid && listaGrid.clientWidth) || content.clientWidth || window.innerWidth;
  return Math.max(1, Math.floor((w + GRID_GAP) / (MIN_COL_W + GRID_GAP)));
}

// ========================================
// SCROLL INFINITO (ventanita de 20)
// Siempre hay ~20 nodos: las 20 imágenes cercanas a la posición actual.
// Al mover el scroll se repinta esa ventanita; lo demás es padding que
// conserva la altura total. Nada se acumula jamás.
// ========================================

function asegurarGrid() {
  if (!listaGrid || !listaGrid.isConnected) {
    content.innerHTML = '';
    listaGrid = document.createElement('div');
    listaGrid.className = 'grid';
    content.appendChild(listaGrid);
  }
}

function resetLista() {
  if (listaGrid && listaGrid.isConnected) {
    listaGrid.innerHTML = '';
    listaGrid.style.paddingTop = '0px';
    listaGrid.style.paddingBottom = '0px';
  }
  nodosVivos.clear();
  vistaStart = -1;
  vistaEnd = -1;
  vistaTotal = -1;
  vistaFirstRuta = null;
}

// Salta a la posición vertical `y` pintando solo las 20 de ahí.
// Importante el orden: primero se pinta (para establecer la altura total
// con padding) porque un scrollTo en página vacía se recorta a 0.
function saltarAPosicion(y) {
  vistaStart = -1;
  pintarPosicion();
  window.scrollTo(0, y || 0);
  vistaStart = -1;
  pintarPosicion();
}

// Formato de peso para el tooltip (hover) de cada imagen
function formatoPeso(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// Actualiza etiquetas y handlers de un nodo reutilizado con el objeto
// fresco (tras un rescan los objetos cambian aunque la ruta sea la misma)
function refrescarTarjeta(nodo, img, i, total) {
  const imgElement = nodo.querySelector ? nodo.querySelector('img') : null;
  if (imgElement) {
    imgElement.alt = `Imagen ${i + 1} de ${total}: ${img.nombre}`;
    imgElement.title = `Imagen ${i + 1} de ${total}: ${img.nombre} · ${formatoPeso(img.tamaño)}`;
  }
  nodo.style.display = '';
  nodo.onclick = () => mostrarPopupImagen(img, listaVisible());
  nodo.oncontextmenu = (event) => mostrarMenuContextual(event, img);

  // El nodo puede haberse reciclado mientras su thumbnail se generaba: si
  // sigue sin cargar, reintentar (o usar la caché) al volver a la ventana.
  if (imgElement && imgElement.dataset.loaded !== '1') {
    if (thumbnailCache.has(img.ruta)) {
      imgElement.src = thumbnailCache.get(img.ruta);
      imgElement.dataset.loaded = '1';
    } else if (window.gapp && window.gapp.generarThumbnail && img.extension !== '.svg') {
      cargarThumbnail(img, imgElement);
    }
  }
}

// Pinta las LOTE imágenes cercanas al scroll actual. Si la ventanita no
// cambió, no toca el DOM. Respeta el orden activo (normal o por peso).
function pintarPosicion() {
  const lista = listaVisible();
  const total = lista.length;
  if (total === 0) return;
  asegurarGrid();

  const cols = medCols || calcularColumnas();
  const rh = medRowH || ROW_H;
  const gridTop = listaGrid.getBoundingClientRect().top + (window.scrollY || 0);
  const y = Math.max(0, (window.scrollY || 0) - gridTop);
  let startRow = Math.floor(y / rh);
  let start = startRow * cols;
  if (start > total - 1) {
    start = total - 1;
    startRow = Math.floor(start / cols);
  }
  const end = Math.min(total, start + LOTE);
  const firstRuta = lista[start].ruta;

  if (start === vistaStart && end === vistaEnd && total === vistaTotal && firstRuta === vistaFirstRuta) {
    return;
  }
  vistaStart = start;
  vistaEnd = end;
  vistaTotal = total;
  vistaFirstRuta = firstRuta;

  // Reconciliar (NO destruir): reutilizar los nodos que siguen en la
  // ventana —su <img> ya está cargado y no parpadea—, crear solo los
  // nuevos y quitar del DOM los que salieron (quedan en el mapa para reuso).
  const deseadas = new Set();
  for (let i = start; i < end; i++) {
    const img = lista[i];
    deseadas.add(img.ruta);
    let nodo = nodosVivos.get(img.ruta);
    if (!nodo) {
      nodo = crearTarjetaImagen(img, i, total, lista);
      nodosVivos.set(img.ruta, nodo);
    } else {
      refrescarTarjeta(nodo, img, i, total);
    }
    listaGrid.appendChild(nodo); // mover al orden correcto
  }
  for (const [ruta, nodo] of nodosVivos) {
    if (!deseadas.has(ruta) && nodo.parentNode === listaGrid) {
      listaGrid.removeChild(nodo);
    }
  }
  // Podar el mapa (nunca los de la ventana actual)
  for (const [ruta, nodo] of nodosVivos) {
    if (nodosVivos.size <= MAX_NODOS_VIVOS) break;
    if (deseadas.has(ruta)) continue;
    if (nodo && nodo.parentNode === listaGrid) listaGrid.removeChild(nodo);
    nodosVivos.delete(ruta);
  }

  const topPad = startRow * rh;
  const windowRows = Math.ceil((end - start) / cols);
  const totalRows = Math.ceil(total / cols);
  const totalTrueH = totalRows * rh - GRID_GAP;
  const windowTrueH = windowRows * rh - GRID_GAP;
  listaGrid.style.paddingTop = topPad + 'px';
  listaGrid.style.paddingBottom = Math.max(0, totalTrueH - topPad - windowTrueH) + 'px';

  // Calibrar geometría solo si aún no se midió (medir fuerza layout)
  if (!medCols) medirGrid();
}

// (lotes y recorte eliminados: la ventanita fija de pintarPosicion()
// lo cubre todo sin acumular nodos)

function crearTarjetaImagen(img, i, total, lista) {
  const imgContainer = document.createElement('div');
  imgContainer.className = 'img-container';

  const imgElement = document.createElement('img');
  imgElement.alt = `Imagen ${i + 1} de ${total}: ${img.nombre}`;
  imgElement.title = `Imagen ${i + 1} de ${total}: ${img.nombre} · ${formatoPeso(img.tamaño)}`;
  imgElement.className = 'img-element';
  imgElement.setAttribute('data-ruta', img.ruta); // Para referencia al borrar

  // Thumbnail primero (no el archivo completo): cargar el original de
  // 24 MP por asset:// y luego sustituirlo decodificaba la imagen DOS veces
  // por tarjeta — la causa del CPU/RAM altos al scrollear. Ahora solo se
  // decodifica el thumbnail en Rust (fondo, cacheado); el original solo se
  // usa como respaldo si el thumbnail falla, o al abrir la imagen grande.
  imgElement.src = IMG_PLACEHOLDER;
  imgElement.dataset.loaded = '0';
  if (window.gapp && window.gapp.generarThumbnail && img.extension !== '.svg') {
    cargarThumbnail(img, imgElement);
  } else {
    imgElement.src = window.__assetUrl(img.ruta);
    imgElement.dataset.loaded = '1';
  }

  // Si la imagen falla al cargar, ocultar su contenedor
  imgElement.onerror = () => {
    imgContainer.style.display = 'none';
  };

  imgContainer.appendChild(imgElement);
  imgContainer.onclick = () => mostrarPopupImagen(img, lista || imagenesEnMemoria);

  // Clic derecho para menú contextual
  imgContainer.oncontextmenu = (event) => mostrarMenuContextual(event, img);

  return imgContainer;
}

// Guardar al salir de la página (navegar a álbumes, recargar, etc.)
window.addEventListener('pagehide', guardarPosicionScroll);

// ========================================
// RESTAURACIÓN DE POSICIÓN
// Cuando una imagen vuelve de un álbum, no debe ir al final: vuelve al
// índice que ocupaba. Como la galería no está cargada en ese momento,
// el álbum deja un registro { ruta, indice, ts } y aquí se consume
// cuando la imagen aparece (evento del watcher, rescan o carga inicial).
// ========================================

function leerRestauraciones() {
  try {
    const r = JSON.parse(localStorage.getItem('restaurar-posicion') || '[]');
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
}

function guardarRestauraciones(recs) {
  try {
    localStorage.setItem('restaurar-posicion', JSON.stringify(recs));
  } catch {}
}

function rutasIguales(a, b) {
  if (!a || !b) return false;
  return a === b || String(a).toLowerCase() === String(b).toLowerCase();
}

// Reubica en arr las imágenes con restauración pendiente a su índice
// guardado (limitado al tamaño actual). Consume los registros aplicados
// y descarta los de más de 24h (la imagen nunca volvió). Devuelve true
// si reubicó al menos una.
function aplicarRestauraciones(arr) {
  let recs = leerRestauraciones();
  if (recs.length === 0) return false;

  const ahora = Date.now();
  const MAX_ANTIGUEDAD = 24 * 60 * 60 * 1000;
  recs = recs.filter(r => r && r.ruta && (ahora - (r.ts || 0)) < MAX_ANTIGUEDAD);

  let reubico = false;
  const pendientes = [];
  for (const rec of recs) {
    const idxActual = arr.findIndex(i => rutasIguales(i.ruta, rec.ruta));
    if (idxActual === -1) {
      pendientes.push(rec); // aún no llega la imagen, mantener pendiente
      continue;
    }
    const [obj] = arr.splice(idxActual, 1);
    const pos = (typeof rec.indice === 'number')
      ? Math.max(0, Math.min(rec.indice, arr.length))
      : arr.length;
    arr.splice(pos, 0, obj);
    reubico = true;
  }
  guardarRestauraciones(pendientes);
  return reubico;
}

imagenesEnMemoria = leerImagenesPersistidas();

// Cache de miniaturas generadas (evita regenerar la misma imagen)
const thumbnailCache = new Map();

let imgsPath = null; // Path de la carpeta seleccionada por defecto es null

 // Función para abrir enlaces externos en el navegador predeterminado
function abrirLinkExterno(url) {
  if (window.gapp && window.gapp.abrirUrlExterna) {
    window.gapp.abrirUrlExterna(url);
  } else {
    alert('La función para abrir URLs externas no está disponible');
  }
}

// ========================================
// MENÚ CONTEXTUAL
// ========================================

let imagenSeleccionada = null; // Imagen seleccionada para el menú contextual

// Función para mostrar el menú contextual
function mostrarMenuContextual(event, imagen) {
  event.preventDefault(); // Prevenir el menú contextual del navegador
  
  imagenSeleccionada = imagen;
  
  // Eliminar menú existente si hay uno
  const menuExistente = document.querySelector('.context-menu');
  if (menuExistente) {
    menuExistente.remove();
  }
  
  // Crear el menú contextual
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.innerHTML = `
    <!-- <div class="context-menu-separator"></div> -->
    <button class="context-menu-item danger" onclick="borrarImagenSeleccionada()">
      🗑️ Borrar imagen
    </button>
  `;
  
  // Calcular posición ajustada para que no salga de la pantalla
  let x = event.clientX;
  let y = event.clientY;
  
  // Obtener dimensiones del menú (aproximado)
  const menuWidth = 180;
  const menuHeight = 80; // Aproximado: 2 items + separador
  
  // Ajustar posición horizontal
  if (x + menuWidth > window.innerWidth + window.scrollX) {
    x = window.innerWidth + window.scrollX - menuWidth - 10;
  }
  
  // Ajustar posición vertical
  if (y + menuHeight > window.innerHeight + window.scrollY) {
    y = window.innerHeight + window.scrollY - menuHeight - 10;
  }
  
  // Asegurar que no sea negativo
  x = Math.max(0, x);
  y = Math.max(0, y);
  
  // Posicionar el menú
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  menu.style.display = 'block';
  
  // Agregar al DOM
  document.body.appendChild(menu);
  
  // Cerrar el menú al hacer clic fuera
  document.addEventListener('click', cerrarMenuContextual);
}

// Función para cerrar el menú contextual
function cerrarMenuContextual() {
  const menu = document.querySelector('.context-menu');
  if (menu) {
    menu.remove();
  }
  document.removeEventListener('click', cerrarMenuContextual);
}

// Función para borrar la imagen seleccionada
function borrarImagenSeleccionada() {
  if (!imagenSeleccionada) return;
  
  // Confirmar con el usuario
  const confirmacion = confirm(
    `¿Estás seguro de que quieres borrar la imagen "${imagenSeleccionada.nombre}"?\n\n` +
    `Esta acción moverá la imagen a la papelera de reciclaje y podrás recuperarla desde allí.\n\n` +
    `¿Deseas continuar?`
  );
  
  if (!confirmacion) {
    cerrarMenuContextual();
    return;
  }
  
  // Borrar la imagen
  if (window.gapp && window.gapp.borrarImagen) {
    window.gapp.borrarImagen(imagenSeleccionada.ruta).then((result) => {
      const success = result.success;
      const message = result.message;
      if (success) {
        // Remover la imagen de la memoria
        const index = imagenesEnMemoria.findIndex(img => img.ruta === imagenSeleccionada.ruta);
        
        if (index !== -1) {
          // Eliminar del array
          imagenesEnMemoria.splice(index, 1);
          
          // Persistir (best-effort, puede fallar por cuota con muchas imágenes)
          persistirImagenes();
          
          // Actualizar contador
          document.getElementById('numImgs').textContent = imagenesEnMemoria.length;

          // Repintar la ventanita donde estás
          vistaStart = -1;
          pintarPosicion();

          alert('Imagen movida a la papelera de reciclaje exitosamente.');
        } else {
          alert('No se encontró la imagen en la galería para eliminar.');
        }
      } else {
        alert('Error al borrar la imagen: ' + (message || 'Error desconocido'));
      }
      cerrarMenuContextual();
    }).catch(() => {
      alert('Error al borrar la imagen');
      cerrarMenuContextual();
    });
  } else {
    alert('La función para borrar imágenes no está disponible');
    cerrarMenuContextual();
  }
}

// ========================================
// MENÚ DE OPCIONES (engrane ⚙️) Y ORDEN POR PESO
// ========================================

// null = orden normal (escaneo), 'asc' = livianas primero
let ordenPeso = null;

// Vista ordenada cacheada: se reconstruye solo si cambia el orden, la
// referencia del array o su longitud (ordenar 200k en cada repintado
// sería impensable; así solo cuesta al activar o al cambiar datos)
let cacheVista = { orden: null, ref: null, len: -1, arr: [] };

function listaVisible() {
  if (ordenPeso !== 'asc') return imagenesEnMemoria;
  if (cacheVista.orden === 'asc' && cacheVista.ref === imagenesEnMemoria && cacheVista.len === imagenesEnMemoria.length) {
    return cacheVista.arr;
  }
  const arr = [...imagenesEnMemoria].sort((a, b) => (a.tamaño || 0) - (b.tamaño || 0));
  cacheVista = { orden: 'asc', ref: imagenesEnMemoria, len: imagenesEnMemoria.length, arr };
  return arr;
}

// Alterna entre orden normal y livianas primero (desde el menú ⚙️)
function alternarOrdenPeso() {
  cerrarMenuOpciones();
  if (!imagenesEnMemoria || imagenesEnMemoria.length === 0) {
    alert('No hay imágenes cargadas. Selecciona una carpeta primero.');
    return;
  }
  ordenPeso = (ordenPeso === 'asc') ? null : 'asc';
  actualizarMenuOpciones();
  // Cambió el orden: empezar arriba con las 20 correspondientes
  vistaStart = -1;
  window.scrollTo(0, 0);
  pintarPosicion();
}

function actualizarMenuOpciones() {
  const item = document.getElementById('menu-opcion-orden');
  if (item) {
    item.textContent = (ordenPeso === 'asc')
      ? '↩️ Volver al orden normal'
      : '📦 Ordenar: livianas primero';
  }
}

function alternarMenuOpciones(event) {
  if (event) event.stopPropagation();
  const menu = document.getElementById('menu-opciones');
  if (!menu) return;
  menu.style.display = (menu.style.display === 'block') ? 'none' : 'block';
}

function cerrarMenuOpciones() {
  const menu = document.getElementById('menu-opciones');
  if (menu) menu.style.display = 'none';
}

// Cerrar el menú al hacer clic fuera o con Escape
document.addEventListener('click', (event) => {
  const menu = document.getElementById('menu-opciones');
  if (menu && menu.style.display === 'block'
      && !menu.contains(event.target)
      && event.target.id !== 'btn-opciones') {
    menu.style.display = 'none';
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') cerrarMenuOpciones();
});

// ========================================
// BÚSQUEDA DE IMÁGENES DUPLICADAS
// ========================================

// Al borrar duplicadas avisamos nosotros; se suprime el aviso del watcher
// para que no salgan dos notificaciones por lo mismo.
let suprimirAvisosWatcher = false;
let gruposDuplicados = [];
let modalDuplicadas = null;

const DUPLICADAS_LOTE = 10000; // candidatas por vez: no saturar la carga

// Estado de la búsqueda manual por lotes: se cargan 10.000 candidatas y la
// búsqueda se PAUSA hasta que el usuario elimina las duplicadas encontradas
// o pulsa «Continuar buscando» para cargar las siguientes 10.000.
let dupFusionados = new Map(); // hash|tamaño -> grupo (fusiona lotes)
let dupOffset = 0;
let dupProcesadas = 0;
let dupTotal = 0;
let dupHayMas = false;
let dupBuscando = false;
// Selección como fuente de verdad (datos): permite seleccionar también las
// imágenes aún no renderizadas por el lazy load de 50 en 50.
let dupSeleccionadas = new Set();
let dupExcluidas = new Set();
let dupAutoSeleccionar = true;
let dupItemsRenderizados = 0;
const DUP_LOTE_RENDER = 50; // tarjetas renderizadas por vez al scrollear
let dupSentinel = null;
let dupScrollObserver = null;

function textoPausaDuplicadas() {
  return `⏸ Pausa: ${dupProcesadas.toLocaleString('es')} de ${dupTotal.toLocaleString('es')} candidatas revisadas. Elimina las duplicadas encontradas o pulsa «Continuar buscando».`;
}

function actualizarBotonContinuar() {
  const btn = document.getElementById('dup-continuar');
  if (!btn) return;
  if (dupBuscando) {
    btn.style.display = '';
    btn.disabled = true;
    btn.textContent = '🔍 Buscando…';
  } else if (dupHayMas && !window.__dupCancel) {
    btn.style.display = '';
    btn.disabled = false;
    btn.textContent = `▶ Continuar buscando (siguientes ${DUPLICADAS_LOTE.toLocaleString('es')})`;
  } else {
    btn.style.display = 'none';
  }
}

async function cargarLoteDuplicadas() {
  if (dupBuscando) return;
  dupBuscando = true;
  actualizarBotonContinuar();

  const btnCancelar = document.getElementById('dup-cancelar');
  if (btnCancelar) {
    btnCancelar.style.display = '';
    btnCancelar.onclick = () => { window.__dupCancel = true; };
  }

  try {
    const pagina = await window.gapp.buscarImagenesDuplicadas(dupOffset, DUPLICADAS_LOTE);
    if (!pagina) { dupBuscando = false; return; }

    for (const g of (pagina.grupos || [])) {
      const clave = `${g.hash}|${g.tamano}`;
      if (dupFusionados.has(clave)) {
        dupFusionados.get(clave).imagenes.push(...g.imagenes);
      } else {
        dupFusionados.set(clave, { ...g, imagenes: [...g.imagenes] });
      }
    }
    gruposDuplicados = [...dupFusionados.values()]
      .filter(g => g.imagenes.length >= 2)
      .sort((a, b) => ((b.imagenes.length - 1) * b.tamano) - ((a.imagenes.length - 1) * a.tamano));

    // Auto-selección de datos: todas las copias extra (menos la primera de
    // cada grupo), salvo las que el usuario desmarcó a mano.
    if (dupAutoSeleccionar) {
      for (const g of gruposDuplicados) {
        for (const img of g.imagenes.slice(1)) {
          if (!dupExcluidas.has(img.ruta)) dupSeleccionadas.add(img.ruta);
        }
      }
    }

    dupProcesadas = pagina.procesadas || 0;
    dupTotal = pagina.total || 0;
    dupHayMas = pagina.siguiente_offset !== null && pagina.siguiente_offset !== undefined;
    if (dupHayMas) dupOffset = pagina.siguiente_offset;

    renderizarDuplicadas();

    const estado = document.getElementById('dup-estado');
    if (estado) {
      if (window.__dupCancel) {
        estado.textContent = `⏹ Búsqueda detenida. Mostrando resultados parciales (${gruposDuplicados.length} grupo(s)).`;
      } else if (dupHayMas) {
        estado.textContent = textoPausaDuplicadas();
      }
      // Si ya no quedan candidatas, renderizarDuplicadas() deja el resumen final.
    }
  } catch (e) {
    const el = document.getElementById('dup-estado');
    if (el) el.textContent = '❌ Error al buscar imágenes duplicadas.';
  }

  dupBuscando = false;
  if (btnCancelar) btnCancelar.style.display = 'none';
  actualizarBotonContinuar();
}

async function buscarDuplicadas() {
  cerrarMenuOpciones();
  if (!imagenesEnMemoria || imagenesEnMemoria.length === 0) {
    alert('No hay imágenes cargadas. Selecciona una carpeta primero.');
    return;
  }
  if (!window.gapp || !window.gapp.buscarImagenesDuplicadas) {
    alert('La búsqueda de duplicadas no está disponible en esta versión.');
    return;
  }

  // Progreso durante el lote en curso (una sola vez). Al pausar, el texto
  // de pausa lo reemplaza y ya no se sigue comparando en segundo plano.
  if (window.gapp.onProgresoDuplicadas && !window.__dupListener) {
    window.__dupListener = true;
    window.gapp.onProgresoDuplicadas((data) => {
      const el = document.getElementById('dup-estado');
      if (el && data && dupBuscando && !window.__dupCancel) {
        el.textContent = `🔍 Comparando contenido… ${Number(data.procesadas).toLocaleString('es')} de ${Number(data.total).toLocaleString('es')} candidatas`;
      }
    });
  }

  // Reiniciar estado de la búsqueda
  dupFusionados = new Map();
  dupOffset = 0;
  dupProcesadas = 0;
  dupTotal = 0;
  dupHayMas = false;
  dupBuscando = false;
  gruposDuplicados = [];
  dupSeleccionadas = new Set();
  dupExcluidas = new Set();
  dupAutoSeleccionar = true;
  dupItemsRenderizados = 0;
  window.__dupCancel = false;

  mostrarModalDuplicadas();
  const estado = document.getElementById('dup-estado');
  if (estado) estado.textContent = `🔍 Cargando las primeras ${DUPLICADAS_LOTE.toLocaleString('es')} posibles duplicadas…`;

  await cargarLoteDuplicadas();
}

function mostrarModalDuplicadas() {
  cerrarModalDuplicadas();
  const overlay = document.createElement('div');
  overlay.className = 'dup-overlay';
  overlay.id = 'dup-overlay';
  overlay.innerHTML = `
    <div class="dup-modal" id="dup-modal">
      <div class="dup-header">
        <h2>🔍 Imágenes duplicadas</h2>
        <button class="dup-close" title="Cerrar">✕</button>
      </div>
      <p class="dup-estado" id="dup-estado"></p>
      <div class="dup-toolbar">
        <button class="dup-btn" id="dup-seleccionar">☑ Seleccionar todas las duplicadas</button>
        <button class="dup-btn dup-btn-soft" id="dup-deseleccionar">☐ Deseleccionar todas</button>
        <button class="dup-btn dup-btn-soft" id="dup-cancelar" style="display:none">⏹ Cancelar búsqueda</button>
        <button class="dup-btn" id="dup-continuar" style="display:none">▶ Continuar buscando</button>
        <span class="dup-count" id="dup-count"></span>
        <button class="dup-btn dup-btn-danger" id="dup-eliminar" disabled>🗑️ Eliminar seleccionadas</button>
      </div>
      <div class="dup-progress" id="dup-progreso" style="display:none">
        <div class="dup-progress-bar-wrap"><div class="dup-progress-bar" id="dup-progreso-barra"></div></div>
        <span class="dup-progress-text" id="dup-progreso-texto"></span>
      </div>
      <div class="dup-body" id="dup-body"></div>
    </div>`;
  document.body.appendChild(overlay);
  modalDuplicadas = overlay;
  dupRenderizados.clear();
  dupItemsRenderizados = 0;

  overlay.querySelector('.dup-close').onclick = cerrarModalDuplicadas;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) cerrarModalDuplicadas();
  });

  // Seleccionar todas las duplicadas = todas menos la primera copia de cada
  // grupo (esa se conserva, marcada en verde). Opera sobre los DATOS, así
  // cubre también las imágenes aún no renderizadas por el lazy load.
  document.getElementById('dup-seleccionar').onclick = () => {
    dupAutoSeleccionar = true;
    for (const g of gruposDuplicados) {
      for (const img of g.imagenes.slice(1)) {
        dupSeleccionadas.add(img.ruta);
        dupExcluidas.delete(img.ruta);
      }
    }
    sincronizarChecksDuplicadas();
    actualizarContadorDuplicadas();
  };
  document.getElementById('dup-deseleccionar').onclick = () => {
    dupAutoSeleccionar = false;
    for (const g of gruposDuplicados) {
      for (const img of g.imagenes.slice(1)) dupExcluidas.add(img.ruta);
    }
    dupSeleccionadas.clear();
    sincronizarChecksDuplicadas();
    actualizarContadorDuplicadas();
  };
  document.getElementById('dup-eliminar').onclick = eliminarDuplicadasSeleccionadas;
  document.getElementById('dup-continuar').onclick = () => cargarLoteDuplicadas();
}

function cerrarModalDuplicadas() {
  if (dupObserver) {
    dupObserver.disconnect();
    dupObserver = null;
  }
  if (dupScrollObserver) {
    dupScrollObserver.disconnect();
    dupScrollObserver = null;
  }
  dupSentinel = null;
  if (modalDuplicadas) {
    modalDuplicadas.remove();
    modalDuplicadas = null;
  }
}

// Renderizado incremental en segundo plano: cada lote solo AGREGA los
// grupos/imágenes nuevos (nunca destruye lo ya pintado), conserva el scroll
// y las selecciones del usuario, y carga las miniaturas perezosamente solo
// cuando entran en pantalla. Así la vista nunca se congela al scrollear.
let dupRenderizados = new Map(); // clave hash|tamaño -> { numero, cabecera, galeria, rutas:Set }
let dupObserver = null;

function cargarImagenDuplicada(elImg, img) {
  if (thumbnailCache.has(img.ruta)) {
    elImg.src = thumbnailCache.get(img.ruta);
    elImg.dataset.loaded = '1';
    return;
  }
  if (elImg.dataset.loaded === '1') return;
  // Solo el thumbnail: cargar además el archivo completo por asset:// era
  // doble decodificación por imagen (CPU/RAM). cargarThumbnail usa el
  // original solo como respaldo si el thumbnail falla.
  if (window.gapp && window.gapp.generarThumbnail && img.extension !== '.svg') {
    cargarThumbnail(img, elImg);
  } else {
    elImg.src = window.__assetUrl(img.ruta);
    elImg.dataset.loaded = '1';
  }
}

function observarImagenDuplicada(elImg, img) {
  elImg._dupData = { img, elImg };
  if (!('IntersectionObserver' in window)) {
    cargarImagenDuplicada(elImg, img);
    return;
  }
  if (!dupObserver) {
    dupObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const datos = entry.target._dupData;
          if (datos) cargarImagenDuplicada(datos.elImg, datos.img);
          dupObserver.unobserve(entry.target);
        }
      }
    }, { root: document.getElementById('dup-body'), rootMargin: '500px', threshold: 0 });
  }
  dupObserver.observe(elImg);
}

function crearItemDuplicado(img, idx) {
  const item = document.createElement('label');
  item.className = 'dup-item';

  const elImg = document.createElement('img');
  elImg.className = 'dup-img';
  elImg.alt = img.nombre;
  // Al pasar el cursor se muestra la RUTA completa: así se sabe exactamente
  // de dónde se eliminará esta imagen si está seleccionada.
  elImg.title = `${img.ruta}\n${img.nombre} · ${formatoPeso(img['tamaño'])}`;
  elImg.setAttribute('data-ruta', img.ruta);
  elImg.loading = 'lazy';
  if (thumbnailCache.has(img.ruta)) {
    elImg.src = thumbnailCache.get(img.ruta);
    elImg.dataset.loaded = '1';
  } else {
    // Placeholder liviano hasta que la tarjeta entre en pantalla: no se
    // decodifican decenas de imágenes fuera de vista.
    elImg.src = IMG_PLACEHOLDER;
    elImg.dataset.loaded = '0';
    observarImagenDuplicada(elImg, img);
  }

  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.dataset.ruta = img.ruta;
  cb.checked = dupSeleccionadas.has(img.ruta); // fuente de verdad: el Set
  if (idx > 0) cb.dataset.extra = '1';
  cb.onchange = () => {
    if (cb.checked) {
      dupSeleccionadas.add(img.ruta);
      dupExcluidas.delete(img.ruta);
    } else {
      dupSeleccionadas.delete(img.ruta);
      dupExcluidas.add(img.ruta);
    }
    actualizarContadorDuplicadas();
  };

  const nombre = document.createElement('span');
  nombre.className = 'dup-name';
  nombre.title = img.ruta;
  nombre.textContent = img.ruta; // ruta visible bajo la miniatura

  item.appendChild(elImg);
  item.appendChild(cb);
  item.appendChild(nombre);

  if (idx === 0) {
    const insignia = document.createElement('span');
    insignia.className = 'dup-keep';
    insignia.textContent = 'Se conserva';
    item.appendChild(insignia);
  }

  return item;
}

// Conteo REAL de tarjetas renderizadas (desde los sets por grupo). El
// contador manual se desincronizaba al quitar secciones completas tras
// borrar y la ventana de renderizado dejaba de dibujar grupos nuevos.
function contarItemsRenderizados() {
  let n = 0;
  for (const reg of dupRenderizados.values()) n += reg.rutas.size;
  return n;
}

// Centinela al final de la lista: al acercarse al viewport se renderizan
// las siguientes 50 tarjetas (lazy load por ventanas, no todo a la vez).
function asegurarSentinelDuplicadas() {
  const body = document.getElementById('dup-body');
  if (!body) return;
  if (!dupSentinel || !dupSentinel.isConnected) {
    dupSentinel = document.createElement('div');
    dupSentinel.className = 'dup-sentinel';
  }
  body.appendChild(dupSentinel); // siempre al final
  if (!dupScrollObserver && 'IntersectionObserver' in window) {
    dupScrollObserver = new IntersectionObserver((entries) => {
      if (!entries.some(e => e.isIntersecting)) return;
      const totalItems = gruposDuplicados.reduce((n, g) => n + g.imagenes.length, 0);
      const renderizados = contarItemsRenderizados();
      if (renderizados < totalItems) {
        renderizarDuplicadas(false, renderizados + DUP_LOTE_RENDER);
      }
    }, { root: body, rootMargin: '600px', threshold: 0 });
  }
  if (dupScrollObserver) dupScrollObserver.observe(dupSentinel);
}

function renderizarDuplicadas(reiniciar = false, objetivoItems = null) {
  const body = document.getElementById('dup-body');
  const estado = document.getElementById('dup-estado');
  if (!body) return;

  if (reiniciar) {
    dupRenderizados.clear();
    dupItemsRenderizados = 0;
    dupSentinel = null;
    if (dupObserver) { dupObserver.disconnect(); dupObserver = null; }
    if (dupScrollObserver) { dupScrollObserver.disconnect(); dupScrollObserver = null; }
    body.innerHTML = '';
  }

  // Recalibrar el conteo desde la fuente real (sets por grupo) antes de
  // decidir la ventana: tras borrar grupos completos el contador manual
  // quedaba inflado y no se renderizaba nada de los lotes siguientes.
  dupItemsRenderizados = contarItemsRenderizados();

  if (!gruposDuplicados.length) {
    if (estado) estado.textContent = '✅ No se encontraron imágenes duplicadas.';
    actualizarContadorDuplicadas();
    return;
  }

  // Ventana de renderizado: por defecto se mantiene lo ya pintado y se
  // completa hasta el objetivo (50 por vez al scrollear).
  const objetivo = objetivoItems !== null
    ? objetivoItems
    : Math.max(DUP_LOTE_RENDER, dupItemsRenderizados);

  let totalCopias = 0;
  let totalExtras = 0;
  let bytesExtras = 0;

  for (const grupo of gruposDuplicados) {
    totalCopias += grupo.imagenes.length;
    totalExtras += grupo.imagenes.length - 1;
    bytesExtras += grupo.tamano * (grupo.imagenes.length - 1);

    const clave = `${grupo.hash}|${grupo.tamano}`;
    let reg = dupRenderizados.get(clave);

    if (!reg) {
      // Grupo aún no alcanzado por la ventana de renderizado: no crear DOM
      if (dupItemsRenderizados >= objetivo) continue;
      const seccion = document.createElement('div');
      seccion.className = 'dup-group';
      const cabecera = document.createElement('div');
      cabecera.className = 'dup-group-head';
      const galeria = document.createElement('div');
      galeria.className = 'dup-images';
      seccion.appendChild(cabecera);
      seccion.appendChild(galeria);
      if (dupSentinel && dupSentinel.isConnected) body.insertBefore(seccion, dupSentinel);
      else body.appendChild(seccion);
      reg = { numero: dupRenderizados.size + 1, cabecera, galeria, rutas: new Set() };
      dupRenderizados.set(clave, reg);
    }

    reg.cabecera.innerHTML = `<strong>Grupo ${reg.numero}</strong><span>${grupo.imagenes.length} copias · ${formatoPeso(grupo.tamano)} c/u</span><span class="dup-hash">${(grupo.hash || '').slice(0, 12)}…</span>`;

    grupo.imagenes.forEach((img, idx) => {
      if (reg.rutas.has(img.ruta)) return;
      if (dupItemsRenderizados >= objetivo) return;
      reg.rutas.add(img.ruta);
      reg.galeria.appendChild(crearItemDuplicado(img, idx));
      dupItemsRenderizados++;
    });
  }

  asegurarSentinelDuplicadas();

  if (estado) {
    estado.textContent = `Se encontraron ${gruposDuplicados.length} grupo(s) con ${totalCopias} imágenes (${totalExtras} duplicadas · ${formatoPeso(bytesExtras)} recuperables).`;
  }
  actualizarContadorDuplicadas();
}

function sincronizarChecksDuplicadas() {
  if (!modalDuplicadas) return;
  modalDuplicadas.querySelectorAll('.dup-item input[type="checkbox"]').forEach(cb => {
    cb.checked = dupSeleccionadas.has(cb.dataset.ruta);
  });
}

function actualizarContadorDuplicadas() {
  // La selección vive en datos (Set): incluye también lo no renderizado aún
  const total = dupSeleccionadas.size;
  const count = document.getElementById('dup-count');
  const btn = document.getElementById('dup-eliminar');
  if (count) count.textContent = `${total} seleccionada(s)`;
  if (btn) {
    btn.disabled = total === 0;
    btn.textContent = total > 0 ? `🗑️ Eliminar seleccionadas (${total})` : '🗑️ Eliminar seleccionadas';
  }
}

async function eliminarDuplicadasSeleccionadas() {
  // La selección vive en datos: incluye también lo seleccionado pero aún
  // no renderizado por el lazy load.
  const rutasPresentes = new Set(gruposDuplicados.flatMap(g => g.imagenes.map(i => i.ruta)));
  const rutas = [...dupSeleccionadas].filter(r => rutasPresentes.has(r));
  if (!rutas.length) return;

  // Confirmación obligatoria antes de borrar nada.
  if (!confirm(`¿Estás seguro de esta acción?\n\nSe moverán ${rutas.length} imagen(es) duplicada(s) a la papelera de reciclaje.\nPodrás recuperarlas desde allí si lo necesitas.\n\n¿Deseas continuar?`)) {
    return;
  }

  const btn = document.getElementById('dup-eliminar');
  if (btn) { btn.disabled = true; btn.textContent = 'Eliminando…'; }

  // Barra de progreso del borrado: archivo actual + conteo
  const progBox = document.getElementById('dup-progreso');
  const progBarra = document.getElementById('dup-progreso-barra');
  const progTexto = document.getElementById('dup-progreso-texto');
  if (progBox) progBox.style.display = '';
  const actualizarProgresoBorrado = (hechos, rutaActual) => {
    const pct = rutas.length ? Math.round((hechos / rutas.length) * 100) : 100;
    if (progBarra) progBarra.style.width = pct + '%';
    if (progTexto) {
      progTexto.textContent = rutaActual
        ? `🗑️ Eliminando ${hechos} de ${rutas.length} (${pct}%) — ${rutaActual}`
        : `🗑️ Eliminando ${hechos} de ${rutas.length} (${pct}%)`;
    }
  };
  actualizarProgresoBorrado(0, null);

  suprimirAvisosWatcher = true;
  const eliminadas = new Set();
  let fallos = 0;
  for (let i = 0; i < rutas.length; i++) {
    const ruta = rutas[i];
    actualizarProgresoBorrado(i, ruta);
    try {
      const res = await window.gapp.borrarImagen(ruta);
      if (res && res.success) eliminadas.add(ruta);
      else fallos++;
    } catch (e) {
      fallos++;
    }
    actualizarProgresoBorrado(i + 1, ruta);
    // Ceder un frame para que la barra se pinte antes del siguiente archivo
    await new Promise(r => setTimeout(r, 0));
  }
  if (progTexto) {
    progTexto.textContent = `✅ Eliminación completada: ${eliminadas.size} de ${rutas.length} imagen(es) movida(s) a la papelera`;
  }
  if (progBarra) progBarra.style.width = '100%';
  setTimeout(() => { if (progBox) progBox.style.display = 'none'; }, 2000);
  setTimeout(() => { suprimirAvisosWatcher = false; }, 4000);

  if (eliminadas.size > 0) {
    imagenesEnMemoria = imagenesEnMemoria.filter(i => !eliminadas.has(i.ruta));
    persistirImagenes();
    const num = document.getElementById('numImgs');
    if (num) num.textContent = imagenesEnMemoria.length;
    previousImagesLength = imagenesEnMemoria.length;

    vistaStart = -1;
    pintarPosicion();

    // Los grupos se recalculan sin las eliminadas (sin reescanear el disco)
    gruposDuplicados = gruposDuplicados
      .map(g => ({ ...g, imagenes: g.imagenes.filter(i => !eliminadas.has(i.ruta)) }))
      .filter(g => g.imagenes.length >= 2);

    showNotification(`Se eliminaron ${eliminadas.size} imágenes duplicadas`, 'success', '🗑️');
  }

  if (fallos > 0) alert(`No se pudieron eliminar ${fallos} imagen(es).`);

  // Sincronizar el mapa de la búsqueda: sin esto, el siguiente lote
  // resucitaría las imágenes ya eliminadas en los resultados.
  dupFusionados = new Map(gruposDuplicados.map(g => [`${g.hash}|${g.tamano}`, g]));

  for (const ruta of eliminadas) {
    dupSeleccionadas.delete(ruta);
    dupExcluidas.delete(ruta);
  }

  // Quitar del DOM solo los nodos borrados (sin reiniciar lista ni scroll)
  const clavesActivas = new Set(gruposDuplicados.map(g => `${g.hash}|${g.tamano}`));
  for (const [clave, reg] of [...dupRenderizados.entries()]) {
    if (!clavesActivas.has(clave)) {
      const sec = reg.galeria.closest('.dup-group');
      if (sec) sec.remove();
      dupRenderizados.delete(clave);
      continue;
    }
    reg.galeria.querySelectorAll('.dup-item').forEach(item => {
      const cb = item.querySelector('input[type="checkbox"]');
      if (cb && eliminadas.has(cb.dataset.ruta)) {
        item.remove();
        reg.rutas.delete(cb.dataset.ruta);
        dupItemsRenderizados = Math.max(0, dupItemsRenderizados - 1);
      }
    });
    if (!reg.galeria.children.length) {
      const sec = reg.galeria.closest('.dup-group');
      if (sec) sec.remove();
      dupRenderizados.delete(clave);
    }
  }

  renderizarDuplicadas();

  // Si la búsqueda está en pausa con más candidatas, restaurar ese estado
  const estadoTrasBorrar = document.getElementById('dup-estado');
  if (estadoTrasBorrar && dupHayMas && !window.__dupCancel) {
    estadoTrasBorrar.textContent = textoPausaDuplicadas();
  }
  actualizarBotonContinuar();
}


// Funciones para mostrar/ocultar loading
function mostrarLoading() {
  const content = document.getElementById('content');
  const loadingHTML = `
    <div class="loading-screen">
      <div class="loading-spinner"></div>
      <h3>Analizando tu galería...</h3>
      <progress id="progress-bar" value="0" max="100"></progress>
      <p id="progress-text">Buscando imágenes...</p>
      <p>Estamos escaneando todos los archivos de la carpeta seleccionada.</p>
      <p>Con muchas imágenes esto puede tardar entre 10 segundos y un minuto.</p>
      <p><strong>Por favor espera y no cierres la ventana.</strong></p>
    </div>
  `;
  content.innerHTML = loadingHTML;
}

function ocultarLoading() {
  // Completar el progreso al 100%
  actualizarProgreso(100);
  
  // El loading se ocultará cuando se muestren las imágenes
  console.log('Loading oculto, mostrando imágenes...');
}

// ========================================
// BANNER DE ESTADO (mensaje flotante que indica trabajo en segundo plano)
// ========================================

function mostrarBanner(mensaje) {
  let banner = document.getElementById('banner-estado');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'banner-estado';
    document.body.appendChild(banner);
  }
  banner.textContent = mensaje;
  banner.classList.add('show');
}

function ocultarBanner() {
  const banner = document.getElementById('banner-estado');
  if (banner) banner.classList.remove('show');
}

// ========================================
// ESPERA DEL OBSERVADOR (watcher)
// Al abrir la galería, chokidar hace su recorrido inicial (con 200k
// archivos tarda y se nota lag). Se muestra "Activando observador de
// cambios..." hasta que el main avisa watcher-listo. Al volver de un
// álbum el observador ya está listo y el aviso llega al instante, así
// que el banner solo aparece si tarda más de 600ms (sin parpadeos).
// ========================================

let watcherListo = false;
let watcherBannerTimer = null;
let mostroBannerWatcher = false;

function esperarWatcher() {
  watcherListo = false;
  mostroBannerWatcher = false;
  if (watcherBannerTimer) clearTimeout(watcherBannerTimer);
  watcherBannerTimer = setTimeout(() => {
    watcherBannerTimer = null;
    if (!watcherListo) {
      mostroBannerWatcher = true;
      mostrarBanner('🔍 Activando observador de cambios…');
    }
  }, 600);
}

window.gapp.onWatcherListo(() => {
  watcherListo = true;
  if (watcherBannerTimer) {
    clearTimeout(watcherBannerTimer);
    watcherBannerTimer = null;
  }
  // Solo ocultar si el banner es el nuestro (puede estar mostrando un
  // rescan en curso y ese se gestiona solo)
  if (mostroBannerWatcher) {
    mostroBannerWatcher = false;
    ocultarBanner();
    showNotification('Observador de cambios activo', 'success', '✅');
  }
});

// Progreso del escaneo en segundo plano: actualiza el loading o el banner
window.gapp.onProgresoEscaneo(data => {
  if (galeriaBorrada) return;
  if (!data) return;
  
  const texto = `${data.encontrados.toLocaleString('es')} imágenes encontradas...`;
  const banner = document.getElementById('banner-estado');
  
  if (banner && banner.classList.contains('show')) {
    // Re-escaneo en curso: actualizar el banner
    banner.textContent = `Sincronizando cambios de la carpeta... ${texto}`;
  } else {
    // Carga inicial: actualizar la pantalla de loading
    actualizarProgreso(0, texto);
  }
});

// Función para actualizar el progreso
function actualizarProgreso(porcentaje, texto = null) {
  const progressBar = document.getElementById('progress-bar');
  const progressText = document.getElementById('progress-text');
  
  if (progressBar) {
    progressBar.value = porcentaje;
  }
  
  if (progressText) {
    progressText.textContent = texto !== null ? texto : (porcentaje + '%');
  }
}

// Función para borrar datos de la galería principal
function borrarDatos() {
  if (confirm('¿Estás seguro de que quieres borrar todos los datos?')) {
    // 🛑 DETENER MONITOREO cuando se borra la carpeta
    //console.log('🗑️ Borrando datos, deteniendo monitoreo...');
    stopRealTimeMonitoring();
    
    // Marcar la galería como borrada para ignorar datos en vuelo
    galeriaBorrada = true;
    imagenesParciales = [];
    
    // Limpiar localStorage
    localStorage.removeItem('carpeta-seleccionada');
    localStorage.removeItem('imagenes-galeria');
    olvidarPosicionScroll();
    // Cancelar espera del observador (ya no hay carpeta que observar)
    watcherListo = false;
    mostroBannerWatcher = false;
    if (watcherBannerTimer) {
      clearTimeout(watcherBannerTimer);
      watcherBannerTimer = null;
    }
    ocultarBanner();
    //localStorage.removeItem('albums-data');
    
    // Resetear variables del monitoreo
    imagenesEnMemoria = [];
    previousImagesLength = 0;
    thumbnailCache.clear();
    
    // Limpiar UI - verificar si los elementos existen
    const carpetaSeleccionadaElement = document.getElementById('carpeta-seleccionada');
    const numImgsElement = document.getElementById('numImgs');
    
    if (carpetaSeleccionadaElement) {
      carpetaSeleccionadaElement.textContent = 'No hay carpeta seleccionada';
    }
    if (numImgsElement) {
      numImgsElement.textContent = '0';
    }

    // Resetear estado de la ventanita
    resetLista();
    medCols = 0;
    medRowH = ROW_H;

    content.innerHTML = `
      <div class="no-images">
        <h3>No hay imágenes cargadas</h3>
        <p>Usa el menú para seleccionar una carpeta y comenzar a ver tus imágenes.</p>
      </div>
    `;
    
    // Actualizar menú
    if (window.gapp && window.gapp.actualizarMenu) {
      window.gapp.actualizarMenu('gallery', null);
    }
    
    if (window.gapp && window.gapp.notificarDatosBorrados) {
      window.gapp.notificarDatosBorrados();
    }
    
    //console.log('✅ Datos de la galería principal han sido borrados');
    alert('Datos de la galería principal han sido borrados exitosamente.\n\nLos álbumes creados permanecen intactos.');
  } else {
    // Usuario canceló - no hacer nada
    //console.log('❌ Usuario canceló el borrado de datos');
    return;
  }
}

// Exponer la función globalmente para que el menú pueda acceder a ella
window.borrarDatos = borrarDatos;

 // Verificar si ya hay una carpeta seleccionada al cargar
 function verificarCarpetaSeleccionada() {
  const carpetaGuardada = localStorage.getItem('carpeta-seleccionada');
  if (carpetaGuardada) {
    //console.log('Carpeta ya seleccionada:', carpetaGuardada);
    imgsPath = carpetaGuardada;
    
    // Actualizar el menú para ocultar "Seleccionar Carpeta"
    if (window.gapp && window.gapp.actualizarMenu) {
      window.gapp.actualizarMenu();
    }
  }
 }

// Función para ir a álbumes
function irAAlbumes() {
  //console.log('Intentando ir a álbumes...');
  if (window.gapp && window.gapp.navegar) {
    //console.log('Navegando a albumes');
    window.gapp.navegar('albumes');
  } else {
    //console.error('window.gapp.navegar no está disponible');
    alert('Error: La función de navegación no está disponible');
  }
}

// ========================================
// LISTENERS DE EVENTOS IPC (se registran una sola vez)
// ========================================

// Escuchamos el evento cuando se selecciona una carpeta
window.gapp.onCarpetaSeleccionada(carpeta => {
  galeriaBorrada = false;
  
  //console.log('Carpeta seleccionada:', carpeta);
  
  // Mostrar loading inmediatamente
  mostrarLoading();

  // Esperar al observador (banner "Activando observador de cambios..."
  // hasta que el watcher esté listo y se pueda operar sin lag)
  esperarWatcher();

  imgsPath = carpeta;
  
  // Guardar la carpeta seleccionada en localStorage
  localStorage.setItem('carpeta-seleccionada', carpeta);
});

// Acumulador de trozos IPC para listas grandes (200k+ imágenes)
let imagenesParciales = [];
let totalEsperado = 0;
let esReescaneo = false;
let galeriaBorrada = false;

// Recibe la lista de imágenes en trozos desde el main process
window.gapp.onArchivosImagenesChunk(data => {
  if (data.chunk && data.chunk.length > 0) {
    imagenesParciales.push(...data.chunk);
    totalEsperado = data.total;
    
    // Progreso en vivo mientras llegan los trozos
    if (data.rescan) {
      // Re-escaneo en segundo plano: banner no bloqueante
      mostrarBanner(`Sincronizando cambios de la carpeta... ${imagenesParciales.length.toLocaleString('es')} de ${data.total.toLocaleString('es')} imágenes`);
    } else if (data.total > 0) {
      // Carga inicial: barra de progreso del loading
      const pct = Math.round((imagenesParciales.length / data.total) * 100);
      actualizarProgreso(pct);
    }
  }
  
  if (data.done) {
    if (galeriaBorrada) {
      imagenesParciales = [];
      return;
    }
    const archivos = imagenesParciales;
    imagenesParciales = [];
    const fueReescaneo = esReescaneo || data.rescan;
    esReescaneo = false;
    
    if (fueReescaneo) ocultarBanner();
    
    //console.log('Archivos de imágenes recibidos:', archivos.length);
    
    // Ocultar loading
    ocultarLoading();
    
    // Actualizamos el menú para ocultar "Seleccionar Carpeta"
    if (window.gapp && window.gapp.actualizarMenu) {
      window.gapp.actualizarMenu();
    }
    
    // Guardamos los archivos en memoria (y persistimos best-effort)
    imagenesEnMemoria = archivos;
    aplicarRestauraciones(imagenesEnMemoria);
    persistirImagenes();
    
    // Actualizamos el contador
    document.getElementById('numImgs').textContent = archivos.length;
    
    if (fueReescaneo) {
      // Re-escaneo estructural: mostrar notificación si hubo cambio
      const diferencia = archivos.length - previousImagesLength;
      thumbnailCache.clear();

      notificarDiferenciaSuave(diferencia);
    }
    
    previousImagesLength = archivos.length;

    // Pintar la ventanita en el scroll actual. Si es la carga inicial al
    // volver de un álbum, saltar al scroll guardado (carga 20 ahí).
    const guardadoChunk = (!scrollRestaurado && !fueReescaneo) ? leerPosicionGuardada() : null;

    if (archivos.length === 0) {
      resetLista();
      content.innerHTML = `
        <div class="no-images">
          <h3>No hay imágenes cargadas</h3>
          <p>Usa el menú para seleccionar una carpeta y comenzar a ver tus imágenes.</p>
        </div>
      `;
    } else if (guardadoChunk && guardadoChunk.y > 0) {
      scrollRestaurado = true;
      saltarAPosicion(guardadoChunk.y); // 20 nodos en la posición guardada
    } else {
      // Carga inicial, rescan o datos nuevos: repintar donde estás
      vistaStart = -1;
      pintarPosicion();
    }
  }
});

// Listener para cambios incrementales (archivos añadidos/eliminados)
window.gapp.onCambiosImagenes(cambios => {
  if (galeriaBorrada) return;
  if (!cambios) return;
  
  let cambio = false;
  
  // Agregar las imágenes nuevas
  if (cambios.added && cambios.added.length > 0) {
    cambios.added.forEach(img => {
      if (!imagenesEnMemoria.some(i => i.ruta === img.ruta)) {
        imagenesEnMemoria.push(img);
      }
    });
    // Las que vuelven de un álbum van a su índice guardado, no al final
    aplicarRestauraciones(imagenesEnMemoria);
    cambio = true;
  }
  
  // Eliminar las imágenes borradas
  if (cambios.removed && cambios.removed.length > 0) {
    const rutasRemovidas = new Set(cambios.removed);
    const antes = imagenesEnMemoria.length;
    imagenesEnMemoria = imagenesEnMemoria.filter(i => !rutasRemovidas.has(i.ruta));
    if (imagenesEnMemoria.length !== antes) cambio = true;
  }
  
  if (!cambio) return;
  
  persistirImagenes();
  
  const numImgsEl = document.getElementById('numImgs');
  if (numImgsEl) numImgsEl.textContent = imagenesEnMemoria.length;
  
  const diferencia = (cambios.added ? cambios.added.length : 0) - (cambios.removed ? cambios.removed.length : 0);
  
  // Los índices cambian al insertar/quitar: repintar la ventanita donde
  // estás (el scroll no se toca)
  vistaStart = -1;
  pintarPosicion();

  previousImagesLength = imagenesEnMemoria.length;

  if (!suprimirAvisosWatcher) notificarDiferenciaSuave(diferencia);
});

// ========================================
// INICIALIZACIÓN DE LA APLICACIÓN
// ========================================

// Inicialización de la aplicación
document.addEventListener('DOMContentLoaded', () => {
  //console.log('DOM cargado, inicializando aplicación...');

  // La galería ya está visible: el backend debe dejar de acumular cambios.
  if (window.gapp && window.gapp.actualizarMenu) {
    window.gapp.actualizarMenu('gallery');
  }

  // Verificar si ya hay una carpeta seleccionada
  verificarCarpetaSeleccionada();
  
  // Sincronizar el estado de la carpeta con el main process
  const carpetaGuardada = localStorage.getItem('carpeta-seleccionada');
  if (carpetaGuardada && window.gapp && window.gapp.sincronizarEstadoCarpeta) {
    //console.log('Sincronizando carpeta guardada con main process:', carpetaGuardada);
    window.gapp.sincronizarEstadoCarpeta(carpetaGuardada);
    // Banner "Activando observador de cambios..." hasta watcher-listo
    // (al volver de un álbum llega al instante y no se muestra nada)
    esperarWatcher();
  }
  
  // Cargar imágenes desde la caché de memoria (si existe)
  // Antes de pintar, reubicar las que volvieron de un álbum a su índice
  aplicarRestauraciones(imagenesEnMemoria);
  const imagenesGuardadas = imagenesEnMemoria;
  if (imagenesGuardadas.length > 0) {
    document.getElementById('numImgs').textContent = imagenesGuardadas.length;
    // Al volver de un álbum, saltar al scroll guardado (pinta 20 ahí).
    // Si no hay nada guardado, arriba (pinta las 20 primeras).
    const guardadoInit = leerPosicionGuardada();
    vistaStart = -1;
    if (guardadoInit && guardadoInit.y > 0) {
      scrollRestaurado = true;
      saltarAPosicion(guardadoInit.y);
    } else {
      pintarPosicion();
    }
  } else if (carpetaGuardada) {
    // Hay carpeta guardada pero sin datos cacheados: el escaneo viene en camino
    mostrarLoading();
  } else {
    // Si no hay imágenes, mostrar mensaje
    content.innerHTML = `
      <div class="no-images">
        <h3>No hay imágenes cargadas</h3>
        <p>Usa el menú para seleccionar una carpeta y comenzar a ver tus imágenes.</p>
      </div>
    `;
  }
});

// (tarjetas del scroll infinito: ver crearTarjetaImagen() arriba)

// Semáforo simple para limitar la generación concurrente de thumbnails
// (evita picos de CPU/RAM al cargar muchas imágenes grandes a la vez)
const thumbnailSemaphore = {
  // 2 a la vez: con 4, las decodificaciones grandes en paralelo disparaban
  // CPU/RAM al scrollear (picos de cientos de MB por bitmap temporal).
  max: 2,
  active: 0,
  queue: [],
  acquire() {
    return new Promise(resolve => {
      if (this.active < this.max) {
        this.active++;
        resolve();
      } else {
        this.queue.push(resolve);
      }
    });
  },
  release() {
    this.active--;
    const next = this.queue.shift();
    if (next) {
      this.active++;
      next();
    }
  }
};

// Función para cargar un thumbnail en memoria con caché
async function cargarThumbnail(img, imgElement) {
  try {
    // Si ya tenemos el thumbnail en caché, usarlo directamente
    if (thumbnailCache.has(img.ruta)) {
      imgElement.src = thumbnailCache.get(img.ruta);
      imgElement.dataset.loaded = '1';
      return;
    }
    
    // Limitar concurrencia
    await thumbnailSemaphore.acquire();
    try {
      // Generar thumbnail en el main process (en memoria, sin tocar disco).
      // Timeout de 6s: si una imagen atasca la decodificación, se libera el
      // semáforo y se cae al original en vez de bloquear toda la cola.
      let timeoutId;
      const result = await Promise.race([
        window.gapp.generarThumbnail(img.ruta, 256),
        new Promise(res => { timeoutId = setTimeout(() => res(null), 6000); })
      ]);
      clearTimeout(timeoutId);

      // El nodo pudo reciclarse mientras se generaba: solo pintar si sigue
      // en el DOM y mostrando la misma imagen (evita pintar nodos muertos
      // y peticiones en cascada que dejaban cuadros vacíos)
      if (imgElement.getAttribute('data-ruta') !== img.ruta) {
        return;
      }

      if (result && result.success && result.dataURL) {
        thumbnailCache.set(img.ruta, result.dataURL);
        // Caché acotada: sin límite, scrollear 200k imágenes llenaba la RAM
        // de dataURLs (en Rust también hay caché, con límite mayor).
        while (thumbnailCache.size > 500) {
          thumbnailCache.delete(thumbnailCache.keys().next().value);
        }
        imgElement.src = result.dataURL;
        imgElement.dataset.loaded = '1';
      } else {
        // Fallback: usar la ruta directa
        imgElement.src = window.__assetUrl(img.ruta);
        imgElement.dataset.loaded = '1';
      }
    } finally {
      thumbnailSemaphore.release();
    }
  } catch (error) {
    // Fallback silencioso
    imgElement.src = window.__assetUrl(img.ruta);
    imgElement.dataset.loaded = '1';
  }
}

// ========================================
// SCROLL INFINITO (ventanita de 20)
// ========================================

// Al mover el scroll se repinta la ventanita de 20 (una por frame como
// máximo). Lo demás es padding: el total de nodos nunca pasa de ~20.
window.addEventListener('scroll', () => {
  if (!rafPintar) {
    rafPintar = requestAnimationFrame(() => {
      rafPintar = null;
      pintarPosicion();
    });
  }

  // Guardar posición (con debounce) para restaurarla al volver de un álbum
  if (scrollSaveTimer) clearTimeout(scrollSaveTimer);
  scrollSaveTimer = setTimeout(guardarPosicionScroll, 400);
}, { passive: true });

// Las columnas dependen del ancho: forzar remedición y repintar
window.addEventListener('resize', () => {
  medCols = 0;
  vistaStart = -1;
  pintarPosicion();
});

function mostrarPopupImagen(imagen) {
  // Creamos el popup
  const popup = document.createElement('div');
  popup.className = 'popup';
  popup.dataset.imagen = JSON.stringify(imagen);
  
  // Imagen centrada. El <img> NO es arrastrable: en WebView2 arrastrar una
  // imagen con URL asset:// inicia un drag nativo de enlace/archivo y el
  // evento DOM 'drop' nunca llega. Arrastramos un envoltorio en su lugar.
  const imgGrande = document.createElement('img');
  imgGrande.src = window.__assetUrl(imagen.ruta);
  imgGrande.className = 'popup-image';
  imgGrande.draggable = false;

  const arrastre = document.createElement('div');
  arrastre.className = 'popup-image-drag';
  // NUNCA draggable nativo: WebView2 lo convierte en drag de sistema y al
  // pasar sobre un álbum muestra el cursor de prohibido (sin drop DOM).
  // El arrastre se implementa por puntero más abajo.
  arrastre.draggable = false;
  arrastre.title = 'Arrastra la imagen hasta un álbum';
  arrastre.appendChild(imgGrande);
  
  // Contenedor para los álbumes
  const albumsContainer = document.createElement('div');
  albumsContainer.className = 'popup-albums-container';
  
  const albumsTitle = document.createElement('h3');
  albumsTitle.textContent = 'Arrastra la imagen a un álbum (o haz clic en él):';
  albumsTitle.className = 'popup-albums-title';
  
  const albumsList = document.createElement('div');
  albumsList.className = 'popup-albums-list';
  
  // Cargar álbumes existentes
  const albums = JSON.parse(localStorage.getItem('albums-galeria') || '[]');
  
  if (albums.length === 0) {
    albumsList.innerHTML = '<p>No hay álbumes creados. <a href="#" onclick="window.gapp.navegar(\'albumes\')">Crear álbum</a></p>';
  } else {
    albums.forEach((album, albumIdx) => {
      const albumDiv = document.createElement('div');
      albumDiv.className = 'popup-album-item';
      albumDiv.dataset.albumIndex = albumIdx;
      albumDiv.textContent = album.nombre;
      albumDiv.title = 'Arrastra la imagen aquí o haz clic para moverla';
      
      // Leer imágenes directamente de la carpeta del álbum para obtener conteo real
      if (window.gapp && window.gapp.leerCarpetaAlbum) {
        window.gapp.leerCarpetaAlbum(album.ruta).then(imagenes => {
          const count = imagenes ? imagenes.length : 0;
          albumDiv.innerHTML = `
            <div style="font-size: 24px;">📁</div>
            <div style="font-weight: bold; margin-top: 5px;">${album.nombre}</div>
            <div style="font-size: 12px; color: #666;">${count} imágenes</div>
          `;
        }).catch(() => {
          albumDiv.innerHTML = `
            <div style="font-size: 24px;">📁</div>
            <div style="font-weight: bold; margin-top: 5px;">${album.nombre}</div>
            <div style="font-size: 12px; color: #666;">0 imágenes</div>
          `;
        });
      } else {
        // Alternativa: usar datos guardados en localStorage
        albumDiv.innerHTML = `
          <div style="font-size: 24px;">📁</div>
          <div style="font-weight: bold; margin-top: 5px;">${album.nombre}</div>
          <div style="font-size: 12px; color: #666;">${album.imagenes.length} imágenes</div>
        `;
      }
      
      // Eventos de drag and drop. En WebView2 el drop puede no dispararse
      // según cómo se arrastre la imagen, así que también se permite clic.
      albumDiv.ondragenter = (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      };

      albumDiv.ondragover = (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        albumDiv.classList.add('dragover');
      };

      albumDiv.ondragleave = () => {
        albumDiv.classList.remove('dragover');
      };

      albumDiv.ondrop = (e) => {
        e.preventDefault();
        e.stopPropagation();
        albumDiv.classList.remove('dragover');
        agregarImagenAlbum(imagen, album, popup);
      };

      // Alternativa fiable al drag & drop del WebView
      albumDiv.onclick = () => agregarImagenAlbum(imagen, album, popup);
      
      albumsList.appendChild(albumDiv);
    });
  }
  
  // Botón para cerrar
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.className = 'popup-close';
  closeBtn.onclick = () => popup.remove();
  
  // Arrastrado personalizado por puntero (mousedown/mousemove/mouseup).
  // En Electron el drag HTML5 funciona, pero en WebView2/Tauri el arrastre
  // nativo se captura como drag de sistema: sale la mano al agarrar y el
  // signo de prohibido sobre el álbum porque nunca llega el evento drop.
  // Con pointer events el WebView no inicia ningún drag nativo y nosotros
  // detectamos el álbum bajo el cursor con elementFromPoint.
  arrastre.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); // evita el drag nativo de la <img> interior

    const inicioX = e.clientX;
    const inicioY = e.clientY;
    let fantasma = null;
    let destino = null;
    let arrastro = false;

    const mover = (ev) => {
      if (!arrastro && Math.hypot(ev.clientX - inicioX, ev.clientY - inicioY) < 5) return;
      if (!arrastro) {
        arrastro = true;
        fantasma = document.createElement('img');
        fantasma.src = imgGrande.src;
        fantasma.className = 'popup-album-ghost';
        document.body.appendChild(fantasma);
        arrastre.classList.add('dragging');
      }
      fantasma.style.left = ev.clientX + 'px';
      fantasma.style.top = ev.clientY + 'px';

      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const item = el && el.closest ? el.closest('.popup-album-item') : null;
      if (destino && destino !== item) destino.classList.remove('dragover');
      destino = item;
      if (destino) destino.classList.add('dragover');
    };

    const soltar = () => {
      document.removeEventListener('pointermove', mover);
      document.removeEventListener('pointerup', soltar);
      document.removeEventListener('pointercancel', soltar);
      if (fantasma) fantasma.remove();
      arrastre.classList.remove('dragging');
      popup.querySelectorAll('.popup-album-item.dragover').forEach((el) => {
        el.classList.remove('dragover');
      });
      if (arrastro && destino && popup.isConnected) {
        const album = albums[Number(destino.dataset.albumIndex)];
        if (album) agregarImagenAlbum(imagen, album, popup);
      }
    };

    document.addEventListener('pointermove', mover);
    document.addEventListener('pointerup', soltar);
    document.addEventListener('pointercancel', soltar);
  });

  albumsContainer.appendChild(albumsTitle);
  albumsContainer.appendChild(albumsList);
  
  popup.appendChild(closeBtn);
  popup.appendChild(arrastre);
  popup.appendChild(albumsContainer);
  
  document.body.appendChild(popup);
}

// Red de seguridad: WebView2/Tauri pueden capturar el drop a nivel de
// ventana antes de que llegue al elemento. Si eso pasa, lo resolvemos aquí.
if (!window.__galleryDropGlobal) {
  window.__galleryDropGlobal = true;
  document.addEventListener('drop', (e) => {
    const item = e.target && e.target.closest ? e.target.closest('.popup-album-item') : null;
    if (!item) return;
    const popup = item.closest('.popup');
    if (!popup || popup.dataset.moviendo === '1') return;
    e.preventDefault();
    const albums = JSON.parse(localStorage.getItem('albums-galeria') || '[]');
    const album = albums[Number(item.dataset.albumIndex)];
    let imagen = null;
    try { imagen = JSON.parse(popup.dataset.imagen || 'null'); } catch (err) {}
    if (album && imagen) agregarImagenAlbum(imagen, album, popup);
  });
  document.addEventListener('dragover', (e) => {
    if (e.target && e.target.closest && e.target.closest('.popup-album-item')) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    }
  });
}

function agregarImagenAlbum(imagen, album, popup) {
  // Un drop puede disparar también un click: evitar mover dos veces.
  if (popup && popup.dataset.moviendo === '1') return;
  if (popup) popup.dataset.moviendo = '1';

  // Cargamos los álbumes
  let albums = JSON.parse(localStorage.getItem('albums-galeria') || '[]');
  
  // Buscamos el álbum destino
  const albumIndex = albums.findIndex(a => a.id === album.id);
  if (albumIndex !== -1) {
    // Verificamos si la imagen ya está en el álbum
    if (!albums[albumIndex].imagenes.find(img => img.ruta === imagen.ruta)) {
      // Usar las imágenes en memoria (evita re-parsear localStorage, que falla por cuota)
      let imagenesGaleria = imagenesEnMemoria;
      
      // Pedimos a Electron que mueva el archivo PRIMERO
      window.gapp.moverImagenAlbum(imagen.ruta, album.ruta).then((result) => {
        if (result && result.success) {
          console.log('Imagen movida exitosamente');

          // Índice que ocupaba en la galería ANTES de quitarla (para
          // devolverla a esa misma posición si sale del álbum después)
          const indiceGaleria = imagenesGaleria.findIndex(img => img.ruta === imagen.ruta);

          // Remove image from the main gallery array PRIMERO
          const indexToRemove = imagenesGaleria.findIndex(img => img.nombre === imagen.nombre);

          if (indexToRemove !== -1) {
            imagenesGaleria.splice(indexToRemove, 1);
          }

          imagenesEnMemoria = imagenesGaleria;
          persistirImagenes();

          // Actualizar contador DESPUÉS de eliminar la imagen
          document.getElementById('numImgs').textContent = imagenesGaleria.length;

          // Guardar en el álbum con su NUEVA ruta real (main devuelve nuevaRuta).
          // Antes se guardaba la ruta original, que ya no existe, y el álbum
          // quedaba con imágenes rotas que luego no se podían eliminar.
          const imagenEnAlbum = {
            ...imagen,
            ruta: (result.nuevaRuta || ((album.ruta.endsWith('/') || album.ruta.endsWith('\\'))
              ? album.ruta + imagen.nombre
              : album.ruta + '/' + imagen.nombre)),
            carpeta: album.ruta,
            // Recordar de qué subcarpeta vino para poder devolverla ahí
            // al eliminarla del álbum (no a la raíz de la galería).
            carpetaOriginal: imagen.carpetaOriginal || imagen.carpeta,
            // Posición que ocupaba en la galería (0-based) para restaurarla
            indiceGaleria: (typeof imagen.indiceGaleria === 'number')
              ? imagen.indiceGaleria
              : (indiceGaleria >= 0 ? indiceGaleria : null)
          };
          albums[albumIndex].imagenes.push(imagenEnAlbum);
          try {
            localStorage.setItem('albums-galeria', JSON.stringify(albums));
          } catch {}
          // Respaldo persistente del origen { rutaEnAlbum: carpetaOriginal }.
          // Sobrevive a re-escaneos que reconstruyen los objetos del álbum
          // desde disco (los cuales perderían el campo carpetaOriginal).
          try {
            const mapaOrigenes = JSON.parse(localStorage.getItem('origenes-album') || '{}');
            mapaOrigenes[imagenEnAlbum.ruta] = {
              carpeta: imagenEnAlbum.carpetaOriginal,
              indice: imagenEnAlbum.indiceGaleria
            };
            localStorage.setItem('origenes-album', JSON.stringify(mapaOrigenes));
          } catch {}
          
          alert(`Imagen "${imagen.nombre}" movida exitosamente al álbum "${album.nombre}"`);
          
          // Close popup immediately
          popup.remove();
          
          // Refresh the gallery view (repintar la ventanita donde estás)
          vistaStart = -1;
          pintarPosicion();
        } else {
          //console.error('Error al mover imagen');
          if (popup) popup.dataset.moviendo = '0';
          alert('Error al mover la imagen al álbum');
        }
      }).catch(() => {
        if (popup) popup.dataset.moviendo = '0';
        alert('Error al mover la imagen al álbum');
      });
    } else {
      if (popup) popup.dataset.moviendo = '0';
      alert('La imagen ya está en este álbum');
    }
  } else {
    if (popup) popup.dataset.moviendo = '0';
  }
}

// ========================================
// MONITOREO EN TIEMPO REAL (vía chokidar en main process)
// ========================================

// Inicializar previousImagesLength con el conteo real
let previousImagesLength = imagenesEnMemoria.length;

// Funciones compatibles (ya no usan worker, el monitoreo lo hace chokidar)
function startRealTimeMonitoring() {}
function stopRealTimeMonitoring() {}
function restartRealTimeMonitoring() {}