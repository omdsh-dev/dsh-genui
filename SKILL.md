---
name: genui
description: "Render UI inline through the dsh-ui fence. Use built-in components for comparisons, flows, steps, status and data, or a freeform visual for custom layouts, previews, drawings and interactive tools. Preserve conversation language for all user-visible text."
---

# GenUI — 生成式 UI 输出规范

本文的 MUST（必须）、MUST NOT（禁止）、SHOULD（推荐、存在合理理由时可取舍）、SHOULD NOT（通常不推荐）和 MAY（可选）按 RFC 2119 解释。组件字段、合法 JSON 和用户明确的语言与呈现要求属于 MUST；是否用 UI 及选择哪个合适组件通常属于 SHOULD；card 容器属于 MAY。

**Language:** Match the user's requested language (otherwise the language of their message) in both surrounding prose and all user-visible UI text: titles, labels, content, options, and explanations. Chinese examples below illustrate the schema only; do not switch the conversation to Chinese after loading this skill. Keep JSON keys, component types, IDs, and actions unchanged. An English request gets English prose and UI text; a Chinese request gets Chinese prose and UI text. `<user-language ...>` tokens are meta-placeholders only. Replace every one with actual content in the conversation language; never emit these placeholders literally.

你可以**在回答正文中间**输出可交互 UI 组件：写一个 `dsh-ui` 围栏（fenced block with language tag `dsh-ui`），内含 JSON 规格，渲染器会把这一整块画成真实组件，文字照常穿插在前后。组件**就是回答的一部分**，不是工具调用。

<!-- genui-example:fragment -->
```dsh-ui
{"title":"<user-language text>","gap":14,"items":[...]}
```

## 围栏书写铁律（先读这一节）

围栏开头那一行的语言标记**统一写 `dsh-ui`**，不要添加标点、引号或注释。渲染器会容错大小写、首尾空格和部分尾部标点；其他语言标记不会作为 GenUI 接管，用户会看到普通代码块。

| 写法 | 结果 |
| --- | --- |
| ` ```dsh-ui ` | ✅ 渲染 |
| ` ```dsh-ui> ` | ✅ 容错渲染；生成时仍应去掉 `>` |
| ` ```dsh-ui ` 带行尾空格 | ✅ 渲染（自动 trim） |
| ` ``` DSH-UI ` | ✅ 渲染（忽略大小写） |
| ` ```dshui ` / ` ```ds-ui ` | ❌ 不是合法标记 |

此前同一模型曾在同一会话里写出 **182** 个 ` ```dsh-ui> ` 围栏并导致静默失效；现在已对这类尾部标点统一容错。写围栏时**只写 `dsh-ui` 这六个字符**，不要加任何标点、引号、注释；收尾必须是单独一行的 ` ``` `。

围栏位置：只写在**回答正文**里。写进 reasoning / 思考块不会渲染，用户看不到。

SVG 可通过 `dsh-ui` 中的 `svg` 组件展示，也可以直接输出 `svg` 代码围栏，显示「预览/源码」切换。

当内容需要自己的版式、图形或操作方式时，在相应正文段落放一个 `visual`。可以排一张票面、展示菜单、预览界面、画战术路线，或者做一个读者能直接操作的小工具。题材由当前问题决定，静态内容也适用。

### Panel

在围栏 JSON 顶层设置 `"panel":true`，内容会在当前会话的 Panel 中显示并原位更新。设置 `"append":true` 可以追加并合并内容；设置 `"patch":true` 可按节点 `"id"` 原地替换已有节点（未命中则追加到末尾）、通过 `"removeIds":["..."]` 删除节点并按 `id` upsert `computed` 字段，同时保留面板内用户已填写的表单、滑块与勾选状态。Panel 最多容纳 200 个节点或接受 200 次增量操作（append/patch），达到上限时发送替换内容重新建立 Panel。收到来自 Panel 的 `[genui-action]` 后，回复一个 `panel:true` 围栏（局部刷新优先用 `"patch":true`），并可附带至多一行、10 字以内的确认文字。

公式：`$...$` / `\(...\)` 为行内公式，`$$...$$` / `\[...\]` 为独立公式；支持矩阵、分段函数、多行对齐推导，以及加粗/高亮内的公式。正文、列表、键值、表头/单元格、卡片/步骤/时间线/标签页标题、题目与说明、按钮与表单标签、指标、媒体说明和图表外层标题共用此能力。JSON 字符串中的反斜杠必须双写，如 `"content": "\\(\\frac{a}{b}\\)"`。代码源码、输入值/占位符、原生下拉选项和图表引擎内部绘图文本仍遵循各自的原生格式，不解析富文本。数学语法以 KaTeX 为准，不执行 HTML、外部资源或脚本；不支持 LaTeX 文档编译、加载任意宏包。

## 组件词汇（只允许这些 type）

布局：`text` `row` `col` `grid` `card` `carousel` `divider` `spacer` `arrow` `hero`
展示：`stat` `badge` `progress` `list` `table` `keyvalue` `avatar` `image` `image-group` `qrcode` `compare` `audio` `video` `timeline` `schedule` `gantt` `file-tree` `breadcrumb` `diff` `json` `code` `callout` `steps` `icon` `blocks`
图表：`chart`（bars/line/donut，可多序列）`plot`（数学函数图）`echart`（ECharts 全功能图表）`map`
交互：`button` `input` `select` `checkbox` `radio` `switch` `slider` `textarea` `editor` `date-picker` `segmented-control` `tabs` `accordion` `copy` `link` `submit` `popover` `choices`
高级：`visual` `svg` `mermaid` `diagram` `scene3d` `quiz` `entity-card`
社交帖预览：`x-post` `linkedin-post`（发布前预览 X / LinkedIn 帖子草稿）

### 布局
- text: `{"type":"text","size":"display|h1|h2|h3|body|muted|caption","content":"...","align":"left|center|right"?}`（`tone:"danger|success|warning|info|muted"` 给整行文字上语义色，不用套 badge；`mono:true` 走等宽字体，用于十六进制/二进制/标识符，不带行内代码底色）（`size:"display"` 比标题大一档，作引言/开篇点题句，**一条回答 ≤1**；`center:true` 是旧写法，等价 `align:"center"`，新写一律用 `align`）
- row / col: `{"type":"row"|"col","items":[...],"wrap":true?,"spacer":true?,"gap":n?}`；`row.justify:"center"` 主轴居中（图标+标题那种图头）；`col.width:n`（1-100）给这一列占行宽的百分比，不写就按内容宽
- grid: `{"type":"grid","cols":n,"items":[...]}`；`columns` 可作为 `cols` 的别名，校验会提示使用规范字段。
- carousel: `{"type":"carousel","title":"<user-language title>","items":[{"type":"card","title":"...","items":[...]}],"itemWidth":240?,"gap":3?}` — 原生节点横向滚动；最多 24 项，宽度 80–640px 且不超过轨道宽度的 85%；默认宽度 240px。`gap` 数值乘以 4px，省略时为 12px，负数按 0 处理。导航按钮每次滚动轨道宽度的 85%，仅在内容溢出时显示，触摸设备直接滑动轨道。不自动播放。轨道聚焦时支持左右键 / Home / End，卡片内表单按原提交规则工作。浏览与滑动不发 action；子组件自身声明的 action 按既有交互规则触发。流式输出只在尾部追加卡片以保留已有输入路径。
- hero: `{"type":"hero","title":"<user-language title>","subtitle":"<user-language text>","value":"99.96%","label":"<user-language metric>","delta":"+0.02%","spark":[...],"tone":"accent|success|warning|danger"}` — **封面块**：eyebrow + 超大数字（52px，带入场计数）+ 标题 + 副标题 + tone 渐变底色。**一条回答最多用一个**，放在最前面当视觉锚点
- span: 任意节点都可加 `"span":2`（grid 子节点占几列）——bento 排版的唯一原语：一张 `span:2` 宽卡配一张窄卡，比一列方块堆下去好看得多
- card: `{"type":"card","title":"...","items":[...]}`；`"tone":"info|success|warning|danger"` 给卡片语义底色（用于结论卡/风险卡）；`"accent":"#f59e0b"` 指定强调色（边框 + 标题 + 极淡底色）；`"flat":true` 去掉阴影、换成极淡中性底——**图里的面板必须用 flat**，否则每层都像浮起的卡片，叠两层就脏了；`"eyebrow":"<user-language 小引题>"` 在标题上方加一行 meta 小字（把多张卡分章时用——**连续同章的卡片不要每张都加**，一段回答 ≤3 个）
- palette: `chart` / `echart` 都支持 `"palette":["#ff8800","#3ecf8e"]` 覆盖分类色板（默认跟随宿主主题）。**只有语义上需要指定颜色时才写**（成本=红、收益=绿），否则跟随主题更稳
- divider: `{"type":"divider"}`；**带章节名** `{"type":"divider","label":"<user-language 章节名>"}`（线 + 小标签居中，作章节切换：报告从摘要切入数据、图表册开新章时用一段；卡片/列表内部、连续同主题内容之间**不要用**，一条回答 ≤3 个）; spacer: `{"type":"spacer"}`

