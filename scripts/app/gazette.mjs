// ═══════════════════════════════════════════════════════════════════════════
// CYPHER BUSINESS — the Week Gazette (v1.54)
// A newspaper-styled dialog that flies in on every client when a week closes:
// masthead, headline verdict, full ledger, attribute shifts, notices and the
// week's story event. Pure presentation — the summary is plain JSON-safe data
// so it can ride the cbStateChanged socket broadcast.
// ═══════════════════════════════════════════════════════════════════════════

import { esc, signed } from '../constants.mjs';

// One gazette per business+label per client — guards against a double
// delivery opening two dialogs on top of each other.
const _seen = new Set();
const SEEN_CAP = 200;

/** Flatten the engine's week report into a socket-safe summary. */
export function buildGazetteSummary(businessId, business, report) {
  return {
    bizId: businessId,
    bizName: business.name ?? '',
    label: report.label,
    weekIndex: report.weekIndex,
    net: report.net,
    cash: report.cash,
    lines: (report.lines ?? []).map((l) => ({ kind: l.kind, label: l.label, amount: Math.round(l.amount) })),
    deltas: report.deltas ?? {},
    expired: (report.expired ?? []).map((e) => ({ title: e.title, note: e.note ?? '' })),
    notes: [...(report.competitors ?? []), ...(report.notes ?? [])],
    event: report.event
      ? { cat: report.event.cat, title: report.event.title, text: report.event.text, dateLabel: report.event.dateLabel, dueIn: report.event.dueIn }
      : null,
    // v1.58/1.59 — the broadsheet's trend (left column, under the ledger):
    // last 12 weeks of net + cash, so every client can print the same chart
    trend: (business.treasury?.history ?? []).slice(-12).map((h) => ({ label: h.label, net: Math.round(h.net), cash: Math.round(h.cash) })),
  };
}

/** Open the Gazette. Foundry 14 has no bare DialogV2 global (legacy aliases
 *  were removed in V13) — resolve the namespaced API, with a V12 fallback.
 *  NEVER fail silently: any error lands in the console AND on screen. */
