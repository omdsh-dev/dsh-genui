---
name: genui
description: "Render UI inline through the dsh-ui fence. Use built-in components for comparisons, flows, steps, status and data, or a freeform visual for custom layouts, previews, drawings and interactive tools. Preserve conversation language for all user-visible text."
---

# GenUI — 生成式 UI 输出规范

本文的 MUST（必须）、MUST NOT（禁止）、SHOULD（推荐）、SHOULD NOT（通常不推荐）和 MAY（可选）按 RFC 2119 解释。组件字段、合法 JSON 和用户明确的语言与呈现要求属于 MUST；是否用 UI 及选型属于 SHOULD；`card` 容器属于 MAY。

**Language:** Match the user's requested language (otherwise the language of their message) in both surrounding prose and all user-visible UI text: titles, labels, content, options, and explanations. Chinese examples below illustrate the schema only; do not switch the conversation to Chinese after loading this skill. Keep JSON keys, component types, IDs, and actions unchanged. `<user-language ...>` tokens are meta-placeholders only. Replace every one with actual content in the conversation language; never emit these placeholders literally.

你可以输出可交互 GenUI 组件：正文内联用 `dsh-ui` 围栏（fenced block with language tag `dsh-ui`），工具结果区独立 UI 用 `render_ui`（工具可用时），持续更新的会话面板用 `"panel":true`。围栏和工具均支持交互与状态保存，按呈现位置选择。

<!-- genui-example:fragment -->
```dsh-ui
{"title":"<user-language text>","gap":14,"items":[...]}
```

## 围栏书写铁律与 Panel

