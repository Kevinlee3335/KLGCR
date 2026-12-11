import Script from "next/script";

// A server-streamed alert can move the link between a pointer press and release.
// Keep native click handling, including touch-generated clicks and browser Back.
const install = `(() => {
  const root = document.documentElement;
  if (root.hasAttribute('data-dashboard-press-ready')) return;
  root.setAttribute('data-dashboard-press-ready', '');
  document.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest('.quick-actions a[href]');
    if (!link || (link.target && link.target.toLowerCase() !== '_self') || link.hasAttribute('download')) return;
    const grid = link.parentElement;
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
      listeners.abort();
      clearTimeout(timer);
      restoreStyle(grid, oldGridStyle);
      restoreStyle(section, oldSectionStyle);
    }
    section.style.minHeight = section.getBoundingClientRect().height + 'px';
    Object.assign(grid.style, { position: 'fixed', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', zIndex: '2' });
    window.addEventListener('pointermove', move => {
      if (move.pointerId === event.pointerId && (move.clientX < target.left || move.clientX > target.right || move.clientY < target.top || move.clientY > target.bottom)) release();
    }, options);
    // Touch browsers can synthesize the click after pointerup. Keep its target
    // in place through click dispatch, with cleanup if the click is suppressed.
    window.addEventListener('pointerup', () => { timer = setTimeout(release, 650); }, options);
    window.addEventListener('blur', release, { passive: true, signal: listeners.signal });
    for (const name of ['click', 'pointerdown', 'pointercancel', 'contextmenu', 'dragstart', 'keydown', 'wheel', 'scroll', 'resize', 'pagehide']) {
      window.addEventListener(name, release, options);
    }
  }, { passive: true });
})();`;

export function DashboardQuickActionPress() {
  return <>
    {/* Install before hydration on a document visit and on a client transition into Dashboard. */}
    <script dangerouslySetInnerHTML={{ __html: install }}/>
    <Script id="dashboard-quick-action-client">{install}</Script>
  </>;
}
