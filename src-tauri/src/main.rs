// Oculta o console no Windows em release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod db;

use db::{Db, Page, Row, Trash};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_notification::NotificationExt;

struct AppState(Mutex<Db>);

type R<T> = Result<T, String>;

#[tauri::command]
fn list_pages(s: State<AppState>) -> R<Vec<Page>> {
    s.0.lock().unwrap().list_pages().map_err(|e| e.to_string())
}

#[tauri::command]
fn get_page(s: State<AppState>, id: String) -> R<Option<Page>> {
    s.0.lock().unwrap().get_page(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_page(s: State<AppState>, page: Page) -> R<Page> {
    s.0.lock().unwrap().save_page(page).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_page(s: State<AppState>, id: String) -> R<()> {
    s.0.lock().unwrap().delete_page(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_rows(s: State<AppState>, db_id: String) -> R<Vec<Row>> {
    s.0.lock().unwrap().list_rows(&db_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_row(s: State<AppState>, id: String) -> R<Option<Row>> {
    s.0.lock().unwrap().get_row(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_row(s: State<AppState>, row: Row) -> R<Row> {
    s.0.lock().unwrap().save_row(row).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_row(s: State<AppState>, id: String) -> R<()> {
    s.0.lock().unwrap().delete_row(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_trash(s: State<AppState>) -> R<Vec<Trash>> {
    s.0.lock().unwrap().list_trash().map_err(|e| e.to_string())
}

#[tauri::command]
fn restore_trash(s: State<AppState>, id: String) -> R<Vec<Row>> {
    s.0.lock().unwrap().restore_trash(&id)
}

#[tauri::command]
fn purge_trash(s: State<AppState>, id: Option<String>) -> R<()> {
    s.0.lock().unwrap().purge_trash(id.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
fn search(s: State<AppState>, q: String) -> R<Vec<serde_json::Value>> {
    s.0.lock().unwrap().search(&q).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_setting(s: State<AppState>, key: String) -> R<Option<String>> {
    s.0.lock().unwrap().get_setting(&key).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_setting(s: State<AppState>, key: String, value: String) -> R<()> {
    s.0.lock().unwrap().set_setting(&key, &value).map_err(|e| e.to_string())
}

#[tauri::command]
fn data_version(s: State<AppState>) -> R<i64> {
    s.0.lock().unwrap().data_version().map_err(|e| e.to_string())
}

#[tauri::command]
fn data_path(s: State<AppState>) -> String {
    s.0.lock().unwrap().path.clone()
}

#[tauri::command]
fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Procura versão nova no GitHub. Devolve {version, notes} ou null.
#[tauri::command]
async fn check_update(app: tauri::AppHandle) -> R<Option<serde_json::Value>> {
    use tauri_plugin_updater::UpdaterExt;
    let up = app.updater().map_err(|e| e.to_string())?;
    match up.check().await.map_err(|e| e.to_string())? {
        Some(u) => Ok(Some(serde_json::json!({ "version": u.version, "notes": u.body }))),
        None => Ok(None),
    }
}

/// Baixa, instala (mantendo os dados) e reinicia o app.
#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> R<()> {
    use tauri_plugin_updater::UpdaterExt;
    let up = app.updater().map_err(|e| e.to_string())?;
    if let Some(u) = up.check().await.map_err(|e| e.to_string())? {
        u.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
        app.restart();
    }
    Ok(())
}

/// Recebe a imagem do canvas em binário bruto: bytes da cheia + bytes da miniatura.
/// Headers: x-id, x-mime, x-thumb-mime, x-w, x-h, x-full-len.
#[tauri::command]
fn save_asset(s: State<AppState>, request: tauri::ipc::Request<'_>) -> R<()> {
    use tauri::ipc::InvokeBody;
    let body: Vec<u8> = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        // fallback postMessage do Tauri: vem como array de números
        InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|e| format!("corpo inválido: {e}"))?,
    };
    let h = request.headers();
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let id = get("x-id");
    if !valid_id(&id) { return Err("id inválido".into()); }
    let (mime, thumb_mime) = (get("x-mime"), get("x-thumb-mime"));
    let ok = |m: &str| matches!(m, "image/webp" | "image/png" | "image/jpeg");
    if !ok(&mime) || !(thumb_mime.is_empty() || ok(&thumb_mime)) { return Err("tipo de imagem não aceito".into()); }
    let num = |k: &str| get(k).parse::<i64>().map_err(|_| format!("{k} inválido"));
    let (w, hh, full) = (num("x-w")?, num("x-h")?, num("x-full-len")?);
    if body.len() > 40 * 1024 * 1024 { return Err("imagem grande demais (máx. 40 MB)".into()); }
    if full < 0 || full as usize > body.len() { return Err("x-full-len maior que o corpo".into()); }
    let (data, thumb) = body.split_at(full as usize);
    s.0.lock().unwrap().put_asset(&id, &mime, &thumb_mime, w, hh, data, thumb).map_err(|e| e.to_string())
}

/// Ids de imagem: só letras, números e hífen.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// Janela fora da vista (bandeja ou minimizada): o WebView2 solta caches e devolve a RAM; ao voltar, normal.
/// O pedido só funciona depois que a tela foi desmontada, por isso espera 3 s (e desiste se a pessoa voltar antes).
fn memory_level(app: &AppHandle, low: bool) {
    static LOW: AtomicBool = AtomicBool::new(false);
    static TURN: AtomicU32 = AtomicU32::new(0);
    if LOW.swap(low, Ordering::SeqCst) == low { return; }
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    if !low { apply_memory_level(app, false); return; }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        let main = app.clone();
        // confere na thread da janela: ali não dá para a volta passar na frente
        let _ = app.run_on_main_thread(move || {
            if TURN.load(Ordering::SeqCst) == turn { apply_memory_level(&main, true); }
        });
    });
}

/// Em versões antigas do WebView2 não faz nada.
fn apply_memory_level(app: &AppHandle, low: bool) {
    #[cfg(windows)]
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.with_webview(move |v| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::*;
            use windows_core::Interface;
            if let Ok(wv) = v.controller().CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_19>()) {
                let _ = wv.SetMemoryUsageTargetLevel(if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
            }
        });
    }
}

/// Traz a janela de volta (da bandeja, minimizada ou escondida).
fn show_main(app: &AppHandle) {
    memory_level(app, false);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Fechar a janela: por padrão o app continua na bandeja só para os lembretes.
/// Para fechar de vez: menu da bandeja > "Sair", ou a configuração "background" = "0".
#[tauri::command]
fn close_app(app: AppHandle, s: State<AppState>) {
    let keep = s.0.lock().unwrap().get_setting("background").ok().flatten().as_deref() != Some("0");
    if keep {
        if let Some(w) = app.get_webview_window("main") { let _ = w.hide(); }
        memory_level(&app, true);
    } else {
        app.exit(0);
    }
}

fn main() {
    tauri::Builder::default()
        // uma segunda abertura só traz a janela de volta (evita dois avisos e dois processos no mesmo arquivo)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // sn-asset://<id> (cheia) e ?t=1 (miniatura): lê o banco fora da thread principal
        .register_asynchronous_uri_scheme_protocol("sn-asset", |ctx, req, responder| {
            let handle = ctx.app_handle().clone();
            let uri = req.uri().clone();
            std::thread::spawn(move || {
                let id = uri.path().trim_start_matches('/');
                let thumb = uri.query().is_some_and(|q| q.split('&').any(|p| p == "t=1"));
                let found = if valid_id(id) {
                    let state = handle.state::<AppState>();
                    let r = state.0.lock().unwrap().get_asset(id, thumb);
                    r
                } else { None };
                let res = match found {
                    Some((mime, bytes)) => tauri::http::Response::builder()
                        .header("Content-Type", mime)
                        .header("Cache-Control", "public, max-age=31536000, immutable")
                        .header("X-Content-Type-Options", "nosniff")
                        // a própria interface lê os bytes com fetch (outra origem: sn-asset.localhost)
                        .header("Access-Control-Allow-Origin", "*")
                        .body(bytes),
                    None => tauri::http::Response::builder().status(404).body(Vec::new()),
                };
                responder.respond(res.unwrap_or_else(|_| tauri::http::Response::new(Vec::new())));
            });
        })
        .on_window_event(|w, ev| {
            // minimizar e restaurar chegam como mudança de tamanho
            if let tauri::WindowEvent::Resized(_) = ev {
                if w.is_visible().unwrap_or(true) { memory_level(w.app_handle(), w.is_minimized().unwrap_or(false)); }
            }
        })
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let file = dir.join("struturanotes.db");
            let db = Db::open(&file).map_err(|e| e.to_string())?;
            app.manage(AppState(Mutex::new(db)));
            // backup diário (ao abrir e enquanto o app fica aberto) e limpeza da lixeira
            let handle = app.handle().clone();
            let backups = dir.join("backups");
            std::thread::spawn(move || {
                let mut swept = false;
                loop {
                {
                    let state = handle.state::<AppState>();
                    let db = state.0.lock().unwrap();
                    match db.auto_backup(&backups) {
                        // só limpa a lixeira depois que o dia tem cópia de segurança
                        Ok(()) => {
                            if let Err(e) = db.expire_trash() {
                                eprintln!("lixeira: {e}");
                            }
                            // imagens órfãs: só uma vez por abertura, e só com backup feito (o desfazer do canvas ainda usa a imagem)
                            if !swept {
                                swept = true;
                                if let Err(e) = db.sweep_assets() {
                                    eprintln!("imagens: {e}");
                                }
                            }
                        }
                        Err(e) => eprintln!("backup: {e}"),
                    }
                }
                std::thread::sleep(std::time::Duration::from_secs(3600));
                }
            });
            // lembretes: a cada 20 s vê se algum compromisso chegou na hora de avisar
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(20));
                let due = {
                    let state = handle.state::<AppState>();
                    let db = state.0.lock().unwrap();
                    db.due_reminders()
                };
                match due {
                    Ok(list) => for r in list {
                        if let Err(e) = handle.notification().builder().title(&r.title).body(&r.body).show() {
                            eprintln!("aviso: {e}");
                        }
                    },
                    Err(e) => eprintln!("lembretes: {e}"),
                }
            });
            // bandeja do Windows (ao lado do relógio)
            let open = MenuItem::with_id(app, "open", "Abrir StruturaNotes", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Sair de vez", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("StruturaNotes")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, ev| match ev.id.as_ref() {
                    "open" => show_main(app),
                    "quit" => {
                        // dá tempo de a tela gravar o que acabou de ser digitado
                        if let Some(w) = app.get_webview_window("main") { let _ = w.eval("window.__flush && window.__flush()"); }
                        let app = app.clone();
                        std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_millis(600)); app.exit(0); });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev { show_main(tray.app_handle()); }
                })
                .build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_pages, get_page, save_page, delete_page,
            list_rows, get_row, save_row, delete_row,
            list_trash, restore_trash, purge_trash,
            search, get_setting, set_setting, data_path, data_version,
            save_asset, app_version, check_update, install_update, close_app
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar StruturaNotes");
}
