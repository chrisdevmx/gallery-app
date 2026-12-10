'use strict'

let albums = [];
let directorioBase = '';

// Cargar álbumes al iniciar la página
document.addEventListener('DOMContentLoaded', () => {
    // Verificar estado inicial de botones
    const albumsPath = localStorage.getItem('albums-galeria-path');
    actualizarVisibilidadBotones(!!albumsPath);

    // El input del modal: Enter crea, Escape cierra, y los clics dentro no
    // deben propagar al cerrador del fondo
    const inputNombre = document.getElementById('nombreAlbum');
    if (inputNombre) {
        inputNombre.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') crearAlbum();
            else if (e.key === 'Escape') cerrarModal();
        });
        const modalContent = document.querySelector('#modalCrearAlbum .modal-content');
        if (modalContent) {
            modalContent.addEventListener('click', (e) => e.stopPropagation());
        }
    }

    cargarAlbumes();
});

const content = document.getElementById('albums-container');
const estadoAlbumes = document.getElementById('estado-albumes');
const mensajeEstado = document.getElementById('mensaje-estado');
const btnSeleccionarCarpeta = document.getElementById('btn-seleccionar-carpeta');
const btnCrearAlbum = document.getElementById('btn-crear-album');

// ========================================
// FUNCIONES DE UI
// ========================================

// ========================================
// LISTENERS DE EVENTOS IPC (se registran una sola vez)
// ========================================

// Escuchamos cuando se selecciona una carpeta de álbumes
window.gapp.onCarpetaAlbumesSeleccionada(ruta => {
  if (ruta) {
    //console.log('🎯 Carpeta de álbumes seleccionada:', ruta);
    directorioBase = ruta;
    
    // Actualizar visibilidad de botones (mostrar botones)
    actualizarVisibilidadBotones(true);
    localStorage.setItem('albums-galeria-path', ruta);
    mostrarEstado('Carpeta de álbumes configurada correctamente', 'success');
    
    //console.log('📋 Iniciando carga de álbumes...');
    cargarAlbumes();
  } else {
    //console.log('❌ Selección de carpeta cancelada');
    mostrarEstado('No se seleccionó ninguna carpeta', 'info');
    // No cambiar visibilidad ya que no hay carpeta configurada
  }
});

// ========================================
// SISTEMA DE LECTURA DE ÁLBUMES
// ========================================

/**
 * Lee los álbumes desde el sistema de archivos
 * @param {string} carpetaAlbumes - Ruta de la carpeta de álbumes
 * @returns {Promise<Array>} - Promise que resuelve con array de álbumes
 */
function leerAlbumesDesdeArchivos(carpetaAlbumes) {
  if (window.gapp && window.gapp.leerAlbumesDesdeArchivos) {
    return window.gapp.leerAlbumesDesdeArchivos(carpetaAlbumes);
  } else {
    console.error('window.gapp.leerAlbumesDesdeArchivos no está disponible');
    return Promise.resolve([]);
  }
}

// ========================================
// FUNCIONES DE SELECCIÓN DE CARPETA
// ========================================

function seleccionarCarpetaAlbumes() {
  if (window.gapp && window.gapp.seleccionarCarpetaAlbumes) {
    //console.log('Abriendo diálogo para seleccionar carpeta de álbumes...');
    window.gapp.seleccionarCarpetaAlbumes((ruta) => {
      // El resultado se maneja en el listener onCarpetaAlbumesSeleccionada
    });
  } else {
    //console.error('window.gapp.seleccionarCarpetaAlbumes no está disponible');
    alert('Error: La función de selección de carpeta no está disponible');
  }
}

function mostrarEstado(mensaje, tipo = 'info') {
  estadoAlbumes.style.display = 'block';
  mensajeEstado.textContent = mensaje;
  
  // Cambiar color según tipo
  if (tipo === 'success') {
    estadoAlbumes.style.backgroundColor = '#d4edda';
    mensajeEstado.style.color = '#155724';
  } else if (tipo === 'error') {
    estadoAlbumes.style.backgroundColor = '#f8d7da';
    mensajeEstado.style.color = '#721c24';
  } else {
    estadoAlbumes.style.backgroundColor = '#f8f9fa';
    mensajeEstado.style.color = '#333';
  }
  
  // Ocultar después de 3 segundos
  setTimeout(() => {
    estadoAlbumes.style.display = 'none';
  }, 3000);
}

