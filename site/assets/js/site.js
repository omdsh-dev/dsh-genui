/* ==========================================================================
   dsh-genui site — shell behaviour
   theme toggle, i18n, clipboard feedback, sliding tabs, FLIP single-element morph
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ------------------------------------------------------------------ theme -- */
const THEME = (() => {
  const STORAGE_KEY = 'genui.theme';
  let current = document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light';

  function syncChrome() {
    document.body.toggleAttribute('data-ds-dark-theme', current === 'dark');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', current === 'dark' ? '#08090C' : '#FFFFFF');
    const btn = $('[data-theme-toggle]');
    if (btn) btn.setAttribute('aria-pressed', String(current === 'dark'));
  }

  async function set(next) {
    if (next !== 'light' && next !== 'dark') return;
    current = next;
    try {
      localStorage.setItem(STORAGE_KEY, current);
    } catch {}
    syncChrome();
    if (window.GenuiBridge && typeof window.GenuiBridge.setTheme === 'function') {
      try {
        await window.GenuiBridge.setTheme(current);
      } catch (err) {
        console.warn('[site] bridge theme sync failed', err);
      }
    }
    document.dispatchEvent(new CustomEvent('site:theme', { detail: { theme: current } }));
  }

  function init() {
    syncChrome();
    const btn = $('[data-theme-toggle]');
    if (btn) btn.addEventListener('click', () => set(current === 'dark' ? 'light' : 'dark'));
  }

  return { init, set, get current() { return current; } };
})();

/* ------------------------------------------------------------------- i18n -- */
const I18N = (() => {
  const DICT_URL = 'assets/i18n/en.json';
  const STORAGE_KEY = 'genui.lang';
  const zhText = new WeakMap();
  let en = null;
  let lang = 'zh';

  function capture(el, prop, key) {
    const store = zhText.get(el) ?? {};
    if (!(key in store)) store[key] = el[prop];
    zhText.set(el, store);
  }

  function applyAttr(el) {
    const spec = el.dataset.i18nAttr;
    if (!spec) return;
    for (const pair of spec.split(',')) {
      const [attr, key] = pair.split(':').map((s) => s && s.trim());
      if (!attr || !key) continue;
      const store = zhText.get(el) ?? {};
      if (!(`attr:${attr}` in store)) {
        store[`attr:${attr}`] = el.getAttribute(attr) ?? el[attr] ?? '';
        zhText.set(el, store);
      }
      const value = lang === 'en' && en ? en[`${attr}:${key}`] ?? en[key] : null;
      if (lang === 'en' && typeof value === 'string') el.setAttribute(attr, value);
      else if (lang === 'zh') el.setAttribute(attr, zhText.get(el)[`attr:${attr}`]);
    }
  }

  function applyOne(el) {
    const key = el.dataset.i18n;
    if (key) {
      capture(el, 'textContent', 'text');
      const value = lang === 'en' && en ? en[key] : null;
      if (lang === 'en' && typeof value === 'string') el.textContent = value;
      else if (lang === 'zh') el.textContent = zhText.get(el).text;
    }
    applyAttr(el);
  }

  async function load() {
    if (en) return en;
    const res = await fetch(DICT_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`i18n ${res.status}`);
    en = await res.json();
    return en;
  }

  const head = {
    title: document.title,
    description: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
  };

  function applyMeta() {
    const description = document.querySelector('meta[name="description"]');
    if (lang === 'en' && en) {
      if (en['meta.title']) document.title = en['meta.title'];
      if (description && en['meta.description']) description.setAttribute('content', en['meta.description']);
    } else {
      document.title = head.title;
      if (description && head.description) description.setAttribute('content', head.description);
    }
  }

  async function set(next) {
    if (next === lang) return;
    if (next === 'en') {
      try {
        await load();
      } catch (err) {
        console.warn('[site] English dictionary unavailable', err);
        return;
      }
    }
    lang = next;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    applyMeta();
    $$('[data-i18n], [data-i18n-attr]').forEach(applyOne);
    $$('[data-lang]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.lang === lang));
    });
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {}
    document.dispatchEvent(new CustomEvent('site:lang', { detail: { lang } }));
    $$('[data-sliding-tabs]').forEach((bar) => bar._repositionTabs && bar._repositionTabs());
  }

  function init() {
    $$('[data-lang]').forEach((btn) => {
      btn.addEventListener('click', () => set(btn.dataset.lang));
    });
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch {}
    const browserLang = (navigator.language || 'zh').toLowerCase();
    const initial = saved ?? (browserLang.startsWith('zh') ? 'zh' : 'en');
    if (initial === 'en') set('en');
  }

  return { init, set, get lang() { return lang; } };
})();

