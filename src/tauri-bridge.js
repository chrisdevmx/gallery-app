/*
 * Puente de compatibilidad: reproduce la API `window.gapp` que exponía
 * preload.js en la versión Electron, pero usando Tauri IPC y eventos.
 * Se carga ANTES de gallery-app.js / albumes-app.js / album-view-app.js.
 */
(function () {
  if (window.gapp) return;

  const T = window.__TAURI__;
  if (!T || !T.core || !T.event) {
    console.error('[gallery] window.__TAURI__ no disponible (withGlobalTauri)');
    return;
  }

  const core = T.core;
  const invoke = (cmd, args) => core.invoke(cmd, args || {});
  const listenersReady = [];
  const listen = (name, callback) => {
    // Tauri registra los listeners de forma asíncrona: guardamos la promesa
    // para no perder eventos emitidos justo al cargar la galería.
    listenersReady.push(T.event.listen(name, (event) => callback(event.payload)));
  };

  // Convierte una ruta del sistema a una URL servida por el protocolo asset://
  // (necesario porque el WebView no puede cargar file:// directamente).
  window.__assetUrl = function (ruta) {
    if (!ruta || typeof ruta !== 'string') return ruta;
    if (/^(data:|blob:|asset:|https?:|tauri:)/i.test(ruta)) return ruta;
    let limpia = ruta.trim().replace(/^"|"$/g, '');
    if (/^file:/i.test(limpia)) {
      limpia = limpia.replace(/^file:\/\//i, '');
      limpia = decodeURIComponent(limpia);
      if (/^\/[A-Za-z]:/.test(limpia)) limpia = limpia.slice(1);
    }
    try {
      return core.convertFileSrc(limpia);
    } catch (e) {
      return ruta;
    }
  };

  const paginas = {
    gallery: '/index.html',
    albumes: '/albumes.html',
    'album-view': '/album-view.html',
    about: '/about.html'
  };

  window.gapp = {
    navegar(pagina) {
      const destino = paginas[pagina] || `/${pagina}.html`;
      // Avisar antes de cambiar de página para que el watcher sepa que la
      // galería ya no está visible y acumule cambios en vez de perderlos.
      // Para volver a gallery se marca la vista al cargar la página, no aquí:
      // así no se pierden eventos en el instante de la navegación.
      if (pagina === 'gallery') {
        window.location.href = destino;
        return;
      }
      invoke('set_vista', { vista: pagina }).then(
        () => { window.location.href = destino; },
        () => { window.location.href = destino; }
      );
    },

    onCarpetaSeleccionada: (cb) => listen('carpeta-seleccionada', cb),
    onProgresoEscaneo: (cb) => listen('progreso-escaneo', cb),
    onArchivosImagenesChunk: (cb) => listen('archivos-imagenes-chunk', cb),
    onArchivosImagenes: (cb) => listen('archivos-imagenes', cb),
    onCambiosImagenes: (cb) => listen('cambios-imagenes', cb),
    onWatcherListo: (cb) => listen('watcher-listo', cb),
    onCarpetaAlbumesSeleccionada: (cb) => listen('carpeta-albumes-seleccionada', cb),

    actualizarMenu(vista) {
      if (typeof vista === 'string') {
        return invoke('set_vista', { vista });
      }
      return invoke('actualizar_menu');
    },
    sincronizarEstadoCarpeta: (carpetaGuardada) => {
      // localStorage no alcanza para 200k imágenes: si la caché está
      // incompleta, el backend reenvía la lista completa por trozos.
      let cantidadCache = 0;
      try {
        const guardadas = JSON.parse(localStorage.getItem('imagenes-galeria') || '[]');
        cantidadCache = Array.isArray(guardadas) ? guardadas.length : 0;
      } catch (e) {}
      return Promise.all(listenersReady).then(() =>
        invoke('sincronizar_estado_carpeta', { carpetaGuardada, cantidadCache })
      );
    },
    notificarDatosBorrados: () => invoke('notificar_datos_borrados'),

    seleccionarCarpetaAlbumes(cb) {
      return invoke('seleccionar_carpeta_albumes').then((ruta) => {
        if (typeof cb === 'function') cb(ruta);
        return ruta;
      });
    },

    leerAlbumesDesdeArchivos: (carpetaAlbumes) =>
      invoke('leer_albumes_desde_archivos', { carpetaAlbumes }),
    leerImagenesDeAlbum: (rutaAlbum) =>
      invoke('leer_imagenes_de_album', { rutaAlbum }),
    leerCarpetaAlbum: (ruta) => invoke('leer_carpeta_album', { ruta }),
    leerImagenesCarpeta: (carpeta) => invoke('leer_imagenes_carpeta', { carpeta }),

    crearCarpetaAlbum: (ruta) => invoke('crear_carpeta_album', { ruta }),
    moverImagenAlbum: (rutaOriginal, rutaDestino) =>
      invoke('mover_imagen_album', { rutaOriginal, rutaDestino }),
    moverImagenRaiz: (rutaOriginal, rutaDestino) =>
      invoke('mover_imagen_raiz', { rutaOriginal, rutaDestino }),

    abrirImagen: (ruta) => invoke('abrir_imagen', { ruta }),
    abrirUrlExterna: (url) => invoke('abrir_url_externa', { url }),

    borrarImagen: (rutaImagen) => invoke('borrar_imagen', { rutaImagen }),
    borrarAlbum: (rutaAlbum) => invoke('borrar_album', { rutaAlbum }),

    generarThumbnail: (rutaImagen, size) =>
      invoke('generar_thumbnail', { rutaImagen, size: size || 300 }),

    buscarImagenesDuplicadas: (offset, lote) =>
      invoke('buscar_imagenes_duplicadas', { offset: offset || 0, lote: lote || 10000 }),
    onProgresoDuplicadas: (cb) => listen('progreso-duplicadas', cb)
  };

  // El menú nativo "Borrar Galería" llama a la función de la página, igual
  // que hacía executeJavaScript('borrarDatos()') en Electron.
  listen('menu-borrar-galeria', () => {
    if (typeof window.borrarDatos === 'function') window.borrarDatos();
  });

  // Menú Ayuda → Acerca de: abre la vista con la versión de la app.
  listen('menu-acerca-de', () => {
    window.gapp.navegar('about');
  });

  // Sin menú contextual del navegador en ninguna parte: ni con click
  // derecho ni con la tecla de menú del teclado (ambos disparan el evento
  // contextmenu, que aquí se cancela en captura). Los menús contextuales
  // PROPIOS de la galería/álbumes siguen funcionando porque sus handlers
  // no se detienen, solo se cancela el menú nativo del WebView.
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  }, true);

  // Tampoco abrir DevTools con el teclado.
  document.addEventListener('keydown', (e) => {
    const k = (e.key || '').toLowerCase();
    if (e.key === 'F12' || (e.ctrlKey && e.shiftKey && (k === 'i' || k === 'j'))) {
      e.preventDefault();
    }
  }, true);
})();
