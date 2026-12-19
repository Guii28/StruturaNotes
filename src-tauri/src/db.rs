//! Armazenamento local em um único arquivo SQLite.
//! Páginas (doc / database / dashboard) e linhas de bancos guardam JSON livre,
//! então a interface evolui sem migrações.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Page {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub icon: String,
    /// "doc" | "database" | "dashboard"
    pub kind: String,
    /// JSON: blocos do editor (doc) ou widgets (dashboard).
    pub content: String,
    /// JSON: colunas e visões (database).
    pub schema: String,
    pub sort: f64,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub created: i64,
    #[serde(default)]
    pub updated: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Row {
    pub id: String,
    pub db_id: String,
    /// JSON objeto { columnId: valor }
    pub props: String,
    /// JSON: blocos do corpo da linha (abrir como página).
    pub content: String,
    pub sort: f64,
    #[serde(default)]
    pub created: i64,
    #[serde(default)]
    pub updated: i64,
}

/// Item da lixeira: uma página (com tudo dentro) ou uma linha.
#[derive(Serialize, Clone, Debug)]
pub struct Trash {
    pub id: String,
    /// "page" | "row"
    pub kind: String,
    pub title: String,
    pub icon: String,
    /// Contexto para a lista (planilha da linha, quantos itens dentro).
    pub info: String,
    pub deleted: i64,
}

#[derive(Serialize, Deserialize)]
struct TrashData {
    #[serde(default)]
    pages: Vec<Page>,
    #[serde(default)]
    rows: Vec<Row>,
}

/// Depois desse prazo o item sai da lixeira sozinho.
const TRASH_DAYS: i64 = 30;
/// Quantos backups automáticos (um por dia) são guardados.
const BACKUPS_KEPT: usize = 14;

fn json_err(e: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(e))
}

/// Um lembrete que deve aparecer agora.
pub struct Reminder {
    #[allow(dead_code)]
    pub key: String,
    pub title: String,
    pub body: String,
}

