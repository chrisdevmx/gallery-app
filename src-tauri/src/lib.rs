// Backend de la galería: equivalente a main.js + preload.js del proyecto Electron.
// Todos los métodos expuestos a la UI se implementan como comandos de Tauri y
// los eventos hacia el renderer se envían con AppHandle::emit.

use base64::Engine as _;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, State, Wry};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const EXTENSIONES_IMAGENES: [&str; 7] = [".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".svg"];
const CHUNK_SIZE: usize = 5000;

// ============================================================
// MODELOS (mismos nombres de campos que usaba el renderer Electron)
// ============================================================

#[derive(Clone, Serialize)]
pub struct ImageEntry {
    pub nombre: String,
    pub ruta: String,
    pub carpeta: String,
    pub extension: String,
    #[serde(rename = "tamaño")]
    pub tamano: u64,
    pub modificado: String,
}

#[derive(Clone, Serialize)]
pub struct Album {
    pub id: String,
    pub nombre: String,
    pub ruta: String,
    pub imagenes: Vec<ImageEntry>,
    pub creado: String,
    pub modificado: String,
}

// Grupo de imágenes con contenido idéntico (mismo tamaño + mismo hash).
#[derive(Clone, Serialize)]
pub struct DuplicateGroup {
    pub hash: String,
    pub tamano: u64,
    pub imagenes: Vec<ImageEntry>,
}

// Página de resultados de una búsqueda por lotes (máx. 10.000 candidatas por
// vez): permite procesar galerías enormes por partes sin saturar la carga.
#[derive(Clone, Serialize)]
pub struct DuplicateSearchPage {
    pub grupos: Vec<DuplicateGroup>,
    pub procesadas: usize,
    pub total: usize,
    pub siguiente_offset: Option<usize>,
}

#[derive(Serialize)]
pub struct MoveResult {
    pub success: bool,
    pub message: String,
    #[serde(rename = "nuevaRuta")]
    pub nueva_ruta: Option<String>,
    pub nombre: Option<String>,
}

#[derive(Serialize)]
pub struct OpResult {
    pub success: bool,
    pub message: Option<String>,
}

#[derive(Serialize)]
pub struct ThumbResult {
    pub success: bool,
    #[serde(rename = "dataURL")]
    pub data_url: Option<String>,
    pub message: Option<String>,
}

// ============================================================
// ESTADO GLOBAL
// ============================================================

// Cambios ocurridos mientras la galería NO está visible. En Electron se
// acumulaban y se entregaban al volver; si no, los eventos IPC se perdían.
#[derive(Default)]
struct Pending {
    added: Vec<ImageEntry>,
    removed: Vec<String>,
    rescan: bool,
}

#[derive(Default)]
pub struct AppState {
    folder: Mutex<Option<String>>,
    images: Mutex<Vec<ImageEntry>>,
    paths: Mutex<HashSet<String>>,
    watcher: Mutex<Option<RecommendedWatcher>>,
    vista: Mutex<String>,
    pending: Mutex<Pending>,
    thumbnails: Mutex<HashMap<String, String>>,
}

impl AppState {
    fn folder(&self) -> Option<String> {
        self.folder.lock().unwrap().clone()
    }
}

// ============================================================
// UTILIDADES DE RUTAS Y FECHAS
// ============================================================

fn normalizar_ruta_fs(ruta: &str) -> PathBuf {
    let mut r = ruta.trim().trim_matches('"').to_string();

    // file:///C:/... -> C:/... ; file:///home/... -> /home/...
    if r.to_ascii_lowercase().starts_with("file:") {
        if let Some(rest) = r.strip_prefix("file://") {
            r = rest.to_string();
            let bytes = r.as_bytes();
            if r.starts_with('/') && bytes.get(2) == Some(&b':') {
                r.remove(0);
            }
        }
    }

    // Decodificar %XX (equivale a decodeURIComponent para rutas)
    let decoded = decodificar_porcentajes(&r);
    PathBuf::from(decoded)
}

fn decodificar_porcentajes(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let h = hex(b[i + 1]);
            let l = hex(b[i + 2]);
            if let (Some(h), Some(l)) = (h, l) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

fn es_imagen(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| EXTENSIONES_IMAGENES.iter().any(|x| format!(".{}", e.to_lowercase()) == *x))
        .unwrap_or(false)
}

fn iso_time(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.000Z",
        y,
        m,
        d,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

// Algoritmo de Howard Hinnant: días desde 1970 -> (año, mes, día)
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    if m <= 2 {
        y += 1;
    }
    (y, m, d)
}

fn objeto_imagen(path: &Path) -> Option<ImageEntry> {
    let meta = fs::metadata(path).ok()?;
    objeto_imagen_desde(path, &meta)
}

fn objeto_imagen_desde(path: &Path, meta: &fs::Metadata) -> Option<ImageEntry> {
    if !es_imagen(path) || !meta.is_file() {
        return None;
    }
    let nombre = path.file_name()?.to_string_lossy().to_string();
    let extension = format!(
        ".{}",
        path.extension()?.to_str()?.to_lowercase()
    );
    Some(ImageEntry {
        nombre,
        ruta: path.to_string_lossy().to_string(),
        carpeta: path.parent().unwrap_or(Path::new("")).to_string_lossy().to_string(),
        extension,
        tamano: meta.len(),
        modificado: iso_time(meta.modified().unwrap_or(SystemTime::now())),
    })
}

// ============================================================
// ESCANEO DE CARPETAS
// ============================================================

fn escanear_directorio(carpeta: &str, app: Option<&AppHandle>) -> Vec<ImageEntry> {
    fn recursivo(
        dir: &Path,
        encontradas: &mut Vec<ImageEntry>,
        revisados: &mut u64,
        app: Option<&AppHandle>,
        ultimo: &mut Instant,
        visitados: &mut HashSet<PathBuf>,
    ) {
        // Protección contra ciclos de enlaces simbólicos/uniones (Electron
        // seguía los enlaces con fs.stat; sin esto un ciclo sería infinito).
        if let Ok(canon) = std::fs::canonicalize(dir) {
            if !visitados.insert(canon) {
                return;
            }
        }
        let entries = match std::fs::read_dir(dir) {
            Ok(e) => e,
            Err(err) => {
                eprintln!("[gallery] No se pudo leer {:?}: {}", dir, err);
                return;
            }
        };
        for entry in entries.flatten() {
            // Igual que el escaneo inicial de Electron: se incluyen también
            // archivos/carpetas ocultos (el watcher sí los ignora, pero el
            // escaneo inicial no). Omitirlos cambiaba el conteo total.
            *revisados += 1;
            let ruta = entry.path();
            // metadata sigue enlaces (equivalente a fs.stat de Node) en vez
            // de entry.file_type(), que NO los seguía y perdía carpetas
            // enlazadas completas.
            let meta = match std::fs::metadata(&ruta) {
                Ok(m) => m,
                Err(_) => continue,
            };
            if meta.is_dir() {
                recursivo(&ruta, encontradas, revisados, app, ultimo, visitados);
            } else if meta.is_file() {
                if let Some(img) = objeto_imagen_desde(&ruta, &meta) {
                    encontradas.push(img);
                }
            }
            if *revisados % 1000 == 0 && ultimo.elapsed() >= Duration::from_millis(300) {
                if let Some(app) = app {
                    let _ = app.emit(
                        "progreso-escaneo",
                        json!({ "encontrados": encontradas.len(), "revisados": *revisados }),
                    );
                }
                *ultimo = Instant::now();
            }
        }
    }

    let mut encontradas = Vec::new();
    let mut revisados = 0u64;
    let mut ultimo = Instant::now();
    let mut visitados = HashSet::new();
    recursivo(
        Path::new(carpeta),
        &mut encontradas,
        &mut revisados,
        app,
        &mut ultimo,
        &mut visitados,
    );
    if let Some(app) = app {
        let _ = app.emit(
            "progreso-escaneo",
            json!({ "encontrados": encontradas.len(), "revisados": revisados }),
        );
    }
    encontradas
}

fn enviar_imagenes(app: &AppHandle, imagenes: &[ImageEntry], rescan: bool) {
    let total = imagenes.len();
    for chunk in imagenes.chunks(CHUNK_SIZE) {
        let _ = app.emit(
            "archivos-imagenes-chunk",
            json!({
                "chunk": chunk,
                "done": false,
                "total": total,
                "rescan": rescan
            }),
        );
        // Ceder un instante entre trozos para que el WebView pueda procesar
        // los eventos y no se congele con listas de 200k imágenes.
        std::thread::sleep(Duration::from_millis(1));
    }
    let _ = app.emit(
        "archivos-imagenes-chunk",
        json!({
            "chunk": [],
            "done": true,
            "total": total,
            "rescan": rescan
        }),
    );
}

fn set_cache(state: &AppState, imagenes: Vec<ImageEntry>) {
    *state.paths.lock().unwrap() = imagenes.iter().map(|i| i.ruta.clone()).collect();
    *state.images.lock().unwrap() = imagenes;
}

fn rescan(app: &AppHandle) {
    let state = app.state::<AppState>();
    let carpeta = match state.folder() {
        Some(c) => c,
        None => return,
    };
    if !Path::new(&carpeta).exists() {
        return;
    }
    let imagenes = escanear_directorio(&carpeta, Some(app));
    set_cache(&state, imagenes.clone());
    enviar_imagenes(app, &imagenes, true);
}

// ============================================================
// WATCHER EN TIEMPO REAL (equivalente a chokidar en main.js)
// ============================================================

enum WatchMsg {
    Add(PathBuf),
    Remove(PathBuf),
    DirChange,
}

fn iniciar_watcher(app: &AppHandle, carpeta: &str) {
    let state = app.state::<AppState>();

    // Soltar el watcher anterior antes de crear uno nuevo
    *state.watcher.lock().unwrap() = None;

    let (tx, rx) = mpsc::channel::<WatchMsg>();
    let mut watcher = match notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| {
        if let Ok(event) = res {
            for path in &event.paths {
                // ignorar archivos/directorios ocultos
                if path.components().any(|c| {
                    c.as_os_str()
                        .to_string_lossy()
                        .starts_with('.')
                }) {
                    continue;
                }
                match event.kind {
                    EventKind::Create(_) => {
                        let es_dir = std::fs::metadata(path).map(|m| m.is_dir()).unwrap_or(false);
                        if es_dir {
                            let _ = tx.send(WatchMsg::DirChange);
                        } else {
                            let _ = tx.send(WatchMsg::Add(path.clone()));
                        }
                    }
                    EventKind::Remove(_) => {
                        // No sabemos si era dir; un unlink de archivo se procesa
                        // como tal y un cambio estructural se detecta abajo.
                        let _ = tx.send(WatchMsg::Remove(path.clone()));
                        if path.extension().is_none() {
                            let _ = tx.send(WatchMsg::DirChange);
                        }
                    }
                    _ => {}
                }
            }
        }
    }) {
        Ok(w) => w,
        Err(err) => {
            eprintln!("[gallery] No se pudo crear el observador: {}", err);
            return;
        }
    };

    if let Err(err) = watcher.watch(Path::new(carpeta), RecursiveMode::Recursive) {
        eprintln!("[gallery] No se pudo observar {:?}: {}", carpeta, err);
        return;
    }
    *state.watcher.lock().unwrap() = Some(watcher);

    // Procesar lotes: silencio de 1.2s, espera máxima de 5s
    let app_bg = app.clone();
    std::thread::spawn(move || {
        let mut added: Vec<PathBuf> = Vec::new();
        let mut removed: Vec<String> = Vec::new();
        let mut structural = false;
        let mut first: Option<Instant> = None;

        loop {
            let timeout = match first {
                None => Duration::from_millis(1200),
                Some(t) => {
                    let elapsed = t.elapsed();
                    if elapsed >= Duration::from_millis(5000) {
                        Duration::ZERO
                    } else {
                        Duration::from_millis(1200) - elapsed
                    }
                }
            };

            match rx.recv_timeout(timeout) {
                Ok(msg) => {
                    if first.is_none() {
                        first = Some(Instant::now());
                    }
                    match msg {
                        WatchMsg::Add(p) => added.push(p),
                        WatchMsg::Remove(p) => removed.push(p.to_string_lossy().to_string()),
                        WatchMsg::DirChange => structural = true,
                    }
                }
                Err(RecvTimeoutError::Timeout) => {
                    if added.is_empty() && removed.is_empty() && !structural {
                        first = None;
                        continue;
                    }
                    let state = app_bg.state::<AppState>();
                    let galeria_visible = state.vista.lock().unwrap().clone() == "gallery";
                    if structural {
                        // Un cambio de carpetas obliga a reescanear, pero si la
                        // galería no está cargada se pospone al volver (así no
                        // se recarga toda la lista sin motivo).
                        if galeria_visible {
                            rescan(&app_bg);
                        } else {
                            state.pending.lock().unwrap().rescan = true;
                        }
                    } else {
                        let mut nuevos: Vec<ImageEntry> = Vec::new();
                        for p in &added {
                            if let Some(img) = objeto_imagen(p) {
                                let mut paths = state.paths.lock().unwrap();
                                if paths.contains(&img.ruta) {
                                    continue;
                                }
                                paths.insert(img.ruta.clone());
                                drop(paths);
                                state.images.lock().unwrap().push(img.clone());
                                nuevos.push(img);
                            }
                        }
                        let mut borradas: Vec<String> = Vec::new();
                        for ruta in &removed {
                            let mut imagenes = state.images.lock().unwrap();
                            if let Some(idx) = imagenes.iter().position(|i| &i.ruta == ruta) {
                                imagenes.remove(idx);
                                state.paths.lock().unwrap().remove(ruta);
                                borradas.push(ruta.clone());
                            }
                        }
                        if !nuevos.is_empty() || !borradas.is_empty() {
                            if galeria_visible {
                                let _ = app_bg.emit(
                                    "cambios-imagenes",
                                    json!({ "added": nuevos, "removed": borradas }),
                                );
                            } else {
                                // La galería está descargada: acumular para
                                // entregarlo al volver ( igual queElectron).
                                let mut p = state.pending.lock().unwrap();
                                for img in nuevos {
                                    if let Some(i) = p.removed.iter().position(|r| r == &img.ruta) {
                                        p.removed.remove(i);
                                    } else if !p.added.iter().any(|a| a.ruta == img.ruta) {
                                        p.added.push(img);
                                    }
                                }
                                for ruta in borradas {
                                    if let Some(i) = p.added.iter().position(|a| a.ruta == ruta) {
                                        p.added.remove(i);
                                    } else if !p.removed.contains(&ruta) {
                                        p.removed.push(ruta);
                                    }
                                }
                            }
                        }
                    }
                    added.clear();
                    removed.clear();
                    structural = false;
                    first = None;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });

    let _ = app.emit("watcher-listo", json!({ "carpeta": carpeta }));
}

fn detener_watcher(app: &AppHandle) {
    let state = app.state::<AppState>();
    *state.watcher.lock().unwrap() = None;
}

// ============================================================
// MENÚ NATIVO (equivalente a actualizarMenu() de main.js)
// ============================================================

fn construir_menu(app: &AppHandle) -> tauri::Result<()> {
    let state = app.state::<AppState>();
    let tiene_carpeta = state.folder().is_some();
    let vista = state.vista.lock().unwrap().clone();

    let salir = MenuItem::with_id(app, "salir", "Salir", true, None::<&str>)?;
    let recargar = MenuItem::with_id(app, "recargar", "Recargar", true, None::<&str>)?;
    let separador = PredefinedMenuItem::separator(app)?;

    let seleccionar = if vista == "gallery" && !tiene_carpeta {
        Some(MenuItem::with_id(
            app,
            "seleccionar-carpeta",
            "Seleccionar Carpeta",
            true,
            None::<&str>,
        )?)
    } else {
        None
    };
    let borrar = if vista == "gallery" && tiene_carpeta {
        Some(MenuItem::with_id(
            app,
            "borrar-galeria",
            "Borrar Galería",
            true,
            None::<&str>,
        )?)
    } else {
        None
    };
    let mut items: Vec<&dyn IsMenuItem<Wry>> = vec![&salir, &recargar];
    if let Some(i) = &seleccionar {
        items.push(i);
    }
    if let Some(i) = &borrar {
        items.push(i);
    }
    items.push(&separador);

    let archivo = Submenu::with_id_and_items(app, "archivo", "Archivo", true, &items)?;

    // Menú estándar de Ayuda en Windows: ahí vive el "Acerca de" con la versión.
    let acerca_de = MenuItem::with_id(
        app,
        "acerca-de",
        "Acerca de Gallery App",
        true,
        None::<&str>,
    )?;
    let ayuda = Submenu::with_id_and_items(app, "ayuda", "Ayuda", true, &[&acerca_de])?;

    let menu = Menu::with_items(app, &[&archivo, &ayuda])?;
    app.set_menu(menu).map(|_| ())
}

fn seleccionar_carpeta_handler(app: &AppHandle) {
    let app_bg = app.clone();
    app.dialog().file().pick_folder(move |folder| {
        if let Some(folder) = folder {
            let ruta = folder.to_string();
            std::thread::spawn(move || procesar_carpeta_seleccionada(app_bg, ruta));
        }
    });
}

fn procesar_carpeta_seleccionada(app: AppHandle, ruta: String) {
    let state = app.state::<AppState>();
    *state.folder.lock().unwrap() = Some(ruta.clone());
    *state.pending.lock().unwrap() = Pending::default();
    state.thumbnails.lock().unwrap().clear();
    let _ = app.emit("carpeta-seleccionada", &ruta);

    let imagenes = escanear_directorio(&ruta, Some(&app));
    set_cache(&state, imagenes.clone());
    enviar_imagenes(&app, &imagenes, false);
    iniciar_watcher(&app, &ruta);
    let _ = construir_menu(&app);
}

// ============================================================
// COMANDOS INVOCADOS DESDE EL FRONTEND (equivalente a preload.js)
// ============================================================

#[tauri::command]
async fn sincronizar_estado_carpeta(
    carpeta_guardada: Option<String>,
    cantidad_cache: Option<usize>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    // Este comando solo se llama desde la vista galería.
    *state.vista.lock().unwrap() = "gallery".into();

    let actual = state.folder();
    if actual.is_none() {
        if let Some(carpeta) = carpeta_guardada {
            if Path::new(&carpeta).is_dir() {
                // Escaneo en hilo bloqueante: no bloquear el runtime de la UI
                // (con 200k archivos tarda segundos).
                let app_scan = app.clone();
                let carpeta_scan = carpeta.clone();
                let imagenes =
                    tauri::async_runtime::spawn_blocking(move || {
                        escanear_directorio(&carpeta_scan, Some(&app_scan))
                    })
                    .await
                    .unwrap_or_default();
                *state.folder.lock().unwrap() = Some(carpeta.clone());
                set_cache(&state, imagenes.clone());
                enviar_imagenes(&app, &imagenes, false);
                iniciar_watcher(&app, &carpeta);
            }
        }
    } else {
        // La galería volvió a cargarse. El renderer solo puede cachear unas
        // pocas miles de imágenes en localStorage (200k no caben), así que le
        // enviamos la lista completa si su caché no coincide con la real.
        // Se marca como carga inicial (rescan=false): no muestra el banner de
        // sincronización y conserva la posición del scroll.
        let pendiente = std::mem::take(&mut *state.pending.lock().unwrap());
        let imagenes = state.images.lock().unwrap().clone();
        let cache_completa = cantidad_cache.map(|c| c == imagenes.len()).unwrap_or(false);

        if !cache_completa {
            enviar_imagenes(&app, &imagenes, false);
        } else if pendiente.rescan {
            rescan(&app);
        } else if !pendiente.added.is_empty() || !pendiente.removed.is_empty() {
            let _ = app.emit(
                "cambios-imagenes",
                json!({ "added": pendiente.added, "removed": pendiente.removed }),
            );
        }
        if state.watcher.lock().unwrap().is_some() {
            let _ = app.emit(
                "watcher-listo",
                json!({ "carpeta": state.folder().unwrap_or_default() }),
            );
        }
    }
    let _ = construir_menu(&app);
    Ok(())
}

#[tauri::command]
async fn seleccionar_carpeta_albumes(app: AppHandle) -> Option<String> {
    let (tx, rx) = mpsc::channel::<Option<String>>();
    app.dialog().file().pick_folder(move |folder| {
        let ruta = folder.map(|f| f.to_string());
        let _ = tx.send(ruta.clone());
        let _ = app.emit("carpeta-albumes-seleccionada", ruta);
    });
    rx.recv().ok().flatten()
}

#[tauri::command]
fn notificar_datos_borrados(app: AppHandle, state: State<'_, AppState>) {
    detener_watcher(&app);
    *state.folder.lock().unwrap() = None;
    *state.pending.lock().unwrap() = Pending::default();
    state.thumbnails.lock().unwrap().clear();
    set_cache(&state, Vec::new());
    let _ = construir_menu(&app);
}

#[tauri::command]
fn actualizar_menu(app: AppHandle) {
    let _ = construir_menu(&app);
}

#[tauri::command]
fn set_vista(vista: String, app: AppHandle, state: State<'_, AppState>) {
    *state.vista.lock().unwrap() = vista;
    let _ = construir_menu(&app);
}

// Los comandos síncronos de Tauri corren en el hilo principal y congelan la
// UI durante escaneos/decodificaciones. Estos son async + spawn_blocking,
// como el proceso main separado de Electron.

#[tauri::command]
async fn leer_imagenes_carpeta(carpeta: String, app: AppHandle) -> Vec<ImageEntry> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || escanear_directorio(&carpeta, Some(&app2)))
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn leer_carpeta_album(ruta: String) -> Vec<ImageEntry> {
    tauri::async_runtime::spawn_blocking(move || escanear_directorio(&ruta, None))
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn leer_imagenes_de_album(ruta_album: String) -> Vec<ImageEntry> {
    tauri::async_runtime::spawn_blocking(move || escanear_directorio(&ruta_album, None))
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn leer_albumes_desde_archivos(carpeta_albumes: String) -> Vec<Album> {
    tauri::async_runtime::spawn_blocking(move || leer_albumes_bloqueante(carpeta_albumes))
        .await
        .unwrap_or_default()
}

fn leer_albumes_bloqueante(carpeta_albumes: String) -> Vec<Album> {
    let base = normalizar_ruta_fs(&carpeta_albumes);
    let mut albums = Vec::new();
    let entries = match std::fs::read_dir(&base) {
        Ok(e) => e,
        Err(_) => return albums,
    };
    for entry in entries.flatten() {
        let nombre = entry.file_name().to_string_lossy().to_string();
        let ruta = entry.path();
        if !ruta.is_dir() {
            continue;
        }
        let imagenes = escanear_directorio(&ruta.to_string_lossy(), None);
        let meta = std::fs::metadata(&ruta).ok();
        let ahora = SystemTime::now();
        albums.push(Album {
            id: format!(
                "{}-{}",
                nombre,
                ahora.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis()
            ),
            nombre,
            ruta: ruta.to_string_lossy().to_string(),
            imagenes,
            creado: iso_time(meta.as_ref().and_then(|m| m.created().ok()).unwrap_or(ahora)),
            modificado: iso_time(meta.as_ref().and_then(|m| m.modified().ok()).unwrap_or(ahora)),
        });
    }
    albums
}

#[tauri::command]
fn crear_carpeta_album(ruta: String) -> bool {
    std::fs::create_dir_all(normalizar_ruta_fs(&ruta)).is_ok()
}

fn resolver_ruta_final(origen: &Path, destino: &Path) -> (PathBuf, PathBuf, String) {
    let nombre = origen
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let base_dest = destino
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let ext_dest = destino
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    if base_dest == nombre || EXTENSIONES_IMAGENES.contains(&format!(".{}", ext_dest).as_str()) {
        (
            destino.parent().unwrap_or(Path::new("")).to_path_buf(),
            destino.to_path_buf(),
            base_dest,
        )
    } else {
        (destino.to_path_buf(), destino.join(&nombre), nombre)
    }
}

fn mover_imagen(ruta_original: &str, ruta_destino: &str, raiz: bool) -> MoveResult {
    let origen = normalizar_ruta_fs(ruta_original);
    let destino = normalizar_ruta_fs(ruta_destino);
    let (dir, final_ruta, nombre) = resolver_ruta_final(&origen, &destino);

    if !origen.exists() {
        return MoveResult {
            success: false,
            message: "El archivo de origen ya no existe".into(),
            nueva_ruta: None,
            nombre: None,
        };
    }
    if raiz && !dir.exists() {
        return MoveResult {
            success: false,
            message: "La carpeta raíz ya no existe".into(),
            nueva_ruta: None,
            nombre: None,
        };
    }
    if final_ruta.exists() {
        return MoveResult {
            success: false,
            message: "El archivo ya existe en el destino".into(),
            nueva_ruta: None,
            nombre: None,
        };
    }
    if let Err(err) = std::fs::create_dir_all(&dir) {
        return MoveResult {
            success: false,
            message: err.to_string(),
            nueva_ruta: None,
            nombre: None,
        };
    }
    if let Err(err) = std::fs::copy(&origen, &final_ruta) {
        return MoveResult {
            success: false,
            message: err.to_string(),
            nueva_ruta: None,
            nombre: None,
        };
    }
    if let Err(err) = std::fs::remove_file(&origen) {
        return MoveResult {
            success: false,
            message: err.to_string(),
            nueva_ruta: None,
            nombre: None,
        };
    }
    MoveResult {
        success: true,
        message: if raiz {
            "Imagen devuelta a la carpeta raíz".into()
        } else {
            "Imagen movida exitosamente".into()
        },
        nueva_ruta: Some(final_ruta.to_string_lossy().to_string()),
        nombre: Some(nombre),
    }
}

#[tauri::command]
fn mover_imagen_album(ruta_original: String, ruta_destino: String) -> MoveResult {
    mover_imagen(&ruta_original, &ruta_destino, false)
}

#[tauri::command]
fn mover_imagen_raiz(ruta_original: String, ruta_destino: String) -> MoveResult {
    mover_imagen(&ruta_original, &ruta_destino, true)
}

#[tauri::command]
fn borrar_imagen(ruta_imagen: String) -> OpResult {
    let ruta = normalizar_ruta_fs(&ruta_imagen);
    match trash::delete(&ruta) {
        Ok(()) => OpResult {
            success: true,
            message: None,
        },
        Err(err) => OpResult {
            success: false,
            message: Some(err.to_string()),
        },
    }
}

#[tauri::command]
fn borrar_album(ruta_album: String) -> OpResult {
    let ruta = normalizar_ruta_fs(&ruta_album);
    if !ruta.exists() {
        return OpResult {
            success: false,
            message: Some("La carpeta del álbum ya no existe".into()),
        };
    }
    match trash::delete(&ruta) {
        Ok(()) => OpResult {
            success: true,
            message: None,
        },
        Err(err) => OpResult {
            success: false,
            message: Some(err.to_string()),
        },
    }
}

#[tauri::command]
fn abrir_imagen(ruta: String, app: AppHandle) {
    let _ = app.opener().open_path(ruta, None::<&str>);
}

#[tauri::command]
fn abrir_url_externa(url: String, app: AppHandle) {
    let _ = app.opener().open_url(url, None::<&str>);
}

#[tauri::command]
async fn generar_thumbnail(
    ruta_imagen: String,
    size: Option<u32>,
    app: AppHandle,
) -> Result<ThumbResult, String> {
    let state = app.state::<AppState>();
    let ruta = normalizar_ruta_fs(&ruta_imagen);
    let size = size.unwrap_or(300).clamp(16, 2048);
    let clave = format!("{}|{}", ruta.to_string_lossy(), size);

    // Cache en memoria: al volver a pasar por la misma imagen (scroll) no se
    // vuelve a decodificar el archivo completo.
    if let Some(data_url) = state.thumbnails.lock().unwrap().get(&clave) {
        return Ok(ThumbResult {
            success: true,
            data_url: Some(data_url.clone()),
            message: None,
        });
    }

    // La decodificación/redimensión/codificación es trabajo pesado de CPU:
    // NUNCA en el hilo principal (ahí Tauri pone los comandos síncronos y la
    // UI se congela al scrollear, justo lo que pasaba).
    let resultado =
        tauri::async_runtime::spawn_blocking(move || generar_thumbnail_bloqueante(&ruta, size))
            .await;

    let res = match resultado {
        Ok(r) => r,
        Err(err) => {
            return Ok(ThumbResult {
                success: false,
                data_url: None,
                message: Some(err.to_string()),
            });
        }
    };

    if res.success {
        if let Some(data_url) = &res.data_url {
            let mut cache = state.thumbnails.lock().unwrap();
            // Caché acotada: una miniatura base64 por imagen sin límite
            // dispararía la RAM con cientos de miles de imágenes.
            if cache.len() > 2000 {
                cache.clear();
            }
            cache.insert(clave, data_url.clone());
        }
    }
    Ok(res)
}

fn generar_thumbnail_bloqueante(ruta: &Path, size: u32) -> ThumbResult {
    let meta = match std::fs::metadata(ruta) {
        Ok(m) => m,
        Err(err) => {
            return ThumbResult {
                success: false,
                data_url: None,
                message: Some(err.to_string()),
            }
        }
    };
    if meta.len() > 30 * 1024 * 1024 {
        return ThumbResult {
            success: false,
            data_url: None,
            message: Some("Imagen demasiado grande para thumbnail".into()),
        };
    }
    // Guardarraíl por dimensiones: no decodificar imágenes gigantescas que
    // atascarían la cola de miniaturas (se lee solo el encabezado).
    if let Ok(reader) = image::ImageReader::open(ruta) {
        if let Ok((w, h)) = reader.into_dimensions() {
            if w > 24_000 || h > 24_000 || (w as u64) * (h as u64) > 60_000_000 {
                return ThumbResult {
                    success: false,
                    data_url: None,
                    message: Some("Imagen demasiado grande para thumbnail".into()),
                };
            }
        }
    }
    let imagen = match image::open(ruta) {
        Ok(i) => i,
        Err(err) => {
            return ThumbResult {
                success: false,
                data_url: None,
                message: Some(err.to_string()),
            }
        }
    };
    let thumbnail = imagen.thumbnail(size, size);
    // JPEG no acepta canal alfa: convertir solo si la imagen tiene alfa
    // (evita clonar el búfer en JPEGs normales, que ya son RGB).
    let thumbnail = if thumbnail.color().has_alpha() {
        image::DynamicImage::ImageRgb8(thumbnail.to_rgb8())
    } else {
        thumbnail
    };
    let mut buf = std::io::Cursor::new(Vec::new());
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 72);
    if let Err(err) = encoder.encode_image(&thumbnail) {
        return ThumbResult {
            success: false,
            data_url: None,
            message: Some(err.to_string()),
        };
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());
    ThumbResult {
        success: true,
        data_url: Some(format!("data:image/jpeg;base64,{}", encoded)),
        message: None,
    }
}

// ============================================================
// BÚSQUEDA DE IMÁGENES DUPLICADAS (por contenido)
// ============================================================

fn hash_archivo(ruta: &str) -> Option<String> {
    use std::io::Read as _;
    let mut archivo = std::fs::File::open(normalizar_ruta_fs(ruta)).ok()?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 262_144];
    loop {
        let leidos = archivo.read(&mut buffer).ok()?;
        if leidos == 0 {
            break;
        }
        hasher.update(&buffer[..leidos]);
    }
    Some(
        hasher
            .finalize()
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect(),
    )
}

fn buscar_duplicadas_bloqueante(
    app: &AppHandle,
    offset: usize,
    limite: usize,
) -> DuplicateSearchPage {
    // 1) Índices de candidatas (mismo tamaño repetido) sin clonar strings.
    //    Orden determinista: primero los grupos que más espacio ahorran
    //    ((copias-1) * tamaño), para que los primeros lotes ya rindan.
    let (lote, total, siguiente_offset) = {
        let state = app.state::<AppState>();
        let imagenes = state.images.lock().unwrap();

        let mut por_tamano: HashMap<u64, Vec<usize>> = HashMap::new();
        for (i, img) in imagenes.iter().enumerate() {
            por_tamano.entry(img.tamano).or_default().push(i);
        }
        let mut grupos_idx: Vec<(u64, Vec<usize>)> = por_tamano
            .into_iter()
            .filter(|(_, indices)| indices.len() > 1)
            .collect();
        for (_, indices) in grupos_idx.iter_mut() {
            indices.sort_by(|&a, &b| imagenes[a].ruta.cmp(&imagenes[b].ruta));
        }
        grupos_idx.sort_by(|a, b| {
            let ahorro_a = (a.1.len() as u64 - 1) * a.0;
            let ahorro_b = (b.1.len() as u64 - 1) * b.0;
            ahorro_b.cmp(&ahorro_a).then(b.0.cmp(&a.0))
        });

        let indices: Vec<usize> = grupos_idx.into_iter().flat_map(|(_, v)| v).collect();
        let total = indices.len();
        let inicio = offset.min(total);
        let fin = (inicio + limite).min(total);
        // Solo se clonan las imágenes de ESTE lote (máx. 10.000).
        let lote: Vec<ImageEntry> = indices[inicio..fin]
            .iter()
            .map(|&i| imagenes[i].clone())
            .collect();
        let siguiente = if fin < total { Some(fin) } else { None };
        (lote, total, siguiente)
    };

    let procesadas = offset + lote.len();

    // 2) Hash de contenido (SHA-256) solo para las candidatas de este lote.
    let mut grupos: HashMap<(u64, String), Vec<ImageEntry>> = HashMap::new();
    for (i, img) in lote.into_iter().enumerate() {
        if let Some(hash) = hash_archivo(&img.ruta) {
            grupos.entry((img.tamano, hash)).or_default().push(img);
        }
        if i % 200 == 199 {
            let _ = app.emit(
                "progreso-duplicadas",
                json!({ "procesadas": offset + i + 1, "total": total }),
            );
        }
    }

    // 3) Solo grupos con 2+ copias dentro de este lote.
    let mut resultado: Vec<DuplicateGroup> = grupos
        .into_iter()
        .filter(|(_, imagenes)| imagenes.len() > 1)
        .map(|((tamano, hash), imagenes)| DuplicateGroup { hash, tamano, imagenes })
        .collect();
    resultado.sort_by(|a, b| {
        b.tamano
            .cmp(&a.tamano)
            .then(b.imagenes.len().cmp(&a.imagenes.len()))
    });

    DuplicateSearchPage {
        grupos: resultado,
        procesadas,
        total,
        siguiente_offset,
    }
}

#[tauri::command]
async fn buscar_imagenes_duplicadas(
    offset: Option<usize>,
    lote: Option<usize>,
    app: AppHandle,
) -> DuplicateSearchPage {
    // Por lotes de máximo 10.000 candidatas: el frontend pide la siguiente
    // página cuando termina esta, cediendo aire entre lote y lote.
    let offset = offset.unwrap_or(0);
    let limite = lote.unwrap_or(10_000).clamp(1, 10_000);
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        buscar_duplicadas_bloqueante(&app2, offset, limite)
    })
    .await
    .unwrap_or(DuplicateSearchPage {
        grupos: Vec::new(),
        procesadas: 0,
        total: 0,
        siguiente_offset: None,
    })
}

// ============================================================
// ARRANQUE
// ============================================================

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            vista: Mutex::new("gallery".into()),
            ..Default::default()
        })
        .setup(|app| {
            let handle = app.handle().clone();
            construir_menu(&handle)?;
            Ok(())
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "salir" => app.exit(0),
            "recargar" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.reload();
                }
            }
            "seleccionar-carpeta" => seleccionar_carpeta_handler(app),
            "borrar-galeria" => {
                let _ = app.emit("menu-borrar-galeria", ());
            }
            "acerca-de" => {
                let _ = app.emit("menu-acerca-de", ());
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            sincronizar_estado_carpeta,
            seleccionar_carpeta_albumes,
            notificar_datos_borrados,
            actualizar_menu,
            set_vista,
            leer_imagenes_carpeta,
            leer_carpeta_album,
            leer_imagenes_de_album,
            leer_albumes_desde_archivos,
            crear_carpeta_album,
            mover_imagen_album,
            mover_imagen_raiz,
            borrar_imagen,
            borrar_album,
            abrir_imagen,
            abrir_url_externa,
            generar_thumbnail,
            buscar_imagenes_duplicadas
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar la aplicación");
}
