/* Read-only PDF report projections. They never become full inspection records. */
(function () {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const text = value => typeof value === 'string' ? value : '';
  const key = value => text(value).trim().toLowerCase().replace(/\s+/g, ' ');
  function normalize(rows, blocks, rooms) {
    if (!Array.isArray(rows)) return [];
    const seen = new Set();
    return rows.flatMap(row => {
      if (!row || !uuid(row.checkoutId) || seen.has(row.checkoutId) || !blocks.includes(row.block)
        || !new RegExp('^' + row.block + '[0-9]{3}$').test(row.roomNo) || !rooms[row.roomNo]
        || !Array.isArray(row.defects)) return [];
      seen.add(row.checkoutId);
      return [{checkoutId:row.checkoutId, roomNo:row.roomNo, block:row.block,
        createdAt:text(row.createdAt), reportedDate:text(row.reportedDate), filename:text(row.filename),
        defects:row.defects.filter(d => d && typeof d.description === 'string').map(d => ({
          id:text(d.id), description:d.description, sourceId:text(d.sourceId),
          originalItem:text(d.originalItem), status:text(d.status), work_scope:text(d.work_scope),
        }))}];
    });
  }
  function fields(defect) {
    const item = key(defect.originalItem);
    const aliases = {
      'kipas':['Fan','Wall Fans'], 'fan':['Fan','Wall Fans'],
      'sinki':['Toilet Basin','Handwash basin with tap'], 'sink':['Toilet Basin','Handwash basin with tap'],
      'almari':['Wardrobe'], 'wardrobe':['Wardrobe'],
      'tilam':['Mattress'], 'mattress':['Mattress'],
      'kerusi':['Chair'], 'inventori: kerusi':['Chair'], 'chair':['Chair'],
      'rak buku':['Bookshelf'], 'bookshelf':['Bookshelf'],
      'kebersihan dinding':['Room Wall','Wall'], 'room wall':['Room Wall','Wall'],
      'kebersihan siling':['Room Ceiling','Ceiling'], 'room ceiling':['Room Ceiling','Ceiling'],
      'langsir':['Curtain sets'], 'curtain':['Curtain sets'],
      'wc':['WC','Sitting WC & Cistern'],
    };
    // A whole-toilet report does not identify the WC pan.
    if (item === 'tandas') return /^wc(?:\s|$)/i.test(defect.description.trim()) ? ['WC','Sitting WC & Cistern'] : [];
    return Object.hasOwn(aliases, item) ? aliases[item] : [];
  }
  function newerThanManual(rows, saved) {
    if (!rows.length) return false;
    const manualTime = Date.parse(saved || '');
    return !Number.isFinite(manualTime) || rows.some(row => !Number.isFinite(Date.parse(row.createdAt)) || Date.parse(row.createdAt) > manualTime);
  }
  function symbol(rows, name, original, saved) {
    if (!rows.length || saved && !newerThanManual(rows, saved)) return original;
    const latestTime = Math.max(...rows.map(row => Date.parse(row.createdAt) || 0));
    const current = rows.filter(row => (Date.parse(row.createdAt) || 0) === latestTime);
    const matches = current.flatMap(row => row.defects).filter(defect => defect.work_scope !== "utmspace_reference" && fields(defect).includes(name));
    if (!matches.length) return '—';
    if (matches.some(defect => defect.status !== 'rectified')) return '❌';
    return '✅';
  }
  function counts(rows) {
    return {rooms:new Set(rows.map(row => row.roomNo)).size, reports:rows.reduce((sum,row) => sum+row.defects.length,0)};
  }
  const forRoom = (rows, room) => rows.filter(row => row.roomNo === room);
  function roomLink(rows, room) {
    const n = forRoom(rows, room).reduce((sum,row) => sum+row.defects.length,0);
    return n ? '<a class="imported-report-link" href="#pdf-import-' + room + '" data-imported-room="' + room + '">PDF · ' + n + '</a>' : '';
  }
  function panel(rows) {
    if (!rows.length) return '';
    const rooms = [...new Set(rows.map(row => row.roomNo))].sort();
    const total = counts(rows);
    return '<section class="cd imported-reports" aria-label="Imported PDF reports"><h3>Imported PDF reports · ' + total.rooms + ' rooms · ' + total.reports + ' reports</h3>'
      + '<p class="note">These are reported findings, not a complete room checklist. Unreported items remain —. All original findings are listed below; photos are available in the linked Defect Form. A reported finding is not an instruction to assign maintenance; the linked Defect Form shows its current workflow. Only a recorded rectification changes a mapped cell to repaired.</p>'
      + rooms.map(room => {
        const sources = forRoom(rows, room), defects = sources.flatMap(row => row.defects);
        return '<details id="pdf-import-' + room + '" class="imported-report-room"><summary>' + room + ' · ' + defects.length + ' reports</summary>'
          + sources.map(source => '<div class="imported-report-source"><p><strong>PDF source</strong>' + (source.reportedDate ? ' · Reported ' + escape(source.reportedDate) : '') + '</p>'
            + (source.filename ? '<p class="note">' + escape(source.filename) + '</p>' : '')
            + '<a class="imported-defect-link" target="_top" href="/' + (new URLSearchParams(location.search).get('lang') === 'ms' ? 'staff' : 'admin') + '/checkouts/' + source.checkoutId + '">Open ' + room + ' Defect Form &amp; photos</a>'
            + '<ol>' + source.defects.map(defect => '<li><strong>' + escape(defect.description) + '</strong><span>'
              + (defect.work_scope === 'utmspace_reference' ? 'UTM SPACE · Reference only' : defect.work_scope === 'housekeeping' ? 'Cleaner work' : defect.status === 'rectified' ? '✅ Repaired' : '❌ Reported finding') + '</span>'
              + (defect.sourceId ? '<small>' + escape(defect.sourceId) + '</small>' : '') + '</li>').join('') + '</ol></div>').join('') + '</details>';
      }).join('') + '</section>';
  }
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-imported-room]');
    if (!link) return;
    const room = link.getAttribute('data-imported-room');
    if (!/^[ABCD][0-9]{3}$/.test(room || '')) return;
    const target = document.getElementById('pdf-import-' + room);
    if (!target) return;
    event.preventDefault(); target.open = true; target.scrollIntoView?.({block:'start'});
  });
  window.KLGImportedReports = {normalize, fields, symbol, counts, forRoom, roomLink, panel, newerThanManual};
})();