function cargarAlbumes() {
    //console.log('🔄 Iniciando cargarAlbumes()...');
    
    // Verificamos si existe el path de los álbumes en localStorage
    const albumsGuardados = localStorage.getItem('albums-galeria-path');
    //console.log('📁 albums-galeria-path en localStorage:', albumsGuardados);
    
    if (albumsGuardados) {
        directorioBase = albumsGuardados;
       // console.log('✅ Carpeta de álbumes encontrada en localStorage:', directorioBase);
        
        // Actualizar visibilidad: hay carpeta configurada
        actualizarVisibilidadBotones(true);
        
        // Leer álbumes desde el sistema de archivos (una sola vez)
        //console.log('📂 Leyendo álbumes desde sistema de archivos...');
        
        leerAlbumesDesdeArchivos(directorioBase).then(albumsDesdeArchivos => {
            //console.log('📋 Álbumes recibidos desde archivos:', albumsDesdeArchivos.length);
            
            if (albumsDesdeArchivos.length > 0) {
                albums = albumsDesdeArchivos;
               // console.log(`🎉 Se encontraron ${albums.length} álbumes en el sistema de archivos`);
                //console.log('📋 Detalle de álbumes:', albums);

                // El escaneo reconstruye los objetos desde disco y perdería
                // la carpeta original registrada al mover cada imagen.
                // Re-adjuntar carpetaOriginal desde lo guardado + mapa respaldo.
                try {
                    const previos = JSON.parse(localStorage.getItem('albums-galeria') || '[]');
                    const mapaOrigenes = JSON.parse(localStorage.getItem('origenes-album') || '{}');
                    // El mapa puede tener formato string legacy u objeto { carpeta, indice }
                    const normOrigen = (v) => {
                        if (!v) return null;
                        if (typeof v === 'string') return { carpeta: v, indice: null };
                        if (typeof v === 'object') {
                            return {
                                carpeta: v.carpeta || null,
                                indice: (typeof v.indice === 'number') ? v.indice : null
                            };
                        }
                        return null;
                    };
                    const origenPorNombre = {};
                    previos.forEach(a => {
                        (a.imagenes || []).forEach(img => {
                            let v = null;
                            if (img.carpetaOriginal || ((img.carpeta && img.carpeta !== a.ruta))) {
                                v = {
                                    carpeta: img.carpetaOriginal || img.carpeta,
                                    indice: (typeof img.indiceGaleria === 'number') ? img.indiceGaleria : null
                                };
                            } else {
                                v = normOrigen(mapaOrigenes[img.ruta]);
                            }
                            if (v && v.carpeta) {
                                if (!origenPorNombre[`${a.id}|${img.nombre}`]) {
                                    origenPorNombre[`${a.id}|${img.nombre}`] = v;
                                }
                                if (!origenPorNombre[`${a.nombre}|${img.nombre}`]) {
                                    origenPorNombre[`${a.nombre}|${img.nombre}`] = v;
                                }
                            }
                        });
                    });
                    albums.forEach(a => {
                        (a.imagenes || []).forEach(img => {
                            const v = origenPorNombre[`${a.id}|${img.nombre}`]
                                || origenPorNombre[`${a.nombre}|${img.nombre}`]
                                || normOrigen(mapaOrigenes[img.ruta]);
                            if (v && v.carpeta) {
                                img.carpetaOriginal = v.carpeta;
                                if (v.indice !== null && typeof img.indiceGaleria !== 'number') {
                                    img.indiceGaleria = v.indice;
                                }
                            } else if (!img.carpetaOriginal) {
                                img.carpetaOriginal = null;
                            }
                        });
                    });
                } catch (e) {}

                // Guardar en localStorage para persistencia
                try {
                    localStorage.setItem('albums-galeria', JSON.stringify(albums));
                } catch (e) {}
               // console.log('💾 Álbumes guardados en localStorage');
            } else {
                albums = [];
                //console.log('⚠️ No se encontraron álbumes en la carpeta');
                //console.log('🔍 Revisa que la carpeta contenga subcarpetas (cada subcarpeta es un álbum)');
                
                // Limpiar localStorage si no hay álbumes
                localStorage.setItem('albums-galeria', JSON.stringify([]));
            }
            
            //console.log('🖼️ Llamando a mostrarAlbumes()...');
            mostrarAlbumes();
        }).catch(error => {
            console.error('❌ Error al leer álbumes:', error);
            albums = [];
            mostrarAlbumes();
        });
        
    } else {
        // No hay carpeta configurada
        //console.log('❌ No hay carpeta de álbumes configurada');
        
        // Actualizar visibilidad: no hay carpeta configurada
        actualizarVisibilidadBotones(false);
        
        mostrarEstado('Por favor, selecciona una carpeta para tus álbumes usando el botón "📁 Seleccionar Carpeta"', 'info');
        
        // Limpiar contenedor de álbumes
        content.innerHTML = `
            <div style="text-align: center; padding: 40px; color: #666;">
                <div style="font-size: 48px; margin-bottom: 20px;">📁</div>
                <h3>No hay carpeta de álbumes configurada</h3>
                <p>Usa el botón "📁 Seleccionar Carpeta" para elegir dónde guardar tus álbumes</p>
            </div>
        `;
    }
}

