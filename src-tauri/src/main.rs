// Oculta o console no Windows em release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod db;

use db::{Db, Page, Row, Trash};
use std::sync::Mutex;
use tauri::{Manager, State};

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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let file = dir.join("struturanotes.db");
            let db = Db::open(&file).map_err(|e| e.to_string())?;
            app.manage(AppState(Mutex::new(db)));
            // backup diário (ao abrir e enquanto o app fica aberto) e limpeza da lixeira
            let handle = app.handle().clone();
            let backups = dir.join("backups");
            std::thread::spawn(move || loop {
                {
                    let state = handle.state::<AppState>();
                    let db = state.0.lock().unwrap();
                    match db.auto_backup(&backups) {
                        // só limpa a lixeira depois que o dia tem cópia de segurança
                        Ok(()) => {
                            if let Err(e) = db.expire_trash() {
                                eprintln!("lixeira: {e}");
                            }
                        }
                        Err(e) => eprintln!("backup: {e}"),
                    }
                }
                std::thread::sleep(std::time::Duration::from_secs(3600));
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_pages, get_page, save_page, delete_page,
            list_rows, get_row, save_row, delete_row,
            list_trash, restore_trash, purge_trash,
            search, get_setting, set_setting, data_path, data_version,
            app_version, check_update, install_update
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar StruturaNotes");
}
