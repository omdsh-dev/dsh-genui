---
name: genui
description: "Render UI inline through the dsh-ui fence. Use built-in components for comparisons, flows, steps, status and data, or a freeform visual for custom layouts, previews, drawings and interactive tools. Preserve conversation language for all user-visible text."
---

# GenUI 精简技能（高频字段速查）

这是用户主动选择 `skillMode: "compact"` 时加载的精简参考：高频组件字段按下方速查使用，但不是完整规范。需要**下方未列出的组件**（`carousel`、`avatar`、`qrcode`、`image-group`、`audio`、`video`、`x-post`、`linkedin-post`、`date-picker`、`segmented-control`、`radio`（旧版）、`editor`、`entity-card`、`popover`、`map`、`diagram`、`schedule`、`gantt`、`file-tree`、`breadcrumb`、`arrow`、`icon`、`blocks`、`plot`、`scene3d`、`quiz`）或 **`computed` 动态计算、`visual` 本地交互、完整 `svg`/`mermaid`/`echart option` 约束**时，先读完整规范：加载结果中的 `Base directory for this skill` 是技能目录，用文件读取工具打开该目录下的 `SKILL.md`。不要凭猜补字段；普通表格、卡片、图表、步骤和表单可直接用本页。

## 围栏与正文

- 只在**回答正文**写 ```` ```dsh-ui ```` 围栏，语言标记只能是小写 `dsh-ui`（不加引号、标点；大小写/行尾空格虽容错，生成时不依赖）。前后可正常写文字；围栏内是**严格合法的 JSON**，不要嵌套代码围栏。正文围栏、`render_ui` 工具（仅工具可用时）和 `"panel":true` 都是 GenUI 通道；工具结果区用 `render_ui`，持续更新面板用 panel。
- `{"items":[...]}` 根对象可带 `"title"`、`"gap"`。所有可读文字（含标题、选项、图注）跟随当前对话语言；JSON 键名、type、action 保持英文。禁止在 UI 里索取密码、API Key、Token、恢复码等秘密。
- `panel:true` 在原位渲染；`append:true` 追加，200 节点/200 次上限。收到 Panel 的 `[genui-action]` 只回一个 `panel:true` 围栏，确认文字至多一行 10 字（可为 0 行）。
- 只有内容确需图形、比较、结构或操作时才用 UI。无组件数量配额：普通解释和短清单用正文，一句话能说清、闲聊或用户要求纯文字时不发围栏。同一批数据不要同时用表和图；一条回答通常只有一个视觉焦点，不默认套 `card`，仅当需要分组边界（并排 grid、风险语义组、承载数据对象）才包。

## 布局

- `text`：`{"type":"text","size":"display|h1|h2|h3|body|muted|caption","content":"...","align":"left|center|right"?,"tone":"danger|success|warning|info|muted"?,"mono":true?}`。`display` 是开篇点题大字，一条回答最多一次。
- `row` / `col`：`{"type":"row"|"col","items":[...],"wrap":true?,"spacer":true?,"gap":n?}`；row 可 `justify:"center"`；col 可 `width:1-100`（行宽百分比）。
- `grid`：`{"type":"grid","cols":n,"items":[...]}`；任意子节点可加 `"span":2` 占多列（bento 宽窄混排）。
- `card`：`{"type":"card","title":"...","eyebrow":"..."?,"tone":"info|success|warning|danger"?,"accent":"#hex"?,"flat":true?,"items":[...]}`；`tone` 给统一语义底，`flat` 去阴影，图内面板用 flat。普通段落不要套卡。
- `hero`（封面，一条回答 ≤1，放最前）：`{"type":"hero","title":"...","subtitle":"...","value":"99.96%","label":"...","delta":"+0.02%"?, "spark":[...]?, "tone":"accent|success|warning|danger"?}`。
- `divider`：`{"type":"divider","label":"章节名"?}`（≤3）；`spacer`：`{"type":"spacer"}`。

## 展示与数据

- `stat`：`{"type":"stat","label":"...","value":"...","delta":"+12.4%|-3%"?,"spark":[3,5,4,8,6]?,"size":"hero"?}`；delta 以 `-` 自动红、`+` 绿，hero 数字每回答最多用一次。
- `badge`：`{"type":"badge","label":"...","tone":"success|warn|danger|accent"?,"icon":"emoji?"}`。
- `progress`：`{"type":"progress","label":"...","value":0-100或{"$computed":"id"},"valueLabel":"70%"?,"variant":"ring"?,"target":70?}`。
- `list`：`{"type":"list","items":[...]}`；项可为字符串、`{"title":"...","desc":"..."}` 或嵌套节点。
- `table`：`{"type":"table","columns":[...],"rows":[[...]],"types":["text|num|delta|bar|ring|spark|badge|index|group"]?,"total":true?,"filter":"input-id"?,"filterColumn":"列?"?,"sortField":"select-id"?,"export":true?,"wrap":true?,"details":[[...]|null]?}`。数值自动右对齐/识别千分位、万/亿、%; `types:["bar"]` 单元格 0–100 画条；`total:true` 自动合计；`details` 与 rows 同序，点击展开该行明细节点。`filter` 绑定 `input.id` 即时过滤，`export` 加复制 Markdown/CSV；长文本/标识符用 wrap，否则单元格单行横向滚动。仅 ≤5 行不必加 filter，无逐行明细别加 details。
- `keyvalue`：`{"type":"keyvalue","pairs":[{"key":"...","value":"..."}]}`。
- `timeline`：`{"type":"timeline","items":[{"title":"...","desc":"...","time":"..."}]}`。
- `diff`：`{"type":"diff","diffs":[{"path":"...","oldText":"..."|null,"newText":"..."}]}`；`code`：`{"type":"code","lang":"ts","code":"..."}`；`json`：`{"type":"json","value":...}`。
- `callout`：`{"type":"callout","tone":"info|success|warning|error","title":"...","content":"..."}`；正文是 `content`，可含 `\n`。
- `steps`（流程/步骤/排查顺序）：`{"type":"steps","current":n?,"steps":[{"title":"...","desc":"..."}]}`；`current` 从 0 起，等于步骤数表示全部完成。
- `image`：`{"type":"image","src":"https://...或/同源相对地址","alt":"说明","caption":"图注"?}`；本机截图走 `/api/file?path=<绝对路径 percent-encoded>`；不接受 `file:`/`data:`/`javascript:`。
- `compare`（改动前后/方案 A/B 截图）：`{"type":"compare","title":"...","before":{"src":"...","label":"..."},"after":{"src":"...","label":"..."},"mode":"side|stack|slider"?,"height":120-640?}`；两侧必填，slider 可拖动分割线。

## 图表与自由展示

- `chart`：`{"type":"chart","kind":"bars|line|donut"?,"data":[{"label":"...","value":n,"color":"#hex"?}],"palette":["#hex"]?,"horizontal":true?,"stacked":true?}`。bars 默认，line 趋势，donut 占比；`series` 仅 bars/line 可用，格式为 `[{"label":"系列名","data":[{"label":"点","value":n}]}]`（对象数组，不是纯数字）；bars 配 series 为分组柱，line 为多线，可 stacked。≤8 个点/单系列优先 chart；多系列、缩放交互或大屏可用 `echart`：`{"type":"echart","title":"...","height":300,"preset":"bar|line|area|pie|scatter|radar|gauge|funnel|treemap|sankey|graph|heatmap|bigline|wordCloud","data":[...],"series":[...]?}`，预设沿用 chart 的 data/series 形状，主题自动；完整 `option` 写法见全文。donut 配 series 会被拒绝。
- `visual`（自定义版式/图形/小工具）：`{"type":"visual","title":"无障碍名","html":"自包含 HTML+CSS+内联 SVG+script"}`。源码上限 12,000 字符，高度自适应；用 `var(--foreground)`、`var(--background)`、`var(--primary)`、`var(--border)` 等主题变量；内部状态只在该块挂载期间存活，需要模型处理或跨刷新保存时用 GenUI 表单。
- `svg`：`{"type":"svg","title":"..."?,"height":100-800?,"code":"完整 <svg xmlns=... viewBox=...>...</svg>"}`；`mermaid`：`{"type":"mermaid","code":"graph TD\nA-->B"}`。源码字段都是 `code`，不要用 `src`/`content`。

## 交互（本地优先）

- UI 自己能做的展开、重置、判题、选择保存一律本地完成；只有必须模型接收/推进对话时才发 action。**可见的 `button` 必须给非空 `action`**，否则禁用；无 action 的静态文字用 link/text。
- `button`：`{"type":"button","label":"...","action":"refresh","tone":"primary|danger|success|ghost"?,"icon":"emoji?"?,"full":true?,"small":true?}`。
- `input`：`{"type":"input","label":"...","placeholder":"..."?,"inputType":"text|email|color|number"?,"value":"..."?,"action":"name"?,"id":"field-id"?}`；失焦仅值变化时触发 action，回车也触发并带 `submit:true`。
- `select`：`{"type":"select","label":"...","options":["..."],"selected":0?,"action":"pick"?,"id":"field-id"?}`；`textarea`：`{"type":"textarea","label":"...","placeholder":"..."?,"rows":n?,"value":"..."?,"action":"save"?,"id":"field-id"?}`（失焦或 Ctrl/Cmd+Enter，值变才发 action）。
- `checkbox`：`{"type":"checkbox","label":"...","checked":true?,"action":"toggle"?,"group":"group-id"?}`；带 group 时同组多次勾选先本地聚合，由兄弟 submit 一次收集已选 label 数组。`switch`：`{"type":"switch","label":"...","checked":true?,"action":"toggle"?,"id":"field-id"?}`（带 id 可参与 `computed`/`when`/提交，布尔值为 1/0）。
- `slider`：`{"type":"slider","label":"...","min":0,"max":100,"step":1,"value":n?,"action":"name"?,"id":"field-id"?}`。
- `choices`（让读者做决定；新问答优先于旧 radio）：`{"type":"choices","title":"...","prompt":"...","mode":"single|multi"?,"max":2?,"submit":"提交按钮文字"?,"action":"choose"?,"group":"group-id"?,"items":[{"label":"...","hint":"一行代价/说明","meta":"证据/价格"?,"recommended":true?,"disabled":true?,"reason":"为何不可用"}]}`，最多 8 项；disabled 的项保留并说明原因，不删。需要模型接收选择时必须同时写非空 `action` 和 `submit`；提交回传 `{question,selected,mode}`。同表单多个 choices 每组给唯一 `group`，由同一 submit.groups 收集。
- `submit`：`{"type":"submit","label":"提交","action":"grade","groups":["q1","styles"]?,"resetAction":"redo"?}`。`groups` 引用 radio/checkbox/choices 的 group、带 id 的 input/textarea/editor/select/slider/switch/date-picker/segmented-control/map/diagram；带 id 的字段值进入 `fields`，answers 收选择结果。旧 `radio` 及本地判卷细节见完整规范。
- `when`（任意节点条件显隐）：`"when":{"field":"input-id、group 或 computed id","op":"eq|neq|in|not-in|gt|gte|lt|lte|empty|not-empty|checked","value":...}`，也支持 `{"and":[...]}` / `{"or":[...]}` / `{"not":{...}}`（最多 3 层、8 个原子条件）。`in`/`not-in` 的 value 是数组；隐藏字段不提交、不算未填、不参与下游计算；无法求值时保持可见。
- 轻量补充：`tabs`：`{"type":"tabs","tabs":[{"label":"...","items":[...]}]}`；`accordion`：`{"type":"accordion","items":[{"title":"...","items":[...]}]}`；`copy`：`{"type":"copy","label":"...","text":"...","expandable":true?,"previewLines":n?}`；`link`：`{"type":"link","label":"...","href":"https://..."?}`。

## 文字、校验与交付

- 文本字段支持轻量行内标记：`` `code` ``、`**加粗**`、`==高亮==`、`[文字](https://...)`；换行用 JSON `"\n"`。不要把这些字段写成 Markdown 块；表格用 table、代码用 code、改动对比用 diff。`validate_dsh_ui` 报 `warning=block_markdown` 时按 replacement 改写结构节点并重验。
- 节点树 ≤200 节点、≤8 层；table ≤50 行×12 列，list ≤50 项，tabs ≤12 项，accordion ≤24 项；visual/code/svg 等源码 ≤12,000 字符。超限会截断/拒绝。
- 发出前，若 UI ≥3 个组件、含 `table` 或接近上述上限，且 `validate_dsh_ui` 工具可用，先以 `spec` 传围栏 JSON 校验：`next=emit_fence` 时逐字使用 `native_fence_json` 或 `validated_json`；`next=emit_repaired_fence` 逐字用 `repaired_json`，不要再手抄增删；`fix_and_revalidate` 则修正后重验。简单 UI（≤2 组件且远离上限）可直接发。字段拿不准时先校验，别用 `Card`/`Text` 大小写或发明字段。
- 高频易错：`callout.content`、`table.columns+rows`、`keyvalue.pairs`、`diff.diffs`、`image.src`、`code/mermaid/svg.code`、`copy.text`。文字字段里不要再嵌套 ```` ``` ```` 围栏。
- 多行 Python 给用户执行时，用 `python - <<'PY'` … `PY` 的单个 heredoc 代码块（整段一次粘贴可运行），不要用带反斜杠续行的 `python -c "…"`；单行表达式才用 `-c`。
