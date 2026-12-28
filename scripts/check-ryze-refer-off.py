#!/usr/bin/env python3
"""Ryze referral OFF check (Msk 2026-12-20).

Refer off korle off-i thakbe: admin-o link pabe na, notun invite
capture/reward hobe na, main menu-te share link thakbe na,
setting file-e save theke restart-er poro OFF thakbe.
OFF thakle referral gate-o thakbe na (Msk 2026-12-29): progress/
check/Login-left na, Login sorasori khulbe, expiry logout-o na.
ON thakle ager niyom-i.
"""
import ast
import json
import os
import pathlib
import tempfile
import threading

src = pathlib.Path(__file__).resolve().parent.parent / "ryze" / "ryze_bot.py"
text = src.read_text(encoding="utf-8")

assert "not referral_enabled() and int(uid) != ADMIN_ID" not in text, "admin bypass roye geche"
assert "if referral_enabled() and len(parts) >= 2" in text, "off obosthay capture bondho nai"
assert "Refer OFF করুন (এখন ON)" in text, "toggle button action label nai"
assert "⛔ Referral OFF" in text, "main menu share link off-e bondho nai"

# Settings save/load roundtrip (restart simulation): function-gulo alada chalai
tree = ast.parse(text)
ns = {"os": os, "json": json, "threading": threading, "_REF_SETTINGS_LOCK": threading.Lock()}
want = {"_ref_settings_path", "get_referral_settings", "save_referral_settings", "referral_enabled"}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name in want:
        exec(compile(ast.Module([node], []), str(src), "exec"), ns)

with tempfile.TemporaryDirectory() as td:
    os.environ["DATA_DIR"] = td
    assert ns["referral_enabled"]() is True
    ns["save_referral_settings"](enabled=False)
    assert ns["referral_enabled"]() is False, "off save hoy nai"
    # restart: file theke abar pora
    assert ns["get_referral_settings"]()["enabled"] is False
    ns["save_referral_settings"](enabled=True)
    assert ns["referral_enabled"]() is True, "on abar chalu hoy nai"
    # string "false" file-e thakleo off-i bujhbe
    pathlib.Path(td, "referral_settings.json").write_text(json.dumps({"enabled": "false"}))
    assert ns["referral_enabled"]() is False

assert "ref_id == ADMIN_ID or get_user(ref_id)" in text, "admin link capture nai"
assert "Your Invited Friends" in text, "invited list nai"
# credit-er age verified mark hobe na: finalize-e save verified credit block-er pore
fin = text.split("def finalize_pending_referral_if_verified")[1].split("_PENDING_REF_LOCK")[0]
assert fin.index("referral_count=new_total") < fin.rindex("save_user(uid, _sync_sim=False, referral_verified=1)"), "verified age, reward harabe"

# Refer note grammar (Msk 2026-12-20): "Every 1 referrals unlocks" vul,
# note kata/grammar thakbe na — puro porishkar lekha, singular/plural thik.
assert "Every {get_required_referrals()} referrals unlocks" not in text
assert "friend(s)" not in text
assert "Complete {_req_n} verified" in text
assert "def _plural(" in text
# Note chhoto line-e vanga (Msk 2026-12-20): lomba ek line card-e
# "Complete 1 verifie…" kete jeto -- note-er proti ongsho alada line-e.
assert "Friend must start the bot\\nand join all" in text, "refer note line vanga nai"
assert "verified {_plural(_req_n, _W_REFERRAL)}\\nto unlock" in text, "refer note Complete line vanga nai"
assert "A referral counts only after your friend starts the bot and joins all" not in text, "lomba note line fire eseche"

# OFF = gate nai: expired / plan-hin member-o login gate par hobe,
# ON hole ager niyom fire asbe. Toggle-e cache nai, songe songe bodlay.
_gate = {"enabled": False}
ns4 = {"ADMIN_ID": 1, "_as_int": lambda v, d=0: int(v or d),
       "referral_enabled": lambda: _gate["enabled"],
       "time": __import__("time")}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name == "is_subscription_active":
        exec(compile(ast.Module([node], []), str(src), "exec"), ns4)
_expired = {"user_id": 2, "admin_approved": 0, "sub_expires_at": 0}
assert ns4["is_subscription_active"](_expired) is True, "OFF-e gate roye geche"
assert ns4["is_subscription_active"](None) is True, "OFF-e notun member atke"
_gate["enabled"] = True
assert ns4["is_subscription_active"](_expired) is False, "ON-e gate khula roye geche"
assert ns4["is_subscription_active"](
    {"user_id": 2, "sub_expires_at": 9999999999}) is True
_gate["enabled"] = False
assert ns4["is_subscription_active"](_expired) is True, "toggle songe songe kaj kore na"

_exp = text[text.index("def expire_overdue_subscriptions"):text.index("def upgrade_existing")]
assert "if not referral_enabled():\n        return 0" in _exp, "OFF-e expiry logout hobe"
_view = text[text.index("def show_referral_view"):text.index("def show_my_sims_view")]
_off_seg = _view.split("total, cycle")[0]
assert 'callback_data="start_login"' in _off_seg, "OFF card-e Login button nai"
assert "Progress" not in _off_seg and "Check Referrals" not in _off_seg
_menu = text[text.index("def build_main_menu("):text.index("def show_autoclaim_view")]
assert "if referral_enabled():" in _menu.split("elif is_subscription_active")[1], \
    "OFF-e Refer & Plan button roye jabe"
_hub = text[text.index("def build_main_menu_text"):text.index('@bot.message_handler(commands=["start"')]
assert "Referral OFF — login open" in _hub, "hub-e OFF plan note nai"

print("check-ryze-refer-off PASS")