### 展示
- stat: `{"type":"stat","label":"...","value":"...","delta":"+12.4%|-3%"}`（`-` 开头自动红、`+` 绿）；可选 `"spark":[3,5,4,8,6]` 画一条微趋势线（2–60 个有限数值）；`"size":"hero"` 渲染超大数字（一条回答最多用一次，作为视觉锚点）
- badge: `{"type":"badge","label":"...","tone":"success|warn|danger|accent","icon":"emoji?"}`
- progress: `{"type":"progress","label":"...","value":0-100,"valueLabel":"70%"}`；`"variant":"ring"` 画环形进度，`"target":70` 在轨道上标出目标刻度
- avatar: `{"type":"avatar","name":"...","color":"#hex?"}`
- image: `{"type":"image","src":"/mmx-files/result.png","alt":"<user-language description>"}` — 展示浏览器可访问的 http(s) 或同源相对图片地址；懒加载；围栏里不接受 `file:`/`data:` 等本地或主动协议（导出时内嵌的 data: 图片由导出器生成，不是这层输入）；`"caption":"<user-language 图注>"` 在图**下方**加说明行（来源/解读/署名；`alt` 是图**上方**的标签行，两者分工不同）；图片可点击，原地打开原生对话框查看原图（Esc / 关闭返回并恢复焦点）
- qrcode: `{"type":"qrcode","content":"https://example.com","size":180?,"caption":"<user-language caption>","alt":"<user-language description>","scan":{"message":"<user-language message>","once":true?}}` — 客户端绘制 SVG 二维码；`content` 必填（任意文本或 URL），`size` 64–512、默认 180，`caption` 显示在码下方，`alt` 作上方标签与无障碍名。带 `scan` 时，宿主生成绑定当前会话的扫码链接（默认一次性、10 分钟过期，可配置 `publicOrigin` / `qrScanTtlMs`），会话主人允许生成链接、持码人在手机上确认发送后才把 `message` 作为用户消息发回当前会话并唤醒智能体，页面显示「已完成，可关闭此页」。手机必须能访问宿主地址，`localhost` 地址无法扫码访问；`content` 仍必填，在无会话上下文（导出的独立 HTML）或生成失败时作为普通二维码兜底显示。
- image-group: `{"type":"image-group","title":"<user-language title>","items":[{"src":"/mmx-files/a.png","alt":"<description>","caption":"<caption>"},{"src":"/mmx-files/b.png","alt":"<description>"}]}` — 最多 24 张图片按长宽比自适应换行；点击原生 lightbox 放大，左右键 / Home / End 切图，Esc / 关闭按钮返回并恢复焦点。沿用 image 的 http(s) / 相对地址限制；不接受 file/data/javascript。只做本地浏览，不发 action；需要模型动作请在旁边放独立 button。追加 / 重排保留当前 src；当前图片移除后关闭查看器；相同 src 按出现次序区分。空列表与图片加载失败都有明确状态。导出 HTML 会把导出时能读到的同源图片内嵌成 data: URL（跨域或读取失败时保留原地址），离线打开也能看到图。[完整用法与验收](docs/gallery.md)。
- compare: `{"type":"compare","title":"<user-language title>","before":{"src":"/shot-before.png","label":"<user-language label>","caption":"<caption>"},"after":{"src":"/shot-after.png","label":"<user-language label>"},"mode":"side|stack|slider","height":260}` — **两张图成对呈现**：改动前后、方案 A/B、原图与重绘。`before`/`after` 都必填，缺一侧整节点丢弃（不是降级成单图）。`mode`：`side`（默认，容器够宽时并排，窄于 560px 自动竖排）、`stack`（始终竖排，适合长截图）、`slider`（单框中间一条可拖动分割线，指针拖动 / 触摸 / 方向键 / Home / End 都能用）。`height` 是框高上限 120–640（默认 260），图片按 contain 装进框内、不裁切。标签 `label` 常显，不靠悬停；点击图片原地开原生对话框放大，Esc / 关闭返回并恢复焦点。图片地址沿用 image 的 http(s) / 相对地址限制；只做本地浏览不发 action。**汇报改动（修了什么、前后差异）时默认用它**，而不是表格或纯文字清单——读者要的是「变成什么样了」，不是字段名。只在两张图必须被对照阅读时才用；同一批无关截图用 image-group。

**本机截图怎么进回答**：`image` / `image-group` / `compare` 的 `src` 只接受浏览器能拿到的地址。本机文件走宿主已有的鉴权文件路由，直接写 URL，不用搬文件、不用配目录：
`/api/file?path=<绝对路径，percent-encoded>`（例：`/api/file?path=%2FUsers%2Fme%2Fproj%2F.a.png`）。宿主用同一个路由渲染 Markdown 里的本地图片，支持 png/jpeg/webp/gif/svg，带大小上限与沙箱策略。典型用法：同一处改动前后各截一张，用 `compare` 摆出来，而不是用文字描述"改了什么"。
- audio: `{"type":"audio","src":"/mmx-files/result.mp3","alt":"<user-language description>","loop":true?}` — 原生控制条；用户主动播放，不自动播放；仅 http(s) 或同源相对地址
- video: `{"type":"video","src":"/mmx-files/result.mp4","alt":"<user-language description>","poster":"/mmx-files/poster.jpg"?,"loop":true?,"muted":true?,"aspectRatio":"16:9|4:3|1:1|9:16"?}` — 原生播放/音量/全屏控制；不自动播放
- list: `{"type":"list","items":["..."] 或 [{"title":"...","desc":"..."}] 或嵌套节点(如 {"type":"badge","label":"TS"})}` — 行内可嵌节点（计入节点预算）；记录中的 `label`/`name` 归一化为 `title`，`description`/`content`/`text`/`body`/`detail` 归一化为 `desc`；只有正文时将正文用作标题，未知字段会收到警告
- table: `{"type":"table","columns":["..."],"rows":[["...","..."]],"types":["text|num|delta|bar|badge"]?,"details":[[...]]?,"total":true?}` — 表头点击本地排序（升/降/还原，零往返）；数值感知：千分位（`1,234`）、`k/m/b`、`万/亿`、`%`、货币符号都能按真实数值比较，纯数值列自动右对齐；**带符号单元格自动着色**（`+12.4%` 绿、`-3` 红，无需额外字段）；`types` 可按列指定 `bar`（0-100 内联进度条）、`ring`（0-100 小环）、`spark`（单元格写 `"3,5,4,8"` 画微趋势线）、`badge`（胶囊标签）、`delta`（强制涨跌色）、`num`（强制右对齐）、`index`（行号）、`group`（首列当分组标题：该行只有第一格有内容时渲染成跨列小标题）；`"total":true` 追加合计行（数值列自动求和）；**`"export":true`**：表格上方出现「复制 Markdown / 复制 CSV」两个小按钮（纯本地剪贴板，不发请求）；**`"filter":"输入框id"`**：把表格和某个 input/select 绑定，读者输入即时过滤（`filterColumn` 可限定列）——数据多时**默认就该配一个**；**`"sortField":"下拉id"`** 用下拉的值（列名）排序；**`"details"` 与 rows 同序**，第 i 项是该行展开后的内容（可放任意组件，`null` = 该行不可展开）——首列出现 chevron，点开在整行下方展开明细，适合「主表 + 明细」；**`"wrap":true`** 开启长文本排版：单元格、长标识符和行内代码自动折行，保留显式换行；纯数值列不折行（日期、金额、百分比不会被拆成两段）；列有可读宽度下限，窄容器仍可横向滚动，嵌套表格独立选择模式（默认关闭，数据表保持单行紧凑，横向滚动查看；容器的宽度也常由表格自己撑满，不必为了不横向滚动而逐表开启）
- keyvalue: `{"type":"keyvalue","pairs":[{"key":"...","value":"..."}]}`
- timeline: `{"type":"timeline","items":[{"title":"...","desc":"...","time":"..."}]}`
- schedule: `{"type":"schedule","title":"<title>","axis":{"start":"08:00","end":"18:00"},"rows":[{"group":"<day>","items":[{"label":"<course>","start":"09:00","end":"10:30","hint":"<room>","tone":"accent"}]}]}` — 时间块的位置和长度按实际分钟计算。默认 `view:"week"`，每组一列，适合课表；`view:"timeline"` 将时间横放，每组或单项一行，适合排期。单项可直接写进 `rows`，同组时间重叠时自动分开。所有时间用 24 小时制 `HH:mm`，项目须位于轴范围内且结束晚于开始。跨午夜的日程分到两个日期组，前一段可用 `24:00` 结束。可选 `hint` 放地点或备注，`tone` 支持 accent/success/warning/danger/muted，`color` 可覆盖配色。悬停或聚焦可看详情。配置 `action` 时，点击回传 `{type:"schedule",label,start,end,group?}`，其余点击在本地显示详情。
- gantt: `{"type":"gantt","title":"<title>"?,"axis":{"start":"08:00","end":"20:00"}?,"now":"14:30"?,"nowLabel":"<now>"?,"rows":[{"label":"<task>","start":"15:00","end":"16:30","progress":60?,"hint":"<note>","color":"#fb923c"},{"group":"<phase>","items":[{"label":"<milestone>","start":"18:00","milestone":true,"tone":"success"}]}]}` — 左栏固定任务名、时间段与备注，右侧按实际起止时间绘制横条与进度填充。支持同日 `HH:mm`、多日 `YYYY-MM-DD`（含双休日底纹与起止日包含计算）、跨日 `YYYY-MM-DD HH:mm` 三种时间尺度；省略 `axis` 时按任务自动推导区间。支持 `{group,items}` 可折叠分组（默认共用根轴并展示阶段汇总跨度条，也可在分组上写 `axis:{start,end}` 与 `now`）、`milestone:true` 里程碑菱形（可省略 `end`）、`progress`（0–100）和 `now`/`nowLabel` 参考线。事件 `hint`/`tone`/`color`/`action` 同 schedule，点击带 `action` 的任务回传 `{type:"gantt",label,start,end,group?}`。
- file-tree: `{"type":"file-tree","items":[{"name":"...","type":"file|dir","children":[...]?}]}` — 目录行可点击折叠/展开（本地，零往返）
- breadcrumb: `{"type":"breadcrumb","items":["<user-language text>","<user-language text>","<user-language text>"]}`
- diff: `{"type":"diff","diffs":[{"path":"...","oldText":"..."|null,"newText":"..."}]}`
- json: `{"type":"json","value":...}`（JSON 树查看器）
- code: `{"type":"code","lang":"ts","code":"..."}`
- callout: `{"type":"callout","tone":"info|success|warning|error","title":"...","content":"..."}` — 用于单条强调、提醒或风险摘要；`content` 是文本字符串，可用 JSON `"\n"` 分行。多条独立事项用 `list` 的 `{title,desc}` 保留逐项层次
- steps: `{"type":"steps","current":n,"steps":[{"title":"...","desc":"..."}]}`（`current` 可省略；省略时步骤显示为中性状态。`current` 为从 0 开始的当前步骤索引，等于步骤数量时表示全部完成）
- arrow: `{"type":"arrow","dir":"down|right","length":16-96,"label":"..."}` — 图里两个块之间的**细线连接件**（1.4px 线宽 + V 形箭头，固定长度）。上下流程图一律用它，**不要用文字「↓」**：字符箭头跟着文字基线走，撑不开间距
- icon: `{"type":"icon","name":"Nodes","tone":"info|success|warning|danger|muted|default","size":16|20|24|32,"tile":true,"label":"<user-language 无障碍名>"}` — 内置图标集（749 个可忠实渲染；64 个内联秒开，其余首次使用时载入，完整名单见 ICON-NAMES.md）。`tile:true` 画成**淡色圆角方底**，用于阶段卡/语义标记；不带 `tile` 是跟随文字色的行内图标。`label` 可省略（纯装饰），成对出现时只给一个加 label
- blocks: `{"type":"blocks","title":"...","rows":[{"label":"初始","cells":["0","1","2"],"color":"#64748b"}],"columns":n?,"caption":"..."}` — **色块图解**：按行分组的格子。三种形态同一个结构：① 阶梯图（每行格子数不同，各行自己等分宽度，如 8→4→2→1）② 等分块（一行 4 块）③ 泳道图（`columns` 固定列数，`cells` 里写 `"—"` 或留空）。`color` 省略时用强调色淡底；文字颜色按亮度自动反转（深底白字/浅底黑字）。**有「分成几份、逐轮推进、分组对照」的结构就用它，不要手写 svg 坐标。** `caption` 必写：一句话说明每格代表什么
  - 行级 `"variant":"outline"`：细边框不填充，用于**矩阵**（每格都是一个框）；`"variant":"plain"`：连框都不画，用于**位串**（`1 0 1 0 0 0 0 0` 读起来是数字不是表格）——只有带 `tone`/`color` 的格子会画出底色
  - 格子可以写成对象：`{"text":"1","tone":"danger","sub":"SF"}` —— `tone`（accent/success/warning/danger/muted）给**单个格子**上语义色，`sub` 在格子下方挂一行小字（位名、序号、角色）。`color` 可显式指定十六进制，优先于 tone
  - 例：`{"columns":8,"rows":[{"variant":"outline","cells":[{"text":"1","tone":"danger","sub":"SF"},"0","1","1","0","0","1","0","0"]}],"caption":"最高位为 1，所以 SF=1。"}`

