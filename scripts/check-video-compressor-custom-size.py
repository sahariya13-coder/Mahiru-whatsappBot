#!/usr/bin/env python3
"""@MSKVideoCompressorBot Customize size check.

Asol ffmpeg diye mape: chhoto sohoj video-te boro custom target dile
output sotti boro hoy, chhoto target-e kome. Sathe size lekha parse,
2 GB sima ar preset button check. Pyrogram charai chole (stub)."""
import importlib.util
import os
import subprocess
import sys
import tempfile
import types

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# --- pyrogram stub, jate main.py import hoy ---
pyro = types.ModuleType("pyrogram")
class _Client:
    def __init__(self, *a, **k):
        pass
    def on_message(self, *a, **k):
        return lambda f: f
    def on_callback_query(self, *a, **k):
        return lambda f: f
class _Filters:
    def __getattr__(self, name):
        return self
    def __call__(self, *a, **k):
        return self
    def __or__(self, other):
        return self
    def __and__(self, other):
        return self
    def __invert__(self):
        return self
pyro.Client = _Client
pyro.filters = _Filters()
pyro.enums = types.SimpleNamespace(
    ParseMode=types.SimpleNamespace(HTML="html"))
types_mod = types.ModuleType("pyrogram.types")
class _Btn:
    def __init__(self, text, callback_data=None, url=None):
        self.text = text
        self.callback_data = callback_data
        self.url = url
class _Markup:
    def __init__(self, rows):
        self.inline_keyboard = rows
types_mod.InlineKeyboardMarkup = _Markup
types_mod.InlineKeyboardButton = _Btn
types_mod.Message = object
types_mod.CallbackQuery = object
errors_mod = types.ModuleType("pyrogram.errors")
errors_mod.FloodWait = type("FloodWait", (Exception,), {})
errors_mod.UserNotParticipant = type("UserNotParticipant", (Exception,), {})
sys.modules.update({"pyrogram": pyro, "pyrogram.types": types_mod,
                    "pyrogram.errors": errors_mod})
os.environ.setdefault("API_ID", "1")
os.environ.setdefault("API_HASH", "x")
os.environ.setdefault("BOT_TOKEN", "x")
os.environ["VC_DATA_DIR"] = tempfile.mkdtemp(prefix="vc-check-")

spec = importlib.util.spec_from_file_location(
    "vc_main", os.path.join(ROOT, "video-compressor", "main.py"))
vc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vc)

failures = []
def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        failures.append(name)

# --- size lekha parse ---
check("parse 200 unit chara", vc.parse_custom_size("200") == (200.0, None))
check("parse 1.5 unit chara", vc.parse_custom_size("1.5") == (1.5, None))
check("parse Bangla ৫ MB", vc.parse_custom_size_mb("৫ MB") == 5)
check("parse 1.5GB", vc.parse_custom_size_mb("1.5GB") == 1536)
check("parse 500 KB", vc.parse_custom_size_mb("500 KB") == 500 / 1024)
check("parse 200 MB", vc.parse_custom_size_mb("200 MB") == 200)
check("parse 5mb", vc.parse_custom_size_mb("5mb") == 5)
check("parse 1.5 GB", vc.parse_custom_size_mb("1.5 GB") == 1536)
check("parse 2 GB simay", vc.parse_custom_size_mb("2 GB") == 2048)
check("parse bhul lekha None", vc.parse_custom_size_mb("boro") is None)
check("sima 2048 MB (2 GB)", vc.MAX_TARGET_MB == 2048)
check("format 2048 = 2 GB", vc.format_size_mb(2048) == "2 GB")

# --- preset button: 2 GB porjonto + nijer size lekha ---
markup = vc.target_size_markup(42, 720)
datas = [b.callback_data for row in markup.inline_keyboard for b in row]
check("preset 200/500/1000/2000 ache",
      all(f"custsize_720_{mb}_42" in datas for mb in (200, 500, 1000, 2000)))
check("nijer size lekhar button ache", "custtext_720_42" in datas)
check("back/cancel ache", "cust_42" in datas and "cancel_task_42" in datas)

# --- ffmpeg args-e CBR filler ---
args = vc.build_ffmpeg_args("in.mp4", "out.mp4", "custom", 10,
                            custom_resolution=0, custom_target_mb=5)
check("minrate ache", "-minrate" in args)
check("nal-hrd=cbr ache", "nal-hrd=cbr" in args)

# --- asol size map: sohoj chhoto video ---
tmp = tempfile.mkdtemp(prefix="vc-size-")
src = os.path.join(tmp, "in.mp4")
subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi",
                "-i", "color=c=blue:size=640x360:rate=25:duration=10",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=10",
                "-c:v", "libx264", "-crf", "28", "-preset", "veryfast",
                "-c:a", "aac", "-b:a", "64k", "-shortest", "-y", src],
               check=True)
in_size = os.path.getsize(src)

def encode(target_mb):
    out = os.path.join(tmp, f"out_{target_mb}.mp4")
    a = vc.build_ffmpeg_args(src, out, "custom", 10,
                             custom_resolution=0, custom_target_mb=target_mb)
    a = [x for x in a if x not in ("-progress", "pipe:1", "-nostats")]
    subprocess.run(a, check=True, capture_output=True)
    return os.path.getsize(out)

big = encode(5)
small = encode(1)
print(f"input={in_size} target5MB={big} target1MB={small}")
check("boro target-e file sotti boro (5MB-er kachakachi)",
      big > in_size * 5 and big > 4 * 1024 * 1024)
check("chhoto target-e file kome (1MB-er kachakachi)",
      small < big and small < 1.3 * 1024 * 1024)

# --- rich card: button card-er bhitore (tg-button), Bangla lekha ---
vc.BOT_USERNAME = "MSKVideoCompressorBot"
vc.ADMIN_IDS = [7]
welcome = vc.welcome_screen(7)
whtml = vc.rich_html(welcome)
check("welcome-e tg-button in-card", '<tg-button type="callback_data"' in whtml and 'data="admin_panel"' in whtml)
check("welcome Bangla, Banglish nai", "স্বাগতম" in whtml and "mot user" not in whtml and "chaple" not in whtml)
check("welcome-e version tag", vc.BOT_VERSION in whtml)
panel = vc.admin_panel_screen()
phtml = vc.rich_html(panel)
check("admin panel button in-card", all(f'data="{d}"' in phtml for d in
      ("admin_stats", "admin_channels", "admin_broadcast", "admin_home")))
check("admin panel Bangla", "পরিসংখ্যান" in phtml and "songkhya" not in phtml)
check("admin force-join exempt", vc.is_admin(7))
qhtml = vc.rich_html(vc.file_card_screen("v.mp4", 12345, 42))
check("quality/customize button in-card", 'data="cust_42"' in qhtml and 'data="comp_high_42"' in qhtml)
check("plain fallback card ache", "পেয়েছি" in vc.plain_card(vc.file_card_screen("v.mp4", 1, 42)))

if failures:
    print("FAIL:", ", ".join(failures))
    sys.exit(1)
print("check-video-compressor-custom-size PASS")
