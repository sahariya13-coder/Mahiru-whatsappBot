#!/usr/bin/env python3
"""Ryze referral control + claim label (Msk 2026-12-28).

Referral card button card-er bhitore thakbe: rich tg-button-e url
button-e url=, copy_text-e text=, data= shudhu callback_data-r --
data= diye url/copy dile rich reject hoye button niche pill hoto.
Link kacha lekha na, Copy button-e; Updated-e second na.
Purono admin await (Refer Target) Claim Label input kheye felto.
"""
import ast
import html
import os
import pathlib
import re
import tempfile
import threading
from types import SimpleNamespace

root = pathlib.Path(__file__).resolve().parent.parent
text = (root / "ryze" / "ryze_bot.py").read_text(encoding="utf-8")

assert '<tg-button type="url"{st} url=' in text, "url button-e url= nai"
assert '<tg-button type="copy_text"{st} text=' in text, "copy button-e text= nai"
assert '<tg-button type="url"{st} data=' not in text
assert '<tg-button type="copy_text"{st} data=' not in text

view = text[text.index("def show_referral_view"):text.index("def show_my_sims_view")]
assert "<code>{esc(ref_link)}</code>" not in view, "kacha referral link card-e"
assert 'copy_btn("Link", ref_link)' in view
assert "%I:%M:%S" not in view, "Updated-e second roye geche"
assert "get_reward_days()" in view, "reward days setting theke na"
assert "verify_pending_referrals(ref_id=user_id, force=True)" in text, \
    "Refresh verify cooldown-e atke thakbe"
assert "_FINALIZE_REF_LOCK" in text, "double credit race guard nai"
assert "_clear_admin_awaits(user_id, keep=\"admin\")" in text
assert "_clear_admin_awaits(user_id, keep=\"ref\")" in text

tree = ast.parse(text)
ns = {"html": html, "PREMIUM_EMOJI_MAP": {}}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name in (
            "_rich_attr", "_rich_button_label", "_rich_buttons_html"):
        exec(compile(ast.Module([node], []), "ryze_bot.py", "exec"), ns)

def btn(**kw):
    base = dict(text="", callback_data=None, url=None, copy_text=None,
                style=None, icon_custom_emoji_id=None)
    base.update(kw)
    return SimpleNamespace(**base)

mk = SimpleNamespace(keyboard=[
    [btn(text="Copy Link", copy_text={"text": "https://t.me/x?start=ref_1"})],
    [btn(text="Share", url="https://t.me/share/url?url=a&text=b", style="success")],
    [btn(text="Refresh", callback_data="refer_menu", style="primary")],
])
out = ns["_rich_buttons_html"](mk)
assert 'type="copy_text" style="primary" text="https://t.me/x?start=ref_1"' in out, out
assert 'type="url" style="success" url="https://t.me/share/url?url=a&amp;text=b"' in out, out
assert 'type="callback_data" style="primary" data="refer_menu"' in out, out

# Claim label: 165k soho sob compact rup, vul rup na; save roundtrip
seg = text[text.index("_CLAIM_LABEL_DEFAULT"):text.index("def is_whitelisted")]
with tempfile.TemporaryDirectory() as td:
    os.environ["DATA_DIR"] = td
    g = {"re": re, "os": os, "json": __import__("json"), "threading": threading,
         "_ADMIN_SETTINGS_LOCK": threading.Lock(), "_PAUSE_MSG_DEFAULT": "x"}
    exec(seg, g)
    for raw, want in [("165k", "165K"), ("165K", "165K"), ("500K", "500K"),
                      ("1.5M", "1.5M"), ("2M", "2M"), ("১৬৫k", "165K")]:
        assert g["_clean_claim_label"](raw) == want, raw
    for bad in ["1.5.2M", "0K", "abc", "", "1,M", "-5K"]:
        assert g["_clean_claim_label"](bad) is None, bad
    g["save_ryze_admin_settings"](claim_label="165k")
    assert g["claim_button_label"]() == "🎁 Claim 165K"
    assert g["get_claim_label"]() == "165K"

# Await clear: ek prompt khulle ager ta muche jabe
ns2 = {"_REF_AWAIT": {7: "target"}, "_ADMIN_AWAIT": {}, "_FJ_AWAIT_ADD": {7}}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name == "_clear_admin_awaits":
        exec(compile(ast.Module([node], []), "ryze_bot.py", "exec"), ns2)
ns2["_clear_admin_awaits"](7, keep="admin")
assert ns2["_REF_AWAIT"] == {} and ns2["_FJ_AWAIT_ADD"] == set()

# Cycle target-er beshi dekhabe na (target komano hole)
ns3 = {"_as_int": lambda v, d=0: int(v or d), "get_required_referrals": lambda: 2}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name == "get_referral_progress":
        exec(compile(ast.Module([node], []), "ryze_bot.py", "exec"), ns3)
assert ns3["get_referral_progress"](
    {"referral_count": 4, "referrals_consumed": 0, "sub_expires_at": 0})[:3] == (4, 0, 2)

print("check-ryze-referral-control PASS")