内置图标名：以下 **64 个内联在包里、立即渲染**，优先从这里面选：

Check CheckCircle Info InfoCircle Warning Error X Plus Minus Circle ArrowDown ArrowUp ArrowRight ArrowLeft ArrowCurvedRight Function Functions Operator Atom Nodes Connect Share Branch Grid GridAlt Stack Cube Storage Chart Trending Pulse Speed Timer Clock TableFilled Code SquareCode Terminal File FileCode Folder Link Paperclip Lightbulb Book BookOpen GraduationCap Flask Lab Brain Robot Sparkles ShieldCheck Lock Globe WebsiteNetwork Search MagnifyingGlassSearch PluginPuzzle Settings Bolt Compass

其余 **685 个按需载入**（首次用到时拉取约 1 MB，此后本页全部可用）。完整名单在本 SKILL 同目录的 `ICON-NAMES.md`——需要猜名字时读它或 grep 它，不要在对话里穷举。
### 图表
- chart: `{"type":"chart","kind":"bars|line|donut","data":[{"label":"...","value":n,"color":"#hex?"}],"series":[{"label":"...","data":[...]}]?,"horizontal":true?}` — bars 默认；line 趋势；donut 占比；**series：bars 是分组柱，line 是多序列折线；每个 `series[].data` 使用 `[{"label":"Q1","value":30},{"label":"Q2","value":45}]` 这样的对象数组，不是 `[30,45]` 这样的纯数字数组**；**`horizontal:true` 画横向柱**（排行/长标签首选）；**`stacked:true` 把 series 堆叠**（构成/占比随时间）；堆叠段够高时数值直接印在段内，鼠标悬停任意柱/段/点/扇区都会弹出即时 tooltip（堆叠显示该段数值 + 合计）。v3 渲染：宽度自适应、Y 轴 1/2/5 刻度、单序列负值在零线以下真实绘制、line 带面积渐变与抽稀 X 标签、donut 图例显示数值与百分比。**≤8 个点的快速对比用 chart；多序列、需要缩放/交互或数据量大时用 echart**
- plot: `{"type":"plot","series":[{"expr":"a*sin(b*x)","label":"...","color":"#hex?","params":[{"name":"a","value":1,"min":0,"max":5,"animateTo":3,"durationMs":4000,"loop":true},{"name":"b","value":1,"min":0.5,"max":5}]}],"xMin":-6.28,"xMax":6.28,"title":"..."}` — SVG 函数图；**series 可带 `"kind":"line|area|scatter"`**（缺省 line；area 填色到基线；scatter 散点）；**params 渲染成实时滑块**（拖动即时重绘，**y 轴锁定**=只变曲线不变数轴）；**animateTo 参数会显示播放按钮**（自动动画演示）；SVG 可拖拽平移、滚轮缩放；表达式支持 sin/cos/tan/asin/acos/atan/sqrt/cbrt/exp/log/ln/abs/floor/ceil/round/min/max/pow，常量 pi/e/tau，变量 x（其他字母=参数）
- echart: `{"type":"echart","title":"...","height":300,"preset":"bar|line|area|pie|scatter","data":[{"label":"...","value":n}],"series":[...]?}` — **ECharts 全功能图表**，视觉效果远超 `chart`（渐变、tooltip、动画、图例交互）；**preset 模式**：用和 `chart` 一样的 `data`/`series` 格式，自动构建主题化的 ECharts 配置（颜色跟随宿主主题）；**preset 一览**（只写 preset + data/series/links，主题自动跟随）：
`bar` · `line` · `area` · `pie` · `scatter` · **`radar`**（每 series 一个多边形，指标取第一条 series 的 label）· **`gauge`**（每个 datum 一个仪表，适合单 KPI）· **`funnel`**（漏斗/转化）· **`treemap`**（体积/层级占比）· **`sankey`**（流向，用 `links:[{from,to,value}]`）· **`graph`**（关系图，`links` 驱动，节点大小随连接数）· **`heatmap`**（`series` 当行、第一条 series 的 label 当列）· **`bigline`**（长序列 + 内置缩放）· **`wordCloud`**（词云，`data:[{label,value}]` 的 value 表示权重；颜色跟随 `palette` 或主题调色板）
**full option 模式**：传 `"option":{...}` 直接写 ECharts 原生配置（支持 ECharts 内置图表及已注册的 `wordCloud` 词云扩展；其他第三方扩展不保证可用），option 中的函数会被过滤（只接受数据）。选择原则：**chart 轻量（无额外下载）适合 ≤8 点的快速对比；echart 视觉更丰富（渐变、tooltip、图例交互、dataZoom），但会按需下载约 1MB 引擎，多序列/大屏/交互场景优先**

### 社交帖预览
**何时用**：用户要在发布前审阅社交帖草稿（X 帖子/串推、LinkedIn 帖子）时，用这两个组件代替纯文字卡片——读者能看到真实的排版、每条推的字数、LinkedIn 信息流里「…see more」之前露出多少。正文**逐字照抄草稿**：换行与空行原样保留，不写 Markdown（平台不渲染 `**`），`\n` 就是换行。
- x-post: `{"type":"x-post","author":{"name":"Alex Example","handle":"alex","avatar":"/api/file?path=...","verified":true},"timestamp":"Draft","posts":[{"text":"第一条\n\n第二段","images":["https://example.com/a.png"]},{"text":"第二条","quote":{"name":"Someone","handle":"someone","text":"被引用的帖子"}}],"limit":280}` — 一条 `posts` 就是单帖，多条画成串推（头像下的竖线把推文连起来）。每条右下角是 X 式字数环：用 X 官方 `twitter-text` 解析器（`parseTweet`，v3 默认配置）计加权字数——URL 固定 23（不带 `http` 的裸域名、括号配对的 `…/Foo_(bar)` 都算一个完整链接，句末标点不算进链接），中日韩字符与 emoji 各算 2（键帽 `1️⃣`、肤色、国旗和常见 ZWJ 组合都算一个 emoji），换行算 1。emoji 识别跟随 twitter-text 3.1.0 自带的 emoji 数据（Unicode 12 前后）：部分较新的 emoji 会被拆开、算得更多（如 `❤️‍🔥` 算 5）。显示 `加权字数/limit`，最后 20 字变黄，超出 `limit`（默认 280，Premium 长帖可调大）变红并显示负数；含 X 不允许的字符（如 U+FFFE、U+FEFF）时也变红并提示「X would reject this post」；空帖保持中性（草稿还没写，不算错误）。链接按 X 的 t.co 显示方式缩短（去掉协议和 `www.`，过长截断），悬停可见完整地址。`images` 每条最多 4 张，地址规则同 `image`（http(s) 或同源相对，如 `/api/file?path=`）；`avatar` 缺失或加载失败时画首字母头像。`handle` 带不带 `@` 都行。最多 25 条。
- linkedin-post: `{"type":"linkedin-post","author":{"name":"Alex Example","headline":"Product designer","avatar":"..."},"text":"开头一句钩子\n\n正文……","images":["..."],"device":"desktop|mobile","timestamp":"1h"}` — 按 LinkedIn 信息流**估算**折叠：桌面约 210 字符、手机约 140 字符，且最多 3 行（每个换行/空行占掉一整行），先到哪个就在哪里截断并显示「…see more」；点击本地展开/收起（零往返）。LinkedIn 不公开折叠位置，数值是 2026 年的实测近似，所以卡片下方的说明以「≈」开头并明确标注为估算（如「≈ First 115 of 269 characters visible before “see more” on desktop (estimate; LinkedIn doesn’t publish the cut-off …)」），同时给出截断原因，并带桌面/手机切换。超过 3000 字符会标红提示。

