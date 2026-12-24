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
let statusAnnounceTimer = 0;

function announceStatus(message) {
  const region = $('[data-live-status]');
  if (!region || !message) return;
  clearTimeout(statusAnnounceTimer);
  region.textContent = '';
  statusAnnounceTimer = setTimeout(() => {
    region.textContent = message;
  }, 20);
}

function markCopied(button) {
  const copiedText = I18N.lang === 'en' ? 'Copied' : '已复制';
  const label = button.querySelector('[data-copy-label]');
  if (label && !label.classList.contains('sr-only')) {
    if (label.dataset.original === undefined) label.dataset.original = label.textContent;
    label.textContent = copiedText;
  }
  announceStatus(copiedText);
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

/* -------------------------------------------- ARIA tablist keyboard helper -- */
function initTablist(container, options = {}) {
  if (!container || container._tablistInit) return null;
  const selector = options.selector || '[role="tab"]';
  const tabs = [...container.querySelectorAll(selector)];
  if (!tabs.length) return null;
  container._tablistInit = true;

  function activeTab() {
    return tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0];
  }

  function syncTabState(selected) {
    const current = selected || activeTab();
    tabs.forEach((t) => {
      const isSelected = t === current;
      t.setAttribute('aria-selected', String(isSelected));
      t.setAttribute('tabindex', isSelected ? '0' : '-1');
    });
    return current;
  }

  syncTabState(activeTab());

  container.addEventListener('keydown', (event) => {
    const currentIndex = tabs.indexOf(document.activeElement);
    if (currentIndex === -1) return;

    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;

    event.preventDefault();
    const nextTab = tabs[nextIndex];
    syncTabState(nextTab);
    nextTab.focus();
    if (typeof options.onSelect === 'function') options.onSelect(nextTab);
    else nextTab.click();
  });

  return { activeTab, syncTabState };
}

