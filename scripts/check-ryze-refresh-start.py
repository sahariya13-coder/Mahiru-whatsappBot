#!/usr/bin/env python3
"""Ryze /start deri + Refresh edit na hoa + refer note puro (Msk 2026-12-20).

Karon chilo: Refresh click-e edit-er age sorbochcho 20 pending x 2
channel sequential get_chat_member; content ek-i thakle Telegram
"message is not modified" diye edit dekha jeto na; rich card prottek
send/edit-e notun TLS + 20s timeout; matro 2 thread-e /start queue-te
atke jeto. Ekhon: age edit (Updated somoy), verify background-e
parallel, channel check parallel, session keep-alive 8s timeout,
4 thread. Refer note notun rich card-e purota ashe kina simulation-e
proman.
"""
import ast
import html
import pathlib
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

root = pathlib.Path(__file__).resolve().parent.parent
text = (root / "ryze" / "ryze_bot.py").read_text(encoding="utf-8")
sidecar = (root / "lib" / "ryzeSidecar.js").read_text(encoding="utf-8")

# --- source guard ---
assert "timeout=(3, 8)" in text and "get_api_session().post" in text, "rich session/timeout nai"
assert "timeout=20)" not in text.split("def _try_rich_card")[1].split("def _copy_markup")[0]
assert '"4"' in text.split("BOT_THREADS =")[1].split("\n")[0], "BOT_THREADS 4 na"
assert "Math.min(4" in sidecar and "|| '4'" in sidecar, "sidecar thread cap 4 na"
refer = text.split('elif data == "refer_menu":')[1].split('elif data == "start_login":')[0]
assert refer.index("show_referral_view") < refer.index("threading.Thread"), \
    "Refresh-e age edit na, verify age roye geche"
assert "refreshed=True" in refer and "_bg_verify" in refer
_view = text.split("def show_referral_view")[1].split("def show_my_sims_view")[0]
assert "Updated" in _view and "%d %b %Y, %I:%M %p" in _view and "%I:%M:%S" not in _view, "Updated somoy nai / second ache"

tree = ast.parse(text)

def extract(names, ns):
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name in names:
            exec(compile(ast.Module([node], []), "ryze_bot.py", "exec"), ns)
    return ns

# --- verify parallel timing proman ---
class _Log:
    def warning(self, *a, **k): pass
ns = {
    "ThreadPoolExecutor": ThreadPoolExecutor,
    "SimpleNamespace": SimpleNamespace,
    "logger": _Log(),
    "referral_enabled": lambda: True,
    "_claim_pending_ref_candidates": lambda ref_id=None, limit=None, force=False: [
        (1000 + i, "Friend", None) for i in range(8)],
    "check_user_channel_membership": lambda uid, use_cache=True: (time.sleep(0.25), (True, [], False))[1],
    "finalize_pending_referral_if_verified": lambda uid, tg_user=None: True,
}
extract({"verify_pending_referrals"}, ns)
t0 = time.monotonic()
credited = ns["verify_pending_referrals"](ref_id=42)
elapsed = time.monotonic() - t0
assert credited == 8, credited
assert elapsed < 1.0, f"verify sequential roye geche: {elapsed:.2f}s (8x0.25 sequential=2s)"

# --- channel membership parallel proman ---
class _Bot:
    def get_chat_member(self, chat_id, uid):
        time.sleep(0.25)
        return SimpleNamespace(status="member")
ns2 = {
    "ThreadPoolExecutor": ThreadPoolExecutor,
    "bot": _Bot(),
    "ADMIN_ID": 1,
    "time": time,
    "logger": _Log(),
    "ApiTelegramException": Exception,
    "_VALID_CHAT_MEMBER_STATUSES": ("member", "administrator", "creator"),
    "get_required_channels": lambda: [
        {"chat_id": "@a", "url": "https://t.me/a", "title": "A"},
        {"chat_id": "@b", "url": "https://t.me/b", "title": "B"}],
    "_FORCE_SUB_LOCK": __import__("threading").Lock(),
    "_FORCE_SUB_CACHE": {},
    "FORCE_SUB_CACHE_TTL": 60,
}
extract({"check_user_channel_membership"}, ns2)
t0 = time.monotonic()
joined, statuses, api_err = ns2["check_user_channel_membership"](999, use_cache=False)
elapsed = time.monotonic() - t0
assert joined and not api_err and [s["title"] for s in statuses] == ["A", "B"]
assert elapsed < 0.45, f"channel check sequential: {elapsed:.2f}s"

# --- refer note notun rich card-e purota ---
sys.path.insert(0, str(root / "ryze"))
from flow_card import rich_card as _rich_card
ns3 = {"html": html, "re": re, "rich_card": _rich_card}
extract({"_rich_details_html", "_rich_body_html"}, ns3)
note_en = [
    "Friend must start the bot",
    "and join all 2 channels.",
    "Complete 1 verified referral",
    "to unlock 90 days (3 months)",
    "of Login & Auto-Claim.",
]
note_bn = [
    "বন্ধু বট স্টার্ট করে",
    "২টি চ্যানেলেই জয়েন করলে",
    "তবেই রেফারেল গণ্য হবে।",
    "১টি ভেরিফাইড রেফার",
    "পূর্ণ হলেই ৯০ দিনের (৩ মাস)",
    "লগইন ও অটো-ক্লেইম চালু হবে।",
]
for note in (note_en, note_bn):
    refer_text = (
        "👥 <b>REFERRAL & 90-DAY PLAN</b>\n"
        "<blockquote>🔓 <b>Plan Status:</b> 🟢 Admin Unlimited\n"
        "👥 <b>Current Cycle:</b> <code>0/1</code>\n"
        "📌 <b>Your Personal Referral Link:</b>\n"
        "<code>https://t.me/Msk_Auto_claimBot?start=ref_123</code></blockquote>\n\n"
        "💡 <i>" + "\n".join(note) + "</i>\n\n"
        "🔄 <b>Updated:</b> <code>20 Dec 2026, 01:43:05 AM</code>"
    )
    out = ns3["_rich_body_html"](refer_text)
    plain = html.unescape(re.sub(r"<[^>]+>", "\n", out))
    for line in note:
        assert line in plain, f"note line kata: {line!r}\n{out}"
    assert "…" not in plain and "..." not in plain, out
    assert "20 Dec 2026, 01:43:05 AM" in plain, out
    assert out.count("<blockquote>") == out.count("</blockquote>"), out

print("check-ryze-refresh-start PASS (age edit+Updated, parallel verify/channel, "
      "rich session 8s, 4 thread, refer note EN/BN purota)")