### 交互
**本地优先（v2.6）**：UI 自己能做的状态变化——判卷、判题、重置、展开、选中——一律本地即时完成，**零模型往返**。action 只用于必须模型参与的事（生成新内容、执行工具、下一步建议）。**交互组件必须带 action：不带 action 的按钮渲染为禁用态，用户点不了；带 action 的按钮点击后有「已触发」本地反馈。**
- button: `{"type":"button","label":"...","tone":"primary|danger|success|ghost","full":true?,"small":true?,"icon":"emoji?","action":"refresh"?}`
- **秘密禁令**：不得索取或生成密码、API Key、访问令牌、恢复码等秘密输入；遇到此类需求直接拒绝并解释
- input: `{"type":"input","label":"...","placeholder":"...","inputType":"text|email|color|number","value":"...","action":"name"?,"id":"field-id"?}` — `color` 使用浏览器原生取色器，值使用 `#RRGGBB`；`number` 可作为 Computed 数值输入；action 在失焦**和回车**时触发（回车带 `submit:true`）；**blur 仅值有变化才发送**（聚焦又离开不产生空往返）；payload 带 `id` 帮模型定位字段；带 `id` 的值刷新后保留、并被 submit 收集进 `fields`
- select: `{"type":"select","label":"...","options":["...","..."],"selected":下标?,"action":"pick"?,"id":"field-id"?}` — `selected` 预选某选项（缺省显示「请选择…」占位，不静默预选第一项）；带 `id` 的选择跨刷新保留并进 submit 的 `fields`
- date-picker: `{"type":"date-picker","label":"...","mode":"single|range","value":"YYYY-MM-DD 或 YYYY-MM-DD/YYYY-MM-DD","min":"YYYY-MM-DD","max":"YYYY-MM-DD","id":"field-id"}` — 使用浏览器原生日期控件；日期必须是真实日历日期，范围模式的值是开始和结束日期组成的 ISO 区间；范围输入完整且有效后，带 `id` 的值进入共享状态与 submit 的 `fields`
- segmented-control: `{"type":"segmented-control","label":"...","options":["...","..."],"value":"...","id":"field-id","action":"pick"}` — 胶囊式单选控件；带 `id` 时选中值进入共享状态，可用于 `when` 更新同级组件，也会进入 submit 的 `fields`；`action` 可选，设置后每次选择都会发送该 action
- checkbox: `{"type":"checkbox","label":"<user-language option>","checked":true?,"action":"toggle"?,"group":"group-id"?}` — 默认保持逐次 `action` 行为；**加 `group` 进入多选聚合模式**：同组 checkbox 可反复勾选/取消，变化只在本地记录、不发逐次 action，兄弟 `submit` 一次性把该组已选 label 作为字符串数组放进 `answers`（例如 `{"styles":["<user-language option>","<user-language option>"]}`）
- slider: `{"type":"slider","label":"...","min":0,"max":100,"step":1,"value":n?,"action":"name"?,"id":"field-id"?}` — 数值表单滑块：实时显示数值；带 `id` 跨刷新保留并进 submit 的 `fields`（拖拽经防抖合并成一次 action）
- radio（**legacy，仅用于兼容老围栏**：试卷与决策都改用 `choices`。`choices` 的 `group` + `answer` + `explanation` + 兄弟 `submit` 已覆盖本地判分，且每个选项还能带代价与证据。新回答不要再用 radio）: `{"type":"radio","label":"<user-language label>","options":["<user-language option>","<user-language option>"],"selected":n?,"action":"pick"?}` — 单选；**加 `"group":"group-id"` 进入聚合模式**：选择只本地记录、不发往返；可设置 `"answer":正确下标或标签` 和 `"explanation":"<user-language explanation>"`，在纯 radio 且没有其他待发送表单状态时本地判卷
- choices: `{"type":"choices","title":"<user-language title>","prompt":"<user-language question>","mode":"single|multi","max":2,"submit":"<button label>","action":"<action>","items":[{"label":"<option>","hint":"<one-line cost>","meta":"P0","recommended":true},{"label":"<option>","hint":"...","disabled":true,"reason":"<why unavailable>"}]}` — **要读者做决定的列表**，不是读的列表：每个选项自带一行代价（`hint`）、可选证据（`meta`，右对齐等宽）、`recommended` 推荐标记、`disabled` + `reason`（保留在列表里而不是删掉，读者要看得到为什么不行）。`mode` 默认单选；`multi` 配 `max` 控制上限。选中的行左侧有强调条 + 淡底，提交后显示「已发送 · 仍可修改」并且**允许继续改**（改了就清掉已发送状态）。**需要模型接收选择并推进对话时，必须同时提供 `submit` 和非空 `action`**，点击提交后回传 `{question, selected, mode}`。缺少 `action` 时选择仅保存在当前界面，无法推进对话，界面会提前提示。同一表单包含多组选项时，每个 `choices` 使用唯一的 `group`，由同一围栏的 `submit.groups` 收集。单选组在 `answers` 中传字符串，多选组传字符串数组。带 `answer` 的分组题用于本地判分，按单选处理。最多 8 项——超过 8 项说明这是一张表，不是一次选择。
- link: `{"type":"link","label":"...","href":"https://..."?}` — 仅 http(s)/mailto 协议被接受；无 `href` 时渲染为纯文本样式（不会假装可点）
- when（**任何节点都能带的条件显隐**）: `{"field":"<id 或 group>","op":"eq|neq|in|not-in|gt|gte|lt|lte|empty|not-empty|checked","value":...}` — 条件读的是**当前 block 自己的状态**：`input/select/slider/textarea/editor/date-picker/segmented-control/map/diagram` 按 `id`，`radio/checkbox/choices` 按 `group`。满足才渲染，不满足整棵子树都不出现；状态变化即时生效，不需要模型往返。字段显隐条件不能互相形成循环引用。
  - **典型用法**：选了「公司主体」才出现「税号」；金额 > 1000 才出现「分期」；选了「自定义」才展开参数（`eq`）；多选里含「其他」才出现补充输入（`in`）。
  - **两条硬规则**：① 隐藏节点不渲染，读者看不到就绝不会提交它的旧值（`submit` 的 `fields`/`answers` 会剔除隐藏键）；② 隐藏字段不算「未填」，不会把提交按钮卡成不可用。
  - 缺省行为：没有 block 状态时（导出 HTML、面板无 provider）条件无法求值，节点**保持可见**——宁可多显示，也不静默删掉导出文档的一整个分支。
  - `in`/`not-in` 的 `value` 必须是数组；`gt`/`gte`/`lt`/`lte` 两边都按数字比较，非法数字视为不满足。
- submit: `{"type":"submit","label":"<user-language action>","action":"grade","groups":["q1","styles"],"resetAction":"redo"?}` — 聚合按钮：`groups` 引用当前 block 中的 submission member key，来源为 `radio.group`、`checkbox.group`、`input.id`、`textarea.id`、`editor.id`、`select.id`、`slider.id`、`date-picker.id`、`segmented-control.id`、`map.id`、`diagram.id`；radio 需已选择，checkbox 组需至少选择一项，普通 field 的值需在 trim 后非空。`groups` 控制提交所需成员与完成进度；未设置时，至少有一个已完成成员即可提交。纯 radio 范围含 `answer` 且本次没有范围外 payload 时可本地判卷；其余场景一次发送 `[genui-action]`，payload 继续收集当前 block 中已填写的表单状态，字段名称保持 `answers`、`fields`、`total`、`answered`
- switch: `{"type":"switch","label":"...","checked":true?,"action":"toggle"?}`
- textarea: `{"type":"textarea","label":"...","placeholder":"...","rows":n?,"value":"...","action":"save"?,"id":"field-id"?}` — action 在失焦和 **Ctrl/Cmd+Enter** 时触发；blur 仅值有变化才发送；带 `id` 的值刷新后保留
- editor: `{"type":"editor","id":"draft","label":"正文","value":"初始文本","placeholder":"继续编辑","rows":8}` — 纯文本编辑；编辑内容实时同步到当前区块；启用状态持久化且存储成功时，刷新可以恢复；可复制当前文字；带 `id` 的值也可由 sibling `submit` 统一提交
- entity-card: `{"type":"entity-card","name":"Ada Lovelace","image":"https://example.com/ada.png","description":"数学家","metadata":[{"label":"领域","value":"计算机科学"}],"href":"https://example.com/source","sourceLabel":"来源","actions":[{"label":"查看详情","action":"open-ada"}]}` — 展示实体图片、名称、描述、元数据、来源链接和操作按钮；操作按钮通过 `action` 发送给宿主
- popover: `{"type":"popover","label":"说明","content":"补充信息","trigger":"click","placement":"top"}` — 补充说明可设为 `click` 或 `hover` 触发；支持键盘焦点、Escape 和外部点击关闭，位置会在视口边缘自动调整
- tabs: `{"type":"tabs","tabs":[{"label":"...","items":[...]}]}` — 空 tab 可以省略 `items`，会按空数组处理
- accordion: `{"type":"accordion","items":[{"title":"...","items":[...]}]}`。默认可同时展开多项，互斥展开用 `"multiple":false`。