function mostrarAlbumes() {
    const container = document.getElementById('albums-container');
    container.innerHTML = '';

    //console.log('Mostrando álbumes. Total álbumes:', albums.length);

    if (albums.length === 0) {
        container.innerHTML = '<p>No tienes álbumes creados. Crea tu primer álbum para organizar tus imágenes.</p>';
        return;
    }

    albums.forEach(album => {
        const albumCard = document.createElement('div');
        albumCard.className = 'album-card';
        albumCard.onclick = () => verAlbum(album.id);

        // Botón ✕ para borrar el álbum (sin abrirlo)
        const btnBorrar = document.createElement('button');
        btnBorrar.className = 'album-delete';
        btnBorrar.textContent = '✕';
        btnBorrar.title = `Borrar álbum "${album.nombre}"`;
        btnBorrar.onclick = (e) => {
            e.stopPropagation();
            borrarAlbum(album);
        };
        albumCard.appendChild(btnBorrar);

        const icon = document.createElement('div');
        icon.className = 'album-icon';
        icon.textContent = '📁';
        albumCard.appendChild(icon);

        const name = document.createElement('div');
        name.className = 'album-name';
        name.textContent = album.nombre;
        albumCard.appendChild(name);

        const count = document.createElement('div');
        count.className = 'album-count';
        count.textContent = '…';
        albumCard.appendChild(count);

        container.appendChild(albumCard);

        // Conteo real desde disco (asíncrono, no bloquea el orden)
        if (window.gapp && window.gapp.leerCarpetaAlbum) {
            window.gapp.leerCarpetaAlbum(album.ruta).then(imagenes => {
                if (!albumCard.isConnected) return;
                const c = imagenes ? imagenes.length : 0;
                count.textContent = `${c} imágenes`;
            }).catch(() => {
                if (albumCard.isConnected) count.textContent = '0 imágenes';
            });
        } else {
            count.textContent = `${(album.imagenes || []).length} imágenes`;
        }
    });
}

// Borra UN álbum: confirmación y carpeta a la papelera (recuperable).
// Las imágenes de la galería principal no se tocan.
async function borrarAlbum(album) {
    if (!album) return;

    const cuantas = (album.imagenes && album.imagenes.length) || 0;
    const extra = cuantas > 0 ? `\n\nContiene ${cuantas} imagen(es) registrada(s): también irán a la papelera dentro de la carpeta.` : '';
    if (!confirm(`¿Eliminar el álbum "${album.nombre}"?${extra}\n\nLa carpeta se moverá a la papelera y podrás recuperarla desde allí.`)) {
        return;
    }

    try {
        if (!window.gapp || !window.gapp.borrarAlbum) {
            alert('La función de borrado no está disponible en esta versión.');
            return;
        }
        const res = await window.gapp.borrarAlbum(album.ruta);
        if (!res || !res.success) {
            alert('No se pudo borrar el álbum: ' + ((res && res.message) || 'Error desconocido'));
            return;
        }
    } catch (error) {
        alert('No se pudo borrar el álbum: ' + (error && error.message ? error.message : error));
        return;
    }

    // Quitar de la memoria y de localStorage
    albums = albums.filter(a => String(a.id) !== String(album.id));
    try {
        localStorage.setItem('albums-galeria', JSON.stringify(albums));
    } catch {}

    // Limpiar orígenes registrados de sus imágenes (rutas dentro del álbum
    // o registradas de ese álbum) para no dejar basura en el mapa
    try {
        const mapa = JSON.parse(localStorage.getItem('origenes-album') || '{}');
        const baseAlbum = String(album.ruta || '').toLowerCase();
        let cambio = false;
        Object.keys(mapa).forEach(k => {
            const kl = String(k).toLowerCase();
            const eraDeEste = (baseAlbum && (kl === baseAlbum || kl.startsWith(baseAlbum + '/') || kl.startsWith(baseAlbum + '\\')))
                || (album.imagenes || []).some(img => img.ruta === k);
            if (eraDeEste) {
                delete mapa[k];
                cambio = true;
            }
        });
        if (cambio) localStorage.setItem('origenes-album', JSON.stringify(mapa));
    } catch {}

    // Si era el álbum abierto en la vista detalle, olvidar la selección
    try {
        if (localStorage.getItem('album-actual') === String(album.id)) {
            localStorage.removeItem('album-actual');
        }
    } catch {}

    mostrarAlbumes();
    alert(`Álbum "${album.nombre}" movido a la papelera.`);
}

