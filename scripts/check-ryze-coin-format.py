#!/usr/bin/env python3
"""Ryze coin 1K/1M/1B format check (Msk 2026-12-20).

Coin dekhanor sob jaygay shared format_coins helper thakbe —
339,000 na, 339K. Ekta jaygay-o purono comma format thakle fail.
"""
import ast
import pathlib
import sys

src = pathlib.Path(__file__).resolve().parent.parent / "ryze" / "ryze_bot.py"
text = src.read_text(encoding="utf-8")

assert "def format_coins(val):" in text, "format_coins helper nai"
assert ":,}" not in text, "purono comma coin format roye geche"
uses = text.count("format_coins(") - 1  # def line bad
assert uses >= 36, f"coin dekhanor jayga kom: {uses}"

# Helper-ta alada kore chaliye man jachai (bot import na kore)
tree = ast.parse(text)
ns = {}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name in ("_as_int", "format_coins"):
        exec(compile(ast.Module([node], []), str(src), "exec"), ns)
fmt = ns["format_coins"]
cases = {
    0: "0", 999: "999", 1000: "1K", 12345: "12.3K", 165000: "165K",
    339000: "339K", 839000: "839K", 1000000: "1M", 1182000: "1.2M",
    1524000: "1.5M", 1000000000: "1B", 1500000000: "1.5B",
    None: "0", "5000": "5K",
}
for given, want in cases.items():
    got = fmt(given)
    assert got == want, f"format_coins({given!r})={got!r}, chai {want!r}"

print(f"check-ryze-coin-format PASS ({uses} jaygay format_coins)")