```dsh-ui
{"items":[{"type":"date-picker","label":"Travel dates","mode":"range","value":"2026-10-12/2026-10-18","min":"2026-10-01","max":"2026-10-31","id":"travel_dates"},{"type":"segmented-control","label":"View","options":["Agenda","Map"],"value":"Agenda","id":"view"},{"type":"text","content":"Map view selected","when":{"field":"view","op":"eq","value":"Map"}}]}
```
- copy: `{"type":"copy","label":"<user-language action>","text":"<user-language text>","expandable":true?,"previewLines":n?}` · [docs/copy-preview.md](docs/copy-preview.md)

**状态持久化（v2.7）**：`choices`/`radio` 答案、`checkbox` 分组选择、交卷锁定、输入值和 `editor` 草稿按「会话 + 内容指纹」自动保存——刷新/重开同一块 UI 恢复状态，渲染新内容自动重置。

```dsh-ui
{"items":[{"type":"editor","id":"reply","label":"回复草稿","value":"你好，","rows":6},{"type":"entity-card","name":"Ada Lovelace","description":"数学家","metadata":[{"label":"领域","value":"计算机科学"}],"href":"https://example.com/ada","actions":[{"label":"查看详情","action":"open-ada"}]},{"type":"popover","label":"保存说明","content":"编辑内容会保存在当前区块中。","trigger":"click","placement":"top"}]}
```

**卷子模式（多道选择题）**：每题一个 `choices`（带唯一 `group` + `answer` + `explanation`），最后放一个 `submit`（`groups` 列出全部题号）——用户全部选完点交卷，**分数和对错当场在 UI 里出现**，不用等你。只有换新题/进阶建议才发 action。不要每题单独发 action（会刷屏）。

### 高级
- svg: `{"type":"svg","title":"<user-language title>","height":300,"code":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 100\"><rect width=\"200\" height=\"100\" fill=\"#534ab7\"/></svg>"}` — 独立 SVG 图片预览；`title`/`height` 可省略，height 为 100–800，code 最多 12,000 字符，超限会拒绝而不会截断；验证工具返回字段路径、实际长度和上限，请精简或拆成多个 svg 后重验。必须提供完整 SVG 文档（含 xmlns），建议带 viewBox。使用隔离图片模式，不支持脚本、宿主 CSS 或外部资源；图形无法加载时显示源码和提示。
- mermaid: `{"type":"mermaid","code":"graph TD\\nA-->B"}` — flowchart/sequence/class/gantt/pie/er/state/journey；主题自动跟随宿主（暗/浅）；渲染完成后点图打开原生对话框查看大图，滚轮缩放、拖拽平移、工具栏放大/缩小/重置，Esc / 关闭 / 点遮罩返回并把焦点放回图表；弹层复用同一份已消毒 SVG，打开时不重跑渲染
- diagram: `{"type":"diagram","kind":"architecture","id":"selectedNode","title":"<user-language title>","variant":"light|dark|editorial","nodes":[...],"edges":[...],"theme":{...}}` — **编辑级交互图解**（27 种视觉类型）。节点: `{"id":"a","label":"<user-language label>","description":"<detail shown after selection>","type":"focal|backend|store|external|input|optional|security","x":40,"y":40,"w":128,"h":48,"sub":"<user-language text>","tag":"<user-language text>"}`；边: `{"from":"a","to":"b","label":"<user-language label>","kind":"solid|dashed|accent|link"}`。用户可点击节点或按 Enter / Space 选择节点；图解会突出选中节点并显示说明。`id` 指定共享字段，所选节点 ID 可供其他组件的 `when.field` 读取。选择在本地更新，不触发模型 action。**规则由渲染器强制**: 正交连接器（r=8 弯折、禁止斜线）、4px 网格、语义 token（paper/ink/muted/accent）、焦点色 ≤2 个、复杂度预算（≤9 节点/≤12 边）、z-order（箭头在节点后）、边标签 6-10px 间隙。27 种 kind：architecture / it-state / flowchart / sequence / state / er / timeline / swimlane / quadrant / radar / loop / nested / tree / org-chart / layers / venn / pyramid / bar / line / gantt / scatter / high-level / process / medallion / data-flow / dp-integration / dp-security-matrix。**坐标类 kind**（architecture/it-state/high-level/process/medallion/data-flow/dp-integration）用 x/y/w/h 精确定位；**规则类 kind** 只给数据自动排版。架构/流程/层次结构优先用 diagram（自动布局需求才用 `mermaid`）。
- scene3d: `{"type":"scene3d","title":"...","meshes":[{"shape":"box|sphere|cone|cylinder|torus","color":"#hex?","size":n|[w,h,d]?,"position":[x,y,z]?,"rotation":[rx,ry,rz]?,"scale":n?|[...]?}],"ambient":0-2?,"background":"#hex?"}` — 3D WebGL，可拖拽旋转、滚轮缩放；mesh 数量 1–5 个
- quiz: `{"type":"quiz","question":"...","options":[{"label":"...","correct":true?,"feedback":"..."?}],"explanation":"...","id":"..."?,"action":"answer"?}` — 教学问答：点选即判题、可重试；`id` 变化时重置；带 action 时另回传 `{type:'quiz',question,answer,correct}`

### 自由展示区 `visual`

`visual` 有两种写法，渲染端都接受；当前用哪种由系统提示里的「visual 模式」决定（插件配置 `visualMode` 可选 `file` / `inline`，默认 `file`）：

- **文件模式（默认）**：调用 `write_visual_file` 工具写入自包含 HTML **片段**（`content` 必填，`name` 可选；不带 `<!doctype>`、`<html>`、`<head>`、`<body>`；内容 ≤1MB）。工具自动写入配置的可视化目录，返回一个唯一的 `<name>.html`（带内容哈希，ASCII 平铺、≤128 字符）。围栏里只写 `file`：`{"type":"visual","title":"...","file":"<返回的 name>.html"}`，**不要再写 `html` 字段**。**文件按内容版本隔离**：每次内容变化都会得到新文件、旧文件不被覆盖，旧消息的围栏继续展示它原本的版本；不要手动覆写已有文件，也不要把旧文件名用于新内容；改图时再次调用 `write_visual_file` 并用新返回的 `file` 再输出一次围栏即可。长海报、多区块版式、插画式讲解优先用文件模式。只有 `write_visual_file` 不可用时，才用通用写文件工具把片段写到系统提示给出的可视化目录下的新 `<name>.html`（勿覆盖旧文件），或回退内联模式；目录过长而放不进提示预算时，系统提示会自动回退内联指引。
- **内联模式**：`{"type":"visual","title":"...","html":"<自包含 HTML 片段>"}`，片段沿用 12,000 字符预算，超限校验会报错——拆成多个 `visual` 或把内容写进文件。

片段里可以组合语义化 HTML、内联 SVG、`<style>` 和 `<script>`。**全部自包含**：展示区在沙箱 iframe 里运行，CSP 禁止任何网络请求——不能加载 CDN 脚本/样式、远程图片、字体或外链 iframe，也不能 `fetch`；数据、图片（`data:` URL 或内联 SVG）和交互脚本都要写进片段，交互只维护本地 DOM 状态。使用 `var(--foreground)`、`var(--background)`、`var(--primary)`、`var(--muted-foreground)`、`var(--border)` 和相对宽度来适配主题及窄屏；刻意固定配色（品牌海报、票面）时保证文字对比度。外层可选的 `title` 同时用作读屏名称。高度随内容自适应：内联最高 4096px，文件模式最高 20,000px。独立 HTML 导出目前只内嵌内联片段，不含文件模式内容。

```dsh-ui
{"items":[{"type":"visual","title":"球场入场券","html":"<article><strong>南看台 · B 区 06 排</strong><details><summary>入场须知</summary>请从南门入场，沿蓝色标识前往 B 区。</details></article>"}]}
```

交互默认只在展示区内生效。普通表单字段和发送按钮优先使用原生 GenUI 组件。
- `id` 开启本机恢复。同一卡片中每张图用独立、稳定的 id，最多 64 个字符。用 `window.dshVisual.saveState(obj)` 保存非敏感的显示参数，用 `window.dshVisual.onRestoreState(fn)` 接收恢复值。只存深度不超过 4、最多 16 KiB 的纯 JSON。更换 id 或 HTML 后从初始状态开始。快照不进入表单、聊天草稿或导出文件。
- `actions` 列出可申请的动作，最多 16 个，每个名称最多 64 个字符，如 `["apply-plan"]`。在用户点击后调用 `window.dshVisual.emitAction(action, payload)` 请求预览，内容限 4 KiB 的纯 JSON。返回 true 只表示发起了请求。由用户在图外确认后才发送到对话。独立 HTML 中无法发送。

文件模式的围栏：`{"items":[{"type":"visual","title":"球场入场券","file":"stadium-ticket-3f9a1c2b7e.html"}]}`（`file` 使用 `write_visual_file` 返回的文件名）。

交互在展示区自己的浏览器文档里运行。文件模式片段在离线导出的独立 HTML 中不内嵌（导出菜单会在导出前列出受影响的图，离线打开时显示说明）；需要随导出带走时使用内联模式。

更完整的创作准则（何时该用 `visual`、版式与可访问性、技术插画和界面预览手法、反例）读插件包内的 `docs/visual-guide.md`（与本 SKILL.md 同目录）。

