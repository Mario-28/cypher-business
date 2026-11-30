// ═══════════════════════════════════════════════════════════════════════════
// CYPHER BUSINESS — native socket channel
//   cbWeekRequest   player → all GMs: "may I run a week for this business?"
//   cbWeekClaim     GM     → all GMs: "I'm running it — close your dialog"
//   cbStateChanged  GM     → all: some state mutation happened, re-render
// GM clients are the only writers (world settings require it anyway).
// ═══════════════════════════════════════════════════════════════════════════

import { SOCKET_CHANNEL, esc, signed, ATTRIBUTES } from './constants.mjs';
import { buildGazetteSummary, openWeekGazette } from './app/gazette.mjs';
import { loadState, saveState, getBusiness, canManage, addLog, setWeekUndo, takeWeekUndo, setWeekRedo, takeWeekRedo, clearWeekRedo, resetBusiness } from './state/store.mjs';
import { resolveWeek } from './engine/week.mjs';
import { currentDateLabel, dateLabelAfterDays, advanceDays, syncBusinessCalendarNotes } from './calendaria.mjs';

const _handledGmRequests = new Set();
const _openWeekDialogs = new Map(); // requestId → DialogV2 (live week-request prompts)

function claimGmRequest(requestId) {
  if (!requestId || _handledGmRequests.has(requestId)) return false;
  _handledGmRequests.add(requestId);
  if (_handledGmRequests.size > 256) {
    _handledGmRequests.delete(_handledGmRequests.values().next().value);
  }
  return true;
}

export function registerSockets() {
  game.socket.on(SOCKET_CHANNEL, async (payload) => {
    if (!payload || typeof payload !== 'object') return;
    switch (payload.type) {
      case 'cbWeekRequest':
        if (game.user.isGM) await handleWeekRequest(payload);
        break;
      case 'cbWeekClaim':
        if (game.user.isGM) closeWeekDialog(payload.requestId, payload.gmId);
        break;
      case 'cbStateChanged':
        await rerenderAll(payload.weekClosed ?? null);
        break;
      default:
        break;
    }
  });
}

/** GM and every player re-render their open business windows.
 *  `weekClosed` (v1.53; payload grew in v1.54) carries
 *  {businessId,label,net,cash,summary} — matching windows flash-cascade on
 *  the main tab, and EVERY client prints the Week Gazette dialog. */
async function rerenderAll(weekClosed = null) {
  const { refreshApps } = await import('./app/business-app.mjs');
  if (weekClosed?.summary) console.log(`Cypher Business | weekClosed received: ${weekClosed.label} (${weekClosed.summary.runId})`);
  try { refreshApps(weekClosed); } catch (err) { console.warn('cypher-business | refresh failed:', err); }
  if (weekClosed?.summary) {
    try { openWeekGazette(weekClosed.summary); } catch (err) { console.error('cypher-business | gazette failed:', err); }
  }
}

/** Undo the most recent week run for a business (GM only, one level deep).
 *  Restores the pre-week snapshot stashed by runWeekAsGm, clears the slot,
 *  and re-syncs Calendaria notes. The world calendar does NOT rewind.
 *  v1.57 — the state being replaced is stashed in the redo slot first, so
 *  an over-eager undo can be walked back with the redo button. */
/** v1.59 — reset a business to its starting point (GM only). Identity is
 * kept (name/description/images/managers); every mechanic reverts to
 * defaults. Clears the undo/redo slots with the fresh story, re-syncs
 * Calendaria notes, and broadcasts so every client refreshes. */
export async function resetBusinessAsGm(businessId) {
  if (!game.user.isGM) return;
  const state = loadState();
  const b = getBusiness(state, businessId);
  if (!b) return;
  const name = b.name;
  state.businesses[businessId] = resetBusiness(b);
  await saveState(state);
  console.log(`Cypher Business | business "${name}" reset to starting point`);
  broadcastStateChanged();
  try {
    const { refreshApps } = await import('./app/business-app.mjs');
    refreshApps();
  } catch (err) {
    console.warn('cypher-business | reset refresh failed:', err);
  }
  syncBusinessCalendarNotes(businessId).catch((err) =>
    console.warn('cypher-business | calendar sync after reset failed:', err));
  ui.notifications.info(game.i18n.format('CYBUS.Socket.ResetDone', { name }));
}