function mostrarModalCrearAlbum() {
    const modal = document.getElementById('modalCrearAlbum');
    const input = document.getElementById('nombreAlbum');
    if (!modal || !input) return;
    modal.style.display = 'block';
    input.value = '';
    // Enfocar tras el pintado (si se enfoca en el mismo tick puede perderse
    // el foco) y seleccionar el texto para escribir/seleccionar de inmediato
    requestAnimationFrame(() => {
        input.focus();
        input.select();
    });
}

function cerrarModal() {
    document.getElementById('modalCrearAlbum').style.display = 'none';
    document.getElementById('nombreAlbum').value = '';
}

function crearAlbum() {
    const nombre = document.getElementById('nombreAlbum').value.trim();
    
    if (!nombre) {
        alert('Por favor, ingresa un nombre para el álbum');
        return;
    }

    // Verificamos si ya existe un álbum con ese nombre
    if (albums.find(a => a.nombre.toLowerCase() === nombre.toLowerCase())) {
        alert('Ya existe un álbum con ese nombre');
        return;
    }

    // Usamos la carpeta de álbumes seleccionada (dinámica)
    if (!directorioBase) {
        alert('No hay una carpeta de álbumes configurada');
        return;
    }

    const nuevoAlbum = {
        id: `${nombre}-${Date.now().toString()}`,
        nombre: nombre,
        // '/' funciona en Windows y Linux (evita '\\' hardcodeado)
        ruta: directorioBase.endsWith('/') || directorioBase.endsWith('\\')
            ? directorioBase + nombre
            : directorioBase + '/' + nombre,
        imagenes: [],
        fechaCreacion: new Date().toISOString()
    };

    // Pedimos a Electron que cree la carpeta
    window.gapp.crearCarpetaAlbum(nuevoAlbum.ruta).then(success => {
        if (success) {
            albums.push(nuevoAlbum);
            // OJO: antes se sobrescribía 'albums-galeria-path' (la carpeta base)
            // con el array de álbumes, rompiendo la configuración guardada.
            localStorage.setItem('albums-galeria', JSON.stringify(albums));
            mostrarAlbumes();
            cerrarModal();
            alert(`Álbum "${nombre}" creado exitosamente`);
        } else {
            alert('Error al crear la carpeta del álbum');
        }
    }).catch(() => {
        alert('Error al crear la carpeta del álbum');
    });
}

function verAlbum(albumId) {
    // Guardamos el ID del álbum seleccionado para usarlo en la vista de álbum
    localStorage.setItem('album-actual', albumId);
    window.gapp.navegar('album-view');
}

// Cerrar modal al hacer clic fuera de él
window.onclick = function(event) {
    const modal = document.getElementById('modalCrearAlbum');
    if (event.target === modal) {
        cerrarModal();
    }
}

