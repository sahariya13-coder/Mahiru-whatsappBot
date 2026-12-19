#!/usr/bin/env python3
"""Ryze referral OFF check (Msk 2026-12-20).

Refer off korle off-i thakbe: admin-o link pabe na, notun invite
capture/reward hobe na, main menu-te share link thakbe na,
setting file-e save theke restart-er poro OFF thakbe.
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
assert "Complete {get_required_referrals()} verified" in text
assert "def _plural(" in text
# Note chhoto line-e vanga (Msk 2026-12-20): lomba ek line card-e
# "Complete 1 verifie…" kete jeto -- note-er proti ongsho alada line-e.
assert "Friend must start the bot\\nand join all" in text, "refer note line vanga nai"
assert "verified {_plural(get_required_referrals(), _W_REFERRAL)}\\nto unlock" in text, "refer note Complete line vanga nai"
assert "A referral counts only after your friend starts the bot and joins all" not in text, "lomba note line fire eseche"
print("check-ryze-refer-off PASS")
