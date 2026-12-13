"""Ryze two-style UI (Msk video + rich pic, 2026-12-13).
(1) Ephemeral flow: Step X of N, selected chips, option grid, result card.
(2) Rich card: big heading, bold, bullets, links, footer note.
Edit-in-place + Back history live in ryze_bot render paths; this formats."""
import html, re
def esc(t): return html.escape(str(t if t is not None else ""))
def chips_line(chips):
    items = chips.items() if isinstance(chips, dict) else (chips or [])
    return "  ".join(f"{esc(k)}: <code>{esc(v)}</code>" for k, v in items if v not in (None, ""))
def step_header(step=None, total=None, title=None, chips=None):
    lines=[]
    if step and total: lines.append(f"Step {step} of {total}")
    if title: lines.append(f"<b>{esc(title)}</b>")
    c=chips_line(chips)
    if c: lines.append(c)
    return "\n".join(lines)
def apply_flow(text, step=None, total=None, title=None, chips=None):
    h=step_header(step,total,title,chips)
    return f"{h}\n\n{text}" if h else text
def result_card(title, match=None, lines=(), ok=True):
    out=[f"{'✅' if ok else '❌'} <b>{esc(title)}</b>"]
    if match is not None: out.append(f"🎯 Match: <code>{esc(match)}%</code>")
    out += [f"• {esc(l)}" for l in lines]
    return "\n".join(out)
_MARK="\u2b05\ufe0f Back = \u0986\u0997\u09c7\u09b0 screen"
_FOOTER="<i>\u2b05\ufe0f Back = \u0986\u0997\u09c7\u09b0 screen \u00b7 \U0001f3e0 Main Menu</i>"
def _strip_footer_lines(text):
    # Footer may already be present once or twice, plain or with the
    # arrows/home replaced by <tg-emoji> premium tags (apply_premium_emojis
    # runs between rich_card calls in render_view -> safe_telegram_call,
    # which used to defeat the old exact-marker idempotence check and
    # stack a duplicate footer -- Msk admin screenshot 2026-12-13).
    out=[]
    for l in text.split("\n"):
        plain=re.sub(r"<[^>]+>","",l)
        if "Back = \u0986\u0997\u09c7\u09b0 screen" in plain: continue
        out.append(l)
    return "\n".join(out).strip()
def rich_card(text, step=None, total=None, chips=None):
    """Wrap any existing screen text into video+rich style, idempotent.
    First bold line = big heading; label lines become bullets; footer added."""
    if not isinstance(text,str) or not text.strip(): return text
    text=text.replace("<!--ryze-rich-->","").strip()  # legacy marker: Telegram HTML rejects comments
    text=_strip_footer_lines(text)
    # Direction filler delete (Msk 2026-12-13), full main content kept.
    _filler=re.compile(r"^(Bot:\s*.*Screen:.*|Main Bot-er status niche sundor kore sajano ache\.|Category select koro, Back dile ager screen-e firbe\.|⬅️?\s*Back\s*=\s*আগের screen.*|✨\s*(Select an option|Choose an option below|Select Package):.*|👉\s*(Select the emoji slot|Choose which pack|Tap any emoji below|Tap Login).*|Select a preset BST time below.*|Tap Login (Again|Account|Ryze Account) below.*|💡\s*(You can tap Login|Tap Login Account below).*|➕ Add / 🗑 Delete — সব নিচের inline button দিয়ে|Please wait( a few seconds)?…|অনুগ্রহ করে (কয়েক সেকেন্ড )?অপেক্ষা করুন…|You will receive a summary when complete\.|Please wait while messages are delivered\.|Step \d+ of \d+)$")
    text="\n".join(l for l in text.split("\n") if not _filler.match(re.sub(r"<[^>]+>","",l).strip()))
    if "<blockquote expandable>" in text or "<details" in text: return text  # collapsed, keep as-is
    lines=[l.rstrip() for l in text.strip().split("\n")]
    # drop divider lines
    lines=[l for l in lines if not re.fullmatch(r"[━─—\-=_]{6,}", l.strip())]
    head=""
    if lines and "<b>" in lines[0]:
        head=lines.pop(0).strip()
        head=re.sub(r"</?b>","",head)
    body=[]
    for l in lines:
        s=l.strip()
        if not s:
            if body and body[-1]!="": body.append("")
            continue
        if s.startswith(("•","<blockquote","</blockquote","<i>","💡","✨","👉")):
            body.append(l)
        elif re.search(r"<b>[^<]{1,60}:?</b>\s*:?", s) and ":" in re.sub(r"<[^>]+>","",s)[:50]:
            body.append("• "+s)
        else:
            body.append(l)
    out=[]
    if step and total: out.append(f"Step {step} of {total}")
    if head: out.append(f"<b>{head}</b>")
    c=chips_line(chips)
    if c: out.append(c)
    out.append("")
    out += body
    return "\n".join(out).strip()