export async function undoWeekAsGm(businessId) {
  if (!game.user.isGM) return;
  const state = loadState();
  const b = getBusiness(state, businessId);
  if (!b) return;
  const undo = takeWeekUndo(b);
  if (!undo) {
    ui.notifications.info(game.i18n.localize('CYBUS.Socket.NothingToUndo'));
    return;
  }
  const restored = foundry.utils.deepClone(undo.snapshot);
  // the post-week state being replaced becomes redoable — the slot MUST be
  // written onto the RESTORED object, because it (not b) is what state keeps
  // after the assignment below (v1.57: first draft stashed it on b and the
  // slot died with the replacement — the undo.test ping-pong caught it)
  setWeekRedo(restored, foundry.utils.deepClone(b), undo.label);
  state.businesses[businessId] = restored;
  addLog(restored, 'week', `Week undone — the ledger stands as it did before ${undo.label}.`, undo.label);
  await saveState(state);
  broadcastStateChanged();
  try {
    const { refreshApps } = await import('./app/business-app.mjs');
    refreshApps();
  } catch (err) {
    console.warn('cypher-business | post-undo refresh failed:', err);
  }
  // events changed under the restored week — let Calendaria re-derive notes
  syncBusinessCalendarNotes(businessId).catch((err) => console.warn('cypher-business | calendar sync failed:', err));
  ui.notifications.info(game.i18n.format('CYBUS.Socket.Undid', { label: undo.label }));
}

/** v1.57 — walk back an undo: restore the state the undo button replaced. */
export async function redoWeekAsGm(businessId) {
  if (!game.user.isGM) return;
  const state = loadState();
  const b = getBusiness(state, businessId);
  if (!b) return;
  const redo = takeWeekRedo(b);
  if (!redo) {
    ui.notifications.info(game.i18n.localize('CYBUS.Socket.NothingToRedo'));
    return;
  }
  const restored = foundry.utils.deepClone(redo.snapshot);
  // symmetric to undo: the undone-era state becomes undoable again, and the
  // slot rides the RESTORED object (see undoWeekAsGm)
  setWeekUndo(restored, foundry.utils.deepClone(b), redo.label);
  state.businesses[businessId] = restored;
  addLog(restored, 'week', `Week redone — the ledger stands as it did after ${redo.label}.`, redo.label);
  await saveState(state);
  broadcastStateChanged();
  try {
    const { refreshApps } = await import('./app/business-app.mjs');
    refreshApps();
  } catch (err) {
    console.warn('cypher-business | post-redo refresh failed:', err);
  }
  syncBusinessCalendarNotes(businessId).catch((err) => console.warn('cypher-business | calendar sync failed:', err));
  ui.notifications.info(game.i18n.format('CYBUS.Socket.Redid', { label: redo.label }));
}

export function broadcastStateChanged(extra = {}) {
  game.socket.emit(SOCKET_CHANNEL, { type: 'cbStateChanged', ...extra });
}

// ── week running ─────────────────────────────────────────────────────────────

/** Player (or GM locally) asks for a week to run. */
export function requestWeekRun(businessId) {
  const state = loadState();
  const b = getBusiness(state, businessId);
  if (!b) return;
  // v1.56 — visible + console proof the click registered (diagnostics for the
  // 'nothing happens on Run Week' report)
  console.log(`Cypher Business | Run Week clicked for "${b.name}" (${businessId})`);
  ui.notifications.info(game.i18n.localize('CYBUS.Main.ClosingWeek'));
  // v1.57 — the click must NEVER go silent: any failure inside the run lands
  // on screen + console instead of dying as an unhandled rejection
  if (game.user.isGM) {
    runWeekAsGm(businessId).catch((err) => {
      console.error('Cypher Business | runWeekAsGm FAILED:', err);
      ui.notifications.error(`Cypher Business: week failed — ${err?.message ?? err} (see F12 console)`);
    });
    return;
  }
  if (!canManage(b, game.user)) {
    ui.notifications.warn(game.i18n.localize('CYBUS.Socket.NotManager'));
    return;
  }
  game.socket.emit(SOCKET_CHANNEL, {
    type: 'cbWeekRequest',
    businessId,
    userId: game.user.id,
    requestId: foundry.utils.randomID(16)
  });
  ui.notifications.info(game.i18n.localize('CYBUS.Socket.RequestSent'));
}