/* ----------------------------------------------------------- copy helper -- */
function markCopied(button) {
  const label = button.querySelector('[data-copy-label]');
  if (label && !label.classList.contains('sr-only')) {
    if (label.dataset.original === undefined) label.dataset.original = label.textContent;
    label.textContent = I18N.lang === 'en' ? 'Copied' : '已复制';
  }
  button.classList.add('is-copied');
  clearTimeout(button._copyTimer);
  button._copyTimer = setTimeout(() => {
    if (label && !label.classList.contains('sr-only') && label.dataset.original !== undefined) {
      label.textContent = I18N.lang === 'en' ? label.dataset.originalEn || label.dataset.original : label.dataset.original;
    }
    button.classList.remove('is-copied');
  }, 1500);
}

function initCopy() {
  document.addEventListener('click', async (event) => {
    // Allow clicking anywhere on compact docked install pill to copy
    const dockedPill = document.body.classList.contains('is-docked')
      ? event.target.closest('[data-morph-el="install"]')
      : null;
    const button = event.target.closest('[data-copy], [data-copy-text]') || (dockedPill ? dockedPill.querySelector('[data-copy]') : null);
    if (!button) return;
    const source = button.dataset.copy ? document.getElementById(button.dataset.copy) : null;
    const text = source ? source.textContent.trim() : button.dataset.copyText;
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      }
      markCopied(button);
    } catch {}
  });
}

/* --------------------------------- sliding pill tabs (transitions.dev 16) -- */
function initSlidingTabs(bar) {
  if (!bar || bar._slidingInit) return;
  const pill = bar.querySelector('.t-tabs-pill');
  const tabs = [...bar.querySelectorAll('.t-tab')];
  if (!pill || !tabs.length) return;
  bar._slidingInit = true;

  function activeTab() {
    return tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0];
  }

  function moveTo(tab, animate) {
    if (!tab) return;
    if (!animate) {
      const prev = pill.style.transition;
      pill.style.transition = 'none';
      pill.style.transform = `translateX(${tab.offsetLeft}px)`;
      pill.style.width = `${tab.offsetWidth}px`;
      void pill.offsetWidth;
      pill.style.transition = prev;
    } else {
      pill.style.transform = `translateX(${tab.offsetLeft}px)`;
      pill.style.width = `${tab.offsetWidth}px`;
    }
  }

  function activateTab(tab, animate = true) {
    if (!tab) return;
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
    moveTo(tab, animate);
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => activateTab(tab, true));
  });

  bar._activateTab = activateTab;
  bar._repositionTabs = () => moveTo(activeTab(), false);
  requestAnimationFrame(() => moveTo(activeTab(), false));
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => moveTo(activeTab(), false));
  }
  window.addEventListener('resize', () => moveTo(activeTab(), false));
}

