"use client";

// A server-streamed alert can move the link between a pointer press and release.
// Keep native click handling, including touch-generated clicks and browser Back.
const install = `(() => {
  const grid = document.currentScript.parentElement.previousElementSibling;
  if (!grid || !grid.matches('.quick-actions') || grid.klgcrDashboardPressReady) return;
  grid.klgcrDashboardPressReady = true;
  let held = false;
  function hold(event, aiming) {
    if (held || !event.isPrimary || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest('.quick-actions a[href]');
    if (!link || (link.target && link.target.toLowerCase() !== '_self') || link.hasAttribute('download')) return;
    const section = grid.parentElement;
    const rect = grid.getBoundingClientRect();
    const target = link.getBoundingClientRect();
    const listeners = new AbortController();
    const options = { capture: true, passive: true, signal: listeners.signal };
    const oldGridStyle = grid.getAttribute('style');
    const oldSectionStyle = section.getAttribute('style');
    const restoreStyle = (element, previous) => {
      if (previous === null) element.removeAttribute('style');
      else element.setAttribute('style', previous);
    };
    let timer;
    function release() {
      held = false;
      listeners.abort();
      clearTimeout(timer);
      restoreStyle(grid, oldGridStyle);
      restoreStyle(section, oldSectionStyle);
    }
    held = true;
    section.style.minHeight = section.getBoundingClientRect().height + 'px';
    Object.assign(grid.style, { position: 'fixed', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', zIndex: '2' });
    window.addEventListener('pointerdown', down => {
      if (aiming && down.pointerId === event.pointerId && link.contains(down.target)) {
        aiming = false;
        return;
      }
      release();
    }, options);
    link.addEventListener('pointerleave', () => { if (aiming) release(); }, { signal: listeners.signal });
    window.addEventListener('pointermove', move => {
      if (move.pointerId === event.pointerId && (move.clientX < target.left || move.clientX > target.right || move.clientY < target.top || move.clientY > target.bottom)) release();
    }, options);
    // Touch browsers can synthesize the click after pointerup. Keep its target
    // in place through click dispatch, with cleanup if the click is suppressed.
    window.addEventListener('pointerup', () => { timer = setTimeout(release, 650); }, options);
    window.addEventListener('blur', release, { passive: true, signal: listeners.signal });
    for (const name of ['click', 'pointercancel', 'contextmenu', 'dragstart', 'keydown', 'wheel', 'scroll', 'resize', 'pagehide']) {
      window.addEventListener(name, release, options);
    }
  }
  // At the top of a page native scroll anchoring is inactive. Only protect a
  // deliberate mouse movement onto a shortcut, never move the page for readers.
  grid.addEventListener('pointermove', event => {
    if (!held && event.pointerType === 'mouse' && !event.buttons && window.scrollY === 0) hold(event, true);
  }, { passive: true });
  grid.addEventListener('pointerdown', event => {
    if (event.button === 0) hold(event, false);
  }, { passive: true });
})();`;

// An HTML parser runs the inline bootstrap immediately on a document visit.
// React inserts inert markup on client navigation. Activate that new grid at mount.
function activateOnClient(host: HTMLSpanElement | null) {
  const grid = host?.previousElementSibling;
  if (!host || !grid || "klgcrDashboardPressReady" in grid) return;
  const script = document.createElement("script");
  script.textContent = install;
  host.appendChild(script);
  script.remove();
}

export function DashboardQuickActionPress() {
  return <span hidden ref={activateOnClient} dangerouslySetInnerHTML={{ __html: `<script>${install}</script>` }}/>;
}
