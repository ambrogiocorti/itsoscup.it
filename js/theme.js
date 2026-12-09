// Tema chiaro / scuro del Tabellone su tutte le pagine.
// Script classico (non modulo) caricato nel <head> prima dei fogli di stile, così la pagina
// si apre già nel tema giusto senza lampi. Scelta salvata nel browser; senza scelta segue
// l'impostazione del dispositivo. Il pulsante (sole / luna) va nell'intestazione se c'è,
// altrimenti in alto a destra.
(function () {
  var KEY = 'itsoscup-theme';
  var root = document.documentElement;
  // icone in SVG: funzionano anche nelle pagine senza Font Awesome (404)
  var SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
  var SUN = SVG + '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>';
  var MOON = SVG + '<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/></svg>';
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function stored() {
    try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : null; } catch (e) { return null; }
  }
  function current() { return stored() || (media && media.matches ? 'light' : 'dark'); }

  function apply(theme) {
    root.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f2f3f6' : '#0a0d14');
    var btns = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < btns.length; i++) label(btns[i], theme);
  }

  function label(btn, theme) {
    var next = theme === 'light' ? 'scuro' : 'chiaro';
    btn.setAttribute('aria-label', 'Passa al tema ' + next);
    btn.setAttribute('title', 'Tema ' + next);
    btn.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
    btn.innerHTML = theme === 'light' ? MOON : SUN;
  }

  function toggle() {
    var next = current() === 'light' ? 'dark' : 'light';
    try { localStorage.setItem(KEY, next); } catch (e) { /* senza memoria vale per questa visita */ }
    apply(next);
  }

  var SLOTS = '.public-quick-actions, .sidebar-brand, .live-top-actions, .gym-header-actions, .guide-header-actions, .class-portal-topbar-inner';

  function place(btn) {
    var slot = document.querySelector(SLOTS);
    if (!slot) {
      btn.className = 'tb-theme-toggle tb-theme-toggle--floating';
      if (btn.parentNode !== document.body) document.body.appendChild(btn);
      return false;
    }
    if (slot.classList.contains('public-quick-actions')) {
      btn.className = 'header-action-btn tb-theme-toggle';
      slot.insertBefore(btn, slot.firstChild);
    } else {
      btn.className = 'tb-theme-toggle tb-theme-toggle--inline';
      slot.appendChild(btn);
    }
    return true;
  }

  function mount() {
    if (document.querySelector('[data-theme-toggle]')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-theme-toggle', '');
    btn.addEventListener('click', toggle);
    label(btn, current());
    if (place(btn) || !window.MutationObserver) return;
    // il menu laterale di alcune pagine arriva dopo: appena c'è, il pulsante si sposta lì
    var obs = new MutationObserver(function () { if (place(btn)) obs.disconnect(); });
    obs.observe(document.body, { childList: true, subtree: true });
    setTimeout(function () { obs.disconnect(); }, 8000);
  }

  apply(current());
  if (media && media.addEventListener) media.addEventListener('change', function () { if (!stored()) apply(current()); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  window.itsosTheme = { get: current, toggle: toggle };
})();
