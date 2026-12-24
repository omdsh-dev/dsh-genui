/** Editable poster prototype used by the GenUI component anthology. */
export const posterStudioHtml: string = `<section id="studio" aria-label="印间海报编辑器">
  <style>
    #studio{--ink-ui:light-dark(#181c20,#f0f2f2);--surface:light-dark(#fff,#212527);--secondary-ink:light-dark(#565d61,#b5babc);--focus:light-dark(#2347c1,#a6baff);--edge:color-mix(in srgb,var(--ink-ui) 17%,transparent);--soft:color-mix(in srgb,var(--ink-ui) 7%,var(--surface));max-width:850px;margin:auto;color:var(--ink-ui);background:var(--surface);border:1px solid var(--edge);border-radius:16px;overflow:hidden;font-family:Inter,"PingFang SC",system-ui,sans-serif}
    #studio *{box-sizing:border-box}
    #studio .toolbar{display:flex;align-items:center;gap:10px;padding:13px 18px;border-bottom:1px solid var(--edge)}
    #studio .brand{display:flex;align-items:center;gap:8px;font-size:17px;white-space:nowrap}
    #studio .brand svg{width:24px;height:24px}
    #studio .appname{border-inline-start:1px solid var(--edge);padding-inline-start:10px;color:var(--secondary-ink);font-size:13px}
    #studio .mode{display:flex;align-items:center;justify-content:center;gap:7px;margin-inline-start:auto;padding:8px 12px;border:0;border-radius:7px;background:var(--ink-ui);color:var(--surface);font-weight:600;cursor:pointer}
    #studio .workspace{display:grid;grid-template-columns:minmax(0,1fr) minmax(190px,30%)}
    #studio .desk{display:grid;place-items:center;padding:24px;min-width:0;background-color:var(--soft);background-image:radial-gradient(var(--edge) .7px,transparent .85px);background-size:12px 12px}
    #studio .paper{--paper:#f7efdb;--ink:#182951;--print:#2347c1;container-type:inline-size;width:min(100%,312px);aspect-ratio:4/5;display:grid;grid-template-rows:auto auto minmax(70px,1fr) auto;gap:8px;margin:0;padding:19px 18px 16px;background:var(--paper);color:var(--ink);box-shadow:0 6px 20px #1112,0 1px 3px #1113}
    #studio .paper[data-color="clay"]{--paper:#ffead8;--ink:#50201e;--print:#bb3b25}
    #studio .paper[data-color="pine"]{--paper:#e0efdc;--ink:#17372d;--print:#226453}
    #studio .paper-head,#studio .paper-foot{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-weight:650}
    #studio .paper-head{font-size:11px;letter-spacing:.13em;padding-bottom:6px;border-bottom:1px solid currentColor}
    #studio .paper h2{margin:0;font:800 clamp(20px,17cqi,65px)/1.12 "Songti SC","Noto Serif CJK SC",serif;letter-spacing:-.065em;overflow-wrap:anywhere;min-height:1.12em}
    #studio .art{position:relative;min-width:0;overflow:hidden}
    #studio .art svg{position:absolute;inset:0;width:100%;height:100%;color:var(--print)}
    #studio .paper-foot{padding-top:8px;border-top:1px solid currentColor}
    #studio .paper-foot time{font:700 clamp(14px,7.6cqi,27px)/1.1 "Barlow Condensed","Arial Narrow",system-ui,sans-serif;letter-spacing:-.06em;white-space:nowrap}
    #studio .paper-foot span{font-size:11px;white-space:nowrap}
    #studio .controls{display:flex;flex-direction:column;align-self:start;gap:22px;padding:22px 18px}
    #studio .controls fieldset{border:0;margin:0;padding:0;min-width:0}
    #studio .controls legend,#studio .field-title{display:block;padding:0;margin:0 0 7px;font-size:13px;font-weight:650}
    #studio .field{width:100%;min-width:0;padding:9px 10px;border:1px solid var(--edge);border-radius:6px;background:var(--surface);color:var(--ink-ui)}
    #studio .choices{display:flex;gap:5px}
    #studio .choices label{position:relative;flex:1;cursor:pointer}
    #studio .choices input{position:absolute;opacity:0;width:1px;height:1px}
    #studio .choice{display:flex;min-height:36px;align-items:center;justify-content:center;gap:5px;border:1px solid var(--edge);border-radius:6px;font-size:12px;white-space:nowrap}
    #studio .choices input:checked+.choice{border-color:var(--ink-ui);box-shadow:inset 0 0 0 .5px var(--ink-ui);background:var(--soft);font-weight:bold}
    #studio .swatch{display:inline-block;width:12px;height:12px;border-radius:50%;background:var(--swatch);box-shadow:0 0 0 1px #fff7}
    #studio .density-label{display:flex;justify-content:space-between;align-items:baseline}
    #studio output{color:var(--secondary-ink);font-variant-numeric:tabular-nums}
    #studio input[type="range"]{display:block;width:100%;margin:4px 0;accent-color:var(--ink-ui)}
    #studio :focus-visible,#studio .choices input:focus-visible+.choice{outline:2px solid var(--focus);outline-offset:2px}
    #studio .workspace[data-preview="true"]{grid-template-columns:1fr}
    #studio .workspace[data-preview="true"] .paper{width:min(100%,400px)}
    #studio .controls[hidden]{display:none}
    @media(max-width:540px){
      #studio .toolbar{padding:10px 12px;gap:7px}
      #studio .workspace{grid-template-columns:1fr}
      #studio .desk{padding:15px}
      #studio .paper{width:min(100%,252px);padding:14px 13px 12px}
      #studio .controls{display:grid;grid-template-columns:1fr 1fr;gap:17px 13px;padding:16px}
      #studio .title-field,#studio .colors{grid-column:1/-1}
    }
    @media(max-width:320px){#studio .appname{display:none}#studio .controls{grid-template-columns:1fr}}
    @media(pointer:coarse){#studio .choice,#studio .mode,#studio input[type="range"]{min-height:44px}#studio .field{font-size:16px}}
  </style>
  <header class="toolbar">
    <strong class="brand"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 15 10 2h5L7 15zm6 3L18 2h4L12.5 18zm-6 3h19v2H2z"/></svg>印间</strong>
    <span class="appname">海报编辑器</span>
    <button type="button" class="mode" aria-controls="poster-workspace"><span>预览海报</span><span aria-hidden="true">↗</span></button>
  </header>
  <div id="poster-workspace" class="workspace" data-preview="false">
    <div class="desk">
      <article class="paper" aria-label="海报画布" data-color="blue">
        <div class="paper-head"><span>岸线艺术空间</span><span>声音展</span></div>
        <h2>海岸回声</h2>
        <div class="art"><svg viewBox="0 0 320 220" preserveAspectRatio="xMidYMid slice" role="img" aria-label="潮线图案"><g class="lines" fill="none" stroke="currentColor" stroke-width="1.75"></g></svg></div>
        <div class="paper-foot"><time>12.12 – 12.20</time><span>一楼展厅</span></div>
      </article>
    </div>
    <form class="controls" aria-label="海报设置" onsubmit="return false">
      <label class="title-field"><span class="field-title">海报标题</span><input class="field" type="text" value="海岸回声" autocomplete="off"></label>
      <fieldset class="colors"><legend>配色</legend><div class="choices">
        <label><input type="radio" name="color" value="blue" checked><span class="choice"><i class="swatch" style="--swatch:#2347c1"></i>钴蓝</span></label>
        <label><input type="radio" name="color" value="clay"><span class="choice"><i class="swatch" style="--swatch:#bb3b25"></i>朱红</span></label>
        <label><input type="radio" name="color" value="pine"><span class="choice"><i class="swatch" style="--swatch:#226453"></i>松绿</span></label>
      </div></fieldset>
      <fieldset><legend>主图案</legend><div class="choices">
        <label><input type="radio" name="motif" value="tide" checked><span class="choice">潮线</span></label>
        <label><input type="radio" name="motif" value="disc"><span class="choice">唱片</span></label>
      </div></fieldset>
      <div><div class="density-label"><label class="field-title" for="density">线条密度</label><output for="density">21</output></div><input id="density" type="range" min="9" max="33" value="21"></div>
    </form>
  </div>
  <script>
    (() => {
      const studio = document.getElementById('studio');
      const select = selector => studio.querySelector(selector);
      const form = select('form'), paper = select('article'), paths = select('.lines');
      const density = select('#density'), mode = select('.mode'), workspace = select('.workspace');
      function redraw() {
        const count = Number(density.value), disc = form.elements.motif.value === 'disc';
        const lines = document.createDocumentFragment();
        for (let i = 0; i < count; i++) {
          const t = i / (count - 1), points = [];
          for (let j = 0; j < 128; j++) {
            const a = 2 * Math.PI * j / 128;
            const r = disc ? 28 + 117 * t : (12 + 114 * t) * (1 + .18 * Math.sin(3*a+.8*t) + .09 * Math.sin(2*a-1.2*t));
            const x = (disc ? 170 : 151 + 36*(1-t)) + (disc ? 1 : 1.35) * r * Math.cos(a);
            const y = (disc ? 105 : 125 - 20*t) + (disc ? 1 : .78) * r * Math.sin(a) - (disc ? 0 : .19*r*Math.cos(a));
            points.push((j ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1));
          }
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', points.join('') + 'Z');
          lines.append(path);
        }
        if (disc) {
          const spindle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          spindle.setAttribute('cx','170'); spindle.setAttribute('cy','105'); spindle.setAttribute('r','4');
          spindle.setAttribute('fill','currentColor'); lines.append(spindle);
        }
        paths.replaceChildren(lines);
        select('.art svg').setAttribute('aria-label', disc ? '唱片图案' : '潮线图案');
        select('output').value = density.value;
      }
      select('.field').addEventListener('input', e => { select('h2').textContent = e.target.value; });
      form.addEventListener('change', e => {
        if (e.target.name === 'color') paper.dataset.color = e.target.value;
        if (e.target.name === 'motif') redraw();
      });
      density.addEventListener('input', redraw);
      function showPreview(preview) {
        workspace.dataset.preview = String(preview);
        mode.firstElementChild.textContent = preview ? '返回编辑' : '预览海报';
        mode.lastElementChild.textContent = preview ? '↩' : '↗';
        form.hidden = preview;
      }
      mode.addEventListener('click', () => showPreview(!form.hidden));
      redraw();
    })();
  </script>
</section>`