// Función para borrar todos los álbumes
function borrarAlbumes() {
  //console.log('🗑️ Borrando todos los álbumes...');
  
  // Confirmar con el usuario
  if (!confirm('¿Estás seguro de que quieres borrar todos los álbumes? Esto eliminará:\n\n• Todos los álbumes creados\n• Todas las imágenes organizadas en álbumes\n• La configuración de la carpeta de álbumes\n\nLas imágenes de la galería principal no se verán afectadas.\n\nEsta acción no se puede deshacer.')) {
    return;
  }
  
  // Borrar todos los datos de álbumes
  localStorage.removeItem('albums-galeria');
  localStorage.removeItem('album-actual');
  localStorage.removeItem('albums-galeria-path'); // ← También borrar el path
  
  // Resetear variables de álbumes
  albums = [];
  directorioBase = ''; // ← Resetear directorio base
  
  // Mostrar mensaje de que no hay álbumes
  const container = document.getElementById('albums-container');
  container.innerHTML = `
    <div class="no-albums">
      <h3>No hay álbumes creados</h3>
      <p>Selecciona una carpeta de álbumes y crea tu primer álbum para comenzar a organizar tus imágenes.</p>
    </div>
  `;
  
  // Ocultar botón de crear álbum y borrar álbumes, mostrar seleccionar carpeta
  actualizarVisibilidadBotones(false); // ← false para mostrar seleccionar carpeta
  
  // Forzar actualización de la interfaz
  setTimeout(() => {
    // Volver a verificar y actualizar visibilidad por si acaso
    const albumsPath = localStorage.getItem('albums-galeria-path');
    //console.log('🔍 Verificación después de borrar - albums-galeria-path:', albumsPath);
    actualizarVisibilidadBotones(!!albumsPath);
    
    // Mostrar estado informativo
    mostrarEstado('Todos los álbumes han sido borrados. Por favor, selecciona una carpeta para comenzar de nuevo.', 'info');
  }, 100);
  
  //console.log('✅ Todos los álbumes y configuración han sido borrados');
  alert('Todos los álbumes han sido borrados exitosamente.\n\nLa configuración de la carpeta también se ha eliminado. Podrás seleccionar una nueva carpeta cuando quieras.\n\nLas imágenes de la galería principal permanecen intactas.');
}

// Función para actualizar la visibilidad de los botones según el estado
function actualizarVisibilidadBotones(hayCarpeta) {
  //console.log('🔄 Actualizando visibilidad de botones - hayCarpeta:', hayCarpeta);
  
  const btnSeleccionarCarpeta = document.getElementById('btn-seleccionar-carpeta');
  const btnCrearAlbum = document.getElementById('btn-crear-album');
  const btnBorrarAlbumes = document.getElementById('btn-borrar-albumes');
  
  //console.log('📋 Elementos encontrados:');
  //console.log('  - btn-seleccionar-carpeta:', btnSeleccionarCarpeta ? '✅' : '❌');
  //console.log('  - btn-crear-album:', btnCrearAlbum ? '✅' : '❌');
  //console.log('  - btn-borrar-albumes:', btnBorrarAlbumes ? '✅' : '❌');
  
  // Actualizar botón seleccionar carpeta
  if (btnSeleccionarCarpeta) {
    const displaySeleccionar = hayCarpeta ? 'none' : 'block';
    btnSeleccionarCarpeta.style.display = displaySeleccionar;
    //console.log('📋 Seleccionar Carpeta ->', displaySeleccionar === 'block' ? 'Visible' : 'Oculto');
  } else {
    //console.log('❌ No se encontró btn-seleccionar-carpeta');
  }
  
  // Actualizar botón crear álbum
  if (btnCrearAlbum) {
    const displayCrear = hayCarpeta ? 'block' : 'none';
    btnCrearAlbum.style.display = displayCrear;
    //console.log('� Crear Álbum ->', displayCrear === 'block' ? 'Visible' : 'Oculto');
  } else {
    //console.log('❌ No se encontró btn-crear-album');
  }
  
  // Actualizar botón borrar álbumes
  if (btnBorrarAlbumes) {
    const displayBorrar = hayCarpeta ? 'block' : 'none';
    btnBorrarAlbumes.style.display = displayBorrar;
    //console.log('📋 Borrar Álbumes ->', displayBorrar === 'block' ? 'Visible' : 'Oculto');
  } else {
    //console.log('❌ No se encontró btn-borrar-albumes');
  }
  
  //console.log('✅ Visibilidad de botones actualizada completamente');
}

// Exponer la función globalmente para que el menú pueda acceder a ella
window.borrarAlbumes = borrarAlbumes;