- **围栏标记**：开头统一写小写 `dsh-ui`（不加 `json` 前缀、引号或标点），收尾为单独一行 ` ``` `，内含严格合法 JSON 且不嵌套代码围栏；只写在**回答正文**中（思考块不渲染）。
- **SVG / Visual**：独立 SVG 可用 `svg` 组件或直接 `svg` 代码围栏；自定义版式/图形/小工具用 `visual`。
- **Panel**：顶层 `"panel":true` 在会话面板原位替换；`"append":true` 追加合并；`"patch":true` 按节点 `"id"` 原地替换（未命中追加）、支持 `"removeIds":["..."]` 删除节点并按 `id` upsert `computed`（保留用户已填表单状态）。上限 200 节点 / 200 次操作；收到面板 `[genui-action]` 后回一个 `panel:true` 围栏（局部刷新优先 `patch:true`）+ 至多一行 10 字以内确认。
- **公式**：`$...$` / `\(...\)` 为行内公式，`$$...$$` / `\[...\]` 为独立公式（KaTeX，JSON 字符串反斜杠双写如 `"\\(\\frac{a}{b}\\)"`）；代码源码、输入值/占位符、原生下拉选项与图表内部绘图文本不解析富文本。

## 组件词汇（只允许这些 type）

布局：`text` `row` `col` `grid` `card` `carousel` `divider` `spacer` `arrow` `hero`
展示：`stat` `badge` `progress` `list` `table` `keyvalue` `avatar` `image` `image-group` `qrcode` `compare` `audio` `video` `timeline` `schedule` `gantt` `file-tree` `breadcrumb` `diff` `json` `code` `callout` `steps` `icon` `blocks`
图表：`chart` `plot` `echart` `map`
交互：`button` `input` `select` `checkbox` `radio` `switch` `slider` `textarea` `editor` `date-picker` `segmented-control` `tabs` `accordion` `copy` `link` `submit` `popover` `choices`
高级：`visual` `svg` `mermaid` `diagram` `scene3d` `quiz` `entity-card`
社交帖预览：`x-post` `linkedin-post`

全局可选字段：任意节点支持 `id`（`patch` 定位）、`span`（`grid` 跨列）、`when`（条件显隐）、`enableWhen`（条件启用/禁用）、`disabledReason`（禁用说明）；表单组件支持 `stateId`（显式状态键）与 `numericValues`（选项数值映射供 `computed` 计算）。

### 布局
- `text`：`{"type":"text","size":"display|h1|h2|h3|body|muted|caption","content":"...","align":"left|center|right"?,"tone":"danger|success|warning|info|muted"?,"mono":true?}`（`display` 每回答 ≤1；用 `align` 代替旧 `center`）。
- `row` / `col`：`{"type":"row"|"col","items":[...],"wrap":true?,"spacer":true?,"gap":n?}`；`row.justify` 支持 `"start|center|end|between|around|evenly"`；`col.width` 为 1–100 行宽百分比。
- `grid`：`{"type":"grid","cols":n,"items":[...]}`（最多 12 列；子节点可用 `"span":2` 占多列做 bento 排版）。
- `carousel`：`{"type":"carousel","title":"<user-language title>","items":[{"type":"card","title":"...","items":[...]}],"itemWidth":240?,"gap":3?}` — 横向滚动轨道，最多 24 项，宽度 80–640px（默认 240，≤轨道宽 85%），`gap`×4px（默认 12px）；不自动播放，支持键盘方向键/Home/End，浏览不发 action。
- `hero`：`{"type":"hero","title":"<user-language title>","subtitle":"<user-language text>","value":"99.96%","label":"<user-language metric>","delta":"+0.02%"?,"spark":[...]?,"tone":"accent|success|warning|danger"?}` — 封面块，每回答 ≤1，放最前作唯一视觉锚点。
- `card`：`{"type":"card","title":"...","eyebrow":"..."?,"tone":"info|success|warning|danger"?,"accent":"#hex"?,"flat":true?,"items":[...]}` — 仅在需要分组边界、并排 `grid` 子项或统一风险语义底色时用；图内面板用 `flat:true`；`eyebrow` 每回答 ≤3。
- `divider`：`{"type":"divider","label":"<user-language 章节名>"?}`（每回答 ≤3）；`spacer`：`{"type":"spacer"}`。

### 展示
- `stat`：`{"type":"stat","label":"...","value":"...","delta":"+12.4%|-3%"?,"spark":[3,5,4,8,6]?,"size":"hero"?}`（`-` 红 `+` 绿；`spark` 2–60 有限数；`size:"hero"` 每回答 ≤1）。
- `badge`：`{"type":"badge","label":"...","tone":"success|warn|danger|accent"?,"icon":"emoji?"?}`。
- `progress`：`{"type":"progress","label":"...","value":0-100或{"$computed":"id"},"valueLabel":"70%"?,"variant":"ring"?,"target":70?}`。
- `avatar`：`{"type":"avatar","name":"...","color":"#hex?"}`。
- `image`：`{"type":"image","src":"/api/file?path=...","alt":"<user-language description>","caption":"<user-language 图注>"?}` — 仅接受 `http(s)` 或同源相对地址（本机截图走 `/api/file?path=<绝对路径 percent-encoded>`，禁 `file:`/`data:`/`javascript:`）；`alt` 在图上、`caption` 在图下；点击原地 lightbox 放大。
- `qrcode`：`{"type":"qrcode","content":"https://example.com","size":180?,"caption":"..."?,"alt":"..."?,"scan":{"message":"<user-language message>","once":true?}?}` — `content` 必填，`size` 64–512（默认 180）；带 `scan` 时生成会话扫码链接（默认一次性、10 分钟过期），手机扫码确认后发回 `message`（`localhost` 不可扫码，导出 HTML 时回退普通二维码）。
- `image-group`：`{"type":"image-group","title":"<user-language title>","items":[{"src":"...","alt":"...","caption":"..."?}]}` — 最多 24 张图自适应换行 + 原生 lightbox（不发 action）；详见 `docs/gallery.md`。
- `compare`：`{"type":"compare","title":"<user-language title>","before":{"src":"...","label":"...","caption":"..."?},"after":{"src":"...","label":"..."},"mode":"side|stack|slider"?,"height":120-640?}` — 成对图像对照（改动前后/方案 A vs B），`before`/`after` 均必填，本地浏览不发 action。
- `audio`：`{"type":"audio","src":"...","alt":"...","loop":true?}`；`video`：`{"type":"video","src":"...","alt":"...","poster":"..."?,"loop":true?,"muted":true?,"aspectRatio":"16:9|4:3|1:1|9:16"?}` — 原生控制条，不自动播放，沿用 `image` 地址规则。
- `list`：`{"type":"list","items":["..."] | [{"title":"...","desc":"..."}] | 嵌套节点}` — 最多 50 项；嵌套节点计入节点预算。
- `table`：`{"type":"table","columns":["..."],"rows":[["...","..."]],"types":["text|num|delta|bar|ring|spark|badge|index|group"]?,"total":true?,"export":true?,"filter":"input-id"?,"filterColumn":0-11?,"sortField":"select-id"?,"wrap":true?,"details":[[...]|null]?}` — 本地点击表头排序，自动识别千分位/`k/m/b`/`万/亿`/`%`/货币并右对齐，带符号单元格自动涨跌着色；`filterColumn` 为 0–11 整数列索引；`details` 与 `rows` 同序可展开明细；`wrap:true` 开启长文本折行；≤5 行不配 `filter`。
- `keyvalue`：`{"type":"keyvalue","pairs":[["键","值"],...]}` — 推荐紧凑二元组写法（减少 token，零警告），同时 100% 兼容 `[{"key":"...","value":"..."}]`；最多 24 组。
- `timeline`：`{"type":"timeline","items":[{"title":"...","desc":"...","time":"..."}]}`（最多 24 项）。
- `schedule`：`{"type":"schedule","title":"<title>","view":"week|timeline"?,"axis":{"start":"08:00","end":"18:00"},"rows":[{"group":"<day>","items":[{"label":"<course>","start":"09:00","end":"10:30","hint":"<room>"?,"tone":"accent"?,"color":"#hex"?,"action":"..."?}]}]}` — 24 小时制 `HH:mm`（跨午夜拆两日，前段可用 `24:00`），同组重叠自动分列；最多 60 行、每组 60 项。
- `gantt`：`{"type":"gantt","title":"<title>"?,"axis":{"start":"08:00","end":"20:00"}?,"now":"14:30"?,"nowLabel":"<now>"?,"rows":[{"label":"<task>","start":"15:00","end":"16:30","progress":60?,"milestone":false?,"hint":"..."?,"tone":"success"?,"color":"#hex"?},{"group":"<phase>","items":[...]}]}` — 支持 `HH:mm`、`YYYY-MM-DD`、`YYYY-MM-DD HH:mm`；省略 `axis` 自动推导。
- `file-tree`：`{"type":"file-tree","items":[{"name":"...","type":"file|dir","children":[...]?}]}` — 本地折叠，最大深度 `maxTreeDepth=6`。
- `breadcrumb`：`{"type":"breadcrumb","items":["..."]}`（最多 12 项）；`diff`：`{"type":"diff","diffs":[{"path":"...","oldText":"..."|null,"newText":"..."}]}`；`json`：`{"type":"json","value":...}`（最大深度 32）；`code`：`{"type":"code","lang":"ts","code":"..."}`。
- `callout`：`{"type":"callout","tone":"info|success|warning|error","title":"..."?,"content":"..."}` — 单条强调/风险摘要，`content` 支持 `"\n"` 分行。
- `steps`：`{"type":"steps","current":n?,"steps":[{"title":"...","desc":"..."}]}`（最多 24 步，`current` 从 0 起，等于步数表示全部完成）。
- `arrow`：`{"type":"arrow","dir":"down|right","length":16-96,"label":"..."?}` — 块间细线连接件（代替文字箭头 `↓`）。
- `icon`：`{"type":"icon","name":"Nodes","tone":"info|success|warning|danger|muted|default"?,"size":16|20|24|32?,"tile":true?,"label":"..."?}` — 749 个内置图标（64 个内联秒开，其余按需载入）；完整图标名见同目录 `ICON-NAMES.md`，勿凭猜编造。
- `blocks`：`{"type":"blocks","title":"..."?,"rows":[{"label":"...","cells":["0",{"text":"1","tone":"danger","sub":"SF"}],"variant":"fill|outline|plain"?,"color":"#hex"?}],"columns":n?,"caption":"..."}` — 阶梯/等分/泳道/位串图解（≤14 行×16 格），`caption` 必写。

### 图表
- chart: `{"type":"chart","kind":"bars|line|donut"?,"labels":["Q1","Q2"]?,"data":[["Q1",30]|{"label":"Q1","value":30,"color":"#hex"?}|30],"series":[{"label":"系列","data":[30,45]}]?,"palette":["#hex"]?,"horizontal":true?,"stacked":true?}` — `bars` 默认、`line` 趋势、`donut` 占比；`series` 仅 `bars`/`line` 可用（`donut` 配 `series` 会被拒绝）。数据支持三种等价写法：① 顶层 `labels` + 纯数字/`{"$computed":"id"}` 数组（多系列推荐，长度须与 `labels` 一致）；② 单系列元组 `[label,value]` / `[label,value,color]`；③ 标准对象数组 `[{"label":"Q1","value":30}]`。每系列最多 60 点。≤8 点快速对比优先 `chart`；多序列/缩放/大屏优先 `echart`。
- `plot`：`{"type":"plot","series":[{"expr":"a*sin(b*x)","label":"...","kind":"line|area|scatter"?,"color":"#hex"?,"params":[{"name":"a","value":1,"min":0,"max":5,"animateTo":3?,"durationMs":4000?,"loop":true?}]}],"xMin":-6.28,"xMax":6.28,"title":"..."}` — SVG 数学函数图（最多 8 系列、每系列 6 参数），支持滑块、动画与缩放；白名单 `sin/cos/tan/asin/acos/atan/sqrt/cbrt/exp/log/ln/abs/floor/ceil/round/min/max/pow` 与常量 `pi/e/tau`。
- `echart`：`{"type":"echart","title":"...","height":300,"preset":"bar|line|area|pie|scatter|radar|gauge|funnel|treemap|sankey|graph|heatmap|bigline|wordCloud","labels":[...]?,"data":[...],"series":[...]?,"links":[{"from":"...","to":"...","value":n}]?,"palette":["#hex"]?}` — **preset 模式**沿用 `chart` 的 `labels`+纯数字/`$computed` 数组、元组或对象数组写法，主题自动跟随；**full option 模式**传 `"option":{...}` 写 ECharts 原生配置（过滤函数，支持 `{"$computed":"id"}`，上限：深度 ≤10、单数组 ≤500、遍历节点 ≤2,000）。

### 社交帖预览
正文逐字保留草稿换行（`\n`）与空行，不写 Markdown：
- `x-post`：`{"type":"x-post","author":{"name":"Alex","handle":"alex","avatar":"..."?,"verified":true?},"timestamp":"Draft"?,"posts":[{"text":"第一段\n\n第二段","images":["..."]?,"quote":{"name":"...","handle":"...","text":"..."}?}],"limit":280?}` — 单帖或串推（≤25 条、每条 ≤4 图、单条 ≤10,000 字符），按 `twitter-text` 加权计数（URL=23，CJK/emoji=2，换行=1）。
- `linkedin-post`：`{"type":"linkedin-post","author":{"name":"Alex","headline":"..."?,"avatar":"..."?},"text":"开头钩子\n\n正文","images":["..."]?,"device":"desktop|mobile"?,"timestamp":"1h"?}` — 估算折叠位置（桌面 ≈210 字 / 手机 ≈140 字，最多 3 行），本地展开/收起；上限 6,000 字符（超 3,000 标红）。

### 交互
**本地优先**：展开、重置、判题、选择保存一律本地完成；`action` 仅用于必须模型参与的操作。**可见 `button` 必须给非空 `action`**；**秘密禁令**：禁止索取密码、API Key、Token、恢复码。
- `button`：`{"type":"button","label":"...","tone":"primary|danger|success|ghost"?,"full":true?,"small":true?,"icon":"emoji?"?,"action":"refresh"}`。
- `input`：`{"type":"input","label":"...","placeholder":"..."?,"inputType":"text|email|color|number"?,"value":"..."?,"action":"name"?,"id":"field-id"?}` — 失焦（值变）或回车触发 `action`；`number` 可供 `computed`；带 `id` 持久保存并进 `submit.fields`。
- `select`：`{"type":"select","label":"...","options":["..."],"selected":0?,"action":"pick"?,"id":"field-id"?}`（最多 50 项）；`textarea`：`{"type":"textarea","label":"...","placeholder":"..."?,"rows":n?,"value":"..."?,"action":"save"?,"id":"field-id"?}`（失焦或 Ctrl/Cmd+Enter 触发）；`slider`：`{"type":"slider","label":"...","min":0,"max":100,"step":1,"value":n?,"action":"name"?,"id":"field-id"?}`。
- `date-picker`：`{"type":"date-picker","label":"...","mode":"single|range","value":"YYYY-MM-DD 或 YYYY-MM-DD/YYYY-MM-DD","min":"..."?,"max":"..."?,"id":"field-id"}`；`segmented-control`：`{"type":"segmented-control","label":"...","options":["..."],"value":"...","id":"field-id","action":"pick"?}`。
- `checkbox`：`{"type":"checkbox","label":"<user-language option>","checked":true?,"action":"toggle"?,"group":"group-id"?}` — 带 `group` 时本地聚合，由 `submit` 收集字符串数组。
- `switch`：`{"type":"switch","label":"...","checked":true?,"action":"toggle"?,"id":"field-id"?}` — 带 `id` 时参与 `computed`（值为 `1`/`0`）、`when` 条件与 `submit` 收集。
- `radio`（**legacy**，仅兼容老围栏；新回答统一改用 `choices`）：`{"type":"radio","label":"...","options":["..."],"selected":n?,"group":"..."?,"answer":n|"..."?,"explanation":"..."?,"action":"..."?}`。
- `choices`：`{"type":"choices","title":"...","prompt":"...","mode":"single|multi"?,"max":2?,"submit":"<button label>"?,"action":"<action>"?,"group":"group-id"?,"answer":n|"..."?,"explanation":"..."?,"items":[{"label":"...","hint":"代价","meta":"P0"?,"recommended":true?,"disabled":true?,"reason":"不可用原因"}]}` — 最多 8 项；需模型推进对话时必须同时提供 `submit` 和非空 `action`（回传 `{question,selected,mode}`）；多组测验各给唯一 `group` 配兄弟 `submit` 可本地判分。
- `when` / `enableWhen`（任意节点）：`{"field":"<id、group 或 computed id>","op":"eq|neq|in|not-in|gt|gte|lt|lte|empty|not-empty|checked","value":...}`，并支持复合逻辑 `{"and":[...]}` / `{"or":[...]}` / `{"not":{...}}`（最多 3 层嵌套、8 个原子条件）。`field` 可引用 `input`/`select`/`slider`/`textarea`/`editor`/`switch`/`date-picker`/`segmented-control`/`map`/`diagram` 的 `id`、`choices`/`radio`/`checkbox` 的 `group` 或 `computed` id。隐藏节点不提交、不算未填、不参与计算；无法求值时保持可见。`enableWhen` 仅切换禁用态，可配 `disabledReason` 说明原因。
- `submit`：`{"type":"submit","label":"<user-language action>","action":"grade","groups":["q1","styles"]?,"resetAction":"redo"?}` — `groups` 引用 `choices`/`radio`/`checkbox` 的 `group` 及带 `id` 的 `input`/`textarea`/`editor`/`select`/`slider`/`switch`/`date-picker`/`segmented-control`/`map`/`diagram`。纯单选含 `answer` 且无范围外字段时本地判卷；否则发 `[genui-action]` 携带 `{answers,fields,total,answered}`。
- `editor`：`{"type":"editor","id":"draft","label":"正文","value":"初始文本","placeholder":"继续编辑"?,"rows":8?}` — 纯文本编辑（上限 12,000 字符），支持持久化、复制与 `submit`。
- `entity-card`：`{"type":"entity-card","name":"...","image":"..."?,"description":"...","metadata":[{"label":"...","value":"..."}]?,"href":"https://..."?,"sourceLabel":"..."?,"actions":[{"label":"...","action":"..."}]?}`（metadata ≤24，actions ≤8）。
- `popover`：`{"type":"popover","label":"说明","content":"补充信息","trigger":"click|hover"?,"placement":"top|top-start|top-end|bottom|bottom-start|bottom-end|left|left-start|left-end|right|right-start|right-end"?}`。
- `tabs`：`{"type":"tabs","tabs":[{"label":"...","items":[...]}]}` — 最多 12 项，`items` **必填**（空 tab 写 `"items":[]`）。
- `accordion`：`{"type":"accordion","multiple":true?,"items":[{"title":"...","items":[...]}]}`（最多 24 项）。
- `copy`：`{"type":"copy","label":"...","text":"...","expandable":true?,"previewLines":n?}`（详见 `docs/copy-preview.md`）；`link`：`{"type":"link","label":"...","href":"https://..."?}`（仅 http(s)/mailto）。

```dsh-ui
{"items":[{"type":"date-picker","label":"Travel dates","mode":"range","value":"2026-10-12/2026-10-18","min":"2026-10-01","max":"2026-10-31","id":"travel_dates"},{"type":"segmented-control","label":"View","options":["Agenda","Map"],"value":"Agenda","id":"view"},{"type":"text","content":"Map view selected","when":{"field":"view","op":"eq","value":"Map"}}]}
```

```dsh-ui
{"items":[{"type":"editor","id":"reply","label":"回复草稿","value":"你好，","rows":6},{"type":"entity-card","name":"Ada Lovelace","description":"数学家","metadata":[{"label":"领域","value":"计算机科学"}],"href":"https://example.com/ada","actions":[{"label":"查看详情","action":"open-ada"}]},{"type":"popover","label":"保存说明","content":"编辑内容会保存在当前区块中。","trigger":"click","placement":"top"}]}
```

### 高级
- `svg`：`{"type":"svg","title":"..."?,"height":100-800?,"code":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 100\">...</svg>"}` — 完整 SVG 文档（含 `xmlns`），上限 12,000 字符，隔离图片模式不支持脚本/外链。
- `mermaid`：`{"type":"mermaid","code":"graph TD\\nA-->B"}` — 上限 `maxMermaid=8000` 字符，主题自适应，点击可放大缩放。
- `diagram`：`{"type":"diagram","kind":"architecture","id":"selectedNode"?,"title":"...","variant":"light|dark|editorial"?,"nodes":[{"id":"a","label":"...","description":"..."?,"type":"focal|backend|store|external|input|optional|security"?,"x":40,"y":40,"w":128,"h":48,"sub":"..."?,"tag":"..."?}],"edges":[{"from":"a","to":"b","label":"..."?,"kind":"solid|dashed|accent|link"?}]}` — 27 种视觉类型（≤9 节点、≤12 边、≤3 分区、≤2 焦点色）；选中节点 ID 写入共享字段 `id` 供 `when` 读取。架构/流程优先 `diagram`，需自动排版用 `mermaid`。
- `scene3d`：`{"type":"scene3d","title":"..."?,"meshes":[{"shape":"box|sphere|cone|cylinder|torus","color":"#hex"?,"size":n|[w,h,d]?,"position":[x,y,z]?,"rotation":[rx,ry,rz]?,"scale":n|[sx,sy,sz]?}],"ambient":0-2?,"background":"#hex"?}` — 3D WebGL（1–5 mesh），仅用于空间/几何主题。
- `quiz`：`{"type":"quiz","question":"...","options":[{"label":"...","correct":true?,"feedback":"..."?}],"explanation":"...","id":"..."?,"action":"answer"?}` — 单题即时判分（≤8 项）。

### 自由展示区 `visual`

`visual` 有两种写法，渲染端都接受；当前用哪种由系统提示里的「visual 模式」决定（插件配置 `visualMode` 可选 `file` / `inline`，默认 `file`）：

- **文件模式（默认）**：调用 `write_visual_file` 工具写入自包含 HTML **片段**（`content` 必填，`name` 可选；不带 `<!doctype>`、`<html>`、`<head>`、`<body>`；内容 ≤1MB）。工具自动写入配置的可视化目录，返回一个唯一的 `<name>.html`（带内容哈希，ASCII 平铺、≤128 字符）。围栏里只写 `file`：`{"type":"visual","title":"...","file":"<返回的 name>.html"}`，**不要再写 `html` 字段**。**文件按内容版本隔离**：每次内容变化都会得到新文件、旧文件不被覆盖，旧消息的围栏继续展示它原本的版本；不要手动覆写已有文件，也不要把旧文件名用于新内容；改图时再次调用 `write_visual_file` 并用新返回的 `file` 再输出一次围栏即可。长海报、多区块版式、插画式讲解优先用文件模式。只有 `write_visual_file` 不可用时，才用通用写文件工具把片段写到系统提示给出的可视化目录下的新 `<name>.html`（勿覆盖旧文件），或回退内联模式；目录过长而放不进提示预算时，系统提示会自动回退内联指引。
- **内联模式**：`{"type":"visual","title":"...","html":"<自包含 HTML 片段>"}`，片段沿用 12,000 字符预算，超限校验会报错——拆成多个 `visual` 或把内容写进文件。

片段里可以组合语义化 HTML、内联 SVG、`<style>` 和 `<script>`。**全部自包含**：展示区在沙箱 iframe 里运行，CSP 禁止任何网络请求——不能加载 CDN 脚本/样式、远程图片、字体或外链 iframe，也不能 `fetch`；数据、图片（`data:` URL 或内联 SVG）和交互脚本都要写进片段，交互只维护本地 DOM 状态。使用 `var(--foreground)`、`var(--background)`、`var(--primary)`、`var(--muted-foreground)`、`var(--border)` 和相对宽度来适配主题及窄屏；刻意固定配色（品牌海报、票面）时保证文字对比度。外层可选的 `title` 同时用作读屏名称。高度随内容自适应：内联最高 4096px，文件模式最高 20,000px。独立 HTML 导出会尝试内嵌可读取且未超限的文件。

```dsh-ui
{"items":[{"type":"visual","title":"球场入场券","html":"<article><strong>南看台 · B 区 06 排</strong><details><summary>入场须知</summary>请从南门入场，沿蓝色标识前往 B 区。</details></article>"}]}
```

- `id`（≤64 字符，同卡唯一稳定）：开启本机恢复，经 `window.dshVisual.saveState(obj)` / `onRestoreState(fn)` 保存纯 JSON（深度 ≤4、≤16 KiB，下载文件时须勾选「附带自定义图表状态」才包含可见状态，不要保存敏感信息）。
- `actions`（≤16 项，每项 ≤64 字符）：点击后调 `window.dshVisual.emitAction(action, payload)`（payload ≤4 KiB 纯 JSON），由用户在图外确认后发回对话（独立 HTML 不可发）。

文件模式的围栏：`{"items":[{"type":"visual","title":"球场入场券","file":"stadium-ticket-3f9a1c2b7e.html"}]}`（`file` 使用 `write_visual_file` 返回的文件名）。

交互在展示区独立的浏览器文档里运行。独立 HTML 导出会尝试内嵌同源文件，超限或无法读取时会提示在原对话中查看。

更完整的创作准则（何时该用 `visual`、版式与可访问性、技术插画和界面预览手法、反例）读插件包内的 `docs/visual-guide.md`（与本 SKILL.md 同目录）。

## 什么时候用：纯文字 vs GenUI 与组件映射

1. **先判纯文字**：单句结论、一句话事实、闲聊、2–3 条简单要点、普通解释或短清单 → 优先纯文字；始终服从用户明确指定的输出形式。
2. **再按内容选型**（无数量配额，按 `fenceSection` 档位执行；单回答唯一视觉焦点，同一批数据不同粒度不重复，不为单子组件套 `card`）：

| 内容类型 | 优先组件 | 何时不用 |
|---|---|---|
| 多维对比 / 明细清单 | `table`（配 `filter`/`sortField`/`details`/`export`） | 2–3 条要点正文；≤5 行不配 `filter` |
| 方案决策 / 组卷 | `choices`、`submit` | >8 项改 `table`；单题自测用 `quiz` |
| 前后对比 / 多图媒体 | `compare`、`image`、`image-group`、`audio`、`video`、`qrcode` | 单图用 `image`，无关多图用 `image-group` |
| 趋势 / 占比 / 多序列 / 函数 | `chart`（≤8 点）、`echart`（多序列/高级）、`plot`（数学函数） | 单个数字正文；不与 `table` 同粒度重复 |
| 指标 / 进度 / 键值对 / 封面 | `stat`、`progress`、`badge`、`keyvalue`、`hero`（≤1） | 绝不叠用 `hero` 与 `text(size:"display")` |
| 流程 / 架构 / 分块 / 排期 | `steps`、`timeline`、`diagram`、`mermaid`、`blocks`、`arrow`、`schedule`、`gantt` | ≤2 步小流程直接正文 |
| 地点 / 路径 / 代码 / 实体 / 社交 | `map`、`file-tree`、`breadcrumb`、`code`、`diff`、`json`、`copy`、`entity-card`、`avatar`、`link`、`x-post`、`linkedin-post` | 一两个路径或短命令直接正文行内代码 |
| 表单 / 分组 / 自由展示 / 3D | `input`、`select`、`date-picker`、`segmented-control`、`checkbox`、`switch`、`slider`、`textarea`、`editor`、`button`、`tabs`、`accordion`、`popover`、`carousel`、`visual`、`svg`、`scene3d` | 无需操作不放无意义控件；禁索取秘密 |

多项风险需统一底色时用 `card.tone` 包 `list`（卡片严重风险色 `danger`，`callout` 对应 `error`）：

```dsh-ui
{"items":[{"type":"card","tone":"warning","title":"<user-language risk summary>","items":[{"type":"list","items":[{"title":"<user-language item title>","desc":"<user-language description>"},{"title":"<user-language item title>","desc":"<user-language description>"},{"title":"<user-language item title>","desc":"<user-language description>"}]}]}]}
```

## 行内富文本（文字类回答的底座）

`text.content`、`list` 项、`table` 文本列、`keyvalue` 值、`callout` 标题与正文支持四种行内标记 + 换行，不嵌套、不解析 HTML（`<br>` 字面显示）：

| 写法 | 渲染 |
|---|---|
| `` `code` `` | 行内代码胶囊 |
| `**加粗**` | 强调（不换行） |
| `==高亮==` | 极淡底色标记 |
| `[文字](https://…)` | 行内链接（http/https/mailto 及会话内本地文件链接；无效目标显示纯文字） |
| JSON `"\n"` | 换行（多段写同一字段，勿拆多个节点） |

文字字段**禁止嵌入块级 Markdown**（Markdown 表格或 ` ``` ` / `~~~` 代码围栏）：表格用 `table`、代码用 `code`、改动对比用 `diff`、JSON 用 `json`。`validate_dsh_ui` 返回 `warning=block_markdown` 时按 `replacement` 改写并重验。

## 范例与版式参考（示范判断，勿照抄骨架）

### 1. 状态汇报
```dsh-ui
{"items":[{"type":"grid","cols":4,"items":[{"type":"stat","label":"<user-language metric>","value":"26","delta":"#123–#148"},{"type":"stat","label":"<user-language metric>","value":"0"},{"type":"stat","label":"<user-language metric>","value":"556","delta":"<user-language status>"},{"type":"stat","label":"<user-language metric>","value":"45"}]},{"type":"table","columns":["<user-language column>","<user-language column>","<user-language column>"],"types":["text","badge","text"],"rows":[["<user-language text>","<user-language status>","<user-language text>"],["<user-language text>","<user-language status>","<user-language text>"]]},{"type":"callout","tone":"info","title":"<user-language title>","content":"<user-language text>"}]}
```
不要：同句话正文与卡片各写一遍，或把 4 个 `stat` 逐个套 `card`。

### 2. 解释/教学
```dsh-ui
{"items":[{"type":"text","size":"body","content":"<user-language text>"},{"type":"list","items":[{"title":"<user-language title>","desc":"<user-language description>"},{"title":"<user-language title>","desc":"<user-language description>"}]},{"type":"callout","tone":"warning","title":"<user-language title>","content":"<user-language text>"}]}
```
不要：为换行把一句话拆成多个 `text` 节点。

### 3. 对比选型（附反例）
```dsh-ui
{"items":[{"type":"table","columns":["<user-language column>","<user-language column>","<user-language column>"],"types":["text","text","badge"],"rows":[["<user-language text>","<user-language text>","<user-language status>"],["<user-language text>","<user-language text>","<user-language status>"]]},{"type":"callout","tone":"success","title":"<user-language title>","content":"<user-language text>"}]}
```
反例（`donut` 配 `series` 会被校验拒绝）：
<!-- genui-example:anti -->
```dsh-ui-bad
{"items":[{"type":"chart","kind":"donut","data":[{"label":"A","value":1}],"series":[{"label":"B","data":[{"label":"B","value":2}]}]}]}
```

### 4. 排查诊断
```dsh-ui
{"items":[{"type":"steps","current":1,"steps":[{"title":"<user-language step>","desc":"<user-language description>"},{"title":"<user-language step>","desc":"<user-language description>"},{"title":"<user-language step>","desc":"<user-language description>"}]},{"type":"diff","diffs":[{"path":"PlotBlock.tsx","oldText":"e.preventDefault()","newText":"if (!e.metaKey && !e.ctrlKey) return"}]},{"type":"callout","tone":"info","title":"<user-language title>","content":"<user-language text>"}]}
```

### 5. 数据结论（共享 `labels` 简写）
```dsh-ui
{"items":[{"type":"chart","kind":"line","labels":["<user-language point>","<user-language point>","<user-language point>"],"series":[{"label":"<user-language series>","data":[8,12,9]}]},{"type":"callout","tone":"info","title":"<user-language conclusion>","content":"<user-language text>"}]}
```

### 6. 短回答：正确地不套组件
> 这个改动我先不做了——它要动宿主的输入组件，而你说了不碰宿主。

一句话结论直接正文即可，不套组件不算漏发。

### 7. 阶段图 / 主表明细 / 结论卡 / 封面页 / 对比页 / 时间线 / 测验页
```dsh-ui
{"items":[{"type":"text","size":"h2","content":"<user-language 过程名>"},{"type":"card","items":[{"type":"row","items":[{"type":"icon","name":"Function","tone":"info","tile":true},{"type":"col","gap":2,"items":[{"type":"text","size":"h3","content":"<user-language 阶段一>"},{"type":"text","size":"muted","content":"<user-language 说明>"}]}]},{"type":"arrow","length":22},{"type":"row","items":[{"type":"icon","name":"Nodes","tone":"success","tile":true},{"type":"col","gap":2,"items":[{"type":"text","size":"h3","content":"<user-language 阶段二>"},{"type":"text","size":"muted","content":"<user-language 说明>"}]}]}]},{"type":"blocks","rows":[{"cells":["<user-language 块 0>","<user-language 块 1>","<user-language 块 2>","<user-language 块 3>"],"color":"#3d7eb8"}],"caption":"<user-language 每块代表什么>"}]}
```

```dsh-ui
{"items":[{"type":"grid","cols":2,"items":[{"type":"stat","label":"<user-language metric>","value":"<user-language value>","delta":"+3.1%"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>"}]},{"type":"input","label":"<user-language filter>","placeholder":"<user-language hint>","id":"master-filter"},{"type":"table","filter":"master-filter","columns":["<user-language column>","<user-language column>","<user-language column>"],"types":["text","num","badge"],"rows":[["<user-language text>","128","<user-language status>"],["<user-language text>","190","<user-language status>"],["<user-language text>","250","<user-language status>"]],"details":[[{"type":"keyvalue","pairs":[["<user-language key>","<user-language value>"]]}],null,[{"type":"progress","value":91,"target":80,"label":"<user-language metric>"}]]}]}
```

```dsh-ui
{"items":[{"type":"grid","cols":3,"items":[{"type":"stat","label":"<user-language metric>","value":"<user-language value>","delta":"+2.4%"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>","delta":"-1.2%"}]},{"type":"card","tone":"success","title":"<user-language title>","items":[{"type":"text","size":"body","content":"<user-language text>"},{"type":"progress","value":72,"target":80,"label":"<user-language metric>","valueLabel":"72%"}]},{"type":"row","items":[{"type":"button","label":"<user-language action>","tone":"primary","action":"<action-name>"},{"type":"button","label":"<user-language action>","tone":"ghost","action":"<action-name>"}]}]}
```

```dsh-ui
{"items":[{"type":"hero","label":"<user-language metric>","value":"99.96%","delta":"+0.02%","tone":"accent","title":"<user-language title>","subtitle":"<user-language text>"},{"type":"divider","label":"<user-language chapter>"},{"type":"grid","cols":3,"items":[{"type":"stat","label":"<user-language metric>","value":"<user-language value>"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>"}]}]}
```

```dsh-ui
{"items":[{"type":"grid","cols":2,"items":[{"type":"card","tone":"success","title":"<user-language option>","items":[{"type":"list","items":["<user-language text>","<user-language text>"]}]},{"type":"card","tone":"warning","title":"<user-language option>","items":[{"type":"list","items":["<user-language text>","<user-language text>"]}]}]},{"type":"table","columns":["<user-language column>","<user-language column>","<user-language column>"],"types":["text","num","num"],"rows":[["<user-language text>","8","12"],["<user-language text>","5","9"]]}]}
```

```dsh-ui
{"items":[{"type":"timeline","items":[{"title":"<user-language milestone>","desc":"<user-language description>","time":"<user-language date>"},{"title":"<user-language milestone>","desc":"<user-language description>","time":"<user-language date>"},{"title":"<user-language milestone>","desc":"<user-language description>","time":"<user-language date>"}]},{"type":"keyvalue","pairs":[["<user-language key>","<user-language value>"],["<user-language key>","<user-language value>"]]}]}
```

```dsh-ui
{"items":[{"type":"choices","prompt":"<user-language question>","group":"q1","items":[{"label":"<user-language option>"},{"label":"<user-language option>"},{"label":"<user-language option>"}],"answer":1,"explanation":"<user-language explanation>"},{"type":"choices","prompt":"<user-language question>","group":"q2","items":[{"label":"<user-language option>"},{"label":"<user-language option>"}],"answer":0,"explanation":"<user-language explanation>"},{"type":"submit","label":"<user-language action>","action":"grade","groups":["q1","q2"]}]}
```

### Computed（输入驱动计算）

交互区内随输入变化的数字 MUST 绑定计算字段，包括说明文字和公式里的当前值；MUST NOT 另写一份固定数字。需要展示初始算例时 MUST 明确标注“初始值”。
根部用 `computed` 声明有序无关的计算字段（≤50 个、表达式 ≤512 字符、嵌套 ≤32 层、ID ≤64 字符），仅支持数字、字段 ID、括号、`+ - * / % ^` 与白名单数学函数（`sin/cos/tan/asin/acos/atan/sqrt/cbrt/exp/log/ln/abs/floor/ceil/round/min/max/pow`、`pi/e/tau`），不执行 JS。

`{{fieldId}}` 仅引用 `computed` 字段用于展示文字；显示输入原值须先声明别名如 `{"id":"shownPeople","expr":"people"}` 再写 `{{shownPeople}}`（勿直接写 `{{people}}`）。图表与表格数值用 `{"$computed":"fieldId"}`（`echart.option` 同样支持）。`format` 支持 `locale`、`style`（`decimal|currency|percent`）、`currency` 与小数位；表格按原始数值排序。`number` 输入接受十进制小数与科学计数法；非法编辑不覆盖上次有效值且会禁用必填提交。

```dsh-ui
{"computed":[{"id":"annual","expr":"monthly*12","format":{"locale":"zh-CN","style":"currency","currency":"CNY","maximumFractionDigits":0}},{"id":"tax","expr":"annual*rate","format":{"locale":"zh-CN","style":"currency","currency":"CNY","maximumFractionDigits":0}}],"items":[{"type":"input","id":"monthly","label":"月收入","inputType":"number","value":"10000"},{"type":"input","id":"rate","label":"税率","inputType":"number","value":"0.1"},{"type":"grid","cols":2,"items":[{"type":"stat","label":"年度收入","value":"{{annual}}"},{"type":"stat","label":"预估税额","value":"{{tax}}"}]}]}
```

## 运行时上限与校验规则

- **资源上限（`limits.ts`）**：整树 `maxNodes=200`、`maxDepth=8`；普通字符串 `maxString=2000`；`table` ≤50 行×12 列，`list`/`select`/`radio` ≤50 项，`tabs` ≤12 项，`accordion`/`steps`/`timeline`/`keyvalue`/`carousel`/`image-group` ≤24 项，`file-tree` 深度 `maxTreeDepth=6`；`mermaid` ≤`maxMermaid=8000` 字符；`visual`/`code`/`svg`/`editor` ≤`maxCode=12000` 字符；`json` 深度 ≤32。
- **校验与复制**：≥3 节点、含 `table` 或接近上限时先调 `validate_dsh_ui`（≤2 节点且不含 `table` 可跳过）；`next=emit_fence` 若返回 `emit=original_spec` 直接发原 JSON，否则逐字复制 `native_fence_json`/`validated_json`，`emit_repaired_fence` 复制 `repaired_json`，`fix_and_revalidate` 修正重验。
- **高频易错**：`tabs[].items` 必填（可为 `[]`）、`callout.content`、`table.columns+rows`、`table.filterColumn`（0–11 整数）、`keyvalue.pairs`、`diff.diffs`、`image/audio/video.src`、`code/mermaid/svg.code`、`copy.text`。

### 地图 `map`：地点选择与内联路线

需要比较地点、选择候选位置或展示示意路线时使用原生 `map`（离线坐标地图，MapLibre 渲染，资源不可用时自动降级为可操作地点列表）。

```dsh-ui
{"items":[{"type":"map","id":"stop","title":"候选地点（合成示例）","locations":[{"id":"a","label":"地点 A","coordinates":[12.49,41.89]},{"id":"b","label":"地点 B","coordinates":[12.51,41.90]}],"routes":[{"id":"r","label":"示意路线，非导航","coordinates":[[12.49,41.89],[12.51,41.90]]}]},{"type":"submit","label":"确认地点","action":"choose_stop","groups":["stop"]}]}
```

- `locations` 必填（≤50 项）：唯一 `id`、`label`、`coordinates: [经度, 纬度]`（[-180,180] / [-90,90]），可选 `description`；不确定坐标时不编造真实地点。
- `routes` 可选（≤8 条）：`id`、`label`、2–500 对内联坐标（仅 LineString，非导航）。可选 `center`、`zoom`（0–20）、`height`（200–640）、`selected`。
- `id` 复用表单持久化，由独立 `submit` 提交 `fields[id]`，不在 `map` 写 `action`；禁止模型设置 style/source URL/API key 或请求定位权限。完整契约见 `docs/map.md`。