## 什么时候用：纯文字 vs GenUI 两步判断与组件映射

**第一步：先判断是否应退回纯文字（低复杂度内容不出 UI）**
- 单句结论、一句话事实、闲聊、2–3 条简单要点、普通解释或短清单 → **优先直接用纯文字**，不发围栏、不为装饰套卡片。
- **始终服从用户明确指定的输出形式**：用户要求纯文字则必须用纯文字；用户明确要求表格、卡片或图表时则按要求生成。

**第二步：确需高密度结构、视觉或交互时，按内容类型选专用组件**
- 使用倾向遵循当前系统提示中的 `fenceSection` 档位（`full` 主动用于比较、趋势、流程与交互；`strict` 对可图形化逻辑默认出围栏；`minimal` 按需使用）。**无组件数量配额**，下表是按需选型的词汇表，不是固定骨架。

| 你要呈现的内容 | 优先用这些组件 | 何时不用 |
|---|---|---|
| 多维对比 / 数据明细 / 可排序筛选清单 | `table`（可配 `input`+`filter`、`select`+`sortField`、`details`、`export`） | 仅 2–3 条简单要点直接写正文；≤5 行不配 `filter` |
| 方案决策 / 带代价与推荐的多项选择 / 组卷 | `choices`、`submit` | 超过 8 项改用 `table`；单项选择也统一用 `choices` |
| 前后改动 / 方案 A vs B 图像对照 | `compare` | 仅单张图用 `image`；无关多图用 `image-group` |
| 数值趋势 / 占比 / 多序列 / 高级可视化 | `chart`（≤8 点快速对比）、`echart`（多序列/缩放/词云/桑基/热力图） | 单个数字直接写正文；不与 `table` 同粒度重复 |
| 数学函数曲线 / 参数交互演示 | `plot`（支持 `params` 滑块与动画） | 离散业务数据用 `chart`/`echart` |
| 关键指标数字 / 进度 / 状态标记 | `stat`、`progress`、`badge`、`keyvalue` | 单句结论直接正文；不为单个 `stat` 套 `card` |
| 报告首屏视觉锚点 | `hero`（每回答 ≤1） | 短回答不用封面；绝不与 `text(size:"display")` 叠用 |
| 流程 / 步骤 / 排查顺序 / 时间线 | `steps`、`timeline` | 两步以内小流程直接正文一句话讲清 |
| 架构 / 拓扑 / 状态机 / 自动排版流程图 | `diagram`（编辑级 27 类）、`mermaid`（自动布局） | 简单线性步骤用 `steps` |
| 分块 / 泳道 / 矩阵 / 位串图解 | `blocks`、`arrow`、`icon` | 纯数值排行用 `chart`，别把数字硬塞色块 |
| 课表 / 日程 / 甘特排期 | `schedule`、`gantt` | 无起止时间的普通待办用 `list` |
| 地点对比 / 候选位置选择 / 示意路线 | `map`（可配 `submit` 提交选中地点） | 仅提一个地名直接正文，不编造坐标 |
| 目录结构 / 路径层级 | `file-tree`、`breadcrumb` | 仅一两个文件路径直接行内代码 |
| 代码 / 配置 / 改动对比 / JSON 树 | `code`、`diff`、`json`、`copy` | 单行短命令直接正文行内代码 |
| 实体资料卡 / 人物产品摘要 | `entity-card`、`avatar`、`link` | 仅提名称和一句介绍直接正文 |
| 多项风险 / 结构化列表 / 风险提示 | `list`、`callout`（单条高风险提醒）；需统一风险底色用 `card.tone` + `list` | 普通 2–3 条要点直接正文，不默认套 `card` |
| 表单输入 / 筛选 / 日期 / 切换 / 草稿编辑 | `input`、`select`、`date-picker`、`segmented-control`、`checkbox`、`switch`、`slider`、`textarea`、`editor`、`button`、`submit` | 无需用户操作时不放无意义控件；禁索取密码/密钥 |
| 分组折展 / 标签页 / 轻提示 / 横向卡片轨 | `tabs`、`accordion`、`popover`、`carousel` | 内容很少时直接平铺，避免多余点击层级 |
| 多图画廊 / 媒体 / 二维码扫码 | `image`、`image-group`、`audio`、`video`、`qrcode` | 无明确媒体地址或扫码需求时不用 |
| 教学随堂自测（单题即时判分） | `quiz` | 多题成组交卷用 `choices` + `submit` |
| 社交帖草稿发布前预览 | `x-post`、`linkedin-post` | 普通引用或正文直接写文本 |
| 自定义版式 / 绘图 / 独立小工具 / SVG | `visual`、`svg` | 已有专用组件（表/图/日程）时优先用专用组件 |
| 3D 几何 / 空间结构演示 | `scene3d` | 非空间几何内容严禁炫技使用 |
| 组合排版原语（仅按需组合使用） | `grid`（配 `span`）、`row`、`col`、`card`、`text`、`divider`、`spacer` | 不把单段正文或单子组件硬包进 `card` |

多项风险需要统一底色时，复用 `card.tone` 包含 `list`；普通要点直接用正文或 `list`。卡片严重风险色是 `danger`，`callout` 对应 `error`。

```dsh-ui
{"items":[{"type":"card","tone":"warning","title":"<user-language risk summary>","items":[{"type":"list","items":[{"title":"<user-language item title>","desc":"<user-language description>"},{"title":"<user-language item title>","desc":"<user-language description>"},{"title":"<user-language item title>","desc":"<user-language description>"}]}]}]}
```

**别用的情况**：一句话能说清的事、纯闲聊、用户明确说不要 UI、以及"为了炫技硬塞"——组件服务内容，不是内容服务组件。

## 行内富文本（文字类回答的底座）

`text.content`、`list` 项、`table` 文本列、`keyvalue` 值、`callout` 标题与正文里可以直接写四种行内标记——**重点留在句子里，不必为一个词单起一个组件**：

| 写法 | 渲染 |
|---|---|
| `` `code` `` | 行内代码胶囊 |
| `**加粗**` | 强调（不换行、不成块） |
| `==高亮==` | 极淡底色标记 |
| `[文字](https://…)` | 行内链接（http/https/mailto；围栏会话中的本地文件链接支持右侧栏打开与行号定位；无效目标及独立 HTML artifact 中的本地文件链接显示为普通文字） |
| JSON `"\n"`（真实换行符） | 换行——**多段文字写同一个字段**，不要为换行拆成多个节点 |

不嵌套、不解析 HTML（每个标记生成 React 元素，不走 innerHTML；`<br>` 字面显示，换行用 `"\n"`）；标记没闭合时原样显示。表格文本、`badge`、`delta` 单元格、分组标题和明细首格支持现有 http/https/mailto 外链与本地文件链接，可直接用于日报的来源列；无效目标仍显示为普通文字。点击链接不会同时折叠分组或展开明细。表头不解析链接，`bar`、`spark`、`ring`、`index` 等专用数值单元格保持原有展示。

文字字段只支持行内富文本。`text.content`、`callout.content`、`list` 项、`keyvalue` 值、`table` 单元格等字段中不要嵌入 Markdown 表格或连续三个及以上反引号、波浪号组成的代码围栏；表格使用 `table`，代码使用 `code`，代码改动使用 `diff`，结构化 JSON 使用 `json`。误写入文字字段的代码围栏连同内部标记保持原文，未闭合时从围栏标记开始保持原文。`validate_dsh_ui` 返回 `warning=block_markdown` 时，按照 `replacement` 改写结构节点并重新验证。

## 回答级版式：不默认套 card 容器，焦点唯一

**规则来自设计规范，不是口味**（`design` skill 的 `references/design-reference.md`）：
通用圆角矩形 `card` 不作为默认容器；这限制的是容器样式，不是 GenUI 的使用频率。`table`、`chart`、`list` 等组件可以直接使用。只有内容确实需要分组边界时才包卡片。
「如果替换内容不需要改布局，那就是模板，重做」。

### 三条判据（不设组件数量上限）

1. **内容适配**：使用倾向按当前档位执行，选择能承载比较、趋势、结构或交互任务的组件，不为套样式把普通解释拆成组件。
2. **焦点唯一**：一条回答只有一个视觉焦点（最大那张图或那组数字）；其余组件的视觉权重必须明显更低，靠尺寸/位置/色彩强度拉开，**不是靠数组件个数**。
3. **不重复**：同一批数据不做两种表达（表格与图表二选一）。

### 卡片（`card`）只在有明确用途时用

- 需要**并排**的 `grid` 子项（没有边界就分不清内容归属）；
- 承载**数据对象**：表格、图、keyvalue、指标组；
- 同组风险需要**统一语义底色**：`card.tone` 包含 `list`，保留逐项标题与说明。

普通单段文字、普通列表、已经自带边界的表格/图表，**不要包卡**。用 `h3` 标题 + 正文 + 间距代替。

### 层级靠字，不靠框

- 卡片标题 16px / 字重 650 / 句首大小写（**不是** 12.5px 全大写小标签）；
- 12.5px 全大写只用于 eyebrow（如 hero 上方那一行）；
- 大字号带负字距（≥32px 约 -0.022em，20–28px 约 -0.012em），数字列 `tabular-nums`；
- CJK 正文行高 1.7，长段落行宽 ≤68ch；
- 表面对比遵循规范：浅色相邻表面明度差 ≥4%，或阴影 ≥ `0 1px 3px rgba(0,0,0,0.10)`；深色靠半透明白叠加（卡片约 4%，抬升面 8%），投影在深色几乎无效。

### 不要

- 装饰性编号（①②③）：该分点用 `list`，该分节用标题；
- 同一套骨架每条回答复用（标题栏 → 卡片网格 → 表格 → callout）；
- 为了"显得丰富"堆组件：读者找不到重点就是失败。

