'use strict'

let albumActual = null;

document.addEventListener('DOMContentLoaded', () => {
    cargarAlbumActual();
    // Prevenir menú contextual por defecto (respaldo global; cada imagen
    // registra su propio handler con su objeto imagen para usar la ruta real)
    document.addEventListener('contextmenu', (e) => {
        if (e.target.tagName === 'IMG' && !e.target.dataset.ruta) {
            e.preventDefault();
            mostrarMenuContextual(e, e.target, null);
        }
    });
    
    // Cerrar menú contextual al hacer click fuera
    document.addEventListener('click', () => {
        const menu = document.getElementById('contextMenu');
        if (menu) menu.remove();
    });
});

function obtenerRutaReal(imgElement, imagen) {
    // La ruta real del sistema siempre está en data-ruta o en el objeto imagen.
    // imgElement.src devuelve una URL file:// que NO sirve para fs ni para comparar.
    if (imagen && imagen.ruta) return imagen.ruta;
    if (imgElement && imgElement.dataset && imgElement.dataset.ruta) return imgElement.dataset.ruta;
    if (imgElement && imgElement.getAttribute) {
        const dr = imgElement.getAttribute('data-ruta');
        if (dr) return dr;
    }
    return imgElement ? imgElement.src : '';
}

// El mapa puede tener formato string legacy ("carpeta") u objeto
// { carpeta, indice }. Normalizar a objeto.
function normalizarOrigenGuardado(v) {
    if (!v) return null;
    if (typeof v === 'string') return { carpeta: v, indice: null };
    if (typeof v === 'object') {
        return {
            carpeta: v.carpeta || null,
            indice: (typeof v.indice === 'number') ? v.indice : null
        };
    }
    return null;
}

// Mapa persistente de orígenes { rutaEnAlbum: carpetaOriginal }.
// Respaldo por si un re-escaneo reconstruyó los objetos desde disco.
function leerMapaOrigenes() {
    try {
        return JSON.parse(localStorage.getItem('origenes-album') || '{}');
    } catch {
        return {};
    }
}

function olvidarOrigen(rutaEnAlbum) {
    try {
        const mapa = leerMapaOrigenes();
        if (mapa && mapa[rutaEnAlbum]) {
            delete mapa[rutaEnAlbum];
            localStorage.setItem('origenes-album', JSON.stringify(mapa));
        }
    } catch {}
}

// Elimina entradas del mapa que ya no están en ningún álbum.
function podarMapaOrigenes() {
    try {
        const albums = JSON.parse(localStorage.getItem('albums-galeria') || '[]');
        const rutasVivas = new Set();
        albums.forEach(a => (a.imagenes || []).forEach(img => { if (img.ruta) rutasVivas.add(img.ruta); }));
        const mapa = leerMapaOrigenes();
        let cambio = false;
        Object.keys(mapa).forEach(k => {
            if (!rutasVivas.has(k)) { delete mapa[k]; cambio = true; }
        });
        if (cambio) localStorage.setItem('origenes-album', JSON.stringify(mapa));
    } catch {}
}

// Devuelve { dir, conocida, indice }: la subcarpeta de origen y la posición
// que ocupaba en la galería, si hay registro. Si la imagen se movió al
// álbum antes de registrar orígenes, dir es null (irá a la raíz).
function resolverCarpetaOrigen(imagenObj) {
    const albumRuta = albumActual && albumActual.ruta;
    if (imagenObj) {
        // Completar desde el mapa respaldo lo que el objeto no traiga
        if (imagenObj.ruta && (typeof imagenObj.indiceGaleria !== 'number' || !imagenObj.carpetaOriginal)) {
            const n = normalizarOrigenGuardado(leerMapaOrigenes()[imagenObj.ruta]);
            if (n) {
                if (!imagenObj.carpetaOriginal && n.carpeta) imagenObj.carpetaOriginal = n.carpeta;
                if (typeof imagenObj.indiceGaleria !== 'number' && n.indice !== null) imagenObj.indiceGaleria = n.indice;
            }
        }
        if (imagenObj.carpetaOriginal && imagenObj.carpetaOriginal !== albumRuta) {
            return {
                dir: imagenObj.carpetaOriginal,
                conocida: true,
                indice: (typeof imagenObj.indiceGaleria === 'number' ? imagenObj.indiceGaleria : null)
            };
        }
        // Entradas antiguas: 'carpeta' conservaba la ubicación de origen
        if (imagenObj.carpeta && imagenObj.carpeta !== albumRuta) {
            return {
                dir: imagenObj.carpeta,
                conocida: true,
                indice: (typeof imagenObj.indiceGaleria === 'number' ? imagenObj.indiceGaleria : null)
            };
        }
    }
    return { dir: null, conocida: false, indice: null };
}

