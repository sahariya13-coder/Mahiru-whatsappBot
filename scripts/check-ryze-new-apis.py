#!/usr/bin/env python3
"""Ryze new API check (Msk 2026-12-29): Gamize rule/data + sim-purchase status.

Rule naam tarikh-onujayi bodlay (Jackpot15kNewDec28, 150kDecNew),
tai hardcode noy: cholti naam components/checkin theke niye rule/data.
Sim kena obostha My SIMs card-e, asol data na ele banano status noy.
"""
import ast
import html
import pathlib

src = pathlib.Path(__file__).resolve().parent.parent / "ryze" / "ryze_bot.py"
text = src.read_text(encoding="utf-8")

assert "Jackpot15kNewDec28" not in text and "150kDecNew" not in text, "tarikher rule naam hardcode"
assert "/GamificationUserService/reward/get/rule/data" in text
assert "/api/v1/common/sim-purchase/status" in text
assert "discovered_rules" in text and "streak_rule_names + discovered_rules" in text
# rule/data claim loop-er age
assert text.index("reward/get/rule/data") < text.index("# B. Claim Spin Wheel")
# discovered rule spin claim talikay-o thake (150kDecNew ele claim hobe)
assert "spin_rule_names.append(r_name)" in text
# My SIMs card-e purchase line
_sims = text[text.index("def show_my_sims_view"):text.index("def show_streak_view")]
assert "_sim_purchase_status_line(user, lang)" in _sims

tree = ast.parse(text)
ns = {"esc": lambda v: html.escape(str(v), quote=False),
      "L": lambda lang, en, bn: bn if lang == "bn" else en}
want = {"_find_field", "_rule_data_line", "_sim_purchase_status_line"}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name in want:
        exec(compile(ast.Module([node], []), str(src), "exec"), ns)

line = ns["_rule_data_line"]("Jackpot15kNewDec28",
    {"data": {"prize": "15K Coins", "endDate": "29 Dec", "terms": "Spin once"}})
assert "15K Coins" in line and "29 Dec" in line and "Spin once" in line, line
assert ns["_rule_data_line"]("X", {"error": "no"}) == ""
assert ns["_rule_data_line"]("X", {"data": {}}) == "", "khali data-e banano line"

ns["api_get_sim_purchase_status"] = lambda u: {
    "status": "success", "data": {"purchase_status": "pending", "msisdn": "01XXXXXXXXX"}}
out = ns["_sim_purchase_status_line"]({"access_token": "t"}, "en")
assert "pending" in out, out
ns["api_get_sim_purchase_status"] = lambda u: {"error": "down"}
assert ns["_sim_purchase_status_line"]({"access_token": "t"}, "en") == ""
assert ns["_sim_purchase_status_line"]({}, "en") == "", "login chara call noy"

print("check-ryze-new-apis PASS")
