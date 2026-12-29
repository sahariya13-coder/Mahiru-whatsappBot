#!/usr/bin/env python3
"""Ryze claim verify (Msk 2026-12-30): 0 coin hole Already Claimed noy.

App-e Claim Today's Bonus khola thakleo bot Already Claimed bolchilo.
Ekhon response/balance verify na hole had_error, streak/date mark noy.
"""
import ast, pathlib, threading

src = pathlib.Path(__file__).resolve().parent.parent / "ryze" / "ryze_bot.py"
text = src.read_text(encoding="utf-8")
assert "claim verify hoy ni, 0 coin" in text
"tgt_count <= 31" in text
assert text.count('claim_meta.get("verified_claim")') >= 3
assert "Verified Already Claimed (0)" in text
assert "_collect_rule_names(checkin_res" in text and "_collect_rule_names(comp_res" in text

tree = ast.parse(text)
want = {"_claim_already_text", "_collect_rule_names", "_find_field",
        "_rule_data_line", "_process_full_coin_claim_detailed"}
ns = {"_THREAD_LOCAL": threading.local(),
      "esc": lambda v: str(v),
      "is_auth_error": lambda r: bool(isinstance(r, dict) and r.get("auth")),
      "_safe_int": lambda v, d=0: int(v) if str(v).lstrip("-").isdigit() else d,
      "format_coins": lambda v: str(v)}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name in want:
        exec(compile(ast.Module([node], []), str(src), "exec"), ns)

user = {"current_coins": 1000}
def base(gamize, loyalty=1000, checkin=None):
    ns["api_get_daily_checkin_gamification"] = lambda u: checkin or {
        "status": "success", "data": {"daily_checkin_gamification_data":
        {"current_checkin_count": 197, "target_checkin_count": 280},
        "daily_games_data": {"rule_name": "Jackpot15kNewDec30"}}}
    ns["api_get_partner_token"] = lambda u, p: {"status": "success", "data": {"token": "x"}}
    ns["api_get_gamification_components"] = lambda u: {"status": "success", "data": {"components": [
        {"daily_streak_gamification_data": {"rule_name": "daily_checkin_newDec30"}}]}}
    ns["api_get_targeted_campaigns"] = lambda u, modality=None: {"status": "success", "data": {"campaigns": []}}
    ns["api_get_loyalty_profile"] = lambda u: {"status": "success", "data": {"available_point": loyalty}}
    ns["call_gamize_api"] = gamize

# 1) sob fail / khali -> 0 coin, had_error, already noy, 197/280 log-e noy
base(lambda *a, **k: {"error": "down", "_http_status": 500})
logs, gained, now, meta = ns["_process_full_coin_claim_detailed"](user, coins_before=1000)
assert gained == 0 and meta["had_error"] and not meta["verified_already"], meta
assert not any("197/280" in x for x in logs), logs

# 2) explicit already claimed, onno fail nei -> verified_already
def already(ep, method="GET", partner_token="", params=None, json_data=None):
    if "streak" in ep:
        return {"message": "Already claimed today"}
    if "rule/data" in ep:
        return {"data": {"prize": "15K"}}
    return {"message": "Already claimed", "widget": {"display": False, "noOfSpinsLeft": 0}}
base(already)
logs, gained, now, meta = ns["_process_full_coin_claim_detailed"](user, coins_before=1000)
assert gained == 0 and meta["verified_already"] and not meta["had_error"], meta

# 3) coin claim + balance bare -> verified
def win(ep, method="GET", partner_token="", params=None, json_data=None):
    if "streak" in ep and params.get("ruleName") == "daily_checkin_newDec30":
        return {"rewardWon": True, "coins": 150000, "message": "success"}
    if "streak" in ep:
        return {"message": "Already claimed today"}
    if "rule/data" in ep:
        return {"data": {"prize": "15K"}}
    return {"message": "Already claimed", "widget": {"display": False, "noOfSpinsLeft": 0}}
base(win, loyalty=151000)
logs, gained, now, meta = ns["_process_full_coin_claim_detailed"](user, coins_before=1000)
assert gained == 150000 and meta["verified_claim"] and not meta["had_error"], (gained, meta)

# 4) coin dabi kintu balance bare ni -> verify noy
base(win, loyalty=1000)
logs, gained, now, meta = ns["_process_full_coin_claim_detailed"](user, coins_before=1000)
assert gained == 150000 and not meta["verified_claim"] and meta["had_error"], meta

print("check-ryze-claim-verify PASS")
