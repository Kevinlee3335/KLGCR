// The menus use native anchors which can be activated before React hydrates.
// This bootstrap observes navigation only. It never intercepts or repeats a request.
const install = String.raw`(() => {
  const bar = document.getElementById('navigation-progress');
  let timeout;
  let commitCheck;

  function clear() {
    bar.hidden = true;
    clearTimeout(timeout);
    clearInterval(commitCheck);
  }

  function show(href, allowReload) {
    clear();
    const url = new URL(href, location.href);
    if (url.origin !== location.origin || !/^\/(admin|staff|gym|documents|account|office-inventory|checkout-summary|flex-inspections|waste-collection|membership)(\/|$)/.test(url.pathname)) return;
    if (/\/(export|download|print)\/?$|\.[a-z0-9]+$/i.test(url.pathname) || url.searchParams.has('download')) return;
    if (!allowReload && url.pathname === location.pathname && url.search === location.search) return;
    bar.hidden = false;
    timeout = setTimeout(clear, 30000);
  }

  window.addEventListener('klgcr:route-start', event => {
    const origin = location.href;
    show(event.detail, false);
    if (!window.navigation && !bar.hidden) {
      commitCheck = setInterval(() => { if (location.href !== origin) clear(); }, 100);
    }
  });

  if (window.navigation) {
    navigation.addEventListener('navigate', event => {
      if (event.defaultPrevented || event.destination.sameDocument || event.downloadRequest != null) return;
      show(event.destination.url, true);
      event.signal.addEventListener('abort', clear, { once: true });
    });
    navigation.addEventListener('currententrychange', clear);
    navigation.addEventListener('navigateerror', clear);
  } else {
    // Older browsers expose the accepted click/submit after the app's handlers.
    window.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const link = event.target instanceof Element && event.target.closest('a[href]');
      if (!link || link.hasAttribute('download') || (link.target && link.target.toLowerCase() !== '_self')) return;
      show(link.href, false);
    });
    window.addEventListener('submit', event => {
      const form = event.target;
      if (event.defaultPrevented || !(form instanceof HTMLFormElement)) return;
      const target = event.submitter?.getAttribute('formtarget') ?? form.target;
      const method = event.submitter?.getAttribute('formmethod') ?? form.method;
      if ((target && target.toLowerCase() !== '_self') || method.toLowerCase() === 'dialog') return;
      show(event.submitter?.getAttribute('formaction') ?? form.action, true);
    });
  }

  for (const event of ['pagehide', 'popstate', 'hashchange']) window.addEventListener(event, clear);
  window.addEventListener('pageshow', event => { if (event.persisted) clear(); });
  window.addEventListener('keydown', event => { if (event.key === 'Escape') clear(); });
})();`;

export function NavigationProgress() {
  return <>
    <div id="navigation-progress" role="progressbar" aria-label="Loading page" hidden suppressHydrationWarning />
    <script dangerouslySetInnerHTML={{ __html: install }} />
  </>;
}