function mostrarMenuContextual(event, imgElement, imagen) {
    // Eliminar menú existente si hay
    const menuExistente = document.getElementById('contextMenu');
    if (menuExistente) menuExistente.remove();
    
    // Crear menú contextual
    const menu = document.createElement('div');
    menu.id = 'contextMenu';
    menu.style.cssText = `
        position: fixed;
        top: ${event.clientY}px;
        left: ${event.clientX}px;
        background-color: white;
        border: 1px solid #ccc;
        border-radius: 4px;
        box-shadow: 0 2px 10px rgba(0,0,0,0.2);
        z-index: 1000;
        min-width: 150px;
    `;
    
    // Opción Editar
    const editar = document.createElement('div');
    editar.textContent = 'Editar';
    editar.style.cssText = `
        padding: 8px 12px;
        cursor: pointer;
        border-bottom: 1px solid #eee;
    `;
    editar.onmouseover = () => editar.style.backgroundColor = '#f5f5f5';
    editar.onmouseout = () => editar.style.backgroundColor = 'transparent';
    editar.onclick = () => {
        editarImagen(imgElement, imagen);
        menu.remove();
    };
    
    // Opción Eliminar de este álbum
    const eliminar = document.createElement('div');
    eliminar.textContent = 'Eliminar de este álbum';
    eliminar.style.cssText = `
        padding: 8px 12px;
        cursor: pointer;
        color: #dc3545;
    `;
    eliminar.onmouseover = () => eliminar.style.backgroundColor = '#f8f9fa';
    eliminar.onmouseout = () => eliminar.style.backgroundColor = 'transparent';
    eliminar.onclick = () => {
        eliminarImagenAlbum(imgElement, imagen);
        menu.remove();
    };
    
    menu.appendChild(editar);
    menu.appendChild(eliminar);
    document.body.appendChild(menu);
}

function editarImagen(imgElement, imagen) {
    // Abrir imagen en editor predeterminado del sistema (ruta del sistema, no file:// URL)
    const rutaImagen = obtenerRutaReal(imgElement, imagen);
    if (window.gapp && window.gapp.abrirImagen) {
        window.gapp.abrirImagen(rutaImagen);
    } else {
        window.open(imgElement.src, '_blank');
    }
}