async function handleWeekRequest(payload) {
  if (!claimGmRequest(payload.requestId)) return;
  const state = loadState();
  const b = getBusiness(state, payload.businessId);
  if (!b) return;
  const user = game.users.get(payload.userId);
  const dlg = new foundry.applications.api.DialogV2({
    window: { title: game.i18n.localize('CYBUS.Socket.WeekRequest') },
    content: `<p>${esc(game.i18n.format('CYBUS.Socket.WeekRequestText', { user: user?.name ?? '?', business: b.name }))}</p>`,
    buttons: [{ label: game.i18n.localize('CYBUS.Socket.RunIt'), action: 'run' }],
    rejectClose: false
  });
  _openWeekDialogs.set(payload.requestId, dlg);
  const choice = await dlg.wait();
  _openWeekDialogs.delete(payload.requestId);
  if (choice !== 'run') return;
  // re-claim after the dialog: every GM client claimed the requestId when it
  // ARRIVED (so two GMs could both see the prompt), which means the second
  // clicker must lose here or the week would run twice. The cbWeekClaim
  // broadcast above closes the other dialogs before that matters.
  if (!claimGmRequest(`run:${payload.requestId}`)) {
    ui.notifications.info(game.i18n.localize('CYBUS.Socket.AlreadyRan'));
    return;
  }
  game.socket.emit(SOCKET_CHANNEL, { type: 'cbWeekClaim', requestId: payload.requestId, gmId: game.user.id });
  await runWeekAsGm(payload.businessId, { requestedBy: user }).catch((err) => {
    console.error('Cypher Business | GM-requested week run FAILED:', err);
    ui.notifications.error(`Cypher Business: week failed — ${err?.message ?? err} (see F12 console)`);
  });
}

/** Another GM claimed the week while our prompt sat open — close it. */
function closeWeekDialog(requestId, gmId) {
  const dlg = _openWeekDialogs.get(requestId);
  if (!dlg) return;
  _openWeekDialogs.delete(requestId);
  dlg.close(); // resolves wait() with null → the click path never fires
  const gm = game.users.get(gmId);
  ui.notifications.info(game.i18n.format('CYBUS.Socket.ClaimedBy', { gm: gm?.name ?? '?' }));
}

/** The actual week run — GM client only. */
export async function runWeekAsGm(businessId, { requestedBy = null, advance = true } = {}) {
  if (!game.user.isGM) return;
  const state = loadState();
  const b = getBusiness(state, businessId);
  if (!b) return;
  console.log(`Cypher Business | runWeekAsGm: ${businessId} (week index ${b.week?.index})`);

  const label = currentDateLabel() ?? `Week ${b.week.index + 1}`;
  // v1.55 — one-level undo: stash the pre-week business so the Undo button
  // can restore exactly this state (snapshot BEFORE the engine touches it)
  const undoSnapshot = foundry.utils.deepClone(b);
  // in-world date for the week's story event (1–7 days out); null → engine fallback
  const dateLabelFor = (dayOffset) => dateLabelAfterDays(dayOffset);
  const { business: updated, report } = resolveWeek(b, Math.random, label, dateLabelFor);
  setWeekUndo(updated, undoSnapshot, label);
  // a fresh week invalidates any redo slot left by a previous undo
  clearWeekRedo(updated);
  console.log(`Cypher Business | week resolved: ${report.label}, net ${signed(report.net)}`);
  addLog(updated, 'week', `Week ${report.weekIndex} closed: net ${signed(report.net)} (cash ${report.cash}).`, label);
  state.businesses[businessId] = updated;
  await saveState(state);
  console.log('Cypher Business | state saved, posting chat card + Gazette');

  // the chat card is a courtesy — if ChatMessage.create rejects, it must
  // never abort the week-close ceremony below (v1.57: was the one unguarded
  // await between the click and the Gazette, a real silent-failure path)
  try {
    await postWeekChatCard(updated, report, requestedBy);
  } catch (err) {
    console.warn('cypher-business | week chat card failed (Gazette unaffected):', err);
  }
  // v1.54 — the Gazette summary rides the broadcast so EVERY client (GM and
  // players alike) prints the same newspaper. The socket emit only reaches
  // OTHER clients, so the clicker's own client gets the full treatment here
  // explicitly — v1.53 passed nothing locally, which is why running the week
  // from the button showed no effect on the runner's own main tab.
  // v1.55 — unique per RUN (not per label): undo restores the week index, so
  // re-running after an undo can produce an identical label — content-keys
  // would suppress the re-run's Gazette
  const runId = foundry.utils.randomID(8);
  const summary = buildGazetteSummary(businessId, updated, report);
  summary.runId = runId;
  const weekClosed = { businessId, label: report.label, net: report.net, cash: report.cash, summary, runId };
  broadcastStateChanged({ weekClosed });
  const { refreshApps } = await import('./app/business-app.mjs');
  // defensive: a failing window refresh must never swallow the Gazette
  try { refreshApps(weekClosed); } catch (err) { console.warn('cypher-business | post-week refresh failed:', err); }
  try { openWeekGazette(summary); } catch (err) { console.error('cypher-business | gazette failed:', err); }

  // v1.43 — refresh player-visible deadline notes + the week-close popup in
  // Calendaria (fire-and-forget; never blocks the week run)
  syncBusinessCalendarNotes(businessId).catch((err) => console.warn('cypher-business | calendar sync failed:', err));

  // advance the world calendar one week (silently; Calendaria handles sync)
  if (advance) advanceDays(7);
}

