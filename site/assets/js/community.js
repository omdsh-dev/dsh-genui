/*!
 * community.js — Slide-Over Community Drawer, Compact Co-Creation Band,
 * Live Per-Component Issue Pills & Spring Composer <dialog>.
 */
(function () {
  'use strict';

  var COMMUNITY_URL = 'content/community.json';
  var REPO_URL = 'https://github.com/omdsh-dev/dsh-genui';

  var IDEA_SEEDS = {
    kanban: {
      zh: '希望新增 kanban 看板节点，支持多列拖拽或状态分组展示',
      en: 'Add a kanban node with columns and status grouping',
    },
    mindmap: {
      zh: '希望新增 mindmap 思维导图节点，支持分支折叠与自由缩放',
      en: 'Add an interactive mindmap node with collapsible branches and zoom',
    },
    waveform: {
      zh: '希望新增 waveform 音频波形节点，支持播放头与区间标尺',
      en: 'Add an interactive waveform node with scrub cursor and regions',
    },
  };

  var INLINE_PLACEHOLDERS = {
    idea: {
      zh: '输入想要的新组件构想，回车继续编辑...',
      en: 'Describe a component idea and press Enter...',
    },
    issue: {
      zh: '简单描述遇到的渲染或兼容性问题，回车补充细节...',
      en: 'Describe the bug or edge case and press Enter...',
    },
    discussion: {
      zh: '想聊的使用场景或 dsh-ui 案例，回车继续...',
      en: 'Share a use case or topic and press Enter...',
    },
  };

  var state = {
    mode: 'issue',
    category: 'ideas',
    inlineMode: 'idea',
    pulseTab: 'issues',
    modalComponents: [], // [{ type, specId }]
    snapshot: null,
    version: 'v0.17.0',
    stars: 1076,
    urls: {
      issuesUrl: REPO_URL + '/issues',
      newIssueUrl: REPO_URL + '/issues/new',
      discussionsUrl: REPO_URL + '/discussions',
      newDiscussionUrl: REPO_URL + '/discussions/new',
      newIdeaUrl: REPO_URL + '/discussions/new?category=ideas',
    },
    issues: [],
    discussions: [],
    releases: [],
  };

  function currentLang() {
    return (document.documentElement.lang || 'zh').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
  }

  function isEn() {
    return currentLang() === 'en';
  }

  function currentTheme() {
    return document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light';
  }

  function fmtDate(iso) {
    if (!iso) return '';
    return String(iso).slice(0, 10);
  }

  function fmtNumber(n) {
    try {
      return Number(n).toLocaleString('en-US');
    } catch {
      return String(n);
    }
  }

  function isLocalhost() {
    var h = location.hostname;
    return !h || h === '127.0.0.1' || h === 'localhost' || location.protocol === 'file:';
  }

  /* --------------------------------------------------------------- Stats -- */
  function syncRepoStats() {
    document.querySelectorAll('[data-star-count]').forEach(function (el) {
      el.textContent = fmtNumber(state.stars);
    });
    document.querySelectorAll('[data-repo-version]').forEach(function (el) {
      el.textContent = state.version;
      el.href = REPO_URL + '/releases/tag/' + encodeURIComponent(state.version);
    });
    document.querySelectorAll('[data-repo-version-text]').forEach(function (el) {
      el.textContent = state.version;
    });

    var count = state.issues.length + state.discussions.length;
    document.querySelectorAll('[data-community-count]').forEach(function (el) {
      el.textContent = String(count);
    });

    if (window.__GENUI_WALL__ && typeof window.__GENUI_WALL__.attachIssueBadges === 'function') {
      window.__GENUI_WALL__.attachIssueBadges(state.issues);
    }
  }

  /* ------------------------------------------------------------ Status Dot -- */
  function issueDotKind(iss) {
    var kind = String(iss.kind || '').toLowerCase();
    var title = String(iss.title || '').toLowerCase();
    if (kind === 'bug' || title.indexOf('[bug]') !== -1) return 'bug';
    if (kind === 'perf' || title.indexOf('[性能]') !== -1 || title.indexOf('perf') !== -1) return 'perf';
    if (kind === 'discussion' || title.indexOf('[discussion]') !== -1) return 'discussion';
    return 'issue';
  }

  /* --------------------------------------------------- Slide-Over Drawer -- */
  function renderDrawerDiscussions() {
    var box = document.querySelector('[data-drawer-discussions]');
    if (!box) return;
    box.replaceChildren();

    if (state.discussions.length) {
      state.discussions.slice(0, 6).forEach(function (d) {
        var row = document.createElement('a');
        row.className = 'drawer__row';
        row.href = d.url;
        row.target = '_blank';
        row.rel = 'noopener';

        var dot = document.createElement('span');
        dot.className = 'feed__dot feed__dot--discussion';
        dot.setAttribute('aria-hidden', 'true');
        row.appendChild(dot);

        var tag = document.createElement('span');
        tag.className = 'drawer__row-tag';
        tag.textContent = d.category || 'Discussion';
        row.appendChild(tag);

        var title = document.createElement('span');
        title.className = 'drawer__row-title';
        title.textContent = d.title;
        row.appendChild(title);

        var meta = document.createElement('span');
        meta.className = 'drawer__row-meta';
        meta.textContent = fmtDate(d.updatedAt) + ' ↗';
        row.appendChild(meta);

        box.appendChild(row);
      });
      return;
    }

    var starters = [
      {
        mode: 'idea',
        category: 'ideas',
        catLabel: 'Ideas',
        descZh: '提出新的组件类型、交互能力或设计建议',
        descEn: 'Propose a new component type or interaction',
      },
      {
        mode: 'discussion',
        category: 'show-and-tell',
        catLabel: 'Show and tell',
        descZh: '分享你用 dsh-ui 搭建的界面与真实用例',
        descEn: 'Share interactive UIs built with dsh-ui',
      },
      {
        mode: 'discussion',
        category: 'q-a',
        catLabel: 'Q&A',
        descZh: '安装配置、Schema 规范与宿主兼容答疑',
        descEn: 'Questions on setup, schema, or host behavior',
      },
    ];

    starters.forEach(function (st) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drawer__starter';
      btn.addEventListener('click', function () {
        closeDrawer({ restoreFocus: false });
        openModal({ mode: st.mode, category: st.category });
      });

      var left = document.createElement('div');
      var cat = document.createElement('span');
      cat.className = 'drawer__starter-cat';
      cat.textContent = st.catLabel;
      left.appendChild(cat);

      var desc = document.createElement('span');
      desc.className = 'drawer__starter-desc';
      desc.textContent = isEn() ? st.descEn : st.descZh;
      left.appendChild(desc);
      btn.appendChild(left);

      var arrow = document.createElement('span');
      arrow.className = 'drawer__starter-arrow';
      arrow.textContent = '→';
      arrow.setAttribute('aria-hidden', 'true');
      btn.appendChild(arrow);

      box.appendChild(btn);
    });
  }

  function renderDrawerIssues() {
    var box = document.querySelector('[data-drawer-issues]');
    if (!box) return;
    box.replaceChildren();

    state.issues.slice(0, 8).forEach(function (iss) {
      var row = document.createElement('a');
      row.className = 'drawer__row';
      row.href = iss.url;
      row.target = '_blank';
      row.rel = 'noopener';

      var dot = document.createElement('span');
      dot.className = 'feed__dot feed__dot--' + issueDotKind(iss);
      dot.setAttribute('aria-hidden', 'true');
      row.appendChild(dot);

      var tag = document.createElement('span');
      tag.className = 'drawer__row-tag';
      tag.textContent = '#' + iss.number;
      row.appendChild(tag);

      var title = document.createElement('span');
      title.className = 'drawer__row-title';
      title.textContent = iss.title;
      row.appendChild(title);

      var meta = document.createElement('span');
      meta.className = 'drawer__row-meta';
      meta.textContent = (iss.comments ? iss.comments + ' · ' : '') + fmtDate(iss.updatedAt) + ' ↗';
      row.appendChild(meta);

      box.appendChild(row);
    });
  }

  function renderDrawerReleases() {
    var box = document.querySelector('[data-drawer-releases]');
    if (!box) return;
    box.replaceChildren();

    state.releases.slice(0, 5).forEach(function (rel) {
      var pill = document.createElement('a');
      pill.className = 'drawer__rel-pill';
      pill.href = rel.url;
      pill.target = '_blank';
      pill.rel = 'noopener';

      var tag = document.createElement('span');
      tag.className = 'mono';
      tag.textContent = rel.tag;
      pill.appendChild(tag);

      var dt = document.createElement('span');
      dt.className = 'mono';
      dt.textContent = fmtDate(rel.publishedAt);
      pill.appendChild(dt);

      box.appendChild(pill);
    });
  }

  function renderDrawer() {
    renderDrawerDiscussions();
    renderDrawerIssues();
    renderDrawerReleases();
  }

  /* -------------------------------------------------- Inline Chapter Sheet -- */
  function renderInlinePulse() {
    document.querySelectorAll('[data-issues-count]').forEach(function (el) {
      el.textContent = String(state.issues.length);
    });
    document.querySelectorAll('[data-releases-count]').forEach(function (el) {
      el.textContent = String(state.releases.length);
    });

    var issuesBox = document.querySelector('[data-inline-issues]');
    if (issuesBox) {
      issuesBox.replaceChildren();
      state.issues.slice(0, 5).forEach(function (iss) {
        var row = document.createElement('a');
        row.className = 'comm-row';
        row.href = iss.url;
        row.target = '_blank';
        row.rel = 'noopener';

        var dot = document.createElement('span');
        dot.className = 'feed__dot feed__dot--' + issueDotKind(iss);
        dot.setAttribute('aria-hidden', 'true');
        row.appendChild(dot);

        var tag = document.createElement('span');
        tag.className = 'comm-row__tag mono';
        tag.textContent = '#' + iss.number;
        row.appendChild(tag);

        var title = document.createElement('span');
        title.className = 'comm-row__title';
        title.textContent = iss.title;
        row.appendChild(title);

        var meta = document.createElement('span');
        meta.className = 'comm-row__meta mono';
        meta.textContent = (iss.comments ? iss.comments + ' · ' : '') + fmtDate(iss.updatedAt) + ' ↗';
        row.appendChild(meta);

        issuesBox.appendChild(row);
      });
    }

    var relBox = document.querySelector('[data-inline-releases]');
    if (relBox) {
      relBox.replaceChildren();
      state.releases.slice(0, 5).forEach(function (rel, idx) {
        var row = document.createElement('a');
        row.className = 'comm-rel-row';
        row.href = rel.url;
        row.target = '_blank';
        row.rel = 'noopener';

        var tag = document.createElement('span');
        tag.className = 'comm-row__tag mono';
        tag.textContent = rel.tag;
        row.appendChild(tag);

        if (idx === 0) {
          var badge = document.createElement('span');
          badge.className = 'comm-rel-badge';
          badge.textContent = isEn() ? 'Latest' : '最新';
          row.appendChild(badge);
        } else {
          var spacer = document.createElement('span');
          row.appendChild(spacer);
        }

        var title = document.createElement('span');
        title.className = 'comm-row__title';
        title.textContent = rel.name || rel.tag;
        row.appendChild(title);

        var meta = document.createElement('span');
        meta.className = 'comm-row__meta mono';
        meta.textContent = fmtDate(rel.publishedAt) + ' ↗';
        row.appendChild(meta);

        relBox.appendChild(row);
      });
    }
  }

  function setSeedSelected(btn, selected) {
    if (!btn) return;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-pressed', String(selected));
  }

  function syncInlineComposer() {
    var input = document.querySelector('[data-inline-title]');
    if (input) {
      var dict = INLINE_PLACEHOLDERS[state.inlineMode] || INLINE_PLACEHOLDERS.idea;
      input.setAttribute('placeholder', isEn() ? dict.en : dict.zh);
    }
    var panel = document.getElementById('panel-inline-compose');
    if (panel) {
      panel.setAttribute('aria-labelledby', 'tab-inline-' + state.inlineMode);
    }
    if (state.inlineMode !== 'idea') {
      document.querySelectorAll('[data-seed-idea].is-selected').forEach(function (btn) {
        setSeedSelected(btn, false);
      });
    }
  }

  function setPulseTab(tab) {
    state.pulseTab = tab === 'releases' ? 'releases' : 'issues';
    var issuesBox = document.querySelector('[data-inline-issues]');
    var relBox = document.querySelector('[data-inline-releases]');
    if (issuesBox) issuesBox.hidden = state.pulseTab !== 'issues';
    if (relBox) relBox.hidden = state.pulseTab !== 'releases';
  }

  var drawerOverlay = null;

  function ensureDrawerOverlay() {
    if (drawerOverlay) return drawerOverlay;
    var drawer = document.querySelector('[data-community-drawer]');
    if (!drawer || typeof window.__CREATE_OVERLAY_CONTROLLER__ !== 'function') return null;
    drawerOverlay = window.__CREATE_OVERLAY_CONTROLLER__(drawer, {
      modal: true,
      backgroundTargets: ['.skip-link', 'header.topbar', 'main', 'footer.footer'],
      initialFocus: function () {
        return drawer.querySelector('[data-close-community]');
      },
      onEscape: function () {
        closeDrawer();
      },
    });
    return drawerOverlay;
  }

  function openDrawer(trigger) {
    var drawer = document.querySelector('[data-community-drawer]');
    var backdrop = document.querySelector('[data-drawer-backdrop]');
    if (!drawer) return;
    if (backdrop) {
      backdrop.hidden = false;
      requestAnimationFrame(function () {
        backdrop.classList.add('is-open');
      });
    }
    var ctrl = ensureDrawerOverlay();
    if (ctrl) {
      ctrl.open({ trigger: trigger });
    } else {
      drawer.inert = false;
      drawer.removeAttribute('inert');
      drawer.setAttribute('aria-hidden', 'false');
      var closeBtn = drawer.querySelector('[data-close-community]');
      if (closeBtn) closeBtn.focus();
    }
    requestAnimationFrame(function () {
      drawer.classList.add('is-open');
    });
  }

  function closeDrawer(opts) {
    var drawer = document.querySelector('[data-community-drawer]');
    var backdrop = document.querySelector('[data-drawer-backdrop]');
    if (!drawer) return;
    drawer.classList.remove('is-open');
    var ctrl = ensureDrawerOverlay();
    if (ctrl) {
      ctrl.close(opts);
    } else {
      drawer.inert = true;
      drawer.setAttribute('aria-hidden', 'true');
    }
    if (backdrop) {
      backdrop.classList.remove('is-open');
      setTimeout(function () {
        if (!drawer.classList.contains('is-open')) backdrop.hidden = true;
      }, 240);
    }
  }

  /* ---------------------------------------------------- Composer <dialog> -- */
  function addModalComponent(type, specId) {
    var clean = String(type || '').trim();
    if (!clean) return;
    if (state.modalComponents.some(function (x) { return x.type === clean; })) return;
    var wall = window.__GENUI_WALL__;
    var resolved = specId || (wall ? wall.specIdFor(clean) : 'atlas-' + clean);
    state.modalComponents.push({ type: clean, specId: resolved });
    syncModalChips();
    syncComposerUrl();
  }

  function removeModalComponent(type) {
    state.modalComponents = state.modalComponents.filter(function (x) {
      return x.type !== type;
    });
    syncModalChips();
    syncComposerUrl();
  }

  function syncModalChips() {
    var box = document.querySelector('[data-modal-chips]');
    if (!box) return;
    box.replaceChildren();
    if (!state.modalComponents.length) {
      var empty = document.createElement('span');
      empty.className = 'modal__label';
      empty.style.fontWeight = '400';
      empty.textContent = isEn() ? 'Optional — none attached' : '可选，留空即可发起整体讨论或新想法';
      box.appendChild(empty);
      return;
    }

    state.modalComponents.forEach(function (item) {
      var chip = document.createElement('span');
      chip.className = 'modal-chip';

      var label = document.createElement('span');
      label.textContent = item.type;
      chip.appendChild(label);

      var rm = document.createElement('button');
      rm.type = 'button';
      rm.setAttribute('aria-label', (isEn() ? 'Remove ' : '移除 ') + item.type);
      rm.textContent = '×';
      rm.addEventListener('click', function () {
        removeModalComponent(item.type);
      });
      chip.appendChild(rm);

      box.appendChild(chip);
    });
  }

  function buildPayload(maxFenceChars) {
    var items = state.modalComponents;
    var titleEl = document.querySelector('[data-modal-title]');
    var bodyEl = document.querySelector('[data-modal-body]');
    var attachEl = document.querySelector('[data-modal-attach]');

    var rawTitle = titleEl ? titleEl.value.trim() : '';
    var prefix = items.length ? '[' + items.map(function (i) { return i.type; }).slice(0, 3).join(', ') + '] ' : '';
    var defaultTitle =
      state.mode === 'idea'
        ? isEn()
          ? prefix + 'New GenUI idea'
          : prefix + '新组件 / 新想法'
        : state.mode === 'discussion'
        ? isEn()
          ? prefix + 'Discussion'
          : prefix + '组件讨论'
        : isEn()
        ? prefix + 'Feedback'
        : prefix + '组件问题反馈';

    var finalTitle = rawTitle ? (prefix && rawTitle.indexOf('[') !== 0 ? prefix + rawTitle : rawTitle) : defaultTitle;

    var sections = [];
    if (items.length) {
      sections.push(
        (isEn() ? '### Components\n' : '### 关联组件\n') +
          items.map(function (i) { return '- `' + i.type + '`'; }).join('\n'),
      );
    }

    var notes = bodyEl ? bodyEl.value.trim() : '';
    sections.push(
      (isEn() ? '### Details\n' : '### 说明\n') +
        (notes || (isEn() ? '_Describe your feedback or idea here._' : '_请补充现象、期待效果或建议。_')),
    );

    sections.push(
      (isEn() ? '### Environment\n' : '### 环境\n') +
        '- `@changfenhuang/dsh-genui` (`' + state.version + '`) · `' + currentTheme() + '` · `' + currentLang() + '`',
    );

    var wall = window.__GENUI_WALL__;
    if (attachEl && attachEl.checked && items.length && wall) {
      var seenSpecs = Object.create(null);
      var blocks = [];
      items.forEach(function (item) {
        if (!item.specId || seenSpecs[item.specId]) return;
        seenSpecs[item.specId] = true;
        var json = wall.getSpecJson(item.specId);
        if (json) blocks.push('```dsh-ui\n' + json + '\n```');
      });
      if (blocks.length) {
        var joined = blocks.join('\n\n');
        if (typeof maxFenceChars === 'number' && joined.length > maxFenceChars) {
          joined =
            '```dsh-ui\n' +
            joined.slice(0, maxFenceChars).replace(/```dsh-ui\n?/, '') +
            '\n...\n```\n\n' +
            (isEn()
              ? '*(Truncated for URL length — click "Copy Markdown" for full JSON.)*'
              : '*(因 GitHub URL 长度限制已截断，点「复制 Markdown」可复制完整源码。)*');
        }
        sections.push((isEn() ? '### Spec\n' : '### 对应 `dsh-ui` 源码\n') + joined);
      }
    }

    return {
      title: finalTitle,
      body: sections.join('\n\n'),
    };
  }

  function buildGithubUrl() {
    var payload = buildPayload(1600);
    var base;
    var params = new URLSearchParams();
    if (state.mode === 'issue') {
      base = state.urls.newIssueUrl;
    } else {
      base = state.urls.newDiscussionUrl.split('?')[0];
      params.set('category', state.category || (state.mode === 'idea' ? 'ideas' : 'general'));
    }
    params.set('title', payload.title);
    params.set('body', payload.body);
    return base + '?' + params.toString();
  }

  function syncComposerUrl() {
    var submitLink = document.querySelector('[data-modal-submit]');
    if (submitLink) submitLink.href = buildGithubUrl();
  }

  function setCategory(cat) {
    state.category = cat || 'general';
    document.querySelectorAll('[data-modal-cat]').forEach(function (btn) {
      var active = btn.dataset.modalCat === state.category;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    syncComposerUrl();
  }

  function setMode(nextMode, explicitCat) {
    if (nextMode !== 'issue' && nextMode !== 'discussion' && nextMode !== 'idea') nextMode = 'issue';
    state.mode = nextMode;
    document.querySelectorAll('[data-modal-mode]').forEach(function (btn) {
      var active = btn.dataset.modalMode === state.mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    });

    var modalPanel = document.getElementById('panel-modal-compose');
    if (modalPanel) {
      modalPanel.setAttribute('aria-labelledby', 'tab-modal-' + state.mode);
    }

    var catField = document.querySelector('[data-modal-category-field]');
    if (catField) catField.hidden = state.mode === 'issue';

    if (explicitCat) setCategory(explicitCat);
    else if (state.mode === 'idea') setCategory('ideas');
    else if (state.mode === 'discussion') setCategory('general');
    else syncComposerUrl();
  }

  function openModal(opts) {
    var o = opts || {};
    var dialog = document.querySelector('[data-feedback-modal]');
    if (!dialog) return;

    state.modalComponents = o.type ? [{ type: o.type, specId: o.specId || 'atlas-' + o.type }] : [];

    var titleEl = document.querySelector('[data-modal-title]');
    if (titleEl && typeof o.title === 'string') titleEl.value = o.title;

    setMode(o.mode || 'issue', o.category);
    syncModalChips();
    syncComposerUrl();

    dialog.classList.remove('is-closing');
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    requestAnimationFrame(function () {
      dialog.classList.add('is-open');
    });
    if (titleEl) titleEl.focus();
  }

  window.__OPEN_FEEDBACK__ = openModal;

  function closeModal() {
    var dialog = document.querySelector('[data-feedback-modal]');
    if (!dialog) return;
    dialog.classList.remove('is-open');
    dialog.classList.add('is-closing');
    setTimeout(function () {
      dialog.classList.remove('is-closing');
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      else dialog.removeAttribute('open');
    }, 150);
  }

  function initInteractions() {
    ensureDrawerOverlay();

    document.addEventListener('click', function (ev) {
      var openCommTrigger = ev.target.closest('[data-open-community]');
      if (openCommTrigger) {
        openDrawer(openCommTrigger);
        return;
      }
      if (ev.target.closest('[data-close-community]') || ev.target.matches('[data-drawer-backdrop]')) {
        closeDrawer();
        return;
      }
      var drawerCompose = ev.target.closest('[data-drawer-compose]');
      if (drawerCompose) {
        closeDrawer({ restoreFocus: false });
        openModal({ mode: drawerCompose.dataset.drawerCompose });
        return;
      }
      var seedTrigger = ev.target.closest('[data-seed-idea]');
      if (seedTrigger) {
        var key = seedTrigger.dataset.seedIdea;
        var seed = IDEA_SEEDS[key];
        var title = seed ? (isEn() ? seed.en : seed.zh) : '';
        var inlineInput = document.querySelector('[data-inline-title]');
        if (inlineInput) {
          state.inlineMode = 'idea';
          var modeBar = document.querySelector('[data-inline-modes]');
          var ideaTab = modeBar ? modeBar.querySelector('[data-inline-mode="idea"]') : null;
          if (modeBar && ideaTab && typeof modeBar._activateTab === 'function') {
            modeBar._activateTab(ideaTab, true);
          }
          var wasSelected = seedTrigger.classList.contains('is-selected');
          document.querySelectorAll('[data-seed-idea].is-selected').forEach(function (btn) {
            setSeedSelected(btn, false);
          });
          if (!wasSelected) {
            setSeedSelected(seedTrigger, true);
            inlineInput.value = title;
          } else {
            inlineInput.value = '';
          }
          syncInlineComposer();
          inlineInput.focus();
        } else {
          openModal({ mode: 'idea', category: 'ideas', title: title });
        }
        return;
      }
      var inlineModeBtn = ev.target.closest('[data-inline-mode]');
      if (inlineModeBtn) {
        state.inlineMode = inlineModeBtn.dataset.inlineMode || 'idea';
        syncInlineComposer();
        return;
      }
      var pulseBtn = ev.target.closest('[data-pulse-tab]');
      if (pulseBtn) {
        setPulseTab(pulseBtn.dataset.pulseTab);
        return;
      }
      if (ev.target.closest('[data-open-idea]')) {
        openModal({ mode: 'idea', category: 'ideas' });
        return;
      }
      var modalTrigger = ev.target.closest('[data-open-modal]');
      if (modalTrigger) {
        openModal({ mode: modalTrigger.dataset.openModal });
      }
    });

    var inlineForm = document.querySelector('[data-inline-form]');
    var inlineInput = document.querySelector('[data-inline-title]');
    if (inlineInput) {
      inlineInput.addEventListener('input', function () {
        var cur = inlineInput.value.trim();
        document.querySelectorAll('[data-seed-idea].is-selected').forEach(function (btn) {
          var seed = IDEA_SEEDS[btn.dataset.seedIdea];
          var expected = seed ? (isEn() ? seed.en : seed.zh) : '';
          if (cur !== expected) setSeedSelected(btn, false);
        });
      });
    }
    if (inlineForm) {
      inlineForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var typed = inlineInput ? inlineInput.value.trim() : '';
        var mode = state.inlineMode || 'idea';
        var cat = mode === 'idea' ? 'ideas' : mode === 'discussion' ? 'general' : undefined;
        openModal({ mode: mode, category: cat, title: typed });
      });
    }

    var dialog = document.querySelector('[data-feedback-modal]');
    if (!dialog) return;

    var closeBtn = dialog.querySelector('[data-modal-close]');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    dialog.addEventListener('cancel', function (ev) {
      ev.preventDefault();
      closeModal();
    });

    dialog.addEventListener('click', function (ev) {
      if (ev.target === dialog) closeModal();
    });

    var modalModesBar = dialog.querySelector('.modal__modes');
    if (modalModesBar && typeof window.__INIT_TABLIST__ === 'function') {
      window.__INIT_TABLIST__(modalModesBar, {
        selector: '[data-modal-mode]',
        onSelect: function (btn) {
          setMode(btn.dataset.modalMode);
        },
      });
    }

    dialog.querySelectorAll('[data-modal-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setMode(btn.dataset.modalMode);
      });
    });

    dialog.querySelectorAll('[data-modal-cat]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setCategory(btn.dataset.modalCat);
      });
    });

    var addInput = dialog.querySelector('[data-modal-add-input]');
    if (addInput) {
      var commitInput = function () {
        var val = addInput.value.trim().replace(/,+$/, '');
        if (!val) return;
        addModalComponent(val, '');
        addInput.value = '';
      };
      addInput.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ',') {
          ev.preventDefault();
          commitInput();
        }
      });
      addInput.addEventListener('change', commitInput);
    }

    ['[data-modal-title]', '[data-modal-body]', '[data-modal-attach]'].forEach(function (sel) {
      var el = dialog.querySelector(sel);
      if (el) el.addEventListener('input', syncComposerUrl);
      if (el && el.type === 'checkbox') el.addEventListener('change', syncComposerUrl);
    });

    var copyBtn = dialog.querySelector('[data-modal-copy]');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var payload = buildPayload();
        var fullMd = '# ' + payload.title + '\n\n' + payload.body;
        if (!navigator.clipboard || !navigator.clipboard.writeText) return;
        navigator.clipboard
          .writeText(fullMd)
          .then(function () {
            if (window.__SITE_MARK_COPIED__) window.__SITE_MARK_COPIED__(copyBtn);
          })
          .catch(function () {});
      });
    }
  }

  /* ------------------------------------------------------------- Bootstrap -- */
  function hydrateFromSnapshot(data) {
    state.snapshot = data;
    if (data.repo) {
      state.stars = data.repo.stars || state.stars;
      state.version = data.repo.latestVersion || state.version;
      state.urls = Object.assign(state.urls, {
        issuesUrl: data.repo.issuesUrl || state.urls.issuesUrl,
        newIssueUrl: data.repo.newIssueUrl || state.urls.newIssueUrl,
        discussionsUrl: data.repo.discussionsUrl || state.urls.discussionsUrl,
        newDiscussionUrl: data.repo.newDiscussionUrl || state.urls.newDiscussionUrl,
        newIdeaUrl: data.repo.newIdeaUrl || state.urls.newIdeaUrl,
      });
    }
    state.issues = Array.isArray(data.issues) ? data.issues : [];
    state.discussions = Array.isArray(data.discussions) ? data.discussions : [];
    state.releases = Array.isArray(data.releases) ? data.releases : [];
    syncRepoStats();
    renderDrawer();
    renderInlinePulse();
    syncInlineComposer();
    syncComposerUrl();
  }

  function refreshLiveFromGithub() {
    if (isLocalhost()) return;
    var base = 'https://api.github.com/repos/omdsh-dev/dsh-genui';
    Promise.allSettled([
      fetch(base).then(function (r) { return r.ok ? r.json() : null; }),
      fetch(base + '/issues?state=open&per_page=10').then(function (r) { return r.ok ? r.json() : null; }),
      fetch(base + '/discussions?per_page=10').then(function (r) { return r.ok ? r.json() : null; }),
      fetch(base + '/releases?per_page=5').then(function (r) { return r.ok ? r.json() : null; }),
    ]).then(function (results) {
      var changed = false;
      var repo = results[0].value;
      if (repo && typeof repo.stargazers_count === 'number') {
        state.stars = repo.stargazers_count;
        changed = true;
      }
      var issues = results[1].value;
      if (Array.isArray(issues)) {
        state.issues = issues
          .filter(function (x) { return !x.pull_request; })
          .slice(0, 8)
          .map(function (x) {
            return {
              number: x.number,
              title: x.title,
              url: x.html_url,
              comments: x.comments || 0,
              updatedAt: x.updated_at,
            };
          });
        changed = true;
      }
      var discussions = results[2].value;
      if (Array.isArray(discussions)) {
        state.discussions = discussions.slice(0, 8).map(function (x) {
          return {
            number: x.number,
            title: x.title,
            url: x.html_url,
            category: (x.category && x.category.name) || 'Discussion',
            comments: x.comments || 0,
            updatedAt: x.updated_at,
          };
        });
        changed = true;
      }
      var releases = results[3].value;
      if (Array.isArray(releases) && releases.length) {
        state.version = releases[0].tag_name || state.version;
        state.releases = releases.slice(0, 5).map(function (x) {
          return {
            tag: x.tag_name,
            name: x.name || x.tag_name,
            url: x.html_url,
            publishedAt: x.published_at,
          };
        });
        changed = true;
      }
      if (changed) {
        syncRepoStats();
        renderDrawer();
        renderInlinePulse();
      }
    });
  }

  document.addEventListener('site:lang', function () {
    renderDrawer();
    renderInlinePulse();
    var activeSeed = document.querySelector('[data-seed-idea].is-selected');
    var inlineInput = document.querySelector('[data-inline-title]');
    if (activeSeed && inlineInput) {
      var seed = IDEA_SEEDS[activeSeed.dataset.seedIdea];
      if (seed) inlineInput.value = isEn() ? seed.en : seed.zh;
    }
    syncInlineComposer();
    syncModalChips();
    syncComposerUrl();
  });

  document.addEventListener('site:theme', syncComposerUrl);

  document.addEventListener('DOMContentLoaded', function () {
    initInteractions();

    fetch(COMMUNITY_URL, { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('community.json HTTP ' + r.status);
        return r.json();
      })
      .then(hydrateFromSnapshot)
      .then(refreshLiveFromGithub)
      .catch(function (err) {
        console.warn('[community] failed to load snapshot', err);
      });
  });
})();
