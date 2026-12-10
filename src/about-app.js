'use strict'

// Vista "Acerca de": muestra la versión real de la app según el bundle
// (tauri.conf.json). Si la API no responde, queda el valor estático 1.0.0
// del HTML como respaldo.
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const version = await window.__TAURI__.app.getVersion();
    if (version) {
      document.getElementById('version-app').textContent = 'Versión ' + version;
      document.getElementById('version-detalle').textContent = version;
    }
  } catch (e) {
    // Sin cambios: se mantiene la versión escrita en el HTML.
  }
});