async function eliminarImagenAlbum(imgElement, imagen) {
    const rutaOrigen = obtenerRutaReal(imgElement, imagen);
    const nombreImagen = (imagen && imagen.nombre) || imgElement.alt || 'imagen';

    if (!rutaOrigen) {
        alert('No se pudo determinar la ruta de la imagen');
        return;
    }

    // Encontrar la imagen en el álbum por ruta real (o por nombre como respaldo)
    let imagenIndex = -1;
    if (albumActual && Array.isArray(albumActual.imagenes)) {
        imagenIndex = albumActual.imagenes.findIndex(img => img.ruta === rutaOrigen);
        if (imagenIndex === -1) {
            imagenIndex = albumActual.imagenes.findIndex(img => img.nombre === nombreImagen);
        }
    }
    if (imagenIndex === -1) {
        alert(`No se encontró "${nombreImagen}" en este álbum. Recarga la vista e inténtalo de nuevo.`);
        return;
    }

    const imagenAEliminar = albumActual.imagenes[imagenIndex];

    // Carpeta raíz de la galería (respaldo si no se conoce el origen)
    const carpetaRaiz = localStorage.getItem('carpeta-seleccionada');
    if (!carpetaRaiz) {
        alert('No se puede determinar la carpeta raíz. Selecciona una carpeta en la galería principal primero.');
        return;
    }

    // Destino = la subcarpeta de donde salió originalmente (ej. ...\100PINT),
    // NO la raíz de la galería. Se muestra en la confirmación para verificar.
    const { dir: carpetaOrigen, conocida: origenConocido, indice: indiceOrigen } = resolverCarpetaOrigen(imagenAEliminar);
    let destinoDir = (origenConocido && carpetaOrigen) ? carpetaOrigen : carpetaRaiz;

    const lineaPosicion = (origenConocido && typeof indiceOrigen === 'number')
        ? `\nVolverá a la posición ${indiceOrigen + 1} de la galería principal.`
        : '';
    const notaDestino = origenConocido
        ? `La imagen será devuelta a:\n${destinoDir}${lineaPosicion}`
        : `No hay registro de la ubicación original de esta imagen (se movió al álbum antes de que se guardara ese dato).\nSe devolverá a la raíz de la galería:\n${destinoDir}`;
    if (!confirm(`¿Estás seguro de eliminar "${nombreImagen}" de este álbum?\n\n${notaDestino}`)) {
        return;
    }

    // Deshabilitar visualmente mientras se mueve
    const contenedor = imgElement.closest ? imgElement.closest('.image-container') : null;
    if (contenedor) contenedor.style.opacity = '0.4';

    try {
        // Se pasa el DIRECTORIO destino; main.js resuelve el nombre final y devuelve nuevaRuta.
        // También acepta file:// URLs gracias a normalizarRutaFS.
        let result = await window.gapp.moverImagenRaiz(imagenAEliminar.ruta || rutaOrigen, destinoDir);

        // Si la subcarpeta origen ya no existe (fue borrada), reintentar en la raíz
        if (result && !result.success && destinoDir !== carpetaRaiz && /ya no existe/i.test(result.message || '')) {
            destinoDir = carpetaRaiz;
            result = await window.gapp.moverImagenRaiz(imagenAEliminar.ruta || rutaOrigen, destinoDir);
        }

        if (result && result.success) {
            // 1) Quitar de la memoria del álbum
            albumActual.imagenes.splice(imagenIndex, 1);

            // 1b) Olvidar el origen registrado (ya volvió a su sitio)
            olvidarOrigen(imagenAEliminar.ruta || rutaOrigen);

            // 1c) Dejar registro para que la galería principal la inserte
            // en su posición original (no al final). La galería lo consume
            // cuando el watcher le avisa del archivo devuelto.
            try {
                const rutaFinal = (result && result.nuevaRuta)
                    ? result.nuevaRuta
                    : (destinoDir + '/' + imagenAEliminar.nombre);
                const guardado = JSON.parse(localStorage.getItem('restaurar-posicion') || '[]');
                const lista = Array.isArray(guardado) ? guardado : [];
                const indiceFinal = (typeof imagenAEliminar.indiceGaleria === 'number')
                    ? imagenAEliminar.indiceGaleria
                    : ((typeof indiceOrigen === 'number') ? indiceOrigen : null);
                lista.push({ ruta: rutaFinal, indice: indiceFinal, ts: Date.now() });
                localStorage.setItem('restaurar-posicion', JSON.stringify(lista));
            } catch {}

            // 2) Persistir álbum actualizado
            try {
                const albums = JSON.parse(localStorage.getItem('albums-galeria') || '[]');
                const albumIndex = albums.findIndex(a => String(a.id) === String(albumActual.id));
                if (albumIndex !== -1) {
                    albums[albumIndex] = albumActual;
                    localStorage.setItem('albums-galeria', JSON.stringify(albums));
                }
            } catch (e) {}

            // 3) Actualizar la UI EN TIEMPO REAL: eliminar el nodo sin recargar todo.
            // La galería principal se enterará sola vía el watcher (detecta el archivo
            // de vuelta en la carpeta raíz) cuando el usuario vuelva a ella.
            if (contenedor && contenedor.remove) {
                contenedor.remove();
            }
            actualizarInfoAlbum();

            if (!albumActual.imagenes || albumActual.imagenes.length === 0) {
                mostrarImagenesAlbum([]);
            }
        } else {
            if (contenedor) contenedor.style.opacity = '';
            alert(`Error al mover imagen: ${(result && result.message) || 'Error desconocido'}`);
        }
    } catch (error) {
        if (contenedor) contenedor.style.opacity = '';
        alert('Error al mover imagen: ' + (error && error.message ? error.message : error));
    }
}

