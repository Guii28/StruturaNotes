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
             CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);",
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

    /// Apaga a página, as subpáginas (recursivo) e as linhas dos bancos.
    pub fn delete_page(&self, id: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "WITH RECURSIVE t(id) AS (SELECT ?1 UNION ALL SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id)
             DELETE FROM pages WHERE id IN (SELECT id FROM t)",
            [id],
        )?;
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

    pub fn delete_row(&self, id: &str) -> rusqlite::Result<()> {
        self.conn.execute("DELETE FROM rows WHERE id=?1", [id])?;
        Ok(())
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

    /// Muda quando OUTRO processo grava no arquivo (ex.: uma IA usando a skill).
    pub fn data_version(&self) -> rusqlite::Result<i64> {
        self.conn.query_row("PRAGMA data_version", [], |r| r.get(0))
    }
}
