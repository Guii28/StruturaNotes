#!/usr/bin/env python3
"""sn.py: ler, criar e editar os dados do StruturaNotes direto no arquivo SQLite.

Só biblioteca padrão do Python 3.8+. Saída em JSON (UTF-8).
Uso: python sn.py <comando> [opções]      ->  python sn.py --help

O app aberto percebe as mudanças sozinho em ~2 s (versão 0.1.2 ou mais nova).
"""
import argparse, html, json, os, re, shutil, sqlite3, sys, time, uuid
from datetime import datetime

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

APP_ID = "com.strutura.notes"
KINDS = ("doc", "database", "dashboard", "folder", "canvas")
COLORS = ["gray", "blue", "green", "orange", "purple", "pink", "yellow", "red", "brown"]
COL_TYPES = ("title", "text", "number", "select", "multi_select", "status", "date", "time", "checkbox",
             "url", "relation", "rollup", "formula", "created", "updated")
COMPUTED = ("rollup", "formula", "created", "updated")
VIEW_TYPES = ("table", "kanban", "list", "gallery", "calendar")
WIDGET_TYPES = ("kpi", "bar", "donut", "progress", "list", "view", "agenda")


# ------------------------------------------------------------------ util
def fail(msg, code=1):
    print(json.dumps({"ok": False, "error": msg}, ensure_ascii=False), file=sys.stderr)
    sys.exit(code)


def out(obj):
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def now_ms():
    return int(time.time() * 1000)


def uid():
    return str(uuid.uuid4())


