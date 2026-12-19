#!/usr/bin/env python3
"""Ryze in-card button check (Msk 2026-12-20).

Sob button rich card-er BHITORE asol rongin tg-button hobe -- card-er
niche alada inline keyboard na, text/link button na. Central hook
safe_telegram_call-e, tai ui_send/ui_edit/render_view/direct send sob
screen-i pabe. Rich reject hole classic fallback-e button harabe na.
"""
import ast
import html
import pathlib
import re
from types import SimpleNamespace

root = pathlib.Path(__file__).resolve().parent.parent
text = (root / "ryze" / "ryze_bot.py").read_text(encoding="utf-8")

assert "def _try_rich_card(" in text and "def _rich_buttons_html(" in text
assert "_try_rich_details" not in text, "purono long-only rich path roye geche"
assert 'payload["reply_markup"]' not in text, "rich card-er niche reply_markup jacche"
for kind in ("callback_data", "url", "copy_text"):
    assert f'<tg-button type="{kind}"' in text, f"{kind} in-card button nai"
# Central hook: safe_telegram_call thekei rich try hobe
hook = text.index("def safe_telegram_call(")
assert "_try_rich_card(_chat" in text[hook:hook + 4000], "central hook nai"
# Direct bot.send_message bypass thakbe na (sudhu safe_telegram_call-er bhitore fn)
for m in re.finditer(r"bot\.send_message\(", text):
    raise AssertionError(f"direct bot.send_message bypass line {text[:m.start()].count(chr(10)) + 1}")
assert "nav_back" in text and "_nav_inject" in text, "Back system hariyeche"

# Button conversion alada chaliye jachai (bot import na kore)
tree = ast.parse(text)
ns = {"html": html, "PREMIUM_EMOJI_MAP": {"🏠": ("123", "🏠")}}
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
    [btn(text="Main Menu", callback_data="main_menu", style="primary",
         icon_custom_emoji_id="123"),
     btn(text="Close", callback_data="close_message")],
    [btn(text="Join", url="https://t.me/MSKnet0", style="success")],
    [btn(text="📋 Copy Link", copy_text={"text": "https://example.com"})],
])
out = ns["_rich_buttons_html"](mk)
assert out.count("<tg-button-row>") == 3, out
assert 'type="callback_data" style="primary" data="main_menu">🏠 Main Menu<' in out, out
assert 'style="danger" data="close_message"' in out, out
assert 'type="url" style="success" data="https://t.me/MSKnet0"' in out, out
assert 'type="copy_text"' in out and 'data="https://example.com"' in out, out
# Lomba label row venge jabe, label katbe na
long_mk = SimpleNamespace(keyboard=[[btn(text="Admin Sub-Bot Mode Settings",
                                         callback_data="a"),
                                     btn(text="Normal User Mode Settings",
                                         callback_data="b")]])
assert ns["_rich_buttons_html"](long_mk).count("<tg-button-row>") == 2
# In-card-e na jaoa button -> None (classic fallback, button harabe na)
assert ns["_rich_buttons_html"](SimpleNamespace(
    keyboard=[[btn(text="X")]])) is None
assert ns["_rich_buttons_html"](None) == ""

# Refer page: blockquote <p>-er bhitore gele rich reject (live fail)
assert '<p>{rest}</p>' not in text
assert "refer_menu view failed" in text and "refer_menu verify failed" in text
assert "পেজ লোড হতে সমস্যা হয়েছে" in text, "fallback Bangla horofe nai"

# Refer page-er asol text diye rich body chaliye jachai (Msk 2026-12-20
# load error): blockquote-er 3rd line theke <p>-te dhuke invalid
# nesting hoto, raw & ar strip("<br>")-e tag-er > kata jeto.
import sys as _sys
_sys.path.insert(0, str(root / "ryze"))
from flow_card import rich_card as _rich_card
_ns = {"html": html, "re": re, "rich_card": _rich_card}
for _node in tree.body:
    if isinstance(_node, ast.FunctionDef) and _node.name in (
            "_rich_details_html", "_rich_body_html"):
        exec(compile(ast.Module([_node], []), "ryze_bot.py", "exec"), _ns)
_refer = (
    "👥 <b>REFERRAL & 90-DAY PLAN</b>\n"
    "<blockquote>🔓 <b>Plan Status:</b> 🟢 Admin Unlimited\n"
    "👥 <b>Current Cycle:</b> <code>0/5</code>\n"
    "📊 <b>Total Verified Referrals:</b> <code>0</code>\n\n"
    "📌 <b>Your Personal Referral Link:</b>\n"
    "<code>https://t.me/Msk_Auto_claimBot?start=ref_123</code></blockquote>\n\n"
    "💡 <i>Login & Auto-Claim.</i>\n\n"
    "👥 <b>Your Invited Friends:</b>\n"
    "<blockquote>✅ Friend (@friend)\n⏳ Friend2</blockquote>"
)
_out = re.sub(r"&(?!(amp|lt|gt|quot|#\d+|#x[0-9a-fA-F]+);)", "&amp;",
              _ns["_rich_body_html"](_refer))
assert _out.count("<blockquote>") == _out.count("</blockquote>") == 2, _out
assert _out.count("<p>") == _out.count("</p>"), _out
assert "</code></blockquote>" in _out, _out
assert "REFERRAL &amp; 90-DAY" in _out and "Login &amp; Auto-Claim" in _out, _out
assert "Your Invited Friends:</b>" in _out, _out
for _m in re.finditer(r"<p>(.*?)</p>", _out, re.S):
    assert "blockquote" not in _m.group(1), _out

# Copy button dict hole telebot to_dict() crash -> classic fallback
# more Refer page load error (Msk 2026-12-20 asol data simulation-e
# dhora): copy_text obosshoi CopyTextButton object hobe.
assert "copy_text=CopyTextButton" in text, "copy_btn dict crash firbe"
assert "_copy_val" in text, "rich copy button object/dict dutai na"
print("check-ryze-in-card-buttons PASS (central hook, callback/url/copy, Back ok)")
