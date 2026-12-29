import pathlib
s = pathlib.Path('ryze/ryze_bot.py').read_text()
j = pathlib.Path('lib/ryzeSidecar.js').read_text()
for needle in ['RYZE_GAMIZE_API_KEY','GAMIFICATION_API_KEY','_gamize_key_from','_RUNTIME_GAMIZE_KEY',
               'os.path.dirname(BASE_DIR), ".env"','Altare .env-te GAMIZE_API_KEY lagbe',
               '_collect_rule_names(token_res']:
    assert needle in s, needle
for needle in ['GAMIZE_KEYS','GAMIZE_API_KEY host-e nei']:
    assert needle in j, needle
assert 'GAMIZE_API_KEY is not configured' not in s
print('check-ryze-gamize-key ok')
assert '_date_rule_candidates' in s and 'Jackpot15kNew{mon}{d.day}' in s and '150k{mon}New' in s
for needle in ['Ktor client','x-gamification-api-key','x-gamification-identifier-key','accept-charset','errorMessage','errorCode','_identifier_jwt_from','identifier JWT partner-token']:
    assert needle in s, needle
print('check-ryze-gamize-headers ok')
