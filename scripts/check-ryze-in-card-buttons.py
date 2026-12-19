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
print("check-ryze-in-card-buttons PASS (central hook, callback/url/copy, Back ok)")
