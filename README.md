# Gallery App (Tauri + Rust)

Porte del proyecto Electron `F:\programselectrons\gallery` a Tauri 2.

## Ejecutar

```bash
npm install
npm run tauri dev      # desarrollo
npm run tauri build    # instalador/ejecutable
```

## Estructura

- `src/` — interfaz (HTML/CSS/JS) migrada desde `plantillas/`, `js/` y `css/` del proyecto Electron.
- `src/tauri-bridge.js` — reemplaza `preload.js`: expone `window.gapp` usando `invoke` y eventos de Tauri.
- `src-tauri/src/lib.rs` — reemplaza `main.js`: comandos, escaneo de imágenes, watcher, menú nativo, álbumes y thumbnails.

## Funcionalidad portada

- Selección de carpeta desde el menú nativo **Archivo → Seleccionar Carpeta**.
- Escaneo recursivo en lotes con barra de progreso y watcher en tiempo real (notify).
- Galería con scroll infinito, orden por peso y miniaturas generadas en Rust.
- Mis Álbumes: elegir carpeta base, crear/borrar álbumes (a papelera), mover imágenes entre galería y álbumes, devolverlas a su subcarpeta original.
- Abrir imágenes y enlaces con la aplicación predeterminada del sistema.

> Nota: `assetProtocol.scope` permite servir desde cualquier ruta (`**/*`) porque el usuario elige carpetas arbitrarias. Ajústalo si necesitas restringir el acceso.