def norm(s):
    import unicodedata
    s = unicodedata.normalize("NFD", str(s or "").strip().lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def default_db_path():
    env = os.environ.get("STRUTURANOTES_DB")
    if env:
        return env
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or os.path.expanduser("~\\AppData\\Roaming")
    elif sys.platform == "darwin":
        base = os.path.expanduser("~/Library/Application Support")
    else:
        base = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
    return os.path.join(base, APP_ID, "struturanotes.db")


# ------------------------------------------------------------------ banco
class Store:
    def __init__(self, path):
        if not os.path.exists(path):
            fail(f"Arquivo não encontrado: {path}. Abra o StruturaNotes uma vez ou passe --file.")
        self.path = path
        self.c = sqlite3.connect(path, timeout=10)
        self.c.row_factory = sqlite3.Row
        self.c.execute("PRAGMA foreign_keys=ON")
        self.c.execute("PRAGMA busy_timeout=10000")

    # --- lixeira (a mesma do app)
    def to_trash(self, kind, id_, title, icon, info, pages, rows):
        self.c.execute("CREATE TABLE IF NOT EXISTS trash(id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', "
                       "icon TEXT NOT NULL DEFAULT '', info TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, deleted INTEGER NOT NULL)")
        data = {"pages": [dict(p, favorite=bool(p["favorite"])) for p in pages], "rows": [dict(r) for r in rows]}
        self.c.execute("INSERT OR REPLACE INTO trash VALUES(?,?,?,?,?,?,?)",
                       (id_, kind, title, icon, info, json.dumps(data, ensure_ascii=False), now_ms()))

    # --- páginas
    def pages(self):
        return [self._page(r) for r in self.c.execute("SELECT * FROM pages ORDER BY sort, created")]

    def _page(self, r):
        p = dict(r)
        default = {"widgets": []} if p["kind"] == "dashboard" else {"nodes": [], "edges": []} if p["kind"] == "canvas" else []
        p["content"] = _loads(p["content"], default)
        p["schema"] = _loads(p["schema"], {})
        p["favorite"] = bool(p["favorite"])
        return p

    def page(self, ref, kind=None):
        """Acha por id exato, ou por título (sem acento/maiúsculas). Erro se ambíguo."""
        r = self.c.execute("SELECT * FROM pages WHERE id=?", (ref,)).fetchone()
        if r:
            p = self._page(r)
        else:
            cands = [p for p in self.pages() if norm(p["title"]) == norm(ref) and (not kind or p["kind"] == kind)]
            if not cands:
                fail(f"Página não encontrada: {ref}")
            if len(cands) > 1:
                fail(f"Mais de uma página chamada '{ref}': " + ", ".join(f"{p['id']} ({p['kind']})" for p in cands) + ". Use o id.")
            p = cands[0]
        if kind and p["kind"] != kind:
            fail(f"'{p['title']}' é {p['kind']}, não {kind}.")
        return p

    def save_page(self, p):
        t = now_ms()
        p.setdefault("created", 0)
        if not p["created"]:
            p["created"] = t
        p["updated"] = t
        self.c.execute(
            """INSERT INTO pages(id,parent_id,title,icon,kind,content,schema,sort,favorite,created,updated)
               VALUES(?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,title=excluded.title,icon=excluded.icon,
               kind=excluded.kind,content=excluded.content,schema=excluded.schema,sort=excluded.sort,
               favorite=excluded.favorite,updated=excluded.updated""",
            (p["id"], p.get("parent_id"), p.get("title", ""), p.get("icon", ""), p["kind"],
             json.dumps(p.get("content", []), ensure_ascii=False), json.dumps(p.get("schema", {}), ensure_ascii=False),
             float(p.get("sort", t)), int(bool(p.get("favorite"))), p["created"], p["updated"]))
        return p

    def next_sort(self, parent_id):
        r = self.c.execute("SELECT MAX(sort) FROM pages WHERE parent_id IS ?", (parent_id,)).fetchone()[0]
        return (r or 0) + 1

    # --- linhas
    def _row(self, r):
        x = dict(r)
        x["props"] = _loads(x["props"], {})
        x["content"] = _loads(x["content"], [])
        return x

    def rows(self, db_id):
        return [self._row(r) for r in self.c.execute("SELECT * FROM rows WHERE db_id=? ORDER BY sort, created", (db_id,))]

    def row(self, rid):
        r = self.c.execute("SELECT * FROM rows WHERE id=?", (rid,)).fetchone()
        if not r:
            fail(f"Linha não encontrada: {rid}")
        return self._row(r)

    def save_row(self, r):
        t = now_ms()
        if not r.get("created"):
            r["created"] = t
        r["updated"] = t
        self.c.execute(
            """INSERT INTO rows(id,db_id,props,content,sort,created,updated) VALUES(?,?,?,?,?,?,?)
               ON CONFLICT(id) DO UPDATE SET db_id=excluded.db_id,props=excluded.props,content=excluded.content,
               sort=excluded.sort,updated=excluded.updated""",
            (r["id"], r["db_id"], json.dumps(r.get("props", {}), ensure_ascii=False),
             json.dumps(r.get("content", []), ensure_ascii=False), float(r.get("sort", t)), r["created"], r["updated"]))
        return r

    def next_row_sort(self, db_id):
        r = self.c.execute("SELECT MAX(sort) FROM rows WHERE db_id=?", (db_id,)).fetchone()[0]
        return (r or 0) + 1

    def commit(self):
        self.c.commit()


def _loads(s, default):
    try:
        return json.loads(s) if s else default
    except Exception:
        return default


# ------------------------------------------------------------------ markdown <-> blocos
INLINE = [
    (re.compile(r"\*\*(.+?)\*\*"), r"<b>\1</b>"),
    (re.compile(r"__(.+?)__"), r"<u>\1</u>"),
    (re.compile(r"~~(.+?)~~"), r"<s>\1</s>"),
    (re.compile(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)"), r"<i>\1</i>"),
    (re.compile(r"`([^`]+)`"), r"<code>\1</code>"),
    (re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)"), r'<a href="\2">\1</a>'),
    (re.compile(r"\{(" + "|".join(COLORS) + r"):(.+?)\}"), r'<span data-c="\1">\2</span>'),
]


def md_inline(text):
    s = html.escape(text, quote=False)
    for rx, rep in INLINE:
        s = rx.sub(rep, s)
    return s


def blk(t, h="", **kw):
    b = {"id": uid(), "type": t, "html": h}
    b.update(kw)
    return b


def md_to_blocks(md):
    """Markdown simples -> blocos do editor. Extras: '> 💡 texto' vira destaque (callout);
    '{orange:texto}' pinta o texto; '[[db:Nome do banco]]' embute um banco; '[[Página]]' cria link."""
    out_, lines, i = [], md.replace("\r\n", "\n").split("\n"), 0
    while i < len(lines):
        ln = lines[i]
        st = ln.strip()
        indent = (len(ln) - len(ln.lstrip(" "))) // 2
        extra = {"indent": indent} if indent else {}
        if not st:
            i += 1
            continue
        if st.startswith("```"):
            lang, buf = st[3:].strip(), []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                buf.append(lines[i])
                i += 1
            out_.append(blk("code", html.escape("\n".join(buf), quote=False), **({"lang": lang} if lang else {})))
            i += 1
            continue
        m = re.match(r"^(#{1,3})\s+(.*)$", st)
        if m:
            out_.append(blk("h" + str(len(m.group(1))), md_inline(m.group(2))))
        elif re.match(r"^(-{3,}|\*{3,})$", st):
            out_.append(blk("divider"))
        elif re.match(r"^[-*]\s+\[( |x|X)\]\s*", st):
            m = re.match(r"^[-*]\s+\[( |x|X)\]\s*(.*)$", st)
            out_.append(blk("todo", md_inline(m.group(2)), checked=m.group(1).lower() == "x", **extra))
        elif re.match(r"^[-*]\s+", st):
            out_.append(blk("bullet", md_inline(re.sub(r"^[-*]\s+", "", st)), **extra))
        elif re.match(r"^\d+[.)]\s+", st):
            out_.append(blk("number", md_inline(re.sub(r"^\d+[.)]\s+", "", st)), **extra))
        elif st.startswith(">"):
            body = st[1:].strip()
            m = re.match(r"^(\S)\s+(.*)$", body)
            if m and not m.group(1).isalnum() and ord(m.group(1)[0]) > 0x2000:
                out_.append(blk("callout", md_inline(m.group(2)), icon=m.group(1)))
            else:
                out_.append(blk("quote", md_inline(body)))
        else:
            out_.append(blk("p", md_inline(st), **extra))
        i += 1
    return out_


def resolve_embeds(store, blocks):
    """Troca '[[db:Nome]]' (sozinho no parágrafo) por banco embutido e '[[Título]]' por link de página."""
    res = []
    for b in blocks:
        if b["type"] == "p":
            m = re.fullmatch(r"\[\[db:(.+?)(?:\|(.+?))?\]\]", html.unescape(b["html"]).strip())
            if m:
                db = store.page(m.group(1).strip(), "database")
                view = _find_view(db, m.group(2)) if m.group(2) else (db["schema"].get("views") or [{}])[0]
                res.append(blk("database_view", "", dbId=db["id"], viewId=view.get("id")))
                continue
            m = re.fullmatch(r"\[\[(.+?)\]\]", html.unescape(b["html"]).strip())
            if m:
                p = store.page(m.group(1).strip())
                res.append(blk("page_link", "", pageId=p["id"]))
                continue
        res.append(b)
    return res


TAG_MD = [(r"</?b>", "**"), (r"</?u>", "__"), (r"</?s>", "~~"), (r"</?i>", "*"), (r"</?code>", "`")]


def html_to_md(h):
    s = h or ""
    s = re.sub(r'<a href="([^"]+)">(.*?)</a>', r"[\2](\1)", s)
    s = re.sub(r'<span data-c="(\w+)"[^>]*>(.*?)</span>', r"{\1:\2}", s)
    for rx, rep in TAG_MD:
        s = re.sub(rx, rep, s)
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    return html.unescape(s)


def blocks_to_md(store, blocks, depth=0):
    lines, n = [], 0
    for b in blocks or []:
        t, txt = b.get("type"), html_to_md(b.get("html", ""))
        pad = "  " * (b.get("indent", 0) + depth)
        n = n + 1 if t == "number" else 0
        if t in ("h1", "h2", "h3"):
            lines.append("#" * int(t[1]) + " " + txt)
        elif t == "todo":
            lines.append(f"{pad}- [{'x' if b.get('checked') else ' '}] {txt}")
        elif t == "bullet":
            lines.append(f"{pad}- {txt}")
        elif t == "number":
            lines.append(f"{pad}{n}. {txt}")
        elif t == "quote":
            lines.append("> " + txt)
        elif t == "callout":
            lines.append(f"> {b.get('icon', '💡')} {txt}")
        elif t == "divider":
            lines.append("---")
        elif t == "code":
            lines.append("```" + b.get("lang", "") + "\n" + txt + "\n```")
        elif t == "toggle":
            lines.append(f"{pad}▸ {txt}")
            lines.append(blocks_to_md(store, b.get("children", []), depth + 1))
        elif t == "page_link":
            p = store.c.execute("SELECT title FROM pages WHERE id=?", (b.get("pageId"),)).fetchone()
            lines.append(f"[[{p['title'] if p else '?'}]]")
        elif t == "database_view":
            p = store.c.execute("SELECT title FROM pages WHERE id=?", (b.get("dbId"),)).fetchone()
            lines.append(f"[[db:{p['title'] if p else '?'}]]")
        else:
            lines.append(pad + txt)
    return "\n".join(x for x in lines if x is not None)


# ------------------------------------------------------------------ colunas e valores
def _find_col(db, name):
    cols = db["schema"].get("columns", [])
    for c in cols:
        if c["id"] == name:
            return c
    for c in cols:
        if norm(c["name"]) == norm(name):
            return c
    if norm(name) in ("title", "titulo", "nome"):
        return next((c for c in cols if c["type"] == "title"), None)
    return None


def _find_view(db, name):
    for v in db["schema"].get("views", []):
        if v["id"] == name or norm(v["name"]) == norm(name):
            return v
    fail(f"Visão não encontrada: {name}")


def _option(col, name, create=True):
    if name is None or name == "":
        return None
    for o in col.get("options", []):
        if o["id"] == name or norm(o["name"]) == norm(name):
            return o["id"]
    if not create:
        fail(f"Opção '{name}' não existe em '{col['name']}'.")
    used = [o.get("color") for o in col.get("options", [])]
    color = next((c for c in COLORS if c not in used), COLORS[len(used) % len(COLORS)])
    o = {"id": uid(), "name": str(name), "color": color}
    col.setdefault("options", []).append(o)
    return o["id"]


def _num(v):
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return v
    s = str(v).replace("R$", "").replace("%", "").replace(" ", "").strip()
    if "," in s:  # 1.234,56
        s = s.replace(".", "").replace(",", ".")
    try:
        f = float(s)
        return int(f) if f.is_integer() else f
    except ValueError:
        fail(f"Número inválido: {v}")


def _date(v):
    if v in (None, ""):
        return None
    s = str(v).strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d/%m/%y", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M"):
        try:
            d = datetime.strptime(s, fmt)
            return d.strftime("%Y-%m-%dT%H:%M") if "H" in fmt else d.strftime("%Y-%m-%d")
        except ValueError:
            pass
    fail(f"Data inválida: {v} (use AAAA-MM-DD ou DD/MM/AAAA)")


def _list(v):
    if v is None or v == "":
        return []
    if isinstance(v, list):
        return v
    return [x.strip() for x in str(v).split(",") if x.strip()]


def to_value(store, db, col, v):
    t = col["type"]
    if t in COMPUTED:
        fail(f"'{col['name']}' é {t}: é calculada pelo app, não dá para gravar.")
    if t in ("title", "text", "url"):
        return None if v is None else str(v)
    if t == "number":
        return _num(v)
    if t in ("select", "status"):
        return _option(col, v)
    if t == "multi_select":
        return [_option(col, x) for x in _list(v)]
    if t == "date":
        return _date(v)
    if t == "time":
        m = re.match(r"^\s*(\d{1,2})\s*(?:[:hH]\s*(\d{1,2}))?\s*(?:h|hs)?\s*$", str(v))
        if not m or int(m.group(1)) > 23 or int(m.group(2) or 0) > 59:
            fail(f"Hora inválida em '{col['name']}': {v!r} (use 15:30)")
        return f"{int(m.group(1)):02d}:{int(m.group(2) or 0):02d}"
    if t == "checkbox":
        return v if isinstance(v, bool) else norm(v) in ("1", "true", "sim", "s", "x", "yes", "y", "ok", "feito")
    if t == "relation":
        tgt = col.get("targetDb")
        if not tgt:
            fail(f"Relação '{col['name']}' sem banco de destino.")
        trows = store.rows(tgt)
        ids = []
        for x in _list(v):
            hit = [r for r in trows if r["id"] == x] or [r for r in trows if norm(r["props"].get("title")) == norm(x)]
            if not hit:
                fail(f"'{x}' não existe no banco ligado à coluna '{col['name']}'.")
            if len(hit) > 1:
                fail(f"'{x}' aparece mais de uma vez no banco ligado; use o id da linha.")
            ids.append(hit[0]["id"])
        return ids
    fail(f"Tipo desconhecido: {t}")


def sync_pair(store, db, row, col, old_ids, new_ids):
    """Relação de mão dupla: espelha a mudança na coluna par do outro banco (igual ao app)."""
    if not (col.get("twoWay") and col.get("pairedCol") and col.get("targetDb")):
        return
    pc = col["pairedCol"]
    for rid in set(new_ids) - set(old_ids):
        t = store.row(rid)
        arr = t["props"].get(pc) if isinstance(t["props"].get(pc), list) else []
        if row["id"] not in arr:
            t["props"][pc] = arr + [row["id"]]
            store.save_row(t)
    for rid in set(old_ids) - set(new_ids):
        r = store.c.execute("SELECT id FROM rows WHERE id=?", (rid,)).fetchone()
        if not r:
            continue
        t = store.row(rid)
        arr = [x for x in (t["props"].get(pc) or []) if x != row["id"]]
        if arr:
            t["props"][pc] = arr
        else:
            t["props"].pop(pc, None)
        store.save_row(t)


def set_props(store, db, row, values):
    schema_changed = False
    for name, v in values.items():
        col = _find_col(db, name)
        if not col:
            fail(f"Coluna '{name}' não existe em '{db['title']}'. Colunas: " + ", ".join(c["name"] for c in db["schema"]["columns"]))
        n_opts = len(col.get("options", []))
        old = row["props"].get(col["id"])
        val = to_value(store, db, col, v)
        if val is None or val == []:
            row["props"].pop(col["id"], None)
        else:
            row["props"][col["id"]] = val
        if len(col.get("options", [])) != n_opts:
            schema_changed = True
        if col["type"] == "relation":
            row["_sync"] = row.get("_sync", []) + [(col, old if isinstance(old, list) else [], val or [])]
    if schema_changed:
        store.save_page(db)
    syncs = row.pop("_sync", [])
    store.save_row(row)
    for col, old, new in syncs:
        sync_pair(store, db, row, col, old, new)
    return row


def readable(store, db, row, cache):
    """Linha com nomes legíveis: opções por nome, relações por título, rollups calculados."""
    res = {"id": row["id"]}
    for c in db["schema"].get("columns", []):
        v = row["props"].get(c["id"])
        t = c["type"]
        if t == "title":
            res[c["name"]] = v or ""
        elif t in ("select", "status"):
            o = next((o for o in c.get("options", []) if o["id"] == v), None)
            res[c["name"]] = o["name"] if o else None
        elif t == "multi_select":
            res[c["name"]] = [o["name"] for o in c.get("options", []) if o["id"] in (v or [])]
        elif t == "relation":
            res[c["name"]] = [_title_of(store, x, cache) for x in (v or [])]
        elif t == "rollup":
            res[c["name"]] = _rollup(store, db, row, c, cache)
        elif t == "formula":
            res[c["name"]] = {"formula": c.get("expr", ""), "nota": "calculada no app"}
        elif t == "created":
            res[c["name"]] = datetime.fromtimestamp(row["created"] / 1000).strftime("%Y-%m-%d %H:%M")
        elif t == "updated":
            res[c["name"]] = datetime.fromtimestamp(row["updated"] / 1000).strftime("%Y-%m-%d %H:%M")
        else:
            res[c["name"]] = v
    return res


def _title_of(store, rid, cache):
    if rid not in cache:
        r = store.c.execute("SELECT props FROM rows WHERE id=?", (rid,)).fetchone()
        cache[rid] = (_loads(r["props"], {}).get("title") or "(sem título)") if r else "(apagada)"
    return cache[rid]


def _rollup(store, db, row, c, cache):
    rel = _find_col(db, c.get("relationCol") or "")
    if not rel or not rel.get("targetDb"):
        return None
    tdb = store.page(rel["targetDb"])
    tcol = _find_col(tdb, c.get("targetCol") or "") if c.get("targetCol") else None
    vals = []
    for rid in row["props"].get(rel["id"]) or []:
        r = store.c.execute("SELECT props FROM rows WHERE id=?", (rid,)).fetchone()
        if r:
            vals.append(_loads(r["props"], {}).get(tcol["id"]) if tcol else 1)
    fn = c.get("fn", "count")
    nums = [x for x in vals if isinstance(x, (int, float)) and not isinstance(x, bool)]
    if fn == "count":
        return len(vals)
    if fn == "sum":
        return sum(nums)
    if fn == "avg":
        return sum(nums) / len(nums) if nums else None
    if fn == "min":
        return min(nums) if nums else None
    if fn == "max":
        return max(nums) if nums else None
    if fn == "percent_checked":
        return round(100 * sum(1 for x in vals if x) / len(vals), 1) if vals else 0
    return vals


def make_column(store, db, spec):
    """spec: {name, type, options?: [nomes], format?, expr?, target?: banco, twoWay?, relation?, of?, fn?}"""
    t = spec.get("type", "text")
    if t not in COL_TYPES or t == "title":
        fail(f"Tipo de coluna inválido: {t}. Use: " + ", ".join(x for x in COL_TYPES if x != "title"))
    if _find_col(db, spec["name"]):
        fail(f"Já existe a coluna '{spec['name']}' em '{db['title']}'.")
    col = {"id": uid(), "name": spec["name"], "type": t, "width": spec.get("width", 180)}
    if t in ("select", "multi_select", "status"):
        col["options"] = []
        opts = spec.get("options")
        if opts is None and t == "status":
            opts = ["A fazer", "Em andamento", "Concluído"]
        for o in opts or []:
            if isinstance(o, dict):
                col["options"].append({"id": uid(), "name": o["name"], "color": o.get("color") or COLORS[len(col["options"]) % len(COLORS)]})
            else:
                _option(col, o)
    if t == "number":
        col["format"] = spec.get("format", "number")  # number | integer | real (R$) | percent
    if t == "formula":
        if not spec.get("expr"):
            fail("Fórmula precisa de 'expr', ex.: prop(\"Valor\") * 2")
        col["expr"] = spec["expr"]
        if spec.get("format"):
            col["format"] = spec["format"]
    if t == "relation":
        tgt = store.page(spec.get("target") or spec.get("targetDb") or fail("Relação precisa de 'target' (banco de destino)."), "database")
        col["targetDb"] = tgt["id"]
        if spec.get("twoWay", True) and tgt["id"] != db["id"]:
            pc = {"id": uid(), "name": spec.get("back_name") or _unique_name(tgt, db["title"] or "Relação"), "type": "relation",
                  "targetDb": db["id"], "twoWay": True, "pairedCol": col["id"], "width": 200}
            col["twoWay"], col["pairedCol"] = True, pc["id"]
            tgt["schema"].setdefault("columns", []).append(pc)
            store.save_page(tgt)
    if t == "rollup":
        rel = _find_col(db, spec.get("relation") or fail("Rollup precisa de 'relation' (nome da coluna de relação)."))
        if not rel or rel["type"] != "relation":
            fail("'relation' precisa ser uma coluna de relação deste banco.")
        col["relationCol"] = rel["id"]
        tdb = store.page(rel["targetDb"])
        tc = _find_col(tdb, spec["of"]) if spec.get("of") else None
        if spec.get("of") and not tc:
            fail(f"Coluna '{spec['of']}' não existe em '{tdb['title']}'.")
        col["targetCol"] = tc["id"] if tc else None
        col["fn"] = spec.get("fn", "count")
        if col["fn"] not in ("count", "sum", "avg", "min", "max", "list", "percent_checked"):
            fail("fn do rollup: count, sum, avg, min, max, list ou percent_checked")
        if spec.get("format"):
            col["format"] = spec["format"]
    return col


def _unique_name(db, base):
    names = {norm(c["name"]) for c in db["schema"].get("columns", [])}
    n, i = base, 2
    while norm(n) in names:
        n, i = f"{base} {i}", i + 1
    return n


def default_views(cols, kinds=None):
    views = [{"id": uid(), "name": "Tabela", "type": "table"}]
    grp = next((c for c in cols if c["type"] == "status"), None) or next((c for c in cols if c["type"] == "select"), None)
    for k in kinds or (["kanban"] if grp else []):
        v = {"id": uid(), "name": {"kanban": "Kanban", "list": "Lista", "gallery": "Galeria", "table": "Tabela", "calendar": "Calendário"}[k], "type": k}
        if k == "kanban":
            if not grp:
                fail("Kanban precisa de uma coluna status ou select.")
            v["groupBy"] = grp["id"]
        if k != "table":
            views.append(v)
    return views


# ------------------------------------------------------------------ comandos
def cmd_info(s, a):
    n = lambda q: s.c.execute(q).fetchone()[0]
    out({"arquivo": s.path, "paginas": n("SELECT COUNT(*) FROM pages"), "linhas": n("SELECT COUNT(*) FROM rows"),
         "por_tipo": {k: n(f"SELECT COUNT(*) FROM pages WHERE kind='{k}'") for k in KINDS}})


def cmd_tree(s, a):
    pages = s.pages()
    ids = {p["id"] for p in pages}
    counts = dict(s.c.execute("SELECT db_id, COUNT(*) FROM rows GROUP BY db_id").fetchall())

    def kids(pid):
        return [p for p in pages if (p["parent_id"] == pid) or (pid is None and p["parent_id"] not in ids)]

    def node(p):
        d = {"id": p["id"], "tipo": p["kind"], "titulo": p["title"], "icone": p["icon"]}
        if p["kind"] == "database":
            d["linhas"] = counts.get(p["id"], 0)
        k = [node(x) for x in kids(p["id"])]
        if k:
            d["dentro"] = k
        return d
    out([node(p) for p in kids(None)])


def cmd_find(s, a):
    q = f"%{a.text}%"
    res = [{"tipo": r["kind"], "id": r["id"], "titulo": r["title"]} for r in
           s.c.execute("SELECT id,title,kind FROM pages WHERE title LIKE ? OR content LIKE ? LIMIT 50", (q, q))]
    for r in s.c.execute("SELECT r.id, r.props, p.title AS db FROM rows r JOIN pages p ON p.id=r.db_id WHERE r.props LIKE ? OR r.content LIKE ? LIMIT 50", (q, q)):
        res.append({"tipo": "linha", "id": r["id"], "banco": r["db"], "titulo": _loads(r["props"], {}).get("title", "")})
    out(res)


def cmd_show(s, a):
    p = s.page(a.page)
    base = {"id": p["id"], "tipo": p["kind"], "titulo": p["title"], "icone": p["icon"], "pai": p["parent_id"]}
    if p["kind"] == "doc":
        base["markdown"] = blocks_to_md(s, p["content"])
        if a.raw:
            base["blocos"] = p["content"]
    elif p["kind"] == "database":
        base["colunas"] = [_col_desc(s, c) for c in p["schema"].get("columns", [])]
        base["visoes"] = [{"id": v["id"], "nome": v["name"], "tipo": v["type"],
                           **({"agrupar_por": (_find_col(p, v["groupBy"]) or {}).get("name")} if v.get("groupBy") else {})}
                          for v in p["schema"].get("views", [])]
        base["linhas"] = s.c.execute("SELECT COUNT(*) FROM rows WHERE db_id=?", (p["id"],)).fetchone()[0]
        if a.raw:
            base["schema"] = p["schema"]
    elif p["kind"] == "dashboard":
        base["widgets"] = p["content"].get("widgets", [])
    elif p["kind"] == "canvas":
        nodes, edges = p["content"].get("nodes", []), p["content"].get("edges", [])
        name = {n["id"]: (n.get("text") or n.get("asset") or n.get("page") or n["id"]) for n in nodes}
        base["cartoes"] = [{"id": n["id"], "tipo": n.get("type"), "x": n.get("x"), "y": n.get("y"),
                            **{k: n[k] for k in ("text", "asset", "page") if n.get(k)}} for n in nodes]
        base["ligacoes"] = [{"id": e["id"], "de": name.get(e.get("fromNode"), e.get("fromNode")),
                             "para": name.get(e.get("toNode"), e.get("toNode")), **({"rotulo": e["label"]} if e.get("label") else {})}
                            for e in edges]
        if a.raw:
            base["canvas"] = p["content"]
    else:
        base["dentro"] = [{"id": x["id"], "tipo": x["kind"], "titulo": x["title"]} for x in s.pages() if x["parent_id"] == p["id"]]
    out(base)


def _col_desc(s, c):
    d = {"id": c["id"], "nome": c["name"], "tipo": c["type"]}
    if c.get("options") is not None:
        d["opcoes"] = [o["name"] for o in c["options"]]
    if c.get("format"):
        d["formato"] = c["format"]
    if c["type"] == "relation":
        r = s.c.execute("SELECT title FROM pages WHERE id=?", (c.get("targetDb"),)).fetchone()
        d["liga_com"] = r["title"] if r else None
        d["mao_dupla"] = bool(c.get("twoWay"))
    if c["type"] == "formula":
        d["expr"] = c.get("expr")
    if c["type"] == "rollup":
        d["fn"] = c.get("fn")
    return d


def cmd_rows(s, a):
    db = s.page(a.db, "database")
    rows = s.rows(db["id"])
    cache = {}
    res = [readable(s, db, r, cache) for r in rows]
    if a.content:
        for r, raw in zip(res, rows):
            r["_corpo"] = blocks_to_md(s, raw["content"])
    if a.where:
        for w in a.where:
            k, _, v = w.partition("=")
            res = [r for r in res if _match(r.get(_find_col(db, k)["name"] if _find_col(db, k) else k), v)]
    out(res[: a.limit] if a.limit else res)


def _match(val, v):
    if isinstance(val, list):
        return any(norm(x) == norm(v) for x in val)
    return norm(val) == norm(v) or (isinstance(val, str) and norm(v) in norm(val))


def _parse_sets(a):
    vals = {}
    if getattr(a, "json", None):
        data = json.loads(_read_arg(a.json))
        if isinstance(data, list):
            if getattr(a, "set", None):
                fail("Use --json com lista OU --set, não os dois.")
            return data
        vals.update(data)
    for kv in getattr(a, "set", None) or []:
        k, sep, v = kv.partition("=")
        if not sep:
            fail(f"Use Coluna=valor (recebi '{kv}')")
        vals[k.strip()] = v
    return vals


def _read_arg(x):
    """'@arquivo' lê de arquivo; '-' lê da entrada padrão; senão é o próprio texto."""
    if x == "-":
        return sys.stdin.read()
    if x.startswith("@"):
        with open(x[1:], encoding="utf-8") as f:
            return f.read()
    return x


def _parent(s, ref):
    if not ref:
        return None
    p = s.page(ref)
    if p["kind"] not in ("folder", "doc"):
        fail("O pai precisa ser uma pasta ou uma página.")
    return p["id"]


def cmd_add_row(s, a):
    db = s.page(a.db, "database")
    vals = _parse_sets(a)
    items = vals if isinstance(vals, list) else [vals]
    made = []
    for v in items:
        row = {"id": uid(), "db_id": db["id"], "props": {}, "content": [], "sort": s.next_row_sort(db["id"])}
        body = v.pop("_corpo", None) if isinstance(v, dict) else None
        if body or a.body:
            row["content"] = resolve_embeds(s, md_to_blocks(body or _read_arg(a.body)))
        set_props(s, db, row, v)
        db = s.page(db["id"])  # opções novas
        made.append(row["id"])
    s.commit()
    out({"ok": True, "criadas": made})


def cmd_update_row(s, a):
    row = s.row(a.row)
    db = s.page(row["db_id"])
    if a.body:
        blocks = resolve_embeds(s, md_to_blocks(_read_arg(a.body)))
        row["content"] = (row["content"] + blocks) if a.append else blocks
    set_props(s, db, row, _parse_sets(a))
    s.commit()
    out({"ok": True, "linha": readable(s, s.page(db["id"]), s.row(row["id"]), {})})


def cmd_delete_row(s, a):
    if not a.yes:
        fail("Isto move as linhas para a lixeira. Repita com --yes depois de confirmar com o usuário.")
    for rid in a.rows:
        row = s.row(rid)
        db = s.page(row["db_id"])
        raw = s.c.execute("SELECT * FROM rows WHERE id=?", (rid,)).fetchone()
        s.to_trash("row", rid, str(row["props"].get("title") or ""), db["icon"], "linha de " + db["title"], [], [raw])
        for c in db["schema"].get("columns", []):
            if c["type"] == "relation" and isinstance(row["props"].get(c["id"]), list):
                sync_pair(s, db, row, c, row["props"][c["id"]], [])
        s.c.execute("DELETE FROM rows WHERE id=?", (rid,))
    s.commit()
    out({"ok": True, "apagadas": a.rows})


def cmd_new(s, a):
    kind = a.kind
    p = {"id": uid(), "parent_id": _parent(s, a.parent), "title": a.title, "icon": a.icon or "", "kind": kind,
         "content": [], "schema": {}, "favorite": False}
    p["sort"] = s.next_sort(p["parent_id"])
    if kind == "doc":
        if a.markdown:
            p["content"] = resolve_embeds(s, md_to_blocks(_read_arg(a.markdown)))
    elif kind == "database":
        cols = [{"id": "title", "name": a.title_col or "Nome", "type": "title", "width": 220}]
        p["schema"] = {"columns": cols, "views": []}
        s.save_page(p)
        for spec in json.loads(_read_arg(a.columns)) if a.columns else []:
            p = s.page(p["id"])
            p["schema"]["columns"].append(make_column(s, p, spec))
            s.save_page(p)
        p = s.page(p["id"])
        p["schema"]["views"] = default_views(p["schema"]["columns"], a.views.split(",") if a.views else None)
        p["schema"]["activeView"] = p["schema"]["views"][0]["id"]
    elif kind == "dashboard":
        p["content"] = {"widgets": []}
    elif kind == "canvas":
        p["content"] = {"nodes": [], "edges": []}
    s.save_page(p)
    s.commit()
    out({"ok": True, "id": p["id"], "tipo": kind, "titulo": p["title"]})


def cmd_edit_page(s, a):
    p = s.page(a.page)
    if a.title is not None:
        p["title"] = a.title
    if a.icon is not None:
        p["icon"] = a.icon
    if a.parent is not None:
        p["parent_id"] = _parent(s, a.parent) if a.parent not in ("", "raiz", "root") else None
        p["sort"] = s.next_sort(p["parent_id"])
    if a.favorite is not None:
        p["favorite"] = a.favorite == "sim"
    if a.markdown:
        if p["kind"] != "doc":
            fail("--markdown só vale para páginas (doc).")
        blocks = resolve_embeds(s, md_to_blocks(_read_arg(a.markdown)))
        p["content"] = (p["content"] + blocks) if a.append else blocks
    s.save_page(p)
    s.commit()
    out({"ok": True, "id": p["id"]})


def cmd_delete_page(s, a):
    p = s.page(a.page)
    if not a.yes:
        n = s.c.execute("WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id) SELECT COUNT(*) FROM t", (p["id"],)).fetchone()[0]
        fail(f"Isto move para a lixeira '{p['title']}' e {n - 1} página(s) dentro. Repita com --yes depois de confirmar com o usuário.")
    tree = "WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id) "
    pages = s.c.execute(tree + "SELECT * FROM pages WHERE id IN (SELECT id FROM t)", (p["id"],)).fetchall()
    rows = s.c.execute(tree + "SELECT * FROM rows WHERE db_id IN (SELECT id FROM t)", (p["id"],)).fetchall()
    info = ", ".join(x for x in (f"{len(pages) - 1} página(s) dentro" if len(pages) > 1 else "", f"{len(rows)} linha(s)" if rows else "") if x)
    s.to_trash("page", p["id"], p["title"], p["icon"], info, pages, rows)
    s.c.execute("WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id) DELETE FROM pages WHERE id IN (SELECT id FROM t)", (p["id"],))
    s.commit()
    out({"ok": True, "apagada": p["title"]})


def cmd_add_column(s, a):
    db = s.page(a.db, "database")
    spec = json.loads(_read_arg(a.spec))
    for sp in spec if isinstance(spec, list) else [spec]:
        db = s.page(db["id"])
        col = make_column(s, db, sp)
        db = s.page(db["id"])  # a relação pode ter mexido em outro banco
        db["schema"]["columns"].append(col)
        s.save_page(db)
    s.commit()
    out({"ok": True, "colunas": [c["name"] for c in s.page(db["id"])["schema"]["columns"]]})


def cmd_edit_column(s, a):
    db = s.page(a.db, "database")
    col = _find_col(db, a.column) or fail(f"Coluna não encontrada: {a.column}")
    if col["type"] == "title" and a.delete:
        fail("A coluna de título não pode ser apagada.")
    if a.delete:
        if not a.yes:
            fail("Apagar coluna perde os valores. Repita com --yes depois de confirmar com o usuário.")
        db["schema"]["columns"] = [c for c in db["schema"]["columns"] if c["id"] != col["id"]]
        for v in db["schema"].get("views", []):
            if v.get("groupBy") == col["id"]:
                v.pop("groupBy")
        if col.get("pairedCol") and col.get("targetDb"):
            t = s.page(col["targetDb"])
            for c in t["schema"].get("columns", []):
                if c["id"] == col["pairedCol"]:
                    c["twoWay"] = False
                    c.pop("pairedCol", None)
            s.save_page(t)
        for r in s.rows(db["id"]):
            if col["id"] in r["props"]:
                r["props"].pop(col["id"])
                s.save_row(r)
    else:
        if a.rename:
            col["name"] = a.rename
        for o in a.add_option or []:
            _option(col, o)
        if a.format:
            col["format"] = a.format
        if a.expr:
            col["expr"] = a.expr
        if a.color:
            name, _, color = a.color.partition("=")
            if color not in COLORS:
                fail("Cores: " + ", ".join(COLORS))
            o = next((o for o in col.get("options", []) if norm(o["name"]) == norm(name)), None) or fail(f"Opção não encontrada: {name}")
            o["color"] = color
    s.save_page(db)
    s.commit()
    out({"ok": True, "coluna": _col_desc(s, col)})


def cmd_add_view(s, a):
    db = s.page(a.db, "database")
    if a.type not in VIEW_TYPES:
        fail("Tipos de visão: " + ", ".join(VIEW_TYPES))
    v = {"id": uid(), "name": a.name or {"table": "Tabela", "kanban": "Kanban", "list": "Lista", "gallery": "Galeria", "calendar": "Calendário"}[a.type], "type": a.type}
    if a.group_by or a.type == "kanban":
        g = _find_col(db, a.group_by) if a.group_by else next((c for c in db["schema"]["columns"] if c["type"] in ("status", "select")), None)
        if not g:
            fail("Kanban precisa de uma coluna status ou select (use --group-by).")
        v["groupBy"] = g["id"]
    if a.filter:
        v["filter"] = [_filter(db, f) for f in a.filter]
    if a.sort:
        col, _, d = a.sort.partition(":")
        c = _find_col(db, col) or fail(f"Coluna não encontrada: {col}")
        v["sort"] = [{"col": c["id"], "dir": d or "asc"}]
    if a.hide:
        v["hidden"] = [(_find_col(db, h) or fail(f"Coluna não encontrada: {h}"))["id"] for h in a.hide]
    db["schema"].setdefault("views", []).append(v)
    s.save_page(db)
    s.commit()
    out({"ok": True, "visao": v["id"]})


def _filter(db, text):
    """'Status is Em andamento' | 'Valor gt 1000' | 'Pago checked' | 'Serviços has Laudo'"""
    m = re.match(r"^(.+?)\s+(is|is_not|has|has_not|eq|neq|gt|lt|gte|lte|contains|not_contains|starts|ends|empty|not_empty|checked|unchecked|before|after|on|on_or_before|on_or_after)(?:\s+(.*))?$", text)
    if not m:
        fail(f"Filtro inválido: {text}")
    c = _find_col(db, m.group(1)) or fail(f"Coluna não encontrada: {m.group(1)}")
    val = m.group(3)
    if c["type"] in ("select", "status", "multi_select") and val:
        val = _option(c, val, create=False)
    elif c["type"] == "number" and val:
        val = _num(val)
    return {"col": c["id"], "op": m.group(2), "value": val}


def cmd_add_widget(s, a):
    dash = s.page(a.dashboard, "dashboard")
    if a.type not in WIDGET_TYPES:
        fail("Widgets: " + ", ".join(WIDGET_TYPES))
    db = s.page(a.db, "database")
    cfg = {"dbId": db["id"], "filter": [_filter(db, f) for f in a.filter or []]}
    col = (_find_col(db, a.column) or fail(f"Coluna não encontrada: {a.column}")) if a.column else None
    if a.type == "kpi":
        cfg["fn"] = a.fn or "count"
        if cfg["fn"] != "count":
            cfg["col"] = (col or fail("KPI com soma/média precisa de --column."))["id"]
    elif a.type in ("bar", "donut"):
        g = _find_col(db, a.group_by) if a.group_by else None
        cfg["groupBy"] = (g or fail("Gráfico precisa de --group-by (coluna select/status/multi_select/checkbox)."))["id"]
        cfg["measure"] = "sum" if col else "count"
        if col:
            cfg["valueCol"] = col["id"]
    elif a.type == "progress":
        c = col or next((c for c in db["schema"]["columns"] if c["type"] == "checkbox"), None) or fail("Progresso precisa de uma coluna checkbox ou status (--column).")
        cfg["col"] = c["id"]
        cfg["mode"] = "checkbox" if c["type"] == "checkbox" else "status"
        if cfg["mode"] == "status":
            cfg["optionId"] = _option(c, a.done, create=False) if a.done else c["options"][-1]["id"]
    elif a.type in ("list", "view"):
        v = _find_view(db, a.view) if a.view else db["schema"]["views"][0]
        cfg["viewId"] = v["id"]
        cfg["n"] = a.n or 5
    w = {"id": uid(), "type": a.type, "w": a.width or {"kpi": 1, "progress": 1, "bar": 2, "donut": 2, "list": 2, "view": 4}[a.type],
         "title": a.title or "", "cfg": cfg}
    dash["content"].setdefault("widgets", []).append(w)
    s.save_page(dash)
    s.commit()
    out({"ok": True, "widget": w["id"]})


def cmd_export(s, a):
    p = s.page(a.page)
    if p["kind"] == "doc":
        print(f"# {p['icon']} {p['title']}".replace("#  ", "# ") + "\n\n" + blocks_to_md(s, p["content"]))
    elif p["kind"] == "database":
        rows = [readable(s, p, r, {}) for r in s.rows(p["id"])]
        cols = [c["name"] for c in p["schema"]["columns"] if c["type"] != "formula"]
        cell = lambda v: ", ".join(map(str, v)) if isinstance(v, list) else ("" if v is None else str(v))
        if a.csv:
            import csv
            w = csv.writer(sys.stdout)
            w.writerow(cols)
            for r in rows:
                w.writerow([cell(r.get(c)) for c in cols])
        else:
            print("| " + " | ".join(cols) + " |\n|" + "---|" * len(cols))
            for r in rows:
                print("| " + " | ".join(cell(r.get(c)).replace("|", "/") for c in cols) + " |")
    elif p["kind"] == "canvas":
        print(json.dumps(p["content"], ensure_ascii=False, indent=2))
    else:
        fail("Exportar funciona para páginas (doc), bancos e canvas.")


def cmd_backup(s, a):
    dst = a.to or os.path.join(os.path.dirname(s.path), "backups")
    os.makedirs(dst, exist_ok=True)
    f = os.path.join(dst, "struturanotes-" + datetime.now().strftime("%Y%m%d-%H%M%S") + ".db")
    b = sqlite3.connect(f)
    s.c.backup(b)
    b.close()
    out({"ok": True, "backup": f})


def cmd_raw(s, a):
    """Grava um objeto página/linha completo (formato interno). Para personalizações que os outros comandos não cobrem."""
    obj = json.loads(_read_arg(a.json))
    for o in obj if isinstance(obj, list) else [obj]:
        if "db_id" in o:
            o.setdefault("content", [])
            o.setdefault("props", {})
            s.save_row(o)
        else:
            if o.get("kind") not in KINDS:
                fail(f"kind precisa ser um de {KINDS}")
            o.setdefault("parent_id", None)
            o.setdefault("sort", s.next_sort(o["parent_id"]))
            s.save_page(o)
    s.commit()
    out({"ok": True})


# ------------------------------------------------------------------ cli
def main():
    ap = argparse.ArgumentParser(prog="sn.py", description="Ler e editar os dados do StruturaNotes.")
    ap.add_argument("--file", dest="dbfile", default=None, help="caminho do struturanotes.db (padrão: pasta de dados do app ou $STRUTURANOTES_DB)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("info", help="onde está o arquivo e quantos itens tem")
    sub.add_parser("tree", help="árvore de pastas, páginas, bancos e dashboards")
    x = sub.add_parser("find", help="buscar texto em títulos, páginas e linhas"); x.add_argument("text")
    x = sub.add_parser("show", help="mostrar uma página/banco/dashboard/pasta"); x.add_argument("page"); x.add_argument("--raw", action="store_true", help="incluir o formato interno")
    x = sub.add_parser("rows", help="listar linhas de um banco com nomes legíveis")
    x.add_argument("db"); x.add_argument("--where", action="append", help="Coluna=valor (repetível)")
    x.add_argument("--limit", type=int); x.add_argument("--content", action="store_true", help="incluir o corpo de cada linha")

    x = sub.add_parser("new", help="criar pasta, página, banco ou dashboard")
    x.add_argument("kind", choices=KINDS); x.add_argument("title"); x.add_argument("--icon"); x.add_argument("--parent", help="pasta/página pai (título ou id)")
    x.add_argument("--markdown", help="conteúdo da página (texto, @arquivo ou -)")
    x.add_argument("--columns", help='banco: JSON [{"name":"Status","type":"status","options":["A","B"]}, ...]')
    x.add_argument("--title-col", help="banco: nome da coluna de título (padrão Nome)")
    x.add_argument("--views", help="banco: visões extras, ex.: kanban,gallery")

    x = sub.add_parser("edit", help="renomear, trocar ícone, mover ou reescrever uma página")
    x.add_argument("page"); x.add_argument("--title"); x.add_argument("--icon"); x.add_argument("--parent", help="novo pai, ou 'raiz'")
    x.add_argument("--favorite", choices=["sim", "nao"]); x.add_argument("--markdown"); x.add_argument("--append", action="store_true", help="acrescentar em vez de substituir")
    x = sub.add_parser("delete", help="apagar página (e o que está dentro)"); x.add_argument("page"); x.add_argument("--yes", action="store_true")

    x = sub.add_parser("add-row", help="criar linha(s) num banco")
    x.add_argument("db"); x.add_argument("--set", action="append", help="Coluna=valor (repetível)")
    x.add_argument("--json", help='{"Coluna": valor} ou lista para várias linhas (texto, @arquivo ou -)'); x.add_argument("--body", help="corpo da linha em markdown")
    x = sub.add_parser("update-row", help="alterar uma linha")
    x.add_argument("row"); x.add_argument("--set", action="append"); x.add_argument("--json"); x.add_argument("--body"); x.add_argument("--append", action="store_true")
    x = sub.add_parser("delete-row", help="apagar linha(s)"); x.add_argument("rows", nargs="+"); x.add_argument("--yes", action="store_true")

    x = sub.add_parser("add-column", help="criar coluna(s) num banco"); x.add_argument("db"); x.add_argument("spec", help="JSON da coluna ou lista")
    x = sub.add_parser("edit-column", help="renomear, opções, cor, formato, fórmula ou apagar coluna")
    x.add_argument("db"); x.add_argument("column"); x.add_argument("--rename"); x.add_argument("--add-option", action="append")
    x.add_argument("--color", help="Opção=cor"); x.add_argument("--format"); x.add_argument("--expr"); x.add_argument("--delete", action="store_true"); x.add_argument("--yes", action="store_true")
    x = sub.add_parser("add-view", help="criar visão (table, kanban, list, gallery)")
    x.add_argument("db"); x.add_argument("type"); x.add_argument("--name"); x.add_argument("--group-by")
    x.add_argument("--filter", action="append", help="'Coluna op valor', ex.: 'Status is Concluída'"); x.add_argument("--sort", help="Coluna:asc|desc"); x.add_argument("--hide", action="append")
    x = sub.add_parser("add-widget", help="adicionar widget a um dashboard")
    x.add_argument("dashboard"); x.add_argument("type"); x.add_argument("--db", dest="db", required=True); x.add_argument("--title")
    x.add_argument("--fn", help="kpi: count, sum, avg, min, max"); x.add_argument("--column"); x.add_argument("--group-by")
    x.add_argument("--filter", action="append"); x.add_argument("--view"); x.add_argument("--n", type=int); x.add_argument("--width", type=int, choices=[1, 2, 3, 4]); x.add_argument("--done", help="progresso por status: opção que conta como feito")

    x = sub.add_parser("export", help="página em markdown, banco em tabela markdown ou CSV"); x.add_argument("page"); x.add_argument("--csv", action="store_true")
    x = sub.add_parser("backup", help="cópia segura do arquivo"); x.add_argument("--to")
    x = sub.add_parser("raw", help="gravar objeto página/linha no formato interno"); x.add_argument("json")

    a = ap.parse_args()
    store = Store(os.path.expanduser(a.dbfile or default_db_path()))
    fn = {"info": cmd_info, "tree": cmd_tree, "find": cmd_find, "show": cmd_show, "rows": cmd_rows, "new": cmd_new,
          "edit": cmd_edit_page, "delete": cmd_delete_page, "add-row": cmd_add_row, "update-row": cmd_update_row,
          "delete-row": cmd_delete_row, "add-column": cmd_add_column, "edit-column": cmd_edit_column,
          "add-view": cmd_add_view, "add-widget": cmd_add_widget, "export": cmd_export, "backup": cmd_backup, "raw": cmd_raw}[a.cmd]
    try:
        fn(store, a)
    except sqlite3.OperationalError as e:
        fail(f"SQLite: {e}")


if __name__ == "__main__":
    main()
