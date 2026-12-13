// Flow-card style (Msk video 2026-12-13): same-message edit flow,
// "Step X of N" header, selected chips summary, option grid,
// result card, Back/Main footer. Shared by Telegram control screens;
// Ryze mirror: ryze/flow_card.py. Edit-in-place/ephemeral/Revert
// stay in telegramControl send()/sendRaw() — this only formats.
const esc = (t) => String(t ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const chipsLine = (chips) => {
  const list = (Array.isArray(chips) ? chips : Object.entries(chips || {}).map(([k,v]) => [k,v]))
    .filter(c => c && c[1] !== undefined && c[1] !== null && c[1] !== '');
  return list.length ? list.map(([k,v]) => `${esc(k)}: <code>${esc(v)}</code>`).join('  ') : '';
};
const stepHeader = ({ step, total, title, chips } = {}) => {
  const lines = [];
  if (step && total) lines.push(`Step ${step} of ${total}`);
  if (title) lines.push(`<b>${esc(title)}</b>`);
  const c = chipsLine(chips); if (c) lines.push(c);
  return lines.join('\n');
};
const applyFlow = (text, flow) => {
  if (!flow) return text;
  const h = stepHeader(flow);
  return h ? `${h}\n\n${text}` : text;
};
// Option grid: 2-3 per row, selected gets ✅ + primary style.
const optionGrid = (options, { cols = 3, selected = null } = {}) => {
  const rows = [];
  (options || []).forEach((o, i) => {
    if (i % cols === 0) rows.push([]);
    const sel = selected !== null && String(o.value ?? o.callback_data) === String(selected);
    rows[rows.length-1].push({ text: (sel ? '✅ ' : '') + o.text, callback_data: o.callback_data,
      ...(sel || o.style ? { style: sel ? 'primary' : o.style } : {}) });
  });
  return rows;
};
// Result card: title, optional match %, lines, primary + Try Again/Share row.
const resultCard = ({ title, match, lines = [], ok = true } = {}) =>
  [`${ok ? '✅' : '❌'} <b>${esc(title)}</b>`,
   ...(match !== undefined ? [`🎯 Match: <code>${esc(match)}%</code>`] : []),
   ...lines.map(esc)].join('\n');
const resultKeyboard = ({ primary, tryAgain, share } = {}) => {
  const rows = [];
  if (primary) rows.push([{ text: primary.text, callback_data: primary.callback_data, style: 'primary' }]);
  const second = [];
  if (tryAgain) second.push({ text: '🔁 Try Again', callback_data: tryAgain });
  if (share) second.push({ text: '↗️ Share', callback_data: share });
  if (second.length) rows.push(second);
  return rows;
};
module.exports = { esc, chipsLine, stepHeader, applyFlow, optionGrid, resultCard, resultKeyboard };