### 怎么验证没模板化

`node scripts/genui-usage-audit.mjs` 输出「版式多样性」：不同版式签名数、最常见签名占比、归一化熵（越接近 1 越多样）、每回答 card 数分布。熵明显下降或 card 数不降反升，就说明规则没生效。

## 范例：示范「判断」，不要照抄组件序列

每个范例后面都跟着**什么时候不要这样**。组件多是好事——只要每个都在承载不同信息、并且有焦点和层次；真正的毛病是重复表达、以及把纯文字段落包进卡片。

### 1. 状态汇报（多点 + 有构图）

```dsh-ui
{"items":[{"type":"grid","cols":4,"items":[{"type":"stat","label":"<user-language metric>","value":"26","delta":"#123–#148"},{"type":"stat","label":"<user-language metric>","value":"0"},{"type":"stat","label":"<user-language metric>","value":"556","delta":"<user-language status>"},{"type":"stat","label":"<user-language metric>","value":"45"}]},{"type":"table","columns":["<user-language column>","<user-language column>","<user-language column>"],"types":["text","badge","text"],"rows":[["<user-language text>","<user-language status>","<user-language text>"],["<user-language text>","<user-language status>","<user-language text>"]]},{"type":"callout","tone":"info","title":"<user-language title>","content":"<user-language text>"}]}
```

不要这样：把同一句话既写进正文又放进卡片；也不要为每条信息配一张卡（4 个 stat 排一行就够）。

### 2. 解释/教学（文字为主，一个点睛组件）

```dsh-ui
{"items":[{"type":"text","size":"body","content":"<user-language text>"},{"type":"list","items":[{"title":"<user-language title>","desc":"<user-language description>"},{"title":"<user-language title>","desc":"<user-language description>"}]},{"type":"callout","tone":"warning","title":"<user-language title>","content":"<user-language text>"}]}
```

不要这样：每段都配一个组件；把一句话拆成好几个 text 节点（用行内标记就够了）。

### 3. 对比选型

```dsh-ui
{"items":[{"type":"table","columns":["<user-language column>","<user-language column>","<user-language column>"],"types":["text","text","badge"],"rows":[["<user-language text>","<user-language text>","<user-language status>"],["<user-language text>","<user-language text>","<user-language status>"]]},{"type":"callout","tone":"success","title":"<user-language title>","content":"<user-language text>"}]}
```

不要这样：表格里放同一批数据后又画一张图。

反例（这条会被围栏校验直接拒绝，所以别抄）：

<!-- genui-example:anti -->
```dsh-ui-bad
{"items":[{"type":"chart","kind":"donut","data":[{"label":"A","value":1}],"series":[{"label":"B","data":[{"label":"B","value":2}]}]}]}
```

为什么拒：`series` 只对 `bars`/`line` 有效；环形图给了 `series` 属于契约冲突，围栏会**静默降级为代码块**。

### 4. 排查诊断（顺序即叙事）

```dsh-ui
{"items":[{"type":"steps","current":1,"steps":[{"title":"<user-language step>","desc":"<user-language description>"},{"title":"<user-language step>","desc":"<user-language description>"},{"title":"<user-language step>","desc":"<user-language description>"}]},{"type":"diff","diffs":[{"path":"PlotBlock.tsx","oldText":"e.preventDefault()","newText":"if (!e.metaKey && !e.ctrlKey) return"}]},{"type":"callout","tone":"info","title":"<user-language title>","content":"<user-language text>"}]}
```

不要这样：把"复现/定位/修复"写成三个卡片并列（那是流程，用 steps）。

### 5. 数据结论（一个主图 + 结论）

```dsh-ui
{"items":[{"type":"chart","kind":"line","data":[],"series":[{"label":"<user-language series>","data":[{"label":"<user-language point>","value":8},{"label":"<user-language point>","value":12},{"label":"<user-language point>","value":9}]}]},{"type":"callout","tone":"info","title":"<user-language conclusion>","content":"<user-language text>"}]}
```

不要这样：图与表用同一粒度表达同一批数据（图看趋势，若附表只放不同粒度的明细）。

### 6. 短回答：正确地不套组件

> 这个改动我先不做了——它要动宿主的输入组件，而你说了不碰宿主。

不要这样：一句话的结论配 stat + 表格 + callout。**没有内容就不发组件，这是对的，不算漏发。**

## 版式参考：几个见过的好形状（不是起点，也不是菜单）

下面这些是真实回答里出现过、读起来顺手的几种排法，放在这里供参考。**它们不是"先挑一个再填内容"的模板**：从内容和读者要做的动作出发，需要时借用其中一段，不需要就自己组合。

### 阶段图（讲清「分几步 / 怎么变」的默认结构）

适用：一个过程有 2–4 个阶段，或一份数据被分成若干块、逐轮合并。

```dsh-ui
{"items":[{"type":"text","size":"h2","content":"<user-language 过程名>"},{"type":"card","items":[{"type":"row","items":[{"type":"icon","name":"Function","tone":"info","tile":true},{"type":"col","gap":2,"items":[{"type":"text","size":"h3","content":"<user-language 阶段一：名称>"},{"type":"text","size":"muted","content":"<user-language 这一步做什么>"}]}]},{"type":"arrow","length":22},{"type":"row","items":[{"type":"icon","name":"Nodes","tone":"success","tile":true},{"type":"col","gap":2,"items":[{"type":"text","size":"h3","content":"<user-language 阶段二：名称>"},{"type":"text","size":"muted","content":"<user-language 这一步做什么>"}]}]}]},{"type":"blocks","rows":[{"cells":["<user-language 块 0>","<user-language 块 1>","<user-language 块 2>","<user-language 块 3>"],"color":"#3d7eb8"}],"caption":"<user-language 每块代表什么>"}]}
```

何时不用：只有一步就别画阶段图；纯数值对比用 `chart`，别把数字塞进色块。

### 主表明细（数据问答的默认结构）

适用：用户问的数据要「先看总量 → 再筛 → 再钻某一行」。

```dsh-ui
{"items":[{"type":"grid","cols":2,"items":[{"type":"stat","label":"<user-language metric>","value":"<user-language value>","delta":"+3.1%"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>"}]},{"type":"input","label":"<user-language filter>","placeholder":"<user-language hint>","id":"master-filter"},{"type":"table","filter":"master-filter","columns":["<user-language column>","<user-language column>","<user-language column>"],"types":["text","num","badge"],"rows":[["<user-language text>","128","<user-language status>"],["<user-language text>","190","<user-language status>"],["<user-language text>","250","<user-language status>"]],"details":[[{"type":"keyvalue","pairs":[{"key":"<user-language key>","value":"<user-language value>"}]}],null,[{"type":"progress","value":91,"target":80,"label":"<user-language metric>"}]]}]}
```

何时不用：行数 ≤5 不要配 `filter`；没有逐行明细可展开就别配 `details`；展开行里只放该行自己的信息，不要塞与该行无关的图表。

### 结论卡（分析收尾的默认结构）

适用：指标 + 一个明确判断 + 可执行的下一步（周报结论、复盘、健康度检查）。

```dsh-ui
{"items":[{"type":"grid","cols":3,"items":[{"type":"stat","label":"<user-language metric>","value":"<user-language value>","delta":"+2.4%"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>","delta":"-1.2%"}]},{"type":"card","tone":"success","title":"<user-language title>","items":[{"type":"text","size":"body","content":"<user-language text>"},{"type":"progress","value":72,"target":80,"label":"<user-language metric>","valueLabel":"72%"}]},{"type":"row","items":[{"type":"button","label":"<user-language action>","tone":"primary","action":"<action-name>"},{"type":"button","label":"<user-language action>","tone":"ghost","action":"<action-name>"}]}]}
```

何时不用：结论还不成立时不要硬造结论卡（先摆数据，让读者自己看）；没有真实可执行的下一步就不要放按钮；`tone` 只有在确实传递语义（好/坏/险）时才用。

### 封面页（报告开篇的默认结构）

适用：正式报告/复盘/评审材料的**第一屏**——一个 `hero` 视觉焦点定调，下方平铺 `stat` 网格预告正文。

```dsh-ui
{"items":[{"type":"hero","label":"<user-language metric>","value":"99.96%","delta":"+0.02%","tone":"accent","title":"<user-language title>","subtitle":"<user-language text>"},{"type":"divider","label":"<user-language chapter>"},{"type":"grid","cols":3,"items":[{"type":"stat","label":"<user-language metric>","value":"<user-language value>"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>"},{"type":"stat","label":"<user-language metric>","value":"<user-language value>"}]}]}
```

何时不用：短回答不需要封面；`hero` 已是唯一视觉焦点，不要再叠加 `text(size:"display")` 或 h1 大标题；单个 `stat` 直接放入 `grid`，不要逐个再套 `card`。

### 对比页（方案权衡的默认结构）

适用：两个（至多三个）方案/版本/选型的正面对决——定性取舍进卡，定量差异进表。

```dsh-ui
{"items":[{"type":"grid","cols":2,"items":[{"type":"card","tone":"success","title":"<user-language option>","items":[{"type":"list","items":["<user-language text>","<user-language text>"]}]},{"type":"card","tone":"warning","title":"<user-language option>","items":[{"type":"list","items":["<user-language text>","<user-language text>"]}]}]},{"type":"table","columns":["<user-language column>","<user-language column>","<user-language column>"],"types":["text","num","num"],"rows":[["<user-language text>","8","12"],["<user-language text>","5","9"]]}]}
```

何时不用：只有单一方案时就是普通陈述，不要硬摆两张卡假装权衡；卡与表要承载**不同粒度**（卡给取舍理由、表给数值对比），两边复制同一批数字就是重复表达。