export function openWeekGazette(s) {
  try {
    const Dlg = globalThis.foundry?.applications?.api?.DialogV2 ?? globalThis.DialogV2 ?? null;
    if (!Dlg) throw new Error('DialogV2 API not found (foundry.applications.api.DialogV2 undefined)');
  const key = `${s.bizId}|${s.runId ?? s.label}`;
  if (_seen.has(key)) {
    // visible in console: a suppressed dialog must never be a silent one
    console.log(`Cypher Business | Gazette suppressed (already printed): ${s.bizName} — ${s.label} [${key}]`);
    return;
  }
  _seen.add(key);
  if (_seen.size > SEEN_CAP) _seen.clear();
  console.log(`Cypher Business | opening Gazette: ${s.bizName} — ${s.label}`);

  const t = (k) => game.i18n.localize(`CYBUS.Gazette.${k}`);
  const up = s.net >= 0;

  const linesHtml = s.lines.map((l) => `
    <div class="cb-gz-line ${l.kind}">
      <em>${esc(l.label)}</em><span class="cb-gz-dots"></span><b>${l.amount > 0 ? '+' : ''}${l.amount}</b>
    </div>`).join('');
  const deltasHtml = Object.entries(s.deltas)
    .filter(([, v]) => v)
    .map(([k, v]) => `<span class="cb-gz-chip ${v > 0 ? 'up' : 'down'}">${esc(game.i18n.localize(`CYBUS.Attr.${k}`))} ${signed(v)}</span>`)
    .join('');
  const noticeHtml = [
    ...s.expired.map((e) => `<div class="cb-gz-notice warn">⚠ ${esc(e.title)}${e.note ? ` — ${esc(e.note)}` : ''}</div>`),
    ...s.notes.map((n) => `<div class="cb-gz-notice">${esc(n)}</div>`),
  ].join('');
    const eventHtml = s.event
    ? `<div class="cb-gz-box ${esc(s.event.cat ?? 'neutral')}">
         <div class="cb-gz-boxhead">${esc(game.i18n.localize(`CYBUS.Events.Cat.${s.event.cat ?? 'neutral'}`))}</div>
         <h5>${esc(s.event.title)}</h5>
         <p>${esc(s.event.text)}</p>
         <div class="cb-gz-boxfoot">${esc(s.event.dateLabel)} · ${esc(game.i18n.format('CYBUS.Gazette.DueIn', { weeks: s.event.dueIn }))}</div>
       </div>`
    : `<div class="cb-gz-box quiet"><p>${esc(t('NoEvent'))}</p></div>`;

  const html = `
  <div class="cb-gazette-paper cb-root">
    <header class="cb-gz-mast">
      <span class="cb-gz-flag">✦</span>
      <div class="cb-gz-titleblock">
        <h2>${esc(s.bizName)}</h2>
        <div class="cb-gz-sub">${esc(t('Title'))}</div>
      </div>
      <span class="cb-gz-flag">✦</span>
    </header>
    <div class="cb-gz-meta">
      <span>${esc(s.label)}</span><span class="cb-gz-metarule"></span><span>${esc(t('Price'))}</span>
    </div>
    <div class="cb-gz-headline ${up ? 'up' : 'down'}">
      <div class="cb-gz-htext">${esc(up ? t('HeadlineUp') : t('HeadlineDown'))}</div>
      <div class="cb-gz-hnum">${signed(s.net)}</div>
      <div class="cb-gz-hsub">${esc(t('Treasury'))} · <b>${s.cash}</b></div>
    </div>
    <div class="cb-gz-cols">
      <section class="cb-gz-ledger">
        <h4>${esc(t('Ledger'))}</h4>
        ${linesHtml || `<div class="cb-gz-notice">${esc(t('NoLedger'))}</div>`}
        <div class="cb-gz-netrow ${up ? 'up' : 'down'}"><span>${esc(t('Net'))}</span><b>${signed(s.net)}</b></div>
        ${s.trend?.length > 1 ? `
        <section class="cb-gz-trend">
          <h4>${esc(t('Trend'))}</h4>
          <div class="cb-gz-trend-legend"><span class="net">${esc(t('TrendNet'))}</span><span class="cash">${esc(t('TrendCash'))}</span></div>
          <canvas class="cb-gz-trend-canvas"></canvas>
          <div class="cb-gz-trend-x"><span>${esc(s.trend[0].label)}</span><span>${esc(s.trend[s.trend.length - 1].label)}</span></div>
        </section>` : ''}
      </section>
      <aside class="cb-gz-side">
        ${eventHtml}
        ${deltasHtml ? `<div class="cb-gz-chips">${deltasHtml}</div>` : ''}
        ${noticeHtml ? `<div class="cb-gz-notices">${noticeHtml}</div>` : ''}
      </aside>
    </div>
    <footer class="cb-gz-foot">${esc(t('Footer'))}</footer>
  </div>`;

    const dlg = new Dlg({
      window: { title: `${s.bizName} — ${s.label}`, icon: 'fas fa-newspaper' },
      classes: ['cb-gazette'],
      content: html,
      buttons: [{ action: 'close', label: t('Close'), default: true }],
      position: { width: 560 },
    });
    dlg.render(true).then(
      () => {
        console.log(`Cypher Business | Gazette rendered: ${s.bizName} — ${s.label}`);
        // v1.58 — ink the trend chart once the paper is in the DOM
        const cv = dlg.element?.querySelector?.('.cb-gz-trend-canvas');
        if (cv && s.trend?.length > 1) requestAnimationFrame(() => paintGazetteTrend(cv, s.trend));
      },
      (err) => {
        console.error('Cypher Business | Gazette RENDER FAILED:', err);
        ui?.notifications?.warn(`Cypher Business: week report render failed — ${err?.message ?? err} (see F12 console)`);
      },
    );
  } catch (err) {
    // v1.55 — the V1.54 guard (`typeof DialogV2 === 'undefined'`) returned
    // SILENTLY on Foundry 14 (bare global removed in V13), which is why the
    // user saw nothing. Log loudly and fall back to a notification.
    console.error('cypher-business | Week Gazette failed to open:', err);
    ui?.notifications?.warn(`Cypher Business: week report dialog failed — ${err.message} (see F12 console)`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// v1.58/1.59 — the broadsheet's ledger-column trend. A pocket ink-chart of
// the last weeks: NET as a smooth verdict-colored line with hatched area,
// CASH as a dashed ink trajectory over the same rail. Deliberately
// independent of graphs.mjs — the Gazette prints on fixed parchment, not the
// app's theme, so the painter uses ink colors.
// ═══════════════════════════════════════════════════════════════════════════
function paintGazetteTrend(canvas, data) {
  if (!canvas || !data?.length) return;
  const dpr = window.devicePixelRatio || 1;
  const cssW = Math.max(canvas.clientWidth || 0, 120);
  const cssH = 104;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.height = `${cssH}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const INK = '#3a2f1d';
  const INK_FAINT = 'rgba(58,47,29,.5)';
  const UP = '#2e5b3f';
  const DOWN = '#7e2f1e';
  const netColor = data[data.length - 1].net >= 0 ? UP : DOWN;

  const padL = 40, padR = 12, padT = 12, padB = 6;
  const w = Math.max(cssW - padL - padR, 10);
  const h = cssH - padT - padB;
  const nets = data.map((d) => d.net);
  const cashs = data.map((d) => d.cash ?? 0);
  let min = Math.min(0, ...nets, ...cashs);
  let max = Math.max(0, ...nets, ...cashs);
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.15;
  min -= pad; max += pad;
  const X = (i) => padL + (data.length === 1 ? w / 2 : (i / (data.length - 1)) * w);
  const Y = (v) => padT + (1 - (v - min) / (max - min)) * h;

  // zero rule (dashed)
  ctx.strokeStyle = INK_FAINT;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(padL, Y(0));
  ctx.lineTo(padL + w, Y(0));
  ctx.stroke();
  ctx.setLineDash([]);

  // CASH — dashed ink trajectory (drawn first so net prints over it)
  ctx.beginPath();
  for (let i = 0; i < data.length; i++) {
    const x = X(i), y = Y(cashs[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = INK_FAINT;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 3]);
  ctx.stroke();
  ctx.setLineDash([]);

  // NET — hatched area under the line
  ctx.beginPath();
  ctx.moveTo(X(0), Y(0));
  for (let i = 0; i < data.length; i++) ctx.lineTo(X(i), Y(nets[i]));
  ctx.lineTo(X(data.length - 1), Y(0));
  ctx.closePath();
  ctx.fillStyle = `${netColor}22`;
  ctx.fill();

  // NET — smooth ink line
  ctx.beginPath();
  for (let i = 0; i < data.length; i++) {
    const x = X(i), y = Y(nets[i]);
    if (i === 0) ctx.moveTo(x, y);
    else {
      const px = X(i - 1), py = Y(nets[i - 1]);
      const cx = (px + x) / 2;
      ctx.bezierCurveTo(cx, py, cx, y, x, y);
    }
  }
  ctx.strokeStyle = netColor;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  // last-week dot + signed result
  const lx = X(data.length - 1), ly = Y(nets[nets.length - 1]);
  ctx.beginPath();
  ctx.arc(lx, ly, 3, 0, Math.PI * 2);
  ctx.fillStyle = netColor;
  ctx.fill();
  ctx.fillStyle = netColor;
  ctx.font = '700 10px Georgia, serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${nets[nets.length - 1] > 0 ? '+' : ''}${nets[nets.length - 1]}`, lx - 7, ly);

  // rail labels: combined min/max of both series
  ctx.fillStyle = INK;
  ctx.font = '600 9px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText(String(Math.round(max - pad)), 4, Y(max - pad));
  ctx.fillText(String(Math.round(min + pad)), 4, Y(min + pad));
}