/* --------------------------------- sliding pill tabs (transitions.dev 16) -- */
function initSlidingTabs(bar) {
  if (!bar || bar._slidingInit) return;
  const pill = bar.querySelector('.t-tabs-pill');
  const tabs = [...bar.querySelectorAll('.t-tab')];
  if (!pill || !tabs.length) return;
  bar._slidingInit = true;

  const isTablist = bar.getAttribute('role') === 'tablist';

  function activeTab() {
    if (isTablist) {
      return tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0];
    }
    return tabs.find((t) => t.getAttribute('aria-current') === 'location') || tabs[0];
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
    if (isTablist) {
      tabs.forEach((t) => {
        const isSelected = t === tab;
        t.setAttribute('aria-selected', String(isSelected));
        t.setAttribute('tabindex', isSelected ? '0' : '-1');
      });
    } else {
      tabs.forEach((t) => {
        if (t === tab) t.setAttribute('aria-current', 'location');
        else t.removeAttribute('aria-current');
      });
    }
    moveTo(tab, animate);
  }

  if (isTablist) {
    initTablist(bar, {
      selector: '.t-tab',
      onSelect: (tab) => {
        activateTab(tab, true);
        tab.click();
      },
    });
  } else {
    activateTab(activeTab(), false);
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

/* ---------------------------------- shared overlay inert & focus manager -- */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const openOverlayStack = [];
let overlayKeyListenerBound = false;

function getFocusableElements(root) {
  if (!root) return [];
  return [...root.querySelectorAll(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return true;
  });
}

function bindOverlayKeyListener() {
  if (overlayKeyListenerBound) return;
  overlayKeyListenerBound = true;

  document.addEventListener('keydown', (event) => {
    // Native modal dialogs own Escape and the focus trap while in the top layer.
    if (!openOverlayStack.length || event.defaultPrevented || document.querySelector('dialog[open]')) return;

    if (event.key === 'Escape') {
      const target =
        [...openOverlayStack].reverse().find((ctrl) => ctrl.el.contains(document.activeElement)) ||
        openOverlayStack[openOverlayStack.length - 1];
      if (!target) return;
      event.preventDefault();
      if (typeof target.onEscape === 'function') target.onEscape();
      else target.close();
      return;
    }

    if (event.key === 'Tab') {
      const modalCtrl = [...openOverlayStack].reverse().find((ctrl) => ctrl.modal);
      if (!modalCtrl) return;
      const focusables = getFocusableElements(modalCtrl.el);
      if (!focusables.length) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !modalCtrl.el.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !modalCtrl.el.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }
  });
}

function createOverlayController(overlay, options = {}) {
  if (!overlay) return null;
  bindOverlayKeyListener();

  const modal = Boolean(options.modal);
  let isOpen = false;
  let previousFocus = null;
  let inertedTargets = [];

  function resolveElementOption(opt) {
    if (typeof opt === 'function') return opt();
    if (typeof opt === 'string') return overlay.querySelector(opt);
    return opt || null;
  }

  function resolveBackgroundTargets() {
    if (!modal || !options.backgroundTargets) return [];
    const list = typeof options.backgroundTargets === 'function' ? options.backgroundTargets() : options.backgroundTargets;
    const elements = [];
    for (const item of list || []) {
      if (typeof item === 'string') {
        document.querySelectorAll(item).forEach((el) => {
          if (el && el !== overlay && !el.contains(overlay)) elements.push(el);
        });
      } else if (item && item !== overlay && !item.contains(overlay)) {
        elements.push(item);
      }
    }
    return elements;
  }

  function setClosedAttributes() {
    overlay.inert = true;
    overlay.setAttribute('aria-hidden', 'true');
  }

  function open(openOpts = {}) {
    if (!isOpen) {
      const active = openOpts.trigger || document.activeElement;
      if (active && active instanceof HTMLElement && !overlay.contains(active) && active !== document.body) {
        previousFocus = active;
      } else {
        previousFocus = null;
      }
    }

    overlay.inert = false;
    overlay.removeAttribute('inert');
    overlay.setAttribute('aria-hidden', 'false');

    if (modal && !isOpen) {
      inertedTargets = [];
      resolveBackgroundTargets().forEach((el) => {
        if (!el.inert) {
          el.inert = true;
          inertedTargets.push(el);
        }
      });
    }

    if (!isOpen) {
      isOpen = true;
      openOverlayStack.push(controller);
    }

    if (openOpts.focus !== false) {
      const target = resolveElementOption(options.initialFocus) || getFocusableElements(overlay)[0];
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    }
  }

  function close(closeOpts = {}) {
    const stackIdx = openOverlayStack.indexOf(controller);
    if (stackIdx !== -1) openOverlayStack.splice(stackIdx, 1);

    const wasOpen = isOpen;
    isOpen = false;
    setClosedAttributes();

    if (inertedTargets.length) {
      inertedTargets.forEach((el) => {
        el.inert = false;
        el.removeAttribute('inert');
      });
      inertedTargets = [];
    }

    if (wasOpen && closeOpts.restoreFocus !== false) {
      const fallback = resolveElementOption(options.returnFocus);
      const target =
        previousFocus && previousFocus.isConnected && !previousFocus.closest('[inert]')
          ? previousFocus
          : fallback;
      previousFocus = null;
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    } else {
      previousFocus = null;
    }
  }

  const controller = {
    el: overlay,
    modal,
    onEscape: options.onEscape,
    open,
    close,
    get isOpen() {
      return isOpen;
    },
  };

  if (options.initialClosed !== false) {
    setClosedAttributes();
  }

  return controller;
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
window.__SITE_ANNOUNCE__ = announceStatus;
window.__INIT_TABLIST__ = initTablist;
window.__INIT_SLIDING_TABS__ = initSlidingTabs;
window.__CREATE_OVERLAY_CONTROLLER__ = createOverlayController;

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
