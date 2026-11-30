// ═══════════════════════════════════════════════════════════════════════════
// CYPHER BUSINESS — module entry point
// ═══════════════════════════════════════════════════════════════════════════

import { MODULE_ID, MODULE_VERSION } from './constants.mjs';
import { loadState, listBusinesses, getBusiness, canManage } from './state/store.mjs';
import { focusOrOpenApp, closeAppsForPlayers, installNotePopDelegation, installWorkerTipDelegation } from './app/business-app.mjs';
import { CbCanvasIcon } from './hud/canvas-icon.mjs';
import { initGlobalTips } from './app/tooltip.mjs';
import { THEMES, DEFAULT_THEME, THEME_SETTING } from './themes.mjs';
import { registerSockets } from './sockets.mjs';

Hooks.on('init', () => {
  console.log(`Cypher Business | v${MODULE_VERSION} initializing`);
  installNotePopDelegation();
  installWorkerTipDelegation();

  // world state — hidden from the settings menu, managed by the app
  game.settings.register(MODULE_ID, 'state', {
    name: 'Cypher Business State',
    scope: 'world',
    config: false,
    type: Object,
    default: {}
  });

  // per-client visual theme
  game.settings.register(MODULE_ID, THEME_SETTING, {
    name: 'CYBUS.Settings.Theme.Name',
    hint: 'CYBUS.Settings.Theme.Hint',
    scope: 'client',
    config: true,
    type: String,
    choices: Object.fromEntries(THEMES.map((t) => [t.id, t.name])),
    default: DEFAULT_THEME
  });

  // floating canvas medallion
  game.settings.register(MODULE_ID, 'showCanvasIcon', {
    name: 'CYBUS.Settings.CanvasIcon.Name',
    hint: 'CYBUS.Settings.CanvasIcon.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true
  });

  // GM master switch for player access — world scope so every client reads
  // the same value; restricted so only the GM flips it (module settings page)
  game.settings.register(MODULE_ID, 'playersAccess', {
    name: 'CYBUS.Settings.PlayersAccess.Name',
    hint: 'CYBUS.Settings.PlayersAccess.Hint',
    scope: 'world',
    config: true,
    restricted: true,
    type: Boolean,
    default: true
  });
  game.settings.register(MODULE_ID, 'iconPos', {
    name: 'Canvas Icon Position',
    scope: 'client',
    config: false,
    type: Object,
    default: null
  });

  // v1.49: help tooltips — the question marks next to attributes and scores
  game.settings.register(MODULE_ID, 'hints', {
    name: 'CYBUS.Settings.Hints.Name',
    hint: 'CYBUS.Settings.Hints.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true
  });
});

Hooks.on('ready', () => {
  console.log('Cypher Business | ready');
  registerSockets();
  // v1.56 — boot diagnostics: proves which build loaded and that the DialogV2
  // API the Gazette needs actually resolves on this Foundry version
  const dlgApi = globalThis.foundry?.applications?.api?.DialogV2
    ? 'foundry.applications.api.DialogV2 ✓'
    : (globalThis.DialogV2 ? 'legacy global DialogV2 ✓' : 'MISSING ✗');
  console.log(`Cypher Business | DialogV2 API: ${dlgApi}`);

  // public API for macros / other modules
  game.cypherBusiness = {
    open: (businessId = null) => focusOrOpenApp(businessId),
    businesses: () => listBusinesses(loadState()),
    canManage: (businessId, user = game.user) => {
      const b = getBusiness(loadState(), businessId);
      return canManage(b, user);
    }
  };

  // floating canvas medallion
  CbCanvasIcon.init();

  // v1.50.2 — floating tooltips: teleported to <body>, uncoverable/unclippable
  initGlobalTips();

  // module management entry button — GM always sees it; players only while
  // the GM-side playersAccess switch is on
  Hooks.on('getSceneControlButtons', (controls) => {
    const allowed = game.user.isGM || game.settings.get(MODULE_ID, 'playersAccess');
    if (!allowed) return;
    const token = controls?.tokens;
    if (!token?.tools) return;
    token.tools.cypherBusiness = {
      name: 'cypher-business',
      title: 'CYBUS.Controls.Open',
      icon: 'fas fa-building-columns',
      order: Object.keys(token.tools).length,
      button: true,
      onChange: () => game.cypherBusiness.open()
    };
  });
});
