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

# identifier JWT: gamize iss age, onno JWT noy, Bearer khule, field path
import ast, base64, json as _json, time as _time, re as _re
_tree = ast.parse(s)
_ns = {"json": _json, "time": _time, "re": _re}
for _n in _tree.body:
    if isinstance(_n, ast.FunctionDef) and _n.name in ("_jwt_payload", "_identifier_jwt_from", "_partner_field_names"):
        exec(compile(ast.Module([_n], []), "ryze_bot.py", "exec"), _ns)
def _jwt(payload):
    enc = lambda o: base64.urlsafe_b64encode(_json.dumps(o).encode()).decode().rstrip("=")
    return enc({"alg": "HS256"}) + "." + enc(payload) + ".sig"
_gam = _jwt({"sub": "x", "iss": "http://gamize.com", "exp": _time.time() + 3600})
_other = _jwt({"sub": "y", "iss": "https://ryze.live", "exp": _time.time() + 3600})
_res = {"status": "success", "data": {"token": _other, "nested": {"identifier": "Bearer " + _gam}}}
assert _ns["_identifier_jwt_from"](_res) == _gam
assert _ns["_identifier_jwt_from"]({"data": {"access_token": _other}}) == ""
assert "nested.identifier" in _ns["_partner_field_names"](_res)
assert "identifier JWT nei, Gamize call kora hoy ni" in s
print('check-ryze-identifier-jwt ok')
assert '"voucher":' in s and 'voucherCode' not in s
assert '6a5efc186c0b0300011f04a1' not in s and 'or "214"' not in s
assert '_gamize_ids(_rule_data_by_name.get(sp_rule), rule_reward)' in s
assert 'asol ID response-e nei' in s
print('check-ryze-rewardwon-body ok')
assert '"id": activity_id' in s and 'activity/played' in s
print('check-ryze-played-body ok')
assert '"sessionId": sess_id' not in s
print('check-ryze-displayed-body ok')
