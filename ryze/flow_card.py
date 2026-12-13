"""Flow-card style mirror of lib/flowCard.js (Msk video 2026-12-13):
Step X of N header, selected chips, option grid, result card.
Edit-in-place stays in ui_edit(); this only formats."""
import html
def esc(t): return html.escape(str(t if t is not None else ""))
def chips_line(chips):
    items = chips.items() if isinstance(chips, dict) else (chips or [])
    return "  ".join(f"{esc(k)}: <code>{esc(v)}</code>" for k, v in items if v not in (None, ""))
def step_header(step=None, total=None, title=None, chips=None):
    lines = []
    if step and total: lines.append(f"Step {step} of {total}")
    if title: lines.append(f"<b>{esc(title)}</b>")
    c = chips_line(chips)
    if c: lines.append(c)
    return "\n".join(lines)
def apply_flow(text, step=None, total=None, title=None, chips=None):
    h = step_header(step, total, title, chips)
    return f"{h}\n\n{text}" if h else text
def result_card(title, match=None, lines=(), ok=True):
    out = [f"{'✅' if ok else '❌'} <b>{esc(title)}</b>"]
    if match is not None: out.append(f"🎯 Match: <code>{esc(match)}%</code>")
    out += [esc(l) for l in lines]
    return "\n".join(out)
