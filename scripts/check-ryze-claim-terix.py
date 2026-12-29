import pathlib, re, sys
s = pathlib.Path(__file__).resolve().parent.parent.joinpath('ryze/ryze_bot.py').read_text(encoding='utf-8')
rules = ["Slot150K","Jackpot15K","Pool","spin_wheel","ryze_spin_wheel","daily_spin",
         "Slot7","5Star","Slot250K","Spin250K","Spin150K","Spin7","Scratch15k","New5Star"]
# guessed streak naam thakbe na, cholti naam response thekei (2026-12-30)
assert 'streak_rule_names = []' in s
for r in rules: assert f'"{r}"' in s, r
for frag in ["api_get_gamification_components(user)", "daily_games_data", "gamecard_data",
             "milestone_game_data", "mini_games_data",
             "/GamificationUserService/reward/get/daily/streak/reward",
             "/GamificationUserService/reward/get/rule/reward",
             "/GamificationUserService/usertransaction/activity/displayed",
             "/GamificationUserService/usertransaction/activity/played",
             "/GamificationUserService/usertransaction/activity/rewardwon",
             "api_get_targeted_campaigns", "api_claim_targeted_campaign_reward",
             "def handle_milestone_claim", "claim_button_label()", "coins_before=before_coins",
             "observed_delta"]:
    assert frag in s, frag
# order of 4-step sequence in claim function
claim = s[s.index('def _process_full_coin_claim_detailed'):s.index('def handle_milestone_claim')]
order = [claim.index(x) for x in ["reward/get/rule/reward","activity/displayed","activity/played","activity/rewardwon"]]
assert order == sorted(order), order
assert 'terix' not in s.lower() and 't.me/terix' not in s
print('check-ryze-claim-terix OK', len(rules), 'rules')
