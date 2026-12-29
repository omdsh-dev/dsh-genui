# GenUI 分片参考：高级 ECharts / Visual、编辑器与全局字段

覆盖组件与高级能力：`echart` 原生 `option` · `visual` 持久化与受控动作 · `editor` · 旧版 `radio` · 全局运行时字段与精确上限。

## `echart` 原生 `option` 模式
- 当预设（`bar|line|area|pie|scatter|radar|gauge|funnel|treemap|sankey|graph|heatmap|bigline|wordCloud`）不足以表达双轴、极坐标或复杂 `dataZoom` 时，传 `"option":{...}` 直接写 ECharts 原生配置（支持 ECharts 内置系列与已注册的 `wordCloud` 扩展；option 内的函数会被过滤，仅接受纯数据）。
- `option` 内数值同样支持 `{"$computed":"fieldId"}` 引用。
- 运行时限制：`option` 深度 ≤10（`maxEChartOptionDepth=10`）、单数组长度 ≤500（`maxEChartArrayLen=500`）、总遍历节点 ≤2,000（`maxEChartOptionNodes=2000`）。

## `visual` 持久化与受控桥接
- 文件模式用 `write_visual_file` 写入 ≤1 MiB 自包含 HTML 片段，用返回值填写 `file`，改图写新文件。已有工作区 HTML 可用同源 `src`（`/api/file?path=...`）。`html`、`file`、`src` 三选一。导出独立 HTML 会尝试内嵌同源文件，详情见 `docs/visual-guide.md`。
- 基础：`{"type":"visual","title":"无障碍名","html":"自包含 HTML+CSS+内联 SVG+script","id":"..."?,"actions":["..."]?}`；源码上限 12,000 字符，用 `var(--foreground)` / `var(--background)` / `var(--primary)` / `var(--muted-foreground)` / `var(--border)` 适配暗浅主题。
- `id`（≤64 字符，同卡唯一稳定）：开启本机恢复。通过 `window.dshVisual.saveState(obj)` 保存非敏感显示参数、`window.dshVisual.onRestoreState(fn)` 接收恢复值（纯 JSON，深度 ≤4，≤16 KiB；下载文件时须勾选「附带自定义图表状态」才包含可见状态。改 `id` 会重置。无显式 `stateId` 时更换内容或文件版本也会重置）。
- `actions`（最多 16 项，每项 ≤64 字符）：点击后调用 `window.dshVisual.emitAction(action, payload)` 请求动作（payload ≤4 KiB 纯 JSON），需用户在图外确认后发回对话（独立 HTML 不可发）。

## 编辑器与旧版单选
- `editor`：`{"type":"editor","id":"draft","label":"正文","value":"初始文本","placeholder":"继续编辑"?,"rows":8?}` — 多行纯文本编辑（上限 `maxEditorChars=12000`），实时同步当前区块并可复制，带 `id` 时支持持久化与 `submit` 统一提交。
- `radio`（**legacy 兼容**）：新回答一律改用 `choices`（带 `group`/`answer`/`explanation` 已完整覆盖单选与本地判卷）；仅兼容老围栏 `{"type":"radio","label":"...","options":["..."],"selected":n?,"group":"..."?,"answer":n|"..."?,"explanation":"..."?,"action":"..."?}`。

## 全局字段与完整枚举
- 任意节点可选全局字段：`id`（局部 `patch` 定位）、`span`（`grid` 跨列数）、`when`（条件显隐）、`enableWhen`（条件启用/禁用，语法同 `when`）、`disabledReason`（禁用态提示说明）。
- 表单值域扩展：`stateId`（显式共享状态键）、`numericValues`（表单选项到数值的映射，供 `computed` 参与计算）。
- `row.justify` 完整枚举：`start | center | end | between | around | evenly`。
- `popover.placement` 完整 12 方向：`top | top-start | top-end | bottom | bottom-start | bottom-end | left | left-start | left-end | right | right-start | right-end`。
- 关键上限（`limits.ts`）：`maxNodes=200`、`maxDepth=8`、`maxString=2000`、`maxCode=12000`、`maxMermaid=8000`、`maxTreeDepth=6`、`maxChartPoints=60`、`maxTableRows=50`、`maxTableCols=12`、`maxJsonDepth=32`。