/* ---------------------------- Geometry-exact Single-Element Scroll Morph -- */
function initScrollDock() {
  const logoEl = $('[data-morph-el="logo"]');
  const installEl = $('[data-morph-el="install"]');
  const fromLogo = $('[data-morph-from="logo"]');
  const fromInstall = $('[data-morph-from="install"]');
  const toLogo = $('[data-morph-to="logo"]');
  const toInstall = $('[data-morph-to="install"]');
  const sentinel = $('[data-dock-sentinel]');
  const dockWrap = $('.dock-wrap');
  if (!logoEl || !installEl || !fromLogo || !fromInstall || !toLogo || !toInstall || !sentinel || !dockWrap) return;

  const root = document.documentElement;
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let metrics = null;
  let rafId = 0;

  const settleTimer = setTimeout(() => {
    document.body.classList.add('is-morphing');
  }, 520);

  function boxMetrics(startSlot, endAnchor, dockRect, scrollY) {
    const s = startSlot.getBoundingClientRect();
    const e = endAnchor.getBoundingClientRect();
    return {
      sx: s.left + s.width / 2,
      sy: s.top + scrollY + s.height / 2,
      sw: s.width,
      sh: s.height,
      ex: e.left + e.width / 2,
      ey: e.top - dockRect.top + e.height / 2,
      ew: e.width,
      eh: e.height,
    };
  }

  function resetInline() {
    document.body.classList.remove('morph-active', 'is-docked');
    root.style.setProperty('--morph-t', '0');
    logoEl.style.transform = '';
    installEl.style.transform = '';
    installEl.style.width = '';
    installEl.style.height = '';
    metrics = null;
  }

  function measure() {
    if (window.innerWidth < 720) {
      resetInline();
      return;
    }
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const dockRect = dockWrap.getBoundingClientRect();
    const sentRect = sentinel.getBoundingClientRect();
    metrics = {
      pinDist: Math.max(1, sentRect.top + scrollY),
      logo: boxMetrics(fromLogo, toLogo, dockRect, scrollY),
      install: boxMetrics(fromInstall, toInstall, dockRect, scrollY),
    };
    document.body.classList.add('morph-active');
    applyFrame();
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function applyFrame() {
    rafId = 0;
    if (!metrics || window.innerWidth < 720) return;

    const y = window.scrollY || window.pageYOffset || 0;
    if (y > 0) {
      clearTimeout(settleTimer);
      document.body.classList.add('is-morphing');
    }

    const raw = Math.min(Math.max(y / metrics.pinDist, 0), 1);
    const t = reducedMotion ? (raw >= 0.9 ? 1 : 0) : raw * raw * (3 - 2 * raw);

    // Logo: pure GPU translate + uniform scale centered cleanly on anchor
    const L = metrics.logo;
    const lcx = lerp(L.sx, L.ex, t);
    const lcy = lerp(L.sy - y, L.ey, t);
    const lScale = lerp(1, L.eh / L.sh, t);
    logoEl.style.transform =
      `translate3d(${(lcx - L.sw / 2).toFixed(2)}px, ${(lcy - L.sh / 2).toFixed(2)}px, 0) scale(${lScale.toFixed(4)})`;

    // Install pill: exact interpolated center + crisp pixel dimensions
    const I = metrics.install;
    const icx = lerp(I.sx, I.ex, t);
    const icy = lerp(I.sy - y, I.ey, t);
    const iw = lerp(I.sw, I.ew, t);
    const ih = lerp(I.sh, I.eh, t);
    installEl.style.width = `${iw.toFixed(2)}px`;
    installEl.style.height = `${ih.toFixed(2)}px`;
    installEl.style.transform =
      `translate3d(${(icx - iw / 2).toFixed(2)}px, ${(icy - ih / 2).toFixed(2)}px, 0)`;

    root.style.setProperty('--morph-t', t.toFixed(4));
    document.body.classList.toggle('is-docked', raw >= 0.96);
  }

  function onScroll() {
    if (rafId) return;
    rafId = requestAnimationFrame(applyFrame);
  }

  measure();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', measure, { passive: true });
  document.addEventListener('site:lang', () => requestAnimationFrame(measure));
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(measure);
  }
}

window.__SITE_MARK_COPIED__ = markCopied;
window.__INIT_SLIDING_TABS__ = initSlidingTabs;

document.addEventListener('DOMContentLoaded', () => {
  THEME.init();
  I18N.init();
  initCopy();
  $$('[data-sliding-tabs]').forEach(initSlidingTabs);
  initScrollDock();
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-scroll-top]')) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });
});