/**
 * GM convenience: resolve every business in one click.
 * The calendar advances ONCE for the whole batch — runWeekAsGm skips its
 * own advance here, otherwise N businesses would skip N weeks per click.
 */
export async function runAllWeeksAsGm() {
  if (!game.user.isGM) return;
  const state = loadState();
  const ids = Object.keys(state.businesses);
  if (!ids.length) return;
  for (const id of ids) await runWeekAsGm(id, { advance: false });
  advanceDays(7);
}

// ── chat report ──────────────────────────────────────────────────────────────

async function postWeekChatCard(business, report, requestedBy) {
  const i18n = (k) => game.i18n.localize(k);
  const attrLine = Object.entries(report.deltas)
    .map(([k, v]) => `<span class="cb-chat-attr ${v > 0 ? 'up' : 'down'}">${esc(i18n(`CYBUS.Attr.${k}`))} ${signed(v)}</span>`)
    .join(' ');
  const lines = report.lines
    .map((l) => `<div class="cb-chat-line ${l.kind}"><span>${esc(l.label)}</span><span>${l.amount > 0 ? '+' : ''}${l.amount}</span></div>`)
    .join('');
  const notes = [...report.expired.map((e) => `⚠ ${e.title} went unresolved${e.note ? ` — ${e.note}` : ''}.`), ...report.competitors, ...report.notes]
    .map((n) => `<div class="cb-chat-note">${esc(n)}</div>`).join('');
  const eventHtml = report.event
    ? `<div class="cb-chat-event ${esc(report.event.cat)}"><strong>${esc(report.event.title)}</strong> — ${esc(report.event.text)} <em>(lands ${esc(report.event.dateLabel)} · ${report.event.dueIn}w to resolve)</em></div>`
    : '';

  const html = `
  <div class="cb-chat-card">
    <h3>${esc(business.name)} — ${esc(report.label)}</h3>
    <div class="cb-chat-net ${report.net >= 0 ? 'up' : 'down'}">${report.net >= 0 ? '+' : ''}${report.net} net · cash ${report.cash}</div>
    ${lines ? `<div class="cb-chat-lines">${lines}</div>` : ''}
    ${eventHtml}
    ${attrLine ? `<div class="cb-chat-attrs">${attrLine}</div>` : ''}
    ${notes ? `<div class="cb-chat-notes">${notes}</div>` : ''}
  </div>`;

  const speaker = requestedBy ? { alias: requestedBy.name } : ChatMessage.getSpeaker({ user: game.user });
  await ChatMessage.create({
    user: game.user.id,
    speaker,
    content: html,
    type: CONST.CHAT_MESSAGE_TYPES.OTHER
  });
}