pub struct Db {
    conn: Connection,
    pub path: String,
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl Db {
    pub fn open(file: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(file)?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA foreign_keys=ON;
             CREATE TABLE IF NOT EXISTS pages(
                id TEXT PRIMARY KEY,
                parent_id TEXT,
                title TEXT NOT NULL DEFAULT '',
                icon TEXT NOT NULL DEFAULT '',
                kind TEXT NOT NULL DEFAULT 'doc',
                content TEXT NOT NULL DEFAULT '[]',
                schema TEXT NOT NULL DEFAULT '{}',
                sort REAL NOT NULL DEFAULT 0,
                favorite INTEGER NOT NULL DEFAULT 0,
                created INTEGER NOT NULL,
                updated INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS rows(
                id TEXT PRIMARY KEY,
                db_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
                props TEXT NOT NULL DEFAULT '{}',
                content TEXT NOT NULL DEFAULT '[]',
                sort REAL NOT NULL DEFAULT 0,
                created INTEGER NOT NULL,
                updated INTEGER NOT NULL);
             CREATE INDEX IF NOT EXISTS rows_db ON rows(db_id);
             CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS reminders_sent(key TEXT PRIMARY KEY, at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS trash(
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                icon TEXT NOT NULL DEFAULT '',
                info TEXT NOT NULL DEFAULT '',
                data TEXT NOT NULL,
                deleted INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS assets(
                id TEXT PRIMARY KEY,
                mime TEXT NOT NULL,
                thumb_mime TEXT NOT NULL DEFAULT '',
                w INTEGER NOT NULL,
                h INTEGER NOT NULL,
                created INTEGER NOT NULL,
                thumb BLOB,
                data BLOB NOT NULL);",
        )?;
        Ok(Self { conn, path: file.to_string_lossy().into_owned() })
    }

    fn page_from(r: &rusqlite::Row) -> rusqlite::Result<Page> {
        Ok(Page {
            id: r.get(0)?,
            parent_id: r.get(1)?,
            title: r.get(2)?,
            icon: r.get(3)?,
            kind: r.get(4)?,
            content: r.get(5)?,
            schema: r.get(6)?,
            sort: r.get(7)?,
            favorite: r.get::<_, i64>(8)? != 0,
            created: r.get(9)?,
            updated: r.get(10)?,
        })
    }

    fn row_from(r: &rusqlite::Row) -> rusqlite::Result<Row> {
        Ok(Row {
            id: r.get(0)?,
            db_id: r.get(1)?,
            props: r.get(2)?,
            content: r.get(3)?,
            sort: r.get(4)?,
            created: r.get(5)?,
            updated: r.get(6)?,
        })
    }

    const PAGE_COLS: &'static str =
        "id,parent_id,title,icon,kind,content,schema,sort,favorite,created,updated";
    const ROW_COLS: &'static str = "id,db_id,props,content,sort,created,updated";

    pub fn list_pages(&self) -> rusqlite::Result<Vec<Page>> {
        let mut st = self
            .conn
            .prepare(&format!("SELECT {} FROM pages ORDER BY sort, created", Self::PAGE_COLS))?;
        let v = st.query_map([], Self::page_from)?.collect();
        v
    }

    pub fn get_page(&self, id: &str) -> rusqlite::Result<Option<Page>> {
        self.conn
            .query_row(
                &format!("SELECT {} FROM pages WHERE id=?1", Self::PAGE_COLS),
                [id],
                Self::page_from,
            )
            .optional()
    }

    pub fn save_page(&self, mut p: Page) -> rusqlite::Result<Page> {
        let t = now();
        if p.created == 0 {
            p.created = t;
        }
        p.updated = t;
        self.conn.execute(
            "INSERT INTO pages(id,parent_id,title,icon,kind,content,schema,sort,favorite,created,updated)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
             ON CONFLICT(id) DO UPDATE SET parent_id=?2,title=?3,icon=?4,kind=?5,content=?6,
               schema=?7,sort=?8,favorite=?9,updated=?11",
            params![p.id, p.parent_id, p.title, p.icon, p.kind, p.content, p.schema, p.sort,
                    p.favorite as i64, p.created, p.updated],
        )?;
        Ok(p)
    }

    /// Move a página, as subpáginas (recursivo) e as linhas dos bancos para a lixeira.
    pub fn delete_page(&self, id: &str) -> rusqlite::Result<()> {
        const TREE: &str = "WITH RECURSIVE t(id) AS (SELECT ?1 UNION SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id)";
        let tx = self.conn.unchecked_transaction()?;
        let pages: Vec<Page> = tx
            .prepare(&format!("{TREE} SELECT {} FROM pages WHERE id IN (SELECT id FROM t)", Self::PAGE_COLS))?
            .query_map([id], Self::page_from)?
            .collect::<rusqlite::Result<_>>()?;
        let Some(root) = pages.iter().find(|p| p.id == id).cloned() else { return Ok(()) };
        let rows: Vec<Row> = tx
            .prepare(&format!("{TREE} SELECT {} FROM rows WHERE db_id IN (SELECT id FROM t)", Self::ROW_COLS))?
            .query_map([id], Self::row_from)?
            .collect::<rusqlite::Result<_>>()?;
        let mut info = Vec::new();
        if pages.len() > 1 {
            info.push(format!("{} página(s) dentro", pages.len() - 1));
        }
        if !rows.is_empty() {
            info.push(format!("{} linha(s)", rows.len()));
        }
        Self::put_trash(&tx, "page", &root.id, &root.title, &root.icon, &info.join(", "), &TrashData { pages, rows })?;
        tx.execute(&format!("{TREE} DELETE FROM pages WHERE id IN (SELECT id FROM t)"), [id])?;
        tx.commit()
    }

    fn put_trash(c: &Connection, kind: &str, id: &str, title: &str, icon: &str, info: &str, data: &TrashData) -> rusqlite::Result<()> {
        c.execute(
            "INSERT OR REPLACE INTO trash(id,kind,title,icon,info,data,deleted) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![id, kind, title, icon, info, serde_json::to_string(data).map_err(json_err)?, now()],
        )?;
        Ok(())
    }

    pub fn list_trash(&self) -> rusqlite::Result<Vec<Trash>> {
        let mut st = self
            .conn
            .prepare("SELECT id,kind,title,icon,info,deleted FROM trash ORDER BY deleted DESC")?;
        let v = st
            .query_map([], |r| {
                Ok(Trash { id: r.get(0)?, kind: r.get(1)?, title: r.get(2)?, icon: r.get(3)?, info: r.get(4)?, deleted: r.get(5)? })
            })?
            .collect();
        v
    }

    /// Devolve o item ao lugar. Retorna as linhas restauradas (para refazer os vínculos).
    pub fn restore_trash(&self, id: &str) -> Result<Vec<Row>, String> {
        let e = |x: rusqlite::Error| x.to_string();
        let tx = self.conn.unchecked_transaction().map_err(e)?;
        let data: String = tx
            .query_row("SELECT data FROM trash WHERE id=?1", [id], |r| r.get(0))
            .map_err(e)?;
        let data: TrashData = serde_json::from_str(&data).map_err(|x| x.to_string())?;
        let exists = |pid: &str| -> rusqlite::Result<bool> {
            tx.query_row("SELECT EXISTS(SELECT 1 FROM pages WHERE id=?1)", [pid], |r| r.get(0))
        };
        for p in &data.pages {
            let mut parent = p.parent_id.clone();
            if let Some(pid) = &parent {
                // pai que não volta junto e não existe mais: a página vai para a raiz
                if !data.pages.iter().any(|x| &x.id == pid) && !exists(pid).map_err(e)? {
                    parent = None;
                }
            }
            tx.execute(
                "INSERT OR IGNORE INTO pages(id,parent_id,title,icon,kind,content,schema,sort,favorite,created,updated)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
                params![p.id, parent, p.title, p.icon, p.kind, p.content, p.schema, p.sort, p.favorite as i64, p.created, now()],
            )
            .map_err(e)?;
        }
        for r in &data.rows {
            if !exists(&r.db_id).map_err(e)? {
                return Err("A planilha desta linha também foi excluída. Restaure a planilha primeiro.".into());
            }
            tx.execute(
                "INSERT OR IGNORE INTO rows(id,db_id,props,content,sort,created,updated) VALUES(?1,?2,?3,?4,?5,?6,?7)",
                params![r.id, r.db_id, r.props, r.content, r.sort, r.created, now()],
            )
            .map_err(e)?;
        }
        tx.execute("DELETE FROM trash WHERE id=?1", [id]).map_err(e)?;
        tx.commit().map_err(e)?;
        Ok(data.rows)
    }

    /// Apaga de vez um item da lixeira (ou todos, sem id).
    pub fn purge_trash(&self, id: Option<&str>) -> rusqlite::Result<()> {
        match id {
            Some(id) => self.conn.execute("DELETE FROM trash WHERE id=?1", [id])?,
            None => self.conn.execute("DELETE FROM trash", [])?,
        };
        Ok(())
    }

    pub fn expire_trash(&self) -> rusqlite::Result<()> {
        self.conn
            .execute("DELETE FROM trash WHERE deleted < ?1", [now() - TRASH_DAYS * 86_400_000])?;
        Ok(())
    }

    /// Grava (ou troca) uma imagem do canvas. Miniatura vazia vira NULL.
    #[allow(clippy::too_many_arguments)]
    pub fn put_asset(&self, id: &str, mime: &str, thumb_mime: &str, w: i64, h: i64, data: &[u8], thumb: &[u8]) -> rusqlite::Result<()> {
        let thumb = if thumb.is_empty() { None } else { Some(thumb) };
        self.conn.execute(
            "INSERT OR REPLACE INTO assets(id,mime,thumb_mime,w,h,created,thumb,data) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            rusqlite::params![id, mime, thumb_mime, w, h, now(), thumb, data],
        )?;
        Ok(())
    }

    /// (mime, bytes) da imagem; `thumb` sem miniatura devolve a cheia. Lê só a coluna necessária.
    pub fn get_asset(&self, id: &str, thumb: bool) -> Option<(String, Vec<u8>)> {
        if thumb {
            let t = self.conn
                .query_row("SELECT thumb_mime, thumb FROM assets WHERE id=?1", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<Vec<u8>>>(1)?)))
                .ok();
            if let Some((m, Some(b))) = t { return Some((m, b)); }
        }
        self.conn
            .query_row("SELECT mime, data FROM assets WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .ok()
    }

    /// Apaga imagens com mais de 24 h que nenhuma página, linha ou lixeira cita.
    pub fn sweep_assets(&self) -> rusqlite::Result<usize> {
        self.conn.execute(
            "DELETE FROM assets WHERE created < ?1
               AND NOT EXISTS (SELECT 1 FROM pages WHERE instr(content, assets.id) > 0)
               AND NOT EXISTS (SELECT 1 FROM rows WHERE instr(content, assets.id) > 0)
               AND NOT EXISTS (SELECT 1 FROM trash WHERE instr(data, assets.id) > 0)",
            [now() - 86_400_000],
        )
    }

    /// Uma cópia por dia em `dir` (auto-AAAA-MM-DD.db), guardando as últimas.
    pub fn auto_backup(&self, dir: &Path) -> Result<(), String> {
        let day: String = self
            .conn
            .query_row("SELECT date('now','localtime')", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        let file = dir.join(format!("auto-{day}.db"));
        if file.exists() {
            return Ok(());
        }
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        // grava num temporário: um backup interrompido nunca passa por backup bom
        let tmp = dir.join("auto.tmp");
        let _ = std::fs::remove_file(&tmp);
        self.conn
            .execute("VACUUM INTO ?1", [tmp.to_string_lossy().as_ref()])
            .map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &file).map_err(|e| e.to_string())?;
        // só mexe nos automáticos; os manuais (struturanotes-*.db) ficam
        let mut old: Vec<_> = std::fs::read_dir(dir)
            .map_err(|e| e.to_string())?
            .filter_map(|f| f.ok().map(|f| f.path()))
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("auto-") && n.ends_with(".db"))
            })
            .collect();
        old.sort();
        for p in old.iter().rev().skip(BACKUPS_KEPT) {
            let _ = std::fs::remove_file(p);
        }
        Ok(())
    }

    pub fn list_rows(&self, db_id: &str) -> rusqlite::Result<Vec<Row>> {
        let mut st = self.conn.prepare(&format!(
            "SELECT {} FROM rows WHERE db_id=?1 ORDER BY sort, created",
            Self::ROW_COLS
        ))?;
        let v = st.query_map([db_id], Self::row_from)?.collect();
        v
    }

    pub fn get_row(&self, id: &str) -> rusqlite::Result<Option<Row>> {
        self.conn
            .query_row(
                &format!("SELECT {} FROM rows WHERE id=?1", Self::ROW_COLS),
                [id],
                Self::row_from,
            )
            .optional()
    }

    pub fn save_row(&self, mut r: Row) -> rusqlite::Result<Row> {
        let t = now();
        if r.created == 0 {
            r.created = t;
        }
        r.updated = t;
        self.conn.execute(
            "INSERT INTO rows(id,db_id,props,content,sort,created,updated) VALUES(?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT(id) DO UPDATE SET db_id=?2,props=?3,content=?4,sort=?5,updated=?7",
            params![r.id, r.db_id, r.props, r.content, r.sort, r.created, r.updated],
        )?;
        Ok(r)
    }

    /// Move a linha para a lixeira.
    pub fn delete_row(&self, id: &str) -> rusqlite::Result<()> {
        let Some(row) = self.get_row(id)? else { return Ok(()) };
        let tx = self.conn.unchecked_transaction()?;
        let (db_title, icon): (String, String) = tx.query_row(
            "SELECT title,icon FROM pages WHERE id=?1",
            [&row.db_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let title = serde_json::from_str::<serde_json::Value>(&row.props)
            .ok()
            .and_then(|v| v.get("title").and_then(|t| t.as_str()).map(str::to_owned))
            .unwrap_or_default();
        let info = format!("linha de {db_title}");
        Self::put_trash(&tx, "row", id, &title, &icon, &info, &TrashData { pages: vec![], rows: vec![row] })?;
        tx.execute("DELETE FROM rows WHERE id=?1", [id])?;
        tx.commit()
    }

    /// Busca simples em títulos, conteúdo e propriedades.
    pub fn search(&self, q: &str) -> rusqlite::Result<Vec<serde_json::Value>> {
        let like = format!("%{}%", q.replace('%', "").replace('_', ""));
        let mut out = Vec::new();
        let mut st = self.conn.prepare(
            "SELECT id,title,icon,kind FROM pages WHERE title LIKE ?1 OR content LIKE ?1 LIMIT 30",
        )?;
        for r in st.query_map([&like], |r| {
            Ok(serde_json::json!({"type":"page","id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,
                "icon":r.get::<_,String>(2)?,"kind":r.get::<_,String>(3)?}))
        })? {
            out.push(r?);
        }
        let mut st = self.conn.prepare(
            "SELECT r.id,r.db_id,r.props,p.title,p.icon FROM rows r JOIN pages p ON p.id=r.db_id
             WHERE r.props LIKE ?1 OR r.content LIKE ?1 LIMIT 30",
        )?;
        for r in st.query_map([&like], |r| {
            Ok(serde_json::json!({"type":"row","id":r.get::<_,String>(0)?,"db_id":r.get::<_,String>(1)?,
                "props":r.get::<_,String>(2)?,"db_title":r.get::<_,String>(3)?,"db_icon":r.get::<_,String>(4)?}))
        })? {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_setting(&self, key: &str) -> rusqlite::Result<Option<String>> {
        self.conn
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0))
            .optional()
    }

    pub fn set_setting(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2",
            params![key, value],
        )?;
        Ok(())
    }

    /// Lembretes que já devem tocar: bancos com Data (prazo), Hora e Avisar, e a linha não está feita.
    /// Cada lembrete sai uma vez só (fica marcado em reminders_sent).
    pub fn due_reminders(&self) -> rusqlite::Result<Vec<Reminder>> {
        let mut out = Vec::new();
        let dbs: Vec<(String, String, String)> = {
            let mut st = self.conn.prepare("SELECT id, title, schema FROM pages WHERE kind='database'")?;
            let v = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<_, _>>()?;
            v
        };
        for (db_id, db_title, schema) in dbs {
            let sc: serde_json::Value = match serde_json::from_str(&schema) { Ok(v) => v, Err(_) => continue };
            let Some(cols) = sc["columns"].as_array() else { continue };
            let id_of = |f: &dyn Fn(&serde_json::Value) -> bool| cols.iter().find(|c| f(c)).and_then(|c| c["id"].as_str().map(String::from));
            let date = id_of(&|c| c["type"] == "date" && c["deadline"] == true);
            let time = id_of(&|c| c["type"] == "time");
            let avisar_col = cols.iter().find(|c| c["type"] == "select" && c["name"].as_str().map_or(false, |n| n.to_lowercase() == "avisar"));
            let done = id_of(&|c| c["type"] == "checkbox");
            let (Some(date), Some(time), Some(avisar_col)) = (date, time, avisar_col) else { continue };
            let avisar = avisar_col["id"].as_str().unwrap_or("").to_string();
            let mut st = self.conn.prepare("SELECT id, props FROM rows WHERE db_id=?1")?;
            let rows: Vec<(String, String)> = st.query_map([&db_id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
            for (rid, props) in rows {
                let p: serde_json::Value = match serde_json::from_str(&props) { Ok(v) => v, Err(_) => continue };
                if let Some(d) = &done { if p[d.as_str()] == true { continue } }
                let (Some(day), Some(hhmm), Some(opt)) = (p[date.as_str()].as_str(), p[time.as_str()].as_str(), p[avisar.as_str()].as_str()) else { continue };
                if day.len() < 10 { continue }
                let name = avisar_col["options"].as_array().and_then(|o| o.iter().find(|x| x["id"] == opt)).and_then(|x| x["name"].as_str()).unwrap_or("").to_lowercase();
                let (minutes, when) = if name.contains("1 dia") { (1440, "Amanhã") } else if name.contains("1 hora") { (60, "Em 1 hora") }
                    else if name.contains("30") { (30, "Em 30 min") } else if name.contains("10") { (10, "Em 10 min") }
                    else if name.contains("hor") { (0, "Agora") } else { continue };
                let (event, now): (i64, i64) = self.conn.query_row(
                    "SELECT CAST(strftime('%s', ?1, 'utc') AS INTEGER), CAST(strftime('%s','now') AS INTEGER)",
                    [format!("{} {}:00", &day[..10], hhmm)], |r| Ok((r.get(0)?, r.get(1)?)))?;
                let fire = event - minutes * 60;
                // toca a partir da hora do aviso e até 2 h depois do compromisso (depois disso já não adianta)
                if now < fire || now > event + 2 * 3600 { continue }
                let key = format!("{rid}:{day}:{hhmm}:{minutes}");
                let fresh = self.conn.execute("INSERT OR IGNORE INTO reminders_sent(key, at) VALUES(?1, ?2)", params![key, now])?;
                if fresh == 0 { continue }
                let title = p["title"].as_str().filter(|t| !t.trim().is_empty()).unwrap_or("Sem título").to_string();
                out.push(Reminder { key, title, body: format!("{when} · às {hhmm} · {db_title}") });
            }
        }
        self.conn.execute("DELETE FROM reminders_sent WHERE at < CAST(strftime('%s','now') AS INTEGER) - 7*86400", [])?;
        Ok(out)
    }

    /// Muda quando OUTRO processo grava no arquivo (ex.: uma IA usando a skill).
    pub fn data_version(&self) -> rusqlite::Result<i64> {
        self.conn.query_row("PRAGMA data_version", [], |r| r.get(0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(id: &str, parent: Option<&str>, kind: &str) -> Page {
        Page { id: id.into(), parent_id: parent.map(Into::into), title: id.into(), icon: String::new(), kind: kind.into(),
               content: "[]".into(), schema: "{}".into(), sort: 0.0, favorite: true, created: 0, updated: 0 }
    }
    fn row(id: &str, db: &str) -> Row {
        Row { id: id.into(), db_id: db.into(), props: r#"{"title":"L"}"#.into(), content: "[]".into(), sort: 0.0, created: 0, updated: 0 }
    }

    #[test]
    fn lembretes_tocam_uma_vez() {
        let dir = std::env::temp_dir().join(format!("sn-test-rem-{}", now()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Db::open(&dir.join("t.db")).unwrap();
        let mut ag = page("ag", None, "database");
        ag.schema = r#"{"columns":[{"id":"title","type":"title"},{"id":"d","type":"date","deadline":true},{"id":"h","type":"time"},
            {"id":"f","type":"checkbox"},{"id":"a","name":"Avisar","type":"select","options":[{"id":"o0","name":"No horário"},{"id":"o1","name":"10 min antes"}]}]}"#.into();
        db.save_page(ag).unwrap();
        let at = |mins: i64| -> (String, String) {
            db.conn.query_row(&format!("SELECT strftime('%Y-%m-%d','now','localtime','{mins:+} minutes'), strftime('%H:%M','now','localtime','{mins:+} minutes')"), [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap()
        };
        let mk = |id: &str, mins: i64, opt: &str, feito: bool| {
            let (d, h) = at(mins);
            let mut r = row(id, "ag");
            r.props = format!(r#"{{"title":"T {id}","d":"{d}","h":"{h}","a":"{opt}","f":{feito}}}"#);
            db.save_row(r).unwrap();
        };
        mk("em5", 5, "o1", false);       // avisar 10 min antes, faltam 5: já deve tocar
        mk("em60", 60, "o1", false);     // faltam 60: ainda não
        mk("feito", 5, "o1", true);      // já feito: nunca
        mk("agora", 0, "o0", false);     // no horário: toca
        mk("velho", -300, "o0", false);  // 5 h atrás: já perdeu a graça
        let first = db.due_reminders().unwrap();
        let mut names: Vec<_> = first.iter().map(|r| r.title.clone()).collect();
        names.sort();
        assert_eq!(names, vec!["T agora", "T em5"]);
        assert!(first.iter().any(|r| r.body.starts_with("Em 10 min")));
        assert!(db.due_reminders().unwrap().is_empty(), "não repete");
    }

    #[test]
    fn lixeira_e_backup() {
        let dir = std::env::temp_dir().join(format!("sn-test-{}", now()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Db::open(&dir.join("t.db")).unwrap();
        db.save_page(page("pasta", None, "folder")).unwrap();
        db.save_page(page("banco", Some("pasta"), "database")).unwrap();
        db.save_row(row("l1", "banco")).unwrap();

        // linha: sai e volta
        db.delete_row("l1").unwrap();
        assert!(db.get_row("l1").unwrap().is_none());
        assert_eq!(db.list_trash().unwrap()[0].title, "L");
        assert_eq!(db.restore_trash("l1").unwrap().len(), 1);
        assert!(db.get_row("l1").unwrap().is_some());

        // linha cuja planilha também foi excluída: avisa e não perde
        db.delete_row("l1").unwrap();
        db.delete_page("pasta").unwrap();
        assert!(db.list_pages().unwrap().is_empty());
        assert!(db.restore_trash("l1").is_err());
        assert_eq!(db.list_trash().unwrap().len(), 2);
        db.restore_trash("pasta").unwrap();
        db.restore_trash("l1").unwrap();
        assert_eq!(db.list_pages().unwrap().len(), 2);
        assert!(db.get_page("banco").unwrap().unwrap().favorite);
        assert!(db.list_trash().unwrap().is_empty());

        // subpágina restaurada sem o pai vai para a raiz
        db.delete_page("banco").unwrap();
        db.delete_page("pasta").unwrap();
        db.restore_trash("banco").unwrap();
        assert_eq!(db.get_page("banco").unwrap().unwrap().parent_id, None);
        assert_eq!(db.list_rows("banco").unwrap().len(), 1);

        // backup: um por dia, apaga só os automáticos antigos
        let b = dir.join("backups");
        std::fs::create_dir_all(&b).unwrap();
        for i in 1..=20 { std::fs::write(b.join(format!("auto-2000-01-{i:02}.db")), "x").unwrap(); }
        std::fs::write(b.join("struturanotes-manual.db"), "x").unwrap();
        db.auto_backup(&b).unwrap();
        db.auto_backup(&b).unwrap();
        let names: Vec<String> = std::fs::read_dir(&b).unwrap().map(|f| f.unwrap().file_name().into_string().unwrap()).collect();
        assert_eq!(names.iter().filter(|n| n.starts_with("auto-")).count(), BACKUPS_KEPT);
        assert!(names.contains(&"struturanotes-manual.db".to_string()));
        let newest = names.iter().filter(|n| n.starts_with("auto-")).max().unwrap();
        assert_eq!(Db::open(&b.join(newest)).unwrap().list_rows("banco").unwrap().len(), 1);
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn imagens_do_canvas() {
        let dir = std::env::temp_dir().join(format!("sn-test-asset-{}", now()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("t.db");
        // banco antigo, sem a tabela, abre normalmente
        {
            let c = Connection::open(&f).unwrap();
            c.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);").unwrap();
        }
        let db = Db::open(&f).unwrap();
        db.put_asset("a1", "image/webp", "image/webp", 10, 5, b"cheia", b"mini").unwrap();
        db.put_asset("sem-mini", "image/png", "", 1, 1, b"png", b"").unwrap();
        assert_eq!(db.get_asset("a1", false), Some(("image/webp".into(), b"cheia".to_vec())));
        assert_eq!(db.get_asset("a1", true), Some(("image/webp".into(), b"mini".to_vec())));
        assert_eq!(db.get_asset("sem-mini", true), Some(("image/png".into(), b"png".to_vec())));
        assert!(db.get_asset("nada", false).is_none());

        // sweep: antigos citados ficam; antigos órfãos saem; recentes ficam
        let old = now() - 2 * 86_400_000;
        for id in ["em-pagina", "na-lixeira", "orfao-antigo", "orfao-recente", "em-linha"] {
            db.put_asset(id, "image/png", "", 1, 1, b"x", b"").unwrap();
            if id != "orfao-recente" { db.conn.execute("UPDATE assets SET created=?1 WHERE id=?2", rusqlite::params![old, id]).unwrap(); }
        }
        let mut p = page("cv", None, "canvas");
        p.content = r#"{"nodes":[{"id":"n","type":"image","asset":"em-pagina"}],"edges":[]}"#.into();
        db.save_page(p).unwrap();
        db.save_page(page("bd", None, "database")).unwrap();
        let mut r = row("r1", "bd");
        r.content = r#"[{"asset":"em-linha"}]"#.into();
        db.save_row(r).unwrap();
        let mut p2 = page("cv2", None, "canvas");
        p2.content = r#"{"nodes":[{"asset":"na-lixeira"}]}"#.into();
        db.save_page(p2).unwrap();
        db.delete_page("cv2").unwrap();
        assert_eq!(db.sweep_assets().unwrap(), 1);
        for (id, vivo) in [("em-pagina", true), ("na-lixeira", true), ("em-linha", true), ("orfao-recente", true), ("orfao-antigo", false)] {
            assert_eq!(db.get_asset(id, false).is_some(), vivo, "{id}");
        }
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Lê uma lixeira gravada pela skill (sn.py), quando o teste recebe o arquivo.
    #[test]
    fn restaura_lixeira_da_skill() {
        let Ok(file) = std::env::var("SN_TEST_DB") else { return };
        let db = Db::open(Path::new(&file)).unwrap();
        let items = db.list_trash().unwrap();
        assert!(!items.is_empty());
        // planilhas/páginas antes das linhas
        for t in items.iter().filter(|t| t.kind == "page").chain(items.iter().filter(|t| t.kind == "row")) {
            db.restore_trash(&t.id).unwrap();
        }
        assert!(db.list_trash().unwrap().is_empty());
    }
}
