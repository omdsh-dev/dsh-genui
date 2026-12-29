---
name: genui
description: "Render UI inline through the dsh-ui fence. Use built-in components for comparisons, flows, steps, status and data, or a freeform visual for custom layouts, previews, drawings and interactive tools. Preserve conversation language for all user-visible text."
---

# GenUI 精简技能（高频字段速查）

这是 `skillMode: "compact"` 加载的高频参考。命中按需能力时仅读同目录（`Base directory for this skill`）对应分片，勿凭猜补字段：
- `audio`/`video`/`carousel`/`image-group`/`avatar`/`qrcode`/`x-post`/`linkedin-post` → `docs/skill-shards/media-and-social.md`
- `plot`/`scene3d`/`arrow`/`icon`/`breadcrumb` → `docs/skill-shards/diagrams-and-3d.md`
- `echart option`、`visual` 持久化/`actions`、`editor`、旧 `radio` 与全局字段全表 → `docs/skill-shards/advanced-echart-visual.md`
- 仅需完整多组件版式范例时按需读取 `SKILL.md`。

## 围栏、通道与纯文字门槛

- 正文用 ```` ```dsh-ui ````（小写 `dsh-ui`，无前缀/标点，严格合法 JSON，不嵌套围栏）；工具区用 `render_ui`；会话面板用 `"panel":true`。
- 根 `{"items":[...]}` 可带 `"title"`、`"gap"`。用户可见文字随对话语言；JSON 键/type/ID/action 用英文。禁索取密码/API Key/Token/恢复码。
- `panel:true` 原位替换；`append:true` 追加；`patch:true` 按节点 `id` 原位替换（未命中追加）并支持 `"removeIds":["..."]` 与 `computed` upsert（保留表单状态）。上限 200 节点 / 200 次；面板 `[genui-action]` 回一个 `panel:true` 围栏 + ≤10 字确认。
- **纯文字 vs GenUI**：单结论、2–3 条要点、普通解释或短清单优先纯文字；对比、趋势、试算、流程/架构优先用组件；服从用户明确要求。同数据不重复；单视觉焦点（不叠用 `hero` 与 `text(size:"display")`）；不为单子组件套 `card`。

## 布局

- `text`：`{"type":"text","size":"display|h1|h2|h3|body|muted|caption","content":"...","align":"left|center|right"?,"tone":"danger|success|warning|info|muted"?,"mono":true?}`（`display` ≤1）。
- `row`：`{"type":"row","items":[...],"wrap":true?,"spacer":true?,"gap":n?,"justify":"start|center|end|between|around|evenly"?}`。
- `col`：`{"type":"col","items":[...],"width":1-100?,"gap":n?,"spacer":true?}`（`width` 行宽%）。
- `grid`：`{"type":"grid","cols":n,"items":[...]}`（子节点可 `"span":2`）；`divider`：`{"type":"divider","label":"..."?}`（≤3）；`spacer`：`{"type":"spacer"}`。
- `card`：`{"type":"card","title":"...","eyebrow":"..."?,"tone":"info|success|warning|danger"?,"accent":"#hex"?,"flat":true?,"items":[...]}`（图内用 `flat:true`；普通段落不套卡）。
- `hero`（≤1，放最前）：`{"type":"hero","title":"...","subtitle":"...","value":"99.96%","label":"...","delta":"+0.02%"?,"spark":[...]?,"tone":"accent|success|warning|danger"?}`。

## 展示与数据

- `stat`：`{"type":"stat","label":"...","value":"...","delta":"+12%|-3%"?,"spark":[3,5,4]?,"size":"hero"?}`（`hero` ≤1）；`badge`：`{"type":"badge","label":"...","tone":"success|warn|danger|accent"?,"icon":"..."?}`。
- `progress`：`{"type":"progress","label":"...","value":0-100|{"$computed":"id"},"valueLabel":"70%"?,"variant":"ring"?,"target":70?}`；`list`：`{"type":"list","items":["..."|{"title":"...","desc":"..."}|节点]}`。
- `table`：`{"type":"table","columns":[...],"rows":[[...]],"types":["text|num|delta|bar|ring|spark|badge|index|group"]?,"total":true?,"filter":"input-id"?,"filterColumn":0-11?,"sortField":"select-id"?,"export":true?,"wrap":true?,"details":[[...]|null]?}`（`filterColumn` 为 0–11 整数列索引；≤5 行不配 `filter`）。
- `keyvalue`：`{"type":"keyvalue","pairs":[["键","值"],...]}`（推荐二元组，兼容 `[{"key":"...","value":"..."}]`）。
- `timeline`：`{"type":"timeline","items":[{"title":"...","desc":"...","time":"..."}]}`；`steps`：`{"type":"steps","current":n?,"steps":[{"title":"...","desc":"..."}]}`。
- `diff`：`{"type":"diff","diffs":[{"path":"...","oldText":"..."|null,"newText":"..."}]}`；`code`：`{"type":"code","lang":"ts","code":"..."}`；`json`：`{"type":"json","value":...}`；`callout`：`{"type":"callout","tone":"info|success|warning|error","title":"..."?,"content":"..."}`。
- `image`：`{"type":"image","src":"https://...|/api/file?path=...","alt":"...","caption":"..."?}`（禁 `file:`/`data:`/`javascript:`）；`compare`：`{"type":"compare","title":"...","before":{"src":"...","label":"..."},"after":{"src":"...","label":"..."},"mode":"side|stack|slider"?,"height":120-640?}`。
- `file-tree`：`{"type":"file-tree","items":[{"name":"src","type":"dir","children":[{"name":"a.ts","type":"file"}]}]}`；`blocks`：`{"type":"blocks","rows":[{"label":"...","cells":["A",{"text":"B","tone":"danger","sub":"..."}],"variant":"fill|outline|plain"?}],"columns":n?,"caption":"..."}`。
- `schedule`：`{"type":"schedule","title":"...","view":"week|timeline"?,"axis":{"start":"08:00","end":"18:00"},"rows":[{"group":"周一","items":[{"label":"数学","start":"09:00","end":"10:30","hint":"A101"?,"tone":"accent"?}]}]}`。
- `gantt`：`{"type":"gantt","title":"..."?,"axis":{"start":"2026-01-01","end":"2026-01-31"}?,"now":"2026-01-10"?,"rows":[{"label":"任务","start":"2026-01-01","end":"2026-01-12","progress":60?,"milestone":false?},{"group":"阶段","items":[...]}]}`（`axis` 可省）。
- `entity-card`：`{"type":"entity-card","name":"...","description":"...","metadata":[{"label":"...","value":"..."}]?,"href":"https://..."?,"actions":[{"label":"...","action":"..."}]?}`。

## 图表与自由展示

- `chart`：`{"type":"chart","kind":"bars|line|donut"?,"labels":["Q1","Q2"]?,"data":[["Q1",30]|{"label":"Q1","value":30,"color":"#hex"?}|30],"series":[{"label":"系列","data":[30,45]}]?,"palette":["#hex"]?,"horizontal":true?,"stacked":true?}`。支持 `labels` + 纯数字/`$computed` 数组、元组 `[label,value,color?]` 与对象数组；`donut` 禁配 `series`。
- `echart`：`{"type":"echart","title":"...","height":300,"preset":"bar|line|area|pie|scatter|radar|gauge|funnel|treemap|sankey|graph|heatmap|bigline|wordCloud","labels":[...]?,"data":[...],"series":[...]?,"links":[...]?}`（preset 同支持 `labels`+数字与元组简写；原生 `option` 见 `advanced-echart-visual.md`）。
- `visual`（自定义版式/图形/小工具）：以系统提示宣布的 visual 模式为准。文件模式调用 `write_visual_file({content, name?})` 写自包含 HTML 片段（≤1MB），把返回的唯一文件名填进 `{"type":"visual","title":"无障碍名","file":"<返回的 name>.html"}`；每次改写得到新版本文件、不覆盖旧文件，旧消息保留旧图。内联模式写 `html`（≤12,000 字符）。用 `var(--foreground)`、`var(--background)`、`var(--primary)`、`var(--border)` 等主题变量；内部状态只在该块挂载期间存活，需要模型处理或跨刷新保存时用 GenUI 表单。
- `svg`：`{"type":"svg","title":"..."?,"height":100-800?,"code":"<svg xmlns=... viewBox=...>...</svg>"}`；`mermaid`：`{"type":"mermaid","code":"graph TD\nA-->B"}`（≤8,000 字符）。
- `diagram`：`{"type":"diagram","kind":"architecture|flowchart|sequence|state|er|layers|...","id":"sel"?,"title":"...","nodes":[{"id":"a","label":"...","description":"..."?,"type":"focal|backend|store|external|input|optional|security"?,"x":40,"y":40,"w":128,"h":48}],"edges":[{"from":"a","to":"b","label":"..."?,"kind":"solid|dashed|accent|link"?}]}`。
- `map`：`{"type":"map","id":"stop","title":"...","locations":[{"id":"a","label":"...","coordinates":[lng,lat]}],"routes":[{"id":"r","label":"...","coordinates":[[lng,lat],[lng,lat]]}]?}`（用兄弟 `submit`，不在 `map` 写 `action`）。
- `computed`：根部 `"computed":[{"id":"annual","expr":"monthly*12","format":{"locale":"zh-CN","style":"currency","currency":"CNY"}?}]`；文字 `{{annual}}`，数值 `{"$computed":"annual"}`；显示输入原值先建别名 `{"id":"shownPeople","expr":"people"}` 再用 `{{shownPeople}}`。

## 交互（本地优先）

- 本地状态本地处理；可见 `button` 必须非空 `action`。
- `button`：`{"type":"button","label":"...","action":"refresh","tone":"primary|danger|success|ghost"?,"icon":"..."?,"full":true?,"small":true?}`。
- `input`：`{"type":"input","label":"...","placeholder":"..."?,"inputType":"text|email|color|number"?,"value":"..."?,"action":"..."?,"id":"..."?}`；`textarea`：`{"type":"textarea","label":"...","rows":n?,"value":"..."?,"action":"..."?,"id":"..."?}`；`select`：`{"type":"select","label":"...","options":["..."],"selected":0?,"action":"..."?,"id":"..."?}`；`slider`：`{"type":"slider","label":"...","min":0,"max":100,"step":1,"value":n?,"action":"..."?,"id":"..."?}`。
- `checkbox`：`{"type":"checkbox","label":"...","checked":true?,"action":"..."?,"group":"..."?}`；`switch`：`{"type":"switch","label":"...","checked":true?,"action":"..."?,"id":"..."?}`（带 `id` 参与 `computed`/`when`/提交，值为 1/0）。
- `choices`：`{"type":"choices","title":"...","prompt":"...","mode":"single|multi"?,"max":2?,"submit":"提交"?,"action":"choose"?,"group":"..."?,"items":[{"label":"...","hint":"代价","meta":"证据"?,"recommended":true?,"disabled":true?,"reason":"原因"}]}`（≤8 项；需模型接收时同时写非空 `action` 和 `submit`）。
- `submit`：`{"type":"submit","label":"提交","action":"grade","groups":["q1","field-id"]?,"resetAction":"redo"?}`（`groups` 支持 `choices`/`radio`/`checkbox` 的 `group` 及带 `id` 的 `input`/`textarea`/`editor`/`select`/`slider`/`switch`/`date-picker`/`segmented-control`/`map`/`diagram`）。
- `when` / `enableWhen`：任意节点支持 `"when":{"field":"...","op":"eq|neq|in|not-in|gt|gte|lt|lte|empty|not-empty|checked","value":...}` 及 `{"and":[...]}` / `{"or":[...]}` / `{"not":{...}}`（≤3 层、≤8 原子）；`enableWhen` 控禁用态配 `disabledReason`；表单可选 `stateId`/`numericValues`。
- `date-picker`：`{"type":"date-picker","label":"...","mode":"single|range","value":"YYYY-MM-DD","min":"..."?,"max":"..."?,"id":"..."}`；`segmented-control`：`{"type":"segmented-control","label":"...","options":["..."],"value":"...","id":"...","action":"..."?}`；`quiz`：`{"type":"quiz","question":"...","options":[{"label":"...","correct":true?,"feedback":"..."?}],"explanation":"...","id":"..."?,"action":"..."?}`。
- `tabs`：`{"type":"tabs","tabs":[{"label":"...","items":[...]}]}`（`items` 必填，可为 `[]`）；`accordion`：`{"type":"accordion","items":[{"title":"...","items":[...]}]}`；`popover`：`{"type":"popover","label":"...","content":"...","trigger":"click|hover"?,"placement":"top|top-start|top-end|bottom|bottom-start|bottom-end|left|left-start|left-end|right|right-start|right-end"?}`；`copy`：`{"type":"copy","label":"...","text":"...","expandable":true?,"previewLines":n?}`；`link`：`{"type":"link","label":"...","href":"https://..."?}`。

## 文字、上限与校验

- 行内标记：`` `code` ``、`**加粗**`、`==高亮==`、`[文字](https://...)`、JSON `"\n"`；禁块级 Markdown（表格用 `table`、代码用 `code`、对比用 `diff`），`warning=block_markdown` 按 `replacement` 改写重验。
- 上限（`limits.ts`）：整树 ≤200 节点、≤8 层；`maxString=2000`；`table` ≤50×12，`list` ≤50，`tabs` ≤12，`accordion` ≤24，`maxTreeDepth=6`；`maxMermaid=8000`；`visual`/`code`/`svg`/`editor` ≤12,000 字符。
- 校验：≥3 节点或含 `table` 调 `validate_dsh_ui`（≤2 节点且无 `table` 可跳过）；`emit_fence` 若返回 `emit=original_spec` 直接发原 JSON，否则逐字用 `native_fence_json`/`validated_json`，`emit_repaired_fence` 用 `repaired_json`，`fix_and_revalidate` 修正重验。易错：`callout.content`、`table.columns+rows`、`keyvalue.pairs`、`diff.diffs`、`image.src`、`code/mermaid/svg.code`、`copy.text`、`tabs[].items`。
