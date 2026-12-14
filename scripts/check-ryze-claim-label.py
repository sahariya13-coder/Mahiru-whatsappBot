import os, pathlib, re, tempfile, json, threading
s = pathlib.Path(__file__).resolve().parent.parent.joinpath('ryze/ryze_bot.py').read_text(encoding='utf-8')
assert 'Claim 1.5M' not in s and s.count('claim_button_label()') >= 5
assert 'claim_config' not in s  # no rule toggles, logic unchanged
for frag in ['admin_bot_claim_label','admin_bot_claim_label_reset','শুধু button-এর লেখা','/claimlabel']:
    assert frag in s, frag
seg = s[s.index('_CLAIM_LABEL_DEFAULT'):s.index('def is_whitelisted')]
with tempfile.TemporaryDirectory() as td:
    os.environ['DATA_DIR'] = td
    g = {'re': re, 'os': os, 'json': json, 'threading': threading,
         '_ADMIN_SETTINGS_LOCK': threading.Lock(), '_PAUSE_MSG_DEFAULT': 'x'}
    exec(seg, g)
    assert g['claim_button_label']() == '🎁 Claim 1.5M'
    g['save_ryze_admin_settings'](claim_label='2m')
    assert g['claim_button_label']() == '🎁 Claim 2M'
    assert g['_clean_claim_label']('Claim 500K') == '500K'
    assert g['_clean_claim_label']('<b>9M</b>') is None
    g['save_ryze_admin_settings'](claim_label='bad!!')
    assert g['get_claim_label']() == '1.5M'
    saved = json.load(open(os.path.join(td, 'ryze_admin_settings.json'), encoding='utf-8'))
    assert saved['claim_label'] == '1.5M'
print('check-ryze-claim-label OK')
