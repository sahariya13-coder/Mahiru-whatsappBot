#!/usr/bin/env python3
"""Ryze loading check (Msk 2026-12-23): central format sob bot-e ek-i --
kajer naam, [■■■■■■■□□□] 10 box + %, hisab thakle Done/Size/Speed/ETA.
Simulated render: asol bot na chaliye helper-ta stub render_view diye
chalano hoy, ek-i message edit / 100% / error / delayed-na-dekhano jachai.
"""
import logging
import math
import os
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(ROOT, "ryze", "ryze_bot.py"), encoding="utf-8").read()

# --- covered slow flows: prottektay start_loading thakte hobe ---
COVERED = [
    "Checking daily check-in, streak & spin rewards...",   # /claim + claim button
    "Checking 150K milestone...",                          # milestone button
    "Running auto-claim now...",                           # autoclaim_run_now
    "exchange...",                                         # exec_buy
    "Fetching balance & data info...",                     # balance view
    "Loading coin profile...",                             # coins view
    "Loading Coin Store...",                               # store view
    "Verifying channel join...",                           # verify_force_sub
    "Refreshing referral progress...",                     # refer refresh
    "Checking referral progress...",                       # login/main_menu verify
    "Sending OTP code...",                                 # OTP send/resend
    "Verifying OTP code...",                               # OTP verify + login
    "Broadcast started for",                               # broadcast count
    "Starting paced Auto-Claim batch",                     # admin batch claim
    "Running claim for",                                   # admin force claim
    "Safety backup + restore",                             # restore apply
    "Backup file download",                                # restore file download
    "Exporting encrypted database snapshot...",            # export/backup
    "Loading emojis",                                      # emoji pack fetch
]
for marker in COVERED:
    assert marker in SRC, "covered loading marker nai: " + marker
assert SRC.count("start_loading(") >= 20, "start_loading call kom"
# Purono plain status text ar thakbe na (loading format-e geche)
for old in ("Please wait a few seconds", "⏳ Sending OTP code",
            "⏳ Verifying OTP code", "⏳ <b>Running auto-claim"):
    assert old not in SRC, "purono status text roye geche: " + old

# --- helper extract kore stub diye chalano ---
start = SRC.index("# ================= CENTRAL LOADING CARD")
end = SRC.index("def add_footer_buttons")
helper_src = SRC[start:end]

renders = []


class FakeMarkup:
    def __init__(self):
        self.keyboard = []

    def row(self, *btns):
        self.keyboard.append(list(btns))


def fake_render_view(chat_id, text, reply_markup=None, message_id=None,
                     reply_to_message_id=None):
    renders.append({"chat_id": chat_id, "text": text,
                    "message_id": message_id,
                    "reply_to": reply_to_message_id,
                    "markup": reply_markup})
    return message_id if message_id else 4242


g = {
    "threading": threading, "time": time, "math": math,
    "logger": logging.getLogger("check-ryze-loading"),
    "InlineKeyboardMarkup": FakeMarkup,
    "pbtn": lambda text, **kw: (text, kw.get("callback_data")),
    "L": lambda lang, en, bn: bn if lang == "bn" else en,
    "render_view": fake_render_view,
    "safe_telegram_call": lambda fn, *a, **k: fn(*a),
    "bot": type("B", (), {"delete_message": staticmethod(lambda c, m: True)})(),
}
exec(compile(helper_src, "loading_helper", "exec"), g)

# format: 10 box bar + % + hisab line
assert g["_loading_bar"](70) == "[■■■■■■■□□□]"
assert g["_loading_bar"](0) == "[" + "□" * 10 + "]"
assert g["_loading_bar"](100) == "[" + "■" * 10 + "]"
txt = g["format_loading_text"]("Broadcast", 70, stats="Done: 7/10 • ETA: 3s")
assert "⏳ <b>Broadcast</b>" in txt and "[■■■■■■■□□□] <b>70%</b>" in txt
assert "Done: 7/10 • ETA: 3s" in txt
assert g["_loading_fmt_bytes"](7 * 1048576) == "7 MB"
assert g["_loading_fmt_eta"](65) == "1m 05s"

# manual count: Done/Speed/ETA, complete-e 100% ek-i message
renders.clear()
ld = g["start_loading"](111, "Broadcast started for 10 users",
                        manual=True, total=10)
assert ld.message_id == 4242 and ld.shown
assert "[□□□□□□□□□□] <b>1%</b>" in renders[0]["text"], renders[0]["text"]
ld._started = time.monotonic() - 10
ld._last_edit_at = time.monotonic() - 10
ld.set_count(5, 10)
last = renders[-1]["text"]
assert "[■■■■■□□□□□] <b>50%</b>" in last, last
assert "Done: 5/10" in last and "Speed: 0.5/s" in last and ("ETA: 10s" in last or "ETA: 11s" in last), last
ld.complete()
last = renders[-1]
assert last["message_id"] == 4242, "100% ek-i message-e na"
assert "[■■■■■■■■■■] <b>100%</b>" in last["text"], last["text"]
assert "Done: 10/10" in last["text"] and "ETA" not in last["text"]

# delayed: kaj age shesh hole loading dekhabe na
renders.clear()
ld2 = g["start_loading"](111, "Fetching balance...", message_id=99, delay=5)
ld2.stop()
time.sleep(0.25)
assert not ld2.shown and renders == [], "fast kaj-e loading dekhiye fello"

# delayed shown hole ek-i message edit, error-o ek-i card-e
renders.clear()
ld3 = g["start_loading"](111, "Fetching balance...", message_id=99, delay=0.1)
time.sleep(0.45)
assert ld3.shown and renders and renders[0]["message_id"] == 99
ld3.fail("❌ <b>Error</b>")
assert renders[-1]["message_id"] == 99 and "Error" in renders[-1]["text"]

# ticker: somoy gele pct bare, 90-r beshi na, complete-e 100
renders.clear()
ld4 = g["start_loading"](111, "Checking rewards...", message_id=77)
time.sleep(1.8)
pcts = []
for r in renders:
    for tok in r["text"].replace("<b>", " ").replace("</b>", " ").split():
        if tok.endswith("%"):
            pcts.append(int(tok[:-1]))
assert pcts and pcts[0] == 1 and max(pcts) > 1 and max(pcts) <= 90, pcts
ld4.complete()
assert "<b>100%</b>" in renders[-1]["text"]

print("check-ryze-loading: OK (%d covered marker, simulated render pass)"
      % len(COVERED))
