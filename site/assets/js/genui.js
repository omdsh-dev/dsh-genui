/*!
 * genui.js — Shared-Hairline Architectural Gallery (Showcase-First Order),
 * Museum-Plaque Footers, Eager Staggered Mounting & Scroll-Spy.
 */
(function () {
  'use strict';

  var B = window.GenuiBridge;
  if (!B) {
    console.warn('[genui] bridge missing');
    return;
  }

  var ARTIFACTS_URL = 'assets/genui/artifacts.json';
  var COMPONENTS_URL = 'content/components.json';

  var SPEC_OVERRIDES = {
    table: 'showcase-cities',
    plot: 'showcase-wave',
    echart: 'showcase-rhythm',
    diagram: 'showcase-pipeline',
  };

  /* Highest visual impact first: Charts -> Advanced Visuals -> Display -> Interactive -> Layout */
  var CHAPTER_ORDER = ['chart', 'advanced', 'display', 'interactive', 'layout'];

  /* Every desktop row sums cleanly to 12; all whitelisted node types accounted for */
  var CHAPTER_LAYOUT = {
    chart: [
      { type: 'chart', span: 6 },
      { type: 'echart', span: 6 },
      { type: 'plot', span: 12 },
    ],
    advanced: [
      { type: 'visual', span: 12 },
      { type: 'x-post', span: 6 },
      { type: 'linkedin-post', span: 6 },
      { type: 'scene3d', span: 6 },
      { type: 'entity-card', span: 6 },
      { type: 'mermaid', span: 6 },
      { type: 'quiz', span: 6 },
      { type: 'svg', span: 6 },
      { type: 'map', span: 6 },
      { type: 'diagram', span: 12 },
    ],
    display: [
      { type: 'gantt', span: 12 },
      { type: 'schedule', span: 12 },
      { type: 'table', span: 12 },
      { type: 'compare', span: 6 },
      { type: 'blocks', span: 6 },
      { type: 'steps', span: 6 },
      { type: 'code', span: 6 },
      { type: 'diff', span: 6 },
      { type: 'json', span: 6 },
      { type: 'image', span: 6 },
      { type: 'video', span: 6 },
      { type: 'image-group', span: 12 },
      { type: 'stat', span: 4 },
      { type: 'progress', span: 4 },
      { type: 'badge', span: 4, compact: true },
      { type: 'avatar', span: 4, compact: true },
      { type: 'icon', span: 4, compact: true },
      { type: 'breadcrumb', span: 4, compact: true },
      { type: 'callout', span: 4 },
      { type: 'keyvalue', span: 4 },
      { type: 'audio', span: 4 },
      { type: 'list', span: 4 },
      { type: 'timeline', span: 4 },
      { type: 'file-tree', span: 4 },
    ],
    interactive: [
      { type: 'choices', span: 12 },
      { type: 'editor', span: 6 },
      { type: 'date-picker', span: 6 },
      { type: 'segmented-control', span: 4, compact: true },
      { type: 'slider', span: 4, compact: true },
      { type: 'switch', span: 4, compact: true },
      { type: 'tabs', span: 4 },
      { type: 'accordion', span: 4 },
      { type: 'popover', span: 4, compact: true },
      { type: 'button', span: 4, compact: true },
      { type: 'input', span: 4 },
      { type: 'select', span: 4 },
      { type: 'checkbox', span: 4, compact: true },
      { type: 'radio', span: 4 },
      { type: 'copy', span: 4, compact: true },
      { type: 'textarea', span: 4 },
      { type: 'submit', span: 4 },
      { type: 'link', span: 4, compact: true, tabletFull: true },
    ],
    layout: [
      { type: 'hero', span: 6 },
      { type: 'carousel', span: 6 },
      { type: 'grid', span: 6 },
      { type: 'card', span: 6 },
      { type: 'text', span: 4 },
      { type: 'row', span: 4 },
      { type: 'col', span: 4 },
      { type: 'divider', span: 4 },
      { type: 'arrow', span: 4, compact: true },
      { type: 'spacer', span: 4, compact: true },
    ],
  };

  var SPECIFIC_TYPE_RE =
    /\b(mermaid|card|callout|table|diagram|scene3d|echart|plot|chart|quiz|choices|editor|popover|date-picker|segmented-control|entity-card|file-tree|image-group|compare|carousel|timeline|schedule|gantt|x-post|linkedin-post|accordion|breadcrumb|keyvalue|badge|avatar|progress|steps|blocks|diff|video|audio|slider|switch|checkbox|radio|select|textarea|tabs)\b/gi;

  var store = {
    data: null,
    byId: Object.create(null),
    groups: [],
    byGroupId: Object.create(null),
    components: [],
    byType: Object.create(null),
    wallReady: false,
    pendingIssues: null,
  };

  function currentLang() {
    var v = (document.documentElement.lang || 'zh').toLowerCase();
    return v.indexOf('zh') === 0 ? 'zh' : 'en';
  }

  function currentTheme() {
    return document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light';
  }

  function isEn() {
    return currentLang() === 'en';
  }

  B.configure({
    base: 'assets/genui/',
    locale: currentLang(),
    theme: currentTheme(),
  });

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function escHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function highlightJson(text) {
    return escHtml(text).replace(
      /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?|[{}\[\],:])/g,
      function (match) {
        if (match[0] === '"') {
          if (/:$/.test(match)) {
            return '<span class="hl-key">' + match.slice(0, -1) + '</span><span class="hl-punc">:</span>';
          }
          return '<span class="hl-str">' + match + '</span>';
        }
        if (/^(true|false|null)$/.test(match)) return '<span class="hl-bool">' + match + '</span>';
        if (/^[{}\[\],:]$/.test(match)) return '<span class="hl-punc">' + match + '</span>';
        return '<span class="hl-num">' + match + '</span>';
      },
    );
  }

  function ensureData() {
    if (store.data !== null) return Promise.resolve(store.data);
    return fetch(ARTIFACTS_URL, { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('artifacts.json HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        store.data = data;
        (data.specs || []).forEach(function (rec) {
          store.byId[rec.id] = rec;
        });
        return data;
      });
  }

  function ensureComponents() {
    if (store.components.length) return Promise.resolve(store.components);
    return fetch(COMPONENTS_URL, { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('components.json HTTP ' + r.status);
        return r.json();
      })
      .then(function (json) {
        store.groups = json.groups || [];
        store.groups.forEach(function (g) {
          store.byGroupId[g.id] = g;
        });
        store.components = json.components || [];
        store.components.forEach(function (item) {
          store.byType[item.type] = item;
        });
        return store.components;
      });
  }

  function specIdFor(type) {
    return SPEC_OVERRIDES[type] || 'atlas-' + type;
  }

  function specOf(id) {
    var rec = store.byId[id];
    if (!rec || !rec.artifacts) return null;
    var loc = currentLang();
    var art = rec.artifacts[loc] || rec.artifacts.zh || rec.artifacts.en;
    return art ? art.spec : null;
  }

  function specJson(id) {
    var spec = specOf(id);
    return spec ? JSON.stringify(spec, null, 2) : '';
  }

  function attachIssueBadges(issues) {
    store.pendingIssues = issues;
    if (!store.wallReady || !Array.isArray(issues)) return;

    document.querySelectorAll('.specimen__issue-pill').forEach(function (el) {
      el.remove();
    });

    var byNode = Object.create(null);
    issues.forEach(function (iss) {
      var title = String(iss.title || '');
      var matches = title.match(SPECIFIC_TYPE_RE) || [];
      var tickMatches = title.match(/`([a-z0-9-]+)`/g) || [];
      var hit = Object.create(null);

      matches.forEach(function (m) {
        hit[m.toLowerCase()] = true;
      });
      tickMatches.forEach(function (m) {
        var name = m.slice(1, -1).toLowerCase();
        if (store.byType[name]) hit[name] = true;
      });

      Object.keys(hit).forEach(function (t) {
        if (!byNode[t]) byNode[t] = iss;
      });
    });

    Object.keys(byNode).forEach(function (type) {
      var iss = byNode[type];
      var meta = document.querySelector('.specimen[data-node-type="' + type + '"] .specimen__meta');
      if (!meta) return;
      var pill = document.createElement('a');
      pill.className = 'specimen__issue-pill';
      pill.href = iss.url;
      pill.target = '_blank';
      pill.rel = 'noopener';
      pill.title = iss.title;
      pill.textContent = '#' + iss.number;
      meta.appendChild(pill);
    });
  }

  window.__GENUI_WALL__ = {
    specIdFor: specIdFor,
    getSpecJson: specJson,
    attachIssueBadges: attachIssueBadges,
    getAllTypes: function () {
      return store.components.map(function (c) {
        return c.type;
      });
    },
  };

  function populateNodeDatalist() {
    var datalist = document.getElementById('genui-node-datalist');
    if (!datalist) return;
    datalist.replaceChildren();
    store.components.forEach(function (c) {
      var opt = document.createElement('option');
      opt.value = c.type;
      opt.label = isEn() ? c.enLabel : c.zhLabel;
      datalist.appendChild(opt);
    });
  }

  function fillSourceOverlay(specimenEl, specId) {
    var code = specimenEl.querySelector('[data-source-code]');
    var text = specJson(specId);
    if (code) code.innerHTML = text ? highlightJson(text) : '';
  }

  function mountSpecimen(specimenEl) {
    var specId = specimenEl.dataset.specId;
    var stage = specimenEl.querySelector('[data-specimen-stage]');
    if (!specId || !stage) return Promise.resolve();
    if (specimenEl.dataset.mounted === '1' || specimenEl.dataset.mounting === '1') return Promise.resolve();
    specimenEl.dataset.mounting = '1';

    return ensureData()
      .then(function () {
        var rec = store.byId[specId];
        if (!rec) {
          delete specimenEl.dataset.mounting;
          stage.textContent = isEn() ? 'Specimen unavailable.' : '示例暂缺。';
          return null;
        }
        return B.mount(stage, rec, {
          locale: currentLang(),
          theme: currentTheme(),
        });
      })
      .then(function (handle) {
        delete specimenEl.dataset.mounting;
        if (!handle) return;
        specimenEl.dataset.mounted = '1';
        if (specimenEl.classList.contains('is-source-open')) fillSourceOverlay(specimenEl, specId);
      })
      .catch(function (err) {
        delete specimenEl.dataset.mounting;
        console.warn('[genui] failed to mount', specId, err);
      });
  }

  function setTileSourceOpen(specimenEl, open) {
    var overlay = specimenEl.querySelector('[data-specimen-source]');
    var stage = specimenEl.querySelector('[data-specimen-stage]');
    var btn = specimenEl.querySelector('[data-toggle-source]');
    var ctrl = specimenEl._sourceOverlay;
    specimenEl.classList.toggle('is-source-open', open);
    if (btn) btn.setAttribute('aria-expanded', String(open));
    if (stage) {
      stage.inert = open;
      if (open) stage.setAttribute('aria-hidden', 'true');
      else stage.removeAttribute('aria-hidden');
    }
    if (ctrl) {
      if (open) ctrl.open({ trigger: btn });
      else ctrl.close();
    } else if (overlay) {
      overlay.inert = !open;
      overlay.setAttribute('aria-hidden', String(!open));
    }
    if (open) {
      ensureData().then(function () {
        fillSourceOverlay(specimenEl, specimenEl.dataset.specId);
      });
    }
  }

  function buildSpecimenCard(comp, cfg) {
    var span = (cfg && cfg.span) || 6;
    var compact = Boolean(cfg && cfg.compact);
    var specId = specIdFor(comp.type);

    var article = document.createElement('article');
    article.className = 'specimen specimen--' + span + (compact ? ' specimen--compact' : '');
    article.dataset.nodeType = comp.type;
    article.dataset.specId = specId;
    if (cfg && cfg.tabletFull) article.dataset.tabletFull = '1';

    /* Live specimen stage FIRST */
    var body = document.createElement('div');
    body.className = 'specimen__body';

    var stage = document.createElement('div');
    stage.className = 'specimen__stage';
    stage.dataset.specimenStage = '';
    var loading = document.createElement('div');
    loading.className = 'specimen__loading mono';
    loading.textContent = comp.type;
    stage.appendChild(loading);
    body.appendChild(stage);

    /* In-tile JSON overlay inside body (zero row reflow) */
    var overlay = document.createElement('div');
    overlay.className = 'specimen__code';
    overlay.dataset.specimenSource = '';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.inert = true;

    var srcBar = document.createElement('div');
    srcBar.className = 'specimen__code-bar';

    var srcTitle = document.createElement('span');
    srcTitle.className = 'mono';
    srcTitle.textContent = 'dsh-ui · ' + specId;
    srcBar.appendChild(srcTitle);

    var codeActions = document.createElement('div');
    codeActions.className = 'specimen__code-actions';

    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'micro-btn';
    copyBtn.dataset.copySource = '';
    var copyLbl = document.createElement('span');
    copyLbl.dataset.copyLabel = '';
    copyLbl.textContent = isEn() ? 'Copy' : '复制';
    copyBtn.appendChild(copyLbl);
    copyBtn.addEventListener('click', function () {
      var text = specJson(specId);
      if (!text || !navigator.clipboard || !navigator.clipboard.writeText) return;
      navigator.clipboard
        .writeText(text)
        .then(function () {
          if (window.__SITE_MARK_COPIED__) window.__SITE_MARK_COPIED__(copyBtn);
        })
        .catch(function () {});
    });
    codeActions.appendChild(copyBtn);

    var closeSrcBtn = document.createElement('button');
    closeSrcBtn.type = 'button';
    closeSrcBtn.className = 'micro-btn';
    closeSrcBtn.setAttribute('aria-label', isEn() ? 'Close JSON' : '关闭源码');
    closeSrcBtn.textContent = '×';
    closeSrcBtn.addEventListener('click', function () {
      setTileSourceOpen(article, false);
    });
    codeActions.appendChild(closeSrcBtn);

    srcBar.appendChild(codeActions);
    overlay.appendChild(srcBar);

    var pre = document.createElement('pre');
    pre.tabIndex = 0;
    var code = document.createElement('code');
    code.className = 'mono';
    code.dataset.sourceCode = '';
    pre.appendChild(code);
    overlay.appendChild(pre);

    body.appendChild(overlay);
    article.appendChild(body);

    /* Quiet museum-plaque bottom label & micro actions */
    var foot = document.createElement('footer');
    foot.className = 'specimen__foot';

    var meta = document.createElement('div');
    meta.className = 'specimen__meta';

    var codeType = document.createElement('code');
    codeType.className = 'specimen__type mono';
    codeType.textContent = comp.type;
    meta.appendChild(codeType);

    var label = document.createElement('span');
    label.className = 'specimen__label';
    label.textContent = isEn() ? comp.enLabel : comp.zhLabel;
    meta.appendChild(label);

    foot.appendChild(meta);

    var actions = document.createElement('div');
    actions.className = 'specimen__actions';

    var srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.className = 'micro-btn';
    srcBtn.setAttribute('aria-expanded', 'false');
    srcBtn.dataset.toggleSource = '';
    var srcLabel = document.createElement('span');
    srcLabel.dataset.srcLabel = '';
    srcLabel.textContent = isEn() ? 'JSON' : '源码';
    srcBtn.appendChild(srcLabel);
    actions.appendChild(srcBtn);

    var issueBtn = document.createElement('button');
    issueBtn.type = 'button';
    issueBtn.className = 'micro-btn';
    issueBtn.textContent = 'Issue';
    issueBtn.addEventListener('click', function () {
      if (window.__OPEN_FEEDBACK__) {
        window.__OPEN_FEEDBACK__({ mode: 'issue', type: comp.type, specId: specId });
      }
    });
    actions.appendChild(issueBtn);

    var discBtn = document.createElement('button');
    discBtn.type = 'button';
    discBtn.className = 'micro-btn';
    discBtn.textContent = 'Discuss';
    discBtn.addEventListener('click', function () {
      if (window.__OPEN_FEEDBACK__) {
        window.__OPEN_FEEDBACK__({ mode: 'discussion', category: 'general', type: comp.type, specId: specId });
      }
    });
    actions.appendChild(discBtn);

    foot.appendChild(actions);
    article.appendChild(foot);

    if (typeof window.__CREATE_OVERLAY_CONTROLLER__ === 'function') {
      article._sourceOverlay = window.__CREATE_OVERLAY_CONTROLLER__(overlay, {
        modal: false,
        initialFocus: copyBtn,
        returnFocus: srcBtn,
        onEscape: function () {
          setTileSourceOpen(article, false);
        },
      });
    }

    srcBtn.addEventListener('click', function () {
      setTileSourceOpen(article, !article.classList.contains('is-source-open'));
    });

    return article;
  }

  function orderedChapterComponents(groupId) {
    var byGroup = store.components.filter(function (c) {
      return c.group === groupId;
    });
    var seen = Object.create(null);
    var out = [];

    (CHAPTER_LAYOUT[groupId] || []).forEach(function (cfg) {
      var comp = store.byType[cfg.type];
      if (!comp || comp.group !== groupId) return;
      seen[comp.type] = true;
      out.push({ comp: comp, cfg: cfg });
    });

    byGroup.forEach(function (comp) {
      if (seen[comp.type]) return;
      out.push({ comp: comp, cfg: { type: comp.type, span: 6, compact: false } });
    });

    return out;
  }

  function initScrollSpy() {
    var bar = document.querySelector('[data-spy-tabs]');
    if (!bar || !('IntersectionObserver' in window)) return;
    var targets = CHAPTER_ORDER.map(function (id) {
      return document.getElementById('group-' + id);
    }).filter(Boolean);
    if (!targets.length) return;

    var spyObserver = new IntersectionObserver(
      function (entries) {
        var visible = entries.filter(function (e) {
          return e.isIntersecting;
        });
        if (!visible.length) return;
        visible.sort(function (a, b) {
          return Math.abs(a.boundingClientRect.top) - Math.abs(b.boundingClientRect.top);
        });
        var id = visible[0].target.id;
        var link = bar.querySelector('[data-spy-link="' + id + '"]');
        if (link && bar._activateTab) bar._activateTab(link, true);
      },
      { rootMargin: '-20% 0px -65% 0px', threshold: 0 },
    );

    targets.forEach(function (t) {
      spyObserver.observe(t);
    });
  }

  function syncWallLanguage() {
    store.groups.forEach(function (g) {
      var h = document.querySelector('#group-' + g.id + ' .chapter__title');
      if (h) h.textContent = isEn() ? g.en : g.zh;
    });

    document.querySelectorAll('.specimen[data-node-type]').forEach(function (el) {
      var comp = store.byType[el.dataset.nodeType];
      if (!comp) return;
      var lbl = el.querySelector('.specimen__label');
      if (lbl) lbl.textContent = isEn() ? comp.enLabel : comp.zhLabel;
      var srcLbl = el.querySelector('[data-src-label]');
      if (srcLbl) srcLbl.textContent = isEn() ? 'JSON' : '源码';
      var copyLbl = el.querySelector('[data-copy-source] [data-copy-label]');
      if (copyLbl) copyLbl.textContent = isEn() ? 'Copy' : '复制';
      if (el.classList.contains('is-source-open')) fillSourceOverlay(el, el.dataset.specId);
    });
  }

  /* Guarantee all components mount cleanly even during fast scroll or hash jumps */
  function startMountingPipeline(allSpecimens) {
    allSpecimens.slice(0, 6).forEach(mountSpecimen);
    var rest = allSpecimens.slice(6);
    if (!rest.length) return;

    var observer = null;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            observer.unobserve(entry.target);
            mountSpecimen(entry.target);
          });
        },
        { rootMargin: '1200px 0px' },
      );
      rest.forEach(function (el) {
        observer.observe(el);
      });
    }

    var idx = 0;
    function pumpBatch() {
      var count = 0;
      while (idx < rest.length && count < 4) {
        var el = rest[idx++];
        if (el.dataset.mounted !== '1' && el.dataset.mounting !== '1') {
          if (observer) observer.unobserve(el);
          mountSpecimen(el);
          count++;
        }
      }
      if (idx < rest.length) {
        setTimeout(pumpBatch, 32);
      }
    }
    setTimeout(pumpBatch, 60);
  }

  function buildWall() {
    var root = document.querySelector('[data-wall-root]');
    if (!root) return;

    Promise.all([ensureComponents(), ensureData()])
      .then(function () {
        populateNodeDatalist();
        root.replaceChildren();

        var orderedIds = CHAPTER_ORDER.slice();
        store.groups.forEach(function (g) {
          if (orderedIds.indexOf(g.id) === -1) orderedIds.push(g.id);
        });

        var allSpecimens = [];
        var runningStart = 1;

        orderedIds.forEach(function (groupId, chIdx) {
          var group = store.byGroupId[groupId];
          if (!group) return;
          var entries = orderedChapterComponents(groupId);
          if (!entries.length) return;

          var rangeStart = runningStart;
          var rangeEnd = runningStart + entries.length - 1;
          runningStart = rangeEnd + 1;

          var section = document.createElement('section');
          section.className = 'chapter';
          section.id = 'group-' + group.id;

          var head = document.createElement('header');
          head.className = 'chapter__head';

          var left = document.createElement('div');
          left.className = 'chapter__head-left';

          var num = document.createElement('span');
          num.className = 'chapter__num mono';
          num.textContent = pad2(chIdx + 1);
          left.appendChild(num);

          var h2 = document.createElement('h2');
          h2.className = 'chapter__title';
          h2.textContent = isEn() ? group.en : group.zh;
          left.appendChild(h2);

          var count = document.createElement('span');
          count.className = 'count-pill mono';
          count.textContent = String(entries.length);
          left.appendChild(count);

          head.appendChild(left);

          var range = document.createElement('span');
          range.className = 'chapter__range mono';
          range.textContent = pad2(rangeStart) + ' — ' + pad2(rangeEnd);
          head.appendChild(range);

          section.appendChild(head);

          var grid = document.createElement('div');
          grid.className = 'chapter__grid';

          entries.forEach(function (entry) {
            var card = buildSpecimenCard(entry.comp, entry.cfg);
            grid.appendChild(card);
            allSpecimens.push(card);
          });

          section.appendChild(grid);
          root.appendChild(section);
        });

        store.wallReady = true;
        if (store.pendingIssues) attachIssueBadges(store.pendingIssues);

        startMountingPipeline(allSpecimens);
        initScrollSpy();
      })
      .catch(function (err) {
        console.warn('[genui] wall boot failed', err);
      });
  }

  document.addEventListener('site:lang', function () {
    var lang = currentLang();
    B.setLocale(lang);
    populateNodeDatalist();
    syncWallLanguage();
  });

  document.addEventListener('DOMContentLoaded', buildWall);
})();
