// ═══════════════════════════════════════════════════════════════════════════
// v1.50.2 — floating tooltip controller.
// The pure-CSS hover tips kept losing to clipping ancestors, stacking contexts
// and neighbouring Foundry windows. So on hover we CLONE the hovered mark's tip
// into a single fixed <body> singleton: outside every window, overflow rule and
// stacking context, theme vars copied from the owning app root. Nothing can
// cover it, nothing can clip it. The inline tips stay in the DOM as the no-JS
// fallback (hidden once `cb-tips-js` is on <body>).
// ═══════════════════════════════════════════════════════════════════════════

/** Theme custom properties the tip chrome reads; copied per-show so the float
 * matches whichever business app's theme spawned it. */
const THEME_VARS = ['--cb-accent', '--cb-bg', '--cb-text', '--cb-dim', '--cb-positive', '--cb-panel-border'];

/** Pure placement: centred under the mark, clamped to the viewport, flipped
 * above when the lower half can't hold it. Rects are plain {left,top,right,
 * bottom} / {width,height} objects so node tests can drive it without a DOM. */
export function placeTip(mark, tip, viewport, gap = 10, margin = 8) {
  let left = (mark.left + mark.right) / 2 - tip.width / 2;
  left = Math.min(Math.max(left, margin), Math.max(margin, viewport.width - tip.width - margin));
  let top = mark.bottom + gap;
  let flip = false;
  if (top + tip.height + margin > viewport.height && mark.top - tip.height - gap >= margin) {
    top = mark.top - tip.height - gap;
    flip = true;
  }
  top = Math.min(Math.max(top, margin), Math.max(margin, viewport.height - tip.height - margin));
  return { left, top, flip };
}

export function initGlobalTips() {
  if (typeof document === 'undefined' || document.getElementById('cb-tip-float')) return;
  const float = document.createElement('div');
  float.id = 'cb-tip-float';
  float.setAttribute('role', 'tooltip');
  document.body.appendChild(float);
  document.body.classList.add('cb-tips-js');
  let current = null;

  const hide = () => { current = null; float.classList.remove('cb-on', 'cb-flip'); };
  document.addEventListener('mouseover', (e) => {
    const wrap = e.target.closest?.('.cb-info');
    if (!wrap || wrap === current) return;
    const src = wrap.querySelector(':scope > .cb-tip');
    if (!src) return;
    current = wrap;
    float.innerHTML = src.innerHTML;
    const root = wrap.closest('.cb-root');
    if (root) {
      const cs = getComputedStyle(root);
      for (const v of THEME_VARS) float.style.setProperty(v, cs.getPropertyValue(v));
    }
    float.classList.add('cb-on');
    float.style.visibility = 'hidden';
    const r = wrap.getBoundingClientRect();
    const pos = placeTip(r, { width: float.offsetWidth, height: float.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight });
    float.style.left = `${Math.round(pos.left)}px`;
    float.style.top = `${Math.round(pos.top)}px`;
    float.classList.toggle('cb-flip', pos.flip);
    float.style.visibility = '';
  });
  document.addEventListener('mouseout', (e) => {
    const wrap = e.target.closest?.('.cb-info');
    if (wrap && wrap === current && !wrap.contains(e.relatedTarget)) hide();
  });
  // any scroll (app internals included) or resize dismisses — cheap and safe
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
}
