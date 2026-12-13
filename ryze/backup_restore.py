"""Ryze user-data backup restore helpers (admin-only, wired in ryze_bot.py).
Accepts the bot's own exports: users_backup.json and ryze_users.db.
Pure validation/count/safety-copy logic; DB apply lives in ryze_bot so it can
reuse its encryption + column definitions."""
import json, os, shutil, sqlite3
from datetime import datetime, timezone, timedelta

MAX_BYTES = 20 * 1024 * 1024  # Telegram bot download limit

def detect_kind(filename, head=b""):
    name = (filename or "").lower()
    if name.endswith(".json") or head.lstrip()[:1] == b"{":
        return "json"
    if name.endswith((".db", ".sqlite", ".sqlite3")) or head[:15] == b"SQLite format 3":
        return "db"
    return None

def inspect_json(path):
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict) or not data:
        raise ValueError("JSON backup empty / format ঠিক নাই")
    users = sims = 0
    for uid, rec in data.items():
        if not str(uid).isdigit() or not isinstance(rec, dict):
            raise ValueError("JSON backup-এ invalid user record")
        users += 1
        sims += len([s for s in (rec.get("sims") or []) if isinstance(s, dict)])
    return {"kind": "json", "users": users, "sims": sims, "data": data}

def inspect_db(path):
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "users" not in tables:
            raise ValueError("DB backup-এ users table নাই")
        users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        sims = conn.execute("SELECT COUNT(*) FROM sim_accounts").fetchone()[0] if "sim_accounts" in tables else 0
        if not users:
            raise ValueError("DB backup empty")
        return {"kind": "db", "users": users, "sims": sims}
    finally:
        conn.close()

def inspect(path, filename=""):
    if os.path.getsize(path) > MAX_BYTES:
        raise ValueError("File 20 MB-এর বেশি — Telegram bot limit")
    with open(path, "rb") as f:
        head = f.read(64)
    kind = detect_kind(filename, head)
    if kind == "json":
        return inspect_json(path)
    if kind == "db":
        return inspect_db(path)
    raise ValueError("শুধু users_backup.json বা ryze_users.db restore হবে")

def safety_backup(data_dir, db_file, backup_file, snapshot_fn=None):
    """Copy current DB+JSON into data_dir/safety-backups/<ts>/ before restore."""
    ts = datetime.now(timezone(timedelta(hours=6))).strftime("%Y%m%d-%I%M%S%p")
    dest = os.path.join(data_dir, "safety-backups", ts)
    os.makedirs(dest, exist_ok=True)
    made = []
    if os.path.exists(backup_file):
        p = os.path.join(dest, "users_backup.json"); shutil.copy2(backup_file, p); made.append(p)
    if os.path.exists(db_file):
        p = os.path.join(dest, "ryze_users.db")
        if snapshot_fn:
            tmp = snapshot_fn(); shutil.copy2(tmp, p); os.remove(tmp)
        else:
            shutil.copy2(db_file, p)
        made.append(p)
    for p in made:
        try: os.chmod(p, 0o600)
        except Exception: pass
    return dest, made
