#!/usr/bin/env python3
"""Gamize HTML 403 = WAF host/IP block, ekbar-e theme jabe, Ryze path cholbe."""
import pathlib
text = (pathlib.Path(__file__).resolve().parent.parent / "ryze" / "ryze_bot.py").read_text(encoding="utf-8")
assert "_waf_block" in text and "WAF host/IP block" in text
assert text.count('rule_data.get("_waf_block")') >= 1
assert text.count('rule_reward.get("_waf_block")') >= 1
assert "_scan_pairs(checkin_res)" in text and "api_claim_targeted_campaign_reward(user, _cc, _rc" in text
print("check-ryze-gamize-waf ok")