function actualizarInfoAlbum() {
    if (!albumActual) return;
    const info = document.getElementById('album-info');
    if (!info) return;
    const total = albumActual.imagenes ? albumActual.imagenes.length : 0;
    info.innerHTML = info.innerHTML.replace(/<strong>Imágenes:<\/strong> \d+/, `<strong>Imágenes:</strong> ${total}`);
    // Si el reemplazo no aplicó (formato distinto), reconstruir la línea
    if (!info.innerHTML.includes(`<strong>Imágenes:</strong> ${total}`)) {
        cargarAlbumActual();
    }
}

function cargarAlbumActual() {
    const albums = JSON.parse(localStorage.getItem('albums-galeria') || '[]');
    
    // Si no hay álbumes, mostrar error
    if (!albums || albums.length === 0) {
        //console.log('❌ No hay álbumes en albums-galeria');
        document.getElementById('album-title').textContent = 'Álbum no encontrado';
        return;
    }
    
    // Respetar el álbum que el usuario abrió desde Mis Álbumes (verAlbum guarda 'album-actual').
    // Antes siempre se mostraba el álbum 'ban' o el primero, ignorando la selección.
    const albumIdSeleccionado = localStorage.getItem('album-actual');
    if (albumIdSeleccionado) {
        albumActual = albums.find(a => String(a.id) === String(albumIdSeleccionado)) || null;
    }
    if (!albumActual) {
        albumActual = albums.find(a => a.nombre === 'ban') || albums[0];
    }
    
    if (!albumActual) {
        //console.log('❌ No se encontró ningún álbum');
        document.getElementById('album-title').textContent = 'Álbum no encontrado';
        return;
    }

    // Mostrar información del álbum
    document.getElementById('album-title').textContent = albumActual.nombre;
    
    // Manejar fecha de creación (formato ISO 8601)
    let fechaFormateada = 'Fecha no disponible';
    try {
        if (albumActual.fechaCreacion && albumActual.fechaCreacion !== 'Invalid Date') {
            // Parsear manualmente el formato ISO 8601
            const fecha = new Date(albumActual.fechaCreacion);
            
            // Verificar si la fecha es válida
            if (!isNaN(fecha.getTime())) {
                fechaFormateada = fecha.toLocaleDateString();
            } else {
                // Intentar parsear sin milisegundos
                const fechaSinMs = new Date(albumActual.fechaCreacion.split('.')[0] + 'Z');
                if (!isNaN(fechaSinMs.getTime())) {
                    fechaFormateada = fechaSinMs.toLocaleDateString();
                }
            }
        }
    } catch (error) {
        console.warn('Error al formatear fecha:', error);
        fechaFormateada = 'Fecha no disponible';
    }
    
    document.getElementById('album-info').innerHTML = `
        <strong>Nombre:</strong> ${albumActual.nombre}<br>
        <strong>Ruta:</strong> ${albumActual.ruta}<br>
        <strong>Creado:</strong> ${fechaFormateada}<br>
        <strong>Imágenes:</strong> ${albumActual.imagenes ? albumActual.imagenes.length : 0}
    `;

    // Mostrar las imágenes del álbum; luego refrescar desde disco para que
    // la vista refleje el contenido real de la carpeta del álbum.
    podarMapaOrigenes();
    mostrarImagenesAlbum(albumActual.imagenes || []);
    refrescarImagenesDesdeDisco();
}