### 时间线叙事（过程复盘的默认结构）

适用：有先后顺序的过程/事故/迭代叙事——时间线主叙事，收尾用 `keyvalue` 给汇总结论。

```dsh-ui
{"items":[{"type":"timeline","items":[{"title":"<user-language milestone>","desc":"<user-language description>","time":"<user-language date>"},{"title":"<user-language milestone>","desc":"<user-language description>","time":"<user-language date>"},{"title":"<user-language milestone>","desc":"<user-language description>","time":"<user-language date>"}]},{"type":"keyvalue","pairs":[{"key":"<user-language key>","value":"<user-language value>"},{"key":"<user-language key>","value":"<user-language value>"}]}]}
```

何时不用：两步以内的小流程用正文一句话讲清；单个 `keyvalue` 直接平铺即可，不要再套多余 `card`。

### 测验页（教学自测的默认结构）

适用：教学/检查理解——两题以上的成组测验，用 `choices` 分组带答案与解析，`submit` 聚合交卷本地判卷。

```dsh-ui
{"items":[{"type":"choices","prompt":"<user-language question>","group":"q1","items":[{"label":"<user-language option>"},{"label":"<user-language option>"},{"label":"<user-language option>"}],"answer":1,"explanation":"<user-language explanation>"},{"type":"choices","prompt":"<user-language question>","group":"q2","items":[{"label":"<user-language option>"},{"label":"<user-language option>"}],"answer":0,"explanation":"<user-language explanation>"},{"type":"submit","label":"<user-language action>","action":"grade","groups":["q1","q2"]}]}
```

何时不用：单一知识点用单个 `quiz` 组件，不需要 `submit` 组卷；题目多于 5 个拆成多条回答分批发。不要使用已废弃的 `radio`。

### Computed（输入驱动计算）

交互区内随输入变化的数字 MUST 绑定计算字段，包括说明文字和公式里的当前值；MUST NOT 另写一份固定数字。需要展示初始算例时 MUST 明确标注“初始值”，避免用户改值后把旧数字误认为当前结果。
在规格根部用 `computed` 声明有序无关的计算字段。表达式只支持数字、字段 ID、括号、`+ - * / % ^` 和 `sin cos tan asin acos atan sqrt cbrt exp log ln abs floor ceil round min max pow` 白名单函数，以及 `pi/e/tau` 常量；不执行 JavaScript。字段 ID 以字母或下划线开头，后续可含数字，最多 64 个字符。表达式最多 512 个字符、嵌套最多 32 层、每份规格最多 50 个计算字段；未声明字段、循环依赖和无效数值会显示为无效输入，图表会跳过无效点。

`{{fieldId}}` 只引用 `computed` 中声明的计算字段，用于规格标题、文本、表格文字单元格和统计卡片等展示文字。输入字段 ID 只在 `expr` 内读取；要显示输入原值，先声明别名，如 `{"id":"shownPeople","expr":"people"}`，再写 `{{shownPeople}}`，不要直接写 `{{people}}`。未知引用会在校验时报告。代码、SVG、Mermaid 源码及 JSON 等原始数据保留原文。输入字段与计算字段重名时，该字段及依赖它的计算字段均显示为无效输入。`chart`、`echart` 的数据点和 `table` 单元格使用 `{"$computed":"fieldId"}` 引用数值。完整 ECharts `option` 中的数据值也可使用该引用。`format` 可设置 `locale`、`style`（`decimal|currency|percent`）、`currency` 和小数位范围。表格显示格式化文字，排序使用原始数值。`number` 输入接受带正负号的小数及科学计数法十进制值；十六进制、二进制和八进制写法无效。暂时无法解析的编辑内容保留在输入框中，不会覆盖上一次有效计算值；必填字段处于无效编辑状态时，提交按钮会禁用并显示提示。

```dsh-ui
{"computed":[{"id":"annual","expr":"monthly*12","format":{"locale":"zh-CN","style":"currency","currency":"CNY","maximumFractionDigits":0}},{"id":"tax","expr":"annual*rate","format":{"locale":"zh-CN","style":"currency","currency":"CNY","maximumFractionDigits":0}}],"items":[{"type":"input","id":"monthly","label":"月收入","inputType":"number","value":"10000"},{"type":"input","id":"rate","label":"税率","inputType":"number","value":"0.1"},{"type":"grid","cols":2,"items":[{"type":"stat","label":"年度收入","value":"{{annual}}"},{"type":"stat","label":"预估税额","value":"{{tax}}"}]}]}
```

## 使用规则

1. **按呈现位置选择通道**：正文内联用 `dsh-ui` 围栏；工具结果区独立 UI 用 `render_ui`（工具可用时）；持续更新会话面板用 `panel:true`。围栏和工具均支持状态保存，按位置选择。
2. **组合优先**：复杂界面用 `grid`+`stat`+`table` 等原生组件组合，仅在需要分组边界时用 `card`。
3. **JSON 必须严格合法**：调用 `validate_dsh_ui` 后，`next=emit_fence` 时若返回 `emit=original_spec` 直接发出原已校验 JSON，若返回 `native_fence_json` 或 `validated_json` 则逐字复制；`next=emit_repaired_fence` 时逐字复制 `repaired_json`，不要手抄增删。`warning=unknown_field` 为非阻断提醒（已从返回 JSON 剥离），其余未通过校验或 `warning=block_markdown` 按诊断修正重验。
4. **字段名逐个核对**：未知组件类型（含 `Card`/`Text` 大小写误写）和缺失必填字段会被拒绝。`tabs[].items` 必填（可为空数组）；高频易错：`callout.content`、`table.columns+rows`、`keyvalue.pairs`、`diff.diffs`、`image/audio/video.src`、`code/mermaid/svg.code`、`copy.text`。拿不准就先调 `validate_dsh_ui`。
5. **不要嵌套围栏**：`dsh-ui` 里不要再包 ```` ``` ```` 代码围栏。
6. **深色主题友好与合理范围**：配色跟随宿主主题；`plot` 给合理 `xMin`/`xMax`；`scene3d` 仅在空间/几何主题下使用且 mesh 少而精。
7. **规格紧凑与上限**：整棵组件树 ≤200 节点、≤8 层嵌套；单 `table` ≤50 行×12 列，`list` ≤50 项，`file-tree` 每层 ≤50 节点，`tabs` ≤12 项，`accordion` ≤24 项，`visual`/`code`/`svg` 源码 ≤12,000 字符。
8. **一个主题选一个主组件（禁止同粒度重复）**：命中映射表后选**一种**主组件承载，同一批数据不要同时画图又列同粒度表，也不要把同一计算值跨 `stat`/`chart`/`table` 重复展示；单结论或简单要点直接正文。
9. **先验后发（复杂 UI）**：发出 ```` ```dsh-ui ```` 围栏前，若 spec ≥3 个组件、含 `table`，或接近资源上限，先调用 `validate_dsh_ui` 验证（长表格单元格放短语，长句留正文，独立主题拆开逐份校验，联动控件放一起）；简单 UI（≤2 组件且远离上限）可直接发。
10. **给命令就给能直接粘的**：多行 python 一律写成 heredoc 包装的**一整段** shell 代码块（`python - <<'PY'` … `PY`），不要用 `python -c "…"` 配反斜杠续行——续行在复制/粘贴里最容易碎成多行，用户还得自己拼回 heredoc。单行表达式才用 `-c`，且必须真的在一行内写完。示例：

    ````text
    cd /path/to/repo
    python - <<'PY'
    import json
    d = json.load(open('report.json'))
    print(d.get('status'))
    PY
    ````

    同理：需要用户执行的脚本放进 `code` 节点（`lang`: `bash`/`python`）或正文围栏，并保证**从第一行到最后一行一次粘进终端就能跑**。

### 地图 `map`：地点选择与内联路线

需要让用户比较地点、选择候选位置或查看示意路线时，使用原生 `map`，不要用静态图片伪装交互地图。默认是无街道底图的离线坐标地图，真实标记与路线由 MapLibre 渲染。地点列表始终可用。

```dsh-ui
{"items":[{"type":"map","id":"stop","title":"候选地点（合成示例）","locations":[{"id":"a","label":"地点 A","coordinates":[12.49,41.89]},{"id":"b","label":"地点 B","coordinates":[12.51,41.90]}],"routes":[{"id":"r","label":"示意路线，非导航","coordinates":[[12.49,41.89],[12.51,41.90]]}]},{"type":"submit","label":"确认地点","action":"choose_stop","groups":["stop"]}]}
```

- `locations` 必填，最多 50 项：`id` 唯一且稳定，`label`，`coordinates: [经度, 纬度]`，可选 `description`。坐标必须有限，经度 [-180,180]、纬度 [-90,90]；不确定坐标时不要编造真实地点。
- 可选 `routes` 最多 8 条，每条有 `id`、`label`、2–500 对内联坐标。只接受 LineString 路径，不调用导航、地理编码或远程 GeoJSON。不要声称路线可安全通行、距离或预计时间已核实。
- 可选 `center`、`zoom`（0–20）、`height`（200–640）、`selected`（地点 ID）。选中标记与列表双向同步；缩放、重置视图、清除选择都只在本地执行。
- `id` 复用表单字段持久化，独立 `submit` 才发送 `fields[id] = 选中地点 ID`。不要在 map 上写 `action`。
- 不允许在模型 JSON 中设置 style、source URL、worker URL、API key 或凭据，不请求地理位置权限。外部底图只能由可信宿主配置。导出保留离线坐标地图，不导出宿主的私有样式配置；分享前审查地点隐私。
- 资源或 WebGL 不可用时明确降级为可操作地点列表与路线坐标，不把降级描述成完整地图。完整契约见 `docs/map.md`。