// Relee la carpeta del álbum desde el sistema de archivos y sincroniza
// la vista + localStorage (corrige rutas obsoletas guardadas antes del fix).
async function refrescarImagenesDesdeDisco() {
    if (!albumActual || !albumActual.ruta) return;
    try {
        const leer = (window.gapp && (window.gapp.leerImagenesDeAlbum || window.gapp.leerCarpetaAlbum));
        if (!leer) return;
        const imagenesFrescas = await leer(albumActual.ruta);
        if (!Array.isArray(imagenesFrescas)) return;
        // Solo actualizar si cambió algo (evitar parpadeos)
        const antes = (albumActual.imagenes || []).map(i => i.ruta).sort().join('|');
        const ahora = imagenesFrescas.map(i => i.ruta).sort().join('|');
        if (antes !== ahora) {
            // Conservar la carpeta original registrada (el escaneo solo trae
            // la ubicación actual dentro del álbum). Incluye respaldo para
            // entradas antiguas: su 'carpeta' era la ubicación de origen.
            const prevPorNombre = new Map((albumActual.imagenes || []).map(i => [i.nombre, i]));
            const mapaOrigenes = leerMapaOrigenes();
            imagenesFrescas.forEach(f => {
                const prev = prevPorNombre.get(f.nombre);
                if (prev) {
                    if (prev.carpetaOriginal) {
                        f.carpetaOriginal = prev.carpetaOriginal;
                    } else if (prev.carpeta && prev.carpeta !== albumActual.ruta) {
                        f.carpetaOriginal = prev.carpeta;
                    }
                    if (typeof prev.indiceGaleria === 'number') {
                        f.indiceGaleria = prev.indiceGaleria;
                    }
                }
                if ((!f.carpetaOriginal || typeof f.indiceGaleria !== 'number') && mapaOrigenes[f.ruta]) {
                    const n = normalizarOrigenGuardado(mapaOrigenes[f.ruta]);
                    if (n) {
                        if (!f.carpetaOriginal && n.carpeta) f.carpetaOriginal = n.carpeta;
                        if (typeof f.indiceGaleria !== 'number' && n.indice !== null) f.indiceGaleria = n.indice;
                    }
                }
            });
            albumActual.imagenes = imagenesFrescas;
            try {
                const albums = JSON.parse(localStorage.getItem('albums-galeria') || '[]');
                const idx = albums.findIndex(a => String(a.id) === String(albumActual.id));
                if (idx !== -1) {
                    albums[idx] = albumActual;
                    localStorage.setItem('albums-galeria', JSON.stringify(albums));
                }
            } catch (e) {}
            mostrarImagenesAlbum(albumActual.imagenes || []);
            actualizarInfoAlbum();
        }
    } catch (e) {
        console.warn('No se pudo refrescar el álbum desde disco:', e);
    }
}

function mostrarImagenesAlbum(imagenes = []) {
    const container = document.getElementById('images-container');
    container.innerHTML = '';

    if (!imagenes || imagenes.length === 0) {
        container.innerHTML = `
            <div class="no-images">
                <h3>Este álbum no tiene imágenes</h3>
                <p>Agrega imágenes desde la galería principal arrastrándolas a este álbum.</p>
                <button class="btn" onclick="window.gapp.navegar('gallery')">Ir a la Galería</button>
            </div>
        `;
        return;
    }

    //console.log(`🖼️ Mostrando ${imagenes.length} imágenes del álbum: ${albumActual.nombre}`);

    imagenes.forEach((imagen, index) => {
        const imageContainer = document.createElement('div');
        imageContainer.className = 'image-container';

        const img = document.createElement('img');
        img.src = window.__assetUrl(imagen.ruta);
        img.alt = imagen.nombre;
        img.title = imagen.nombre;
        // Guardar la ruta REAL del sistema: img.src se convierte a file:// URL
        // y no sirve para comparar ni para operaciones de archivos.
        img.setAttribute('data-ruta', imagen.ruta);

        // Menú contextual propio con el objeto imagen (usa la ruta real)
        img.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            mostrarMenuContextual(e, img, imagen);
        });

        img.onerror = () => {
            img.src = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8cmVjdCB3aWR0aD0iMTAwJSIgaGVpZ2h0PSIxMDAlIiBmaWxsPSIjZGRkIi8+CiAgPHRleHQgeD0iNTAlIiB5PSI1MCUiIGZvbnQtZmFtaWx5PSJBcmlhbCIgZm9udC1zaXplPSIxNCIgZmlsbD0iIzk5OSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZHk9Ii4zZW0iPkltYWdlbiBubyBlbmNvbnRyYWRhPC90ZXh0Pgo8L3N2Zz4=';
        };
        
        imageContainer.appendChild(img);
        container.appendChild(imageContainer);
    });
}
