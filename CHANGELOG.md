# Changelog

## [Unreleased]

## [0.23.2] - 2026-12-31

- 修复点击卡片中的文件链接时侧栏提示「path must be an absolute path」的问题。绝对路径完整保留，相对路径按当前会话工作目录解析，远端会话使用对应主机和目录（#583）。感谢 @chensir5173 提供复现和定位。

## [0.23.1] - 2026-12-31

- 修复 DSH `0.4.1-alpha.1` 安装时的版本拦截。DSH Loader 可接受后续 0.4.x 补丁，仍排除 0.5.0 预发布版及以上版本（#581、#582）。

## [0.23.0] - 2026-12-29

- 图表和表格可以联动筛选。选中数据后可以带着当前选项继续对话，也可以单独微调卡片中的一个组件。重开卡片时可恢复绘图滑块和测验作答，题目或选项顺序变化后会重新作答（#570、#571、#578）。
- 自定义 HTML 图表支持保存为文件，修改时保留旧消息引用的版本。备份或迁机时请一并保留图表目录。新版首次成功保存「我的工具」后会建立独立副本，降级编辑不会覆盖新版工具库。两版此后的修改各自保留，旧版无法导入引用图表文件的新版 JSON（#527、#578）。
- 下载 JSON 或独立 HTML 时，默认省略自定义图表状态，也会移除隐藏题目的答案。需要保留图表状态时，可在卡片导出菜单中勾选「附带自定义图表状态」，仅对本次导出有效（#578）。
- 扩展 DSH 兼容性检查至 `0.4.0-rc.1`。通过带路径前缀的网关访问时，可用 `baseUrl` 配置插件资源和接口地址（#556、#561）。
- 公式和字体改为按需加载。改进窄屏布局、键盘操作和长表格滚动，修复带空格的 Windows 文件链接和 Mermaid 连线标签背景（#562、#563、#565、#568、#569、#574、#576）。
- ECharts 配置中的外链仅允许 HTTP 和 HTTPS，工具箱不再开放 `dataView`。接入 `validate_dsh_ui` 的脚本收到 `emit=original_spec` 时，请复用原始 JSON（#557、#566）。

## [0.22.0] - 2026-12-24

- 修复 DSH 0.4.0-alpha.1 上插件安装被拒、启动时提示词加载失败的问题，保留旧版宿主的提示词顺序。感谢 @Altairpaca 的排查和修复（#538、#539、#540）。
- 在「设置 → GenUI → 内置技能参考」中可切换完整和精简模式。默认使用完整版，切换后下次读取技能时生效，无需重启。精简模式优先加载常用组件速查，按需读取完整参考（#525）。
- 模板可通过单行标签切换，改进键盘操作、焦点管理、扫码和图表导出体验（#553、#554）。
- HTML 展示区的交互状态保留在本地，向对话发送操作前需要在宿主中确认（#545）。

## [0.21.0] - 2026-12-21

- 在「查看统计」中区分显示了可用控件的卡片、实际操作、复制成功、答题和提交结果。只读卡片不计入可操作卡片的分母。
- 从当前配置中核对 GenUI 自身的安装方式。区分包仓库、GitHub、其他 Git、远程压缩包、本地路径和未知，单独识别项目安装脚本与已观察到的版本升级。不会上传地址、路径、依赖清单、复制内容、题目或答案。
- 复用原有统计开关和退出选择。详见[统计说明](docs/usage.md)。

## [0.20.0] - 2026-12-21

- 使用统计默认开启。主人首次打开或升级时显示一次说明，可直接关闭。设置页只保留一个即时生效的上报开关，延续旧版明确关闭或仅在本机统计的选择。关闭时丢弃待发计数。没有设置页的旧版宿主也可在 GenUI 面板的「成就」页更改同一个开关。
- 区分卡片挂载、进入前台视口、操作控件和发送动作。空白点击、打开导出菜单不再计入卡片交互。新增首次观察和已知升级计数。
- 仅上报分类计数、随机安装标识、系统类型和插件版本，开发者保留 90 天。本机统计保留 30 天。详见[统计与隐私说明](docs/usage.md)。

## [0.19.0] - 2026-12-21

### 新增

- 在本机统计之外，增加单独授权的「向开发者共享使用统计」。仅共享开启后的分类计数、随机安装标识、系统类型及版本。默认关闭，可随时停用。
- 增加默认关闭的本机使用统计。主人可在 GenUI 设置页查看、导出和清除近 30 天的分类计数，也可从主人 API、只读 CLI 和可选的自托管汇总服务取数。详见[使用说明](docs/usage.md)。
- 新增 `qrcode` 组件：客户端用 `qrcode.react` 绘制 SVG 二维码（`content` 必填，可选 `size` / `caption` / `alt`）；带 `scan: { message, once? }` 时宿主生成绑定当前会话的扫码链接（`POST /api/genui/qr/mint` 需要登录的 owner 客户端，`GET /api/genui/qr/scan/<token>` 匿名但由随机令牌门控）。会话主人先确认生成链接，持码人在手机上点击确认（POST）后才发送预设消息。预览和 HEAD 不会消耗令牌；令牌默认 10 分钟过期、`once` 默认 true，支持插件配置 `publicOrigin` / `qrScanTtlMs`。

### 新增（fork，opt-in，默认行为不变）

- `fenceSection` 新增 `strict` 档：流程/链路/架构/状态、对比取舍/方案、排查诊断、指标趋势等可图形化逻辑默认 MUST 出 `dsh-ui` 围栏，并给出内容类型 → 推荐组件映射；纯文字只保留一句话事实、闲聊、用户明确要求纯文字等例外，不设条数或组件数量 KPI。默认仍为 `full`，`full`/`minimal`/`false` 文案逐字不变。
- 新增 `customPrompt`（上限 1200 字符）与 `promptMode`（`append` 默认 / `override`），可追加或整段替换 `genui:fence` 注入段；`append` 模式按 3400 字符总预算兜底裁剪，`fenceSection: false` 时自定义提示词不注入。
- 新增图形化设置页：通过宿主 `settings.section` + `configForms` 挂载（DSH 0.3+，设置 → GenUI），可编辑 `fenceSection`（含 `strict`）/`renderUiTool`/`fenceFeedback`/`customPrompt`/`promptMode`；Host 导出 schemastery `Config` 且全部字段 `.volatile()`，保存持久化到 profile patch 并实时生效，无需重启。旧宿主无 `configForms` 时设置页静默不挂载，围栏渲染不受影响。

### 修复

- 修复本地旧版 `genui` 技能的字段说明挤掉自定义提示词的问题。追加和覆盖模式均优先保留自定义内容，`{{fieldId}}` 等示例按原文传递。

## [0.18.2]

### 使用指导

- 完整提示中明确了何时优先使用 GenUI 表格，并保留用户对 Markdown 或纯文字的偏好。感谢 @58fly 和 @leil894-collab（#454）。
- 在工具说明和使用指南中补充长表格的拆分方法，提醒将相关输入、计算与提交控件保留在一起。感谢 @treetop-of-autumn（#482）。

### 修复

- 围栏根对象后拼接了其他组件时，单独提示如何把组件放入同一份 `items`，保留可复制的原始输出。感谢 @AH-NAN（#488）。
- 长会话中识别代码块语言时跳过高亮正文，复用本轮扫描结果，合并同一帧内的侧聊更新。感谢 @wang-kaopu（#494，跟进 #489）。
- Mermaid 预览按滚动距离缩放，降低触控板轻滑和惯性滚动时的缩放幅度。感谢 @ZSQBFan（#496）。
- 开启 `table.wrap` 后保留数值和 ISO 日期的完整显示、数值右对齐及手动换行。感谢 @kapibalawang-max（#497）。
- dsh-go 正文中的单选可直接发送回复。多选和分组选择由原生面板处理，不能直接显示的组件按项提示，不再让整张卡片失效。感谢 @SkySabre（#499）。

### 开发与测试

- 修复 `check:host-api` 在 DSH 0.2.3-alpha.3、alpha.4 和 0.3 上安装不存在的独立执行器的问题。查询版本列表失败时保留原始错误。此改动仅解决安装阶段的问题，0.3 的单元测试环境仍需适配。感谢 @Chsw-CC（#512）。

## [0.18.1]

### 兼容性与修复

- 支持 DSH 0.3.0，修复升级后安装被拒、已安装插件被停用的问题。保留原有 0.2 系列兼容范围。Web 回放矩阵新增 `0.3.0-alpha.1`、`0.3.0-rc.1` 和 `0.3.0-rc.2`（#500、#502、#503、#505）。
- 修复 DSH 拆分会话存储后 dsh-go 原生面板误报版本过低的问题。新宿主通过 `dsh-session-store` 保存和恢复选择，旧宿主沿用 `dsh-session`。
- 修复 `steps` 省略 `current` 时整列步骤被标为已完成的问题（#493）。

感谢 [@Altairpaca](https://github.com/Altairpaca) 的跨版本适配 [#501](https://github.com/omdsh-dev/dsh-genui/pull/501)、[@HelloQingTao](https://github.com/HelloQingTao) 的版本声明与补丁提案 [#504](https://github.com/omdsh-dev/dsh-genui/pull/504)、[@abworks-dev](https://github.com/abworks-dev) 的会话和客户端迁移验证 [#498](https://github.com/omdsh-dev/dsh-genui/pull/498)、[@xguyue](https://github.com/xguyue) 的兼容性分析 [#506](https://github.com/omdsh-dev/dsh-genui/pull/506)，以及 @ana0643 对会话记录接口迁移的定位和 @Turroise 的独立复测。

## [0.18.0]

### 新增

- 新增 `visual` 组件，在对话里展示 HTML/SVG 票券、海报等可视成果；支持预览和离线导出（#487）。

- 新增 `schedule` 时间表和 `gantt` 甘特图。时间表可按周排课或用横向时间线排期，重叠时段自动错开。甘特图支持同日、多日和跨日任务，可显示进度、里程碑和可折叠分组（#472、#473）。
- 社交帖预览组件 `x-post` 与 `linkedin-post`：发布前按平台样式预览草稿。`x-post` 一条或多条（串推用竖线相连），每条带 X 加权字数环，由 X 官方 `twitter-text` 解析器（`parseTweet`，v3 默认配置，开启 emoji 解析）计数并识别链接（URL 计 23、中日韩与 emoji 计 2，键帽 `1️⃣` 等 emoji 序列整体计 2，括号配对的 URL 整体识别；emoji 识别跟随 twitter-text 3.1.0 自带的 emoji 数据，部分较新的 emoji 会算得更多，如 `❤️‍🔥` 计 5；最后 20 字变黄、超出 280 或自定义 `limit` 变红，含 X 不允许的字符时同样变红并提示 X 会拒绝，空帖保持中性）；`linkedin-post` 按信息流**估算**折叠（桌面约 210 字符、手机约 140 字符，且最多 3 行，空行占整行；LinkedIn 未公布折叠位置，说明文字以「≈」开头并标注为估算），「…see more」本地展开，注明可见字符数并可切换桌面/手机。`twitter-text`（Apache-2.0）在构建时完整打包进 `lib/index.js`、`lib/client.js` 与独立导出运行时，列为开发依赖，安装本包不会再拉取它及其 core-js 2 依赖（见 `THIRD_PARTY_NOTICES.md`）。正文逐字保留换行与空行；图片沿用 `image` 的地址规则，头像缺失时画首字母。

### 兼容性

- 从 DSH `0.2.0-rc.1` 到 `0.2.3-alpha.4`，对 22 个 npm 精确版本逐一安装同一份 GenUI 包，在真实 Web 回放会话里验证表格、时间表和一次按钮回传。保留既有深度回归；预览版另验提示词组装。发布复用同一 tarball（#491）。
- 唯一例外：原版 DSH `0.2.3-alpha.1` 在加载插件前因[宿主依赖错误](https://github.com/deepseek-ai/deepseek-harness/discussions/14062)启动失败，不在支持范围内。请升级到 `0.2.3-alpha.2` 或更新版本；插件不会修改宿主依赖。

### 修复

- 修复升级到 DeepSeek Harness `0.2.3-alpha.3` / `0.2.3-alpha.4` 后，启用 GenUI 的会话每轮都报 `tools?.schemas is not a function` 的问题。GenUI 现在能用新版宿主组装提示词，也支持旧版宿主的工具接口（#476、#477）。
- 修复 `choices` 的分组多选。一个表单可以混用单选组和多选组，提交时会保留各组的选择，多选组支持设置可选项数量上限（#469）。
- 客户端包把 `react-dom` 一并外置：此前只外置了 `react-dom/client`，`react-dom` 本体被打进 `lib/client.js`（开发依赖 18.3.1）。自 DSH 0.2.3-alpha.3（客户端升级到 React 19）起，插件内联的 react-dom 与宿主提供的 React 混用，`flushSync` 等入口读 `ReactCurrentBatchConfig` 直接抛错，整个客户端插件 import 失败，所有 `dsh-ui` 围栏退回原始代码块。宿主平台模块本来就提供 `react-dom`，直接外置即可（#480、#479）。
- 修复 `table.wrap: true` 表格中跨行折行的行内代码（`.inlineCode`）在毛玻璃/壁纸主题下产生整行模糊遮挡（类似马赛克）与边框断口的问题：为 prose 表格内的 `.inlineCode` 显式声明 `box-decoration-break: clone`（每行碎片独立闭合圆角与边框）并禁用 `backdrop-filter`，避免浏览器按跨行碎片外接矩形采样模糊并盖住同行前后文字。

## [0.17.0] - 2026-11-22

### 新增

- `image` 支持点击放大：点图片打开原生对话框查看原图，Esc 或关闭按钮退出并把焦点放回图片；图注在查看器内保留，预览框不再只能看缩略尺寸。
- `mermaid` 支持点击放大：渲染完成后点图打开原生对话框，复用同一份已消毒 SVG，滚轮缩放、拖拽平移、工具栏放大/缩小/重置，Esc / 关闭 / 点遮罩返回并把焦点放回图表；打开弹层不重跑 Mermaid、不位图化、不新增 spec 字段。加载态与渲染失败态不出现放大入口，源码变化时弹层不自动重开。

### 修复

- 图解（`diagram`）省略布局类型 `kind` 时，默认按流程图排版（#460、#462）。
- Mermaid 和 SVG 接受字符串 `content` 或 `text` 作为源码字段 `code` 的别名。同时提供时，以 `code` 为准（#466、#468）。
- 围栏 JSON 自动修复字符串内的非法转义，保留 Windows 路径中的字面反斜杠。围栏显示和 `validate_dsh_ui` 使用同一修复逻辑（#467、#468）。
- 修复 iOS Safari / WKWebView 下 `dsh-ui` 表格在 `container-type` 尺寸容器内整块不绘制但保留布局高度的问题：移动端与 iOS 触屏关闭尺寸容器和入场 transform，表格改为宽度自适应换行，不依赖横向滚动层；桌面端保持原有容器查询与表格滚动（#442）。
- 导出独立 HTML 时，把导出时能读到的同源图片（含 `/api/file?path=` 鉴权路由）就地内嵌为 `data:` URL：页面从 `file://` 打开、宿主不在线或请求被 401 拦下时，图片仍能显示，不再只剩「图片无法加载」（#453）。跨域或读取失败的图片保留原地址；`compare` 两个面板和 `entity-card` 头像的地址也一并按同一规则解析（此前未随导出转换）。
- `dsh-ui` 围栏的 JSON 后误接解释文字时，完成态保留全部原文并提示分离围栏与正文，不再只显示 JSON 前缀而隐藏后续内容。发前校验拒绝丢内容的修复结果，同回合纠错要求保留尾部文字；正常闭合围栏和流式渐进显示保持不变（#418，已确认的合成复现，仍待报告者原样本确认）。
- Mermaid 首次测量使用独立的轻量文档，减少长会话中样式表对图形布局的影响（#443、#457）。
- 完成 GenUI 校验后，如果模型只返回空格或换行，交由宿主提醒或重试（#458、#259）。

### 生成指引

- 默认完整提示引导模型在比较、趋势和交互任务中使用 GenUI。支持按需加载 Skill 的 Agent 使用同一套组件指引（#451）。

## [0.16.0] - 2026-11-09

### 新增

- 新增 `compare` 前后图片对比，支持并排、上下和滑动分割；新增 `choices` 丰富选项与本地判卷（#387）。
- 新增 `editor` 内容编辑、复制、草稿保存和提交，`entity-card` 实体信息与操作，`popover` 浮层提示（#406）。
- `diagram` 支持选择节点、键盘操作、节点详情，并可通过字段联动其他组件（#405）。
- 新增条件显示 `when` 和条件禁用 `disabledWhen`；隐藏字段不提交，联动更新保留一致的字段状态（#392、#393）。

- 新增 `date-picker` 日期和日期范围选择，校验 ISO 日期与可选范围；新增 `segmented-control` 胶囊式选项，可通过共享字段联动其他组件（#358）。
- 新增 `table.wrap`：长文本、长标识符和行内代码可按列折行，保留代码空白和显式换行；列宽不足时继续横向滚动，嵌套表格独立决定是否换行。默认关闭（#382）。

### 修复

- 修复 CJK 正文宽度和居中对齐；图片设置 `no-referrer`，避免向图片来源发送页面 Referrer（#414、#415）。
- 修复无 action 的旧 `choices` 提交按钮错误声称“已发送”；新输入会在校验时拒绝这种组合（#396）。
- 空容器不再绘制空壳，统一控件尺寸、数字字体与图解样式；窄布局按容器宽度折叠，避免侧栏横向溢出（#385、#386、#391）。

- `steps` 的完成勾号和数字角标固定自身行高，不再被宿主的 CJK 正文高行高推向底边；保留步骤标题和说明的原有排版（#410）。
- 深色主题下 `blocks` 的语义格和默认强调格使用独立的 28% 底纹，语义边框提高到 50%，让混淆矩阵等密集图解更容易区分；保留浅色外观、显式颜色优先级及其他组件的焦点和数据强调强度（#408）。
- 未知或 PascalCase 组件类型不再被校验工具误报为有效或已渲染；缺少 `tabs[].items` 会得到字段错误。面板写入和恢复经过同一校验，坏缓存不会覆盖有效快照，追加操作继续支持乱序计算引用；补齐 `card.body` / `grid.columns` 别名诊断（#390）。
- `stat` / `hero` 保留 `1,6328`、`99,9%` 等逗号小数，不再错误放大数值；符合既有千分位格式的 `1,234`、`1,632.80` 继续按原规则显示（#388）。
- 宿主画布不再是不透明纯色时（背景图 / 玻璃态皮肤），`callout` 与带 `tone` 的 `card` 的语义底色改为叠在实心表面之上的一层染色，不再把表面替换成半透明 wash，正文不会被背景花纹透穿（#398）。深色主题下这两类表面因此比之前亮一层（染色基准从页面色变为卡面色），属观感调整。
- 新增 `--dsh-genui-surface` 覆盖变量：皮肤可在 `:root` / `body` 一次性指定表面色（允许带 alpha），不必再改宿主的 `--dsw-alias-bg-layer-*`。此前在 `:root` 覆盖 `--dsl-g-surface` 会被 `.block` 自身的声明遮蔽而静默失效。
- `table` 与 `card.flat` 增加按需填充变量 `--dsh-genui-surface-table`（默认 `transparent`）和 `--dsh-genui-surface-flat`（默认 2.5% 淡色）：默认观感完全不变，非不透明画布上的皮肤可把两者指向 `var(--dsh-genui-surface)` 升级为实底（#398）。

### 流式呈现与生成指引

- 容器内完整子项及表格行可在外层容器闭合前出现；未完成的子项不提前显示（#397、#399）。
- 骨架屏根据已知组件类型、表格列数和图表形状显示；未知类型使用中性占位，避免预告不存在的结构（#400、#401、#403）。
- 移除固定组件配额和强制触发规则，按结构化呈现是否帮助理解决定使用 UI（#395）。

### 兼容性与发布验证

- 新增 DSH `0.2.2-rc.1`（npm `latest` / `next`）的精确 npm 宿主检查：公开接口、全量单元测试、构建，以及同一安装包的正文、图片选择、计算字段提交和 Linux 地图浏览器验收。
- 保留 DSH `0.2.0-rc.1`、`0.2.1-rc.3`、`0.2.1-rc.4`、`0.2.1-rc.5` 和 `0.2.2-alpha.2` 检查；第三方侧栏仍在 rc.3 上验收。现有 peer 范围已包含 0.2.2-rc.1，无需扩大版本声明。当前 RC 与 alpha 宿主要求 Node.js >=24.9.0。
- 精确 npm 宿主验收固定对应发布清单中的 Cordis 基础依赖，保持宿主依赖图一致。
- CI 取消同一 PR 的过时运行，每次 main 检查独立保留（#416）。
- 会话动作使用官方本地回放；真实模型账户、Android 真机及原 Windows Desktop 环境的验收不由这些自动检查替代。

### 致谢

- 感谢 @wang-kaopu 的交互式图解、编辑器、实体卡片、浮层提示、日期与分段控件及正文和图片修复；感谢 @sunxiuguo 的表格换行、深色图解与步骤角标修复。原有贡献提交与署名保留。

## [0.15.0] - 2026-10-28

### 新增

- 新增 `carousel` 横向卡片轮播和 `image-group` 图片集合，支持响应式排版、图片放大浏览和键盘切换（#359）。
- 新增 `computed` 响应式计算字段，输入变化后更新关联文字、指标、图表和表格；表达式支持依赖检查、格式化和错误提示（#361）。
- 新增网页 `map` 交互地图：地点列表与标记联动、缩放、重置视图和内联路线；选择保持本地交互，通过独立提交按钮发送地点 ID。默认提供无外部底图的坐标地图，地图引擎按需加载，支持独立 HTML 导出（#362）。
- 新增 dsh-go 原生接入，使用 App 已有的工具卡、正文选择和插件面板，无需修改 App。原生面板支持选择、开关、提交、本地判卷和复制；自由输入、地图及高级图形等能力会明确提示限制（#379）。
- 增加侧边对话显式接入及通用 `genuiSidechat` surface adapter，渲染与操作按所属子线程隔离；BetterSidebar 使用其配套 service（#360、#367）。
- 表格普通文本、徽章、变化值及分组和详情首格支持安全外链，点击链接不会同时切换分组或详情状态（#357）。

### 修复

- SVG 超过 12,000 字符时，验证工具报告字段路径、实际长度和上限，要求精简或拆分；不再把文档截成损坏的 XML。直接渲染与裸 SVG 围栏也在解析前显示超限提示（#378）。
- 围栏 JSON 支持修复结构位置的全角逗号、顿号、分号和冒号，保留字符串内的原始标点，并与引号及缺失括号修复共用解析规则（#369）。
- Mermaid 管道边标签中的裸 `@` 自动加引号；修复只作用于实际边标签，保留节点文字、已有引号和注释（#366）。
- 屏幕外的 Mermaid 图表不再反复同步检查主题，减少无效布局计算（#377）。
- JSON 成员键被写成 `["key"]:` 时，可在完整解析通过后还原为 `"key":`；同时包含其他结构错误时保留诊断，要求重发（#375）。
- 地图位于未选中的页签时，已删除地点也会从提交、快照和持久化状态中清空；重新加入该地点不会恢复旧选择。
- 保持跨页签输入字段的稳定身份，防止密码内容进入普通字段。
- 无效数字输入隐藏后不再提交旧值；动态复选框更新文案时保留选中状态。
- 面板追加先按顺序合并再验证计算引用，无法解决的引用显示错误。
- 图表缺失数据保留对应位置，避免绘制成真实零值。
- 滑块显示值与提交精度保持一致，避免界面显示的数字和实际发送值不同（#353）。
- 交互操作的转发提示跟随会话语言，避免向模型发送固定英文提示（#364）。
- 宿主内容字号超过 17px 时，卡片、函数图和 ECharts 预设文字按比例放大，并保留原字号下限；调整字号时保留图例选择和缩放位置（#372）。
- 表格行、列表项和文件树节点超过数量上限时，校验工具报告实际截断数量；已截掉的字段不会再导致提交校验冲突（#373）。

### 兼容性

- 将当前宿主的公开依赖、安装包验收和双插件验收目标更新为 DSH `0.2.1-rc.3`，继续保留 `0.2.0-rc.1` 最低版本检查。
- 支持 DSH `0.2.2-alpha.2`，对齐其 Cordis 依赖与原生工具执行器；CI 和发布任务从 npm 安装精确宿主，验收同一插件包的正文渲染、图片集合、计算字段与地图交互。alpha 宿主要求 Node.js >=24.9.0；第三方侧栏接入仍在 rc.3 上验收。
- 将 npm `next` 的 DSH `0.2.1-rc.4` 纳入 CI 和发布前的公开接口、完整单元测试及构建检查；继续保留 rc.3 和最低版本宿主验证。
- DSH `0.2.1-rc.3` 复用工作区现有空白会话；双插件验收核对请求、响应、选中行和持久化记录对应同一会话。
- BetterSidebar 侧边对话渲染需要提供 `registerSidechatSurfaceAdapter` 的配套发布版本；DSH 原生 Side Chat 需要 provider 提供 `genuiSidechat`。

### 致谢

- 感谢 [@tinysunspot](https://github.com/tinysunspot) 对全角标点问题的定位与修复建议（[#369](https://github.com/omdsh-dev/dsh-genui/issues/369)），以及 [@Ananpng123](https://github.com/Ananpng123) 对 Mermaid 边标签问题的报告和 [@sunxiuguo](https://github.com/sunxiuguo) 补充的节点内容反例（[#366](https://github.com/omdsh-dev/dsh-genui/issues/366)）。
- 感谢 [@Taza67](https://github.com/Taza67) 在 [#368](https://github.com/omdsh-dev/dsh-genui/pull/368) 中提交宿主字号跟随的早期实现与问题分析；该改进最终通过 [#372](https://github.com/omdsh-dev/dsh-genui/pull/372) 合入。
- 感谢 [@wang-kaopu](https://github.com/wang-kaopu) 对字号适配（[#372](https://github.com/omdsh-dev/dsh-genui/pull/372)）与截断诊断（[#373](https://github.com/omdsh-dev/dsh-genui/pull/373)）的贡献。
- 感谢 [@TomXPRIME](https://github.com/TomXPRIME) 对 SVG 超限截断问题的报告（[#378](https://github.com/omdsh-dev/dsh-genui/issues/378)）。
- 感谢 [@sunxiuguo](https://github.com/sunxiuguo) 的地图实现（[#362](https://github.com/omdsh-dev/dsh-genui/pull/362)）；原始提交与作者署名保留在集成历史中。响应式计算（#361）与通用侧边对话接入（#367）由 [@wang-kaopu](https://github.com/wang-kaopu) 贡献。

## [0.14.0] - 2026-10-21

### 新增

- 新增 `icon` 节点：内置 OpenAI Apps SDK UI 的 749 个可忠实渲染字形（MIT，见 `THIRD_PARTY_NOTICES.md`），其中 64 个随客户端内联，其余 685 个首次使用时经 `lib/assets/icons.js` 一次性载入；未知名字降级为中性圆点，不触发下载。生成器直接解析固定上游 TSX，保留真实几何、显式填色与根级描边继承；无法忠实渲染的 6 个字形（分组 / clipPath）被明确剔除并在生成日志中列出，不再静默过滤。
- 新增 `blocks` 节点：按行分组的色块图，覆盖阶梯（8→4→2→1）、等分块与泳道三种形态。支持 `columns` 固定列数、行级 `variant`（`fill` / `outline` / `plain`）、单元格 `tone` / `color` / `sub`；格子是数据而非节点，64 格仍只占 1 个节点预算。
- 新增 `arrow` 节点：细线连接件（`dir` / `length` / `label`），替代此前只能用文字「↓」表达流程的做法。
- 新增排版字段：`card.flat`（去阴影的图内面板）、`text.tone`（语义色文字）、`text.mono`（等宽文字，无行内代码底色）、`col.width`（按百分比占行宽）、`row.justify`（主轴对齐）。
- `SKILL.md` 新增「阶段图」编排范式；图标名清单拆到 `ICON-NAMES.md`，按需 grep，不再随 SKILL 全量加载。
- `copy` 节点新增可选的纯文本预览，支持在回答内展开查看；预览状态按组件出现位置保存（#329）。

### 变更

- 语义底纹浓度由 8% 调整为 12%（深色主题 18%）：8% 在白色画布上的明度差不足 3%，badge、callout、card tone 与新图标底板都会退化为纯白。新增 `--dsl-g-tint-quiet` 保留旧的 8% 档位。

### 修复

- 缓存无锚点 DOM 围栏的文档顺序与行顺序，避免流式正文更新重复扫描整篇对话；结构、来源、流式状态与会话变化会使相应缓存失效（#321）。
- 围栏观察器只维护发生变化的正文区域，并跳过输入框编辑；侧栏中的围栏仍可正常更新。
- `plot` 拖动距离按实际显示宽度换算，修复响应式布局下平移幅度不正确的问题（#349）。
- 百分比列宽会为行间距留出空间，修复 `50/50`、`40/60` 等多列布局横向溢出的问题。
- 表格筛选后保留源行身份，避免详情展开对应到另一行（#347）。
- 支持识别标签末尾带标点的 `dsh-ui` 围栏，并推断缺少类型的合法组件节点（#325）。
- GenUI 回合只有思考、没有交付正文时，先由交付提醒继续请求模型；预算耗尽时保留宿主空响应错误，避免把失败当成完成。
- 捆绑注册的 GenUI 技能摘要与 `SKILL.md` 对齐，向模型提供要点、对比、流程、状态和交互等使用时机；技能目录与加载结果的摘要均由回归检查防止漂移（#327）。
- Mermaid 使用实际图表卡片的主题色并保留原有透明度；卡片局部配色及主题样式表更新后，已渲染的图表会同步刷新，避免沿用全局或旧的不透明底色（#328）。
- 修复 `repairGenuiSpec` 重建节点时丢弃 `row.justify` 的问题：repair 维护着第二份手写字段表，新增字段必须在 `src/client/guard.ts` 同步登记。
- 独立导出（artifact / standalone）的资源枚举补上 `icons`，避免离线 HTML 中的非内联字形退化为圆点。
- 色块图中的 RGB/HSL 等不透明底色使用对比度合适的文字颜色，避免深色主题下白底白字。

### 兼容性

- 将当前 DSH 的 CI 与发布验证目标更新为 `0.2.1-rc.2`，保留 `0.2.0-rc.1` 最低版本验证；现有版本范围已包含 rc.2，无需放宽依赖约束（#337）。
- 开发依赖与安装说明同步到 DSH `0.2.1-rc.2`；宿主接口检查按目标版本安装并核对所有直接 DSH 开发依赖，避免最低版本或当前版本检查混用其他宿主版本。

## [0.13.0] - 2026-10-17

### 新增

- `divider.label` 支持章节分隔；新增 `text.size: "display"`、`text.align`、`card.eyebrow` 和 `image.caption` 字段。
- 完成六类 SKILL 界面编排示例，重组组件画廊，并更新 README 展示截图与 GitHub Pages 选集页。
- 设计系统 v11 补充字号、间距、动效和交互状态令牌。

### 性能与修复

- DOM 围栏发现改为跟踪页面变更，减少对话内容的重复扫描。
- Mermaid 延迟渲染视口外图表，并分批让出渲染时间；修复渲染调度竞态和主题切换时的标签颜色问题。
- 表格列定义支持使用 `name` 作为备用列名。
- 修复 `tabs` 和 `accordion` 数量限制与围栏校验之间的冲突；保留范围内内容，并在 `validate_dsh_ui` 结果中提供 `policy_truncated` 提示。
- 修复 `divider`、`spacer` 的发前校验误报，以及 quiz 选项标记混入可访问名称的问题。
- 围栏兼容 DSH `0.2.x` 的公开会话与输入触发 API，并在宿主重载后继续恢复 `/panel` 状态。

### 兼容性

- DSH peer 依赖支持 `^0.2.0-rc.1 || ^0.2.1-rc.1`；CI 覆盖最低宿主、当前宿主的接口检查、完整测试、构建与安装包验证。

### 致谢

- 感谢 @TCX111、@DDDFXYqiming、@taekchef 和 @kelvinwww 对围栏发现、GenUI 组件、测试与性能优化的贡献。

## [0.12.0] - 2026-10-13

### 新增

- GenUI 正文、表格、工具卡片和会话面板支持本地文件链接，点击后在宿主右侧栏打开文件并定位到指定行；支持工作区相对路径和 Windows 路径（#273、PR #278）。
- 增加默认开启的 `renderUiTool` 配置。设为 `false` 时只关闭 `render_ui` 工具及相关模型指引，发前校验、正文围栏和会话面板继续可用（#276、PR #281）。

### 修复

- JSON 对象中无值的字段名紧接正常字段时，围栏修复只移除无值字段，保留后续内容；浏览器渲染与发前校验共用这一修复，避免将两个字段名拼接后丢失卡片正文（#290、#291）。
- 宿主隐藏 `dsh-ui` 语言、同时改变代码块包装类名时，DOM 通道现可通过宿主的代码内容语义标记定位包装节点，继续从原始消息识别围栏；不再因漏扫描而留下裸 JSON，正文和明确声明为普通代码的围栏保持原样（#275）。
- 缺少结束标记的 `dsh-ui` 围栏若正文已经可以渲染（包括尾部工具残片或可修复的 JSON），不再要求模型重发同一张卡片；一条回复中只有无法渲染的围栏会进入纠错（#288）。
- 修复单行表格中的行内代码导致文字越过列边界的问题，同时保留连续空格；需要更宽空间的表格通过容器横向滚动显示（#280）。
- 表格页脚单元格中的行内代码同样沿用「表格内 chip 不重新开启断行」的规则；浏览器回归夹具补上宿主 `.markdown` 级联（`overflow-wrap: anywhere` 与 `:not(pre) > code` 的 `inline-flex`），让跨列溢出在夹具中可复现，并把重叠检查从首列相邻对扩展到所有相邻列对（#285）。
- 发前校验遇到原生组件的未知字段时，返回结构化字段路径并要求修改后重验，不再指示直接发送围栏；JSON 已修复的路径同样执行这一判定（#275 追加反馈）。
- 图表主题色先解析为实际 RGB/RGBA，修复第三方皮肤中 `calc()` 等颜色表达式导致 Mermaid 渲染失败的问题（PR #279）。
- DOM 围栏扫描遇到已失效的 Cordis Context 时，会保留已挂载的流式围栏和组件状态，并在 Context 恢复后继续解析（#280）。

### 兼容性

- 将 DSH 当前宿主与下一测试版的接口、打包安装和发布验证目标更新为 `0.2.0-rc.2` 与 `0.2.1-alpha.1`。
- 移除 DSH 已废弃的运行时诊断配套入口 `./invariant`、对应构建产物与 `@deepseek-ai/dsh-invariants` 直接依赖。
- 对应宿主版本的公开依赖检查加入技能注册、插件重载和持久化纠错恢复测试；会话样本补齐新版要求的消息记录字段。

### 变更

- 完成态 GenUI 的导出入口改为无边框图标，沿用既有图标按钮的悬浮与聚焦反馈；保留“导出”提示和 HTML / GenUI JSON 菜单，并补齐第三方主题中的悬浮反馈（#274、PR #277）。

## [0.11.4] - 2026-10-08

### 修复

- DSH Desktop 0.11.0 将 `dsh-ui` 围栏呈现为 `<dsh-ui>…</dsh-ui>` 纯文本标签时，DOM 通道现可识别助手消息中的完整标签文本，渲染卡片并在卸载时恢复原文（#268）。
- `list` 项支持 `label`/`name` 标题字段与 `description`/`content`/`text`/`body`/`detail` 正文字段；只有正文的记录也能显示，无法渲染的记录字段会给出位置明确的警告（#265）。
- **GenUI reasoning-only 回合进入宿主重试**：当前回合调用 `validate_dsh_ui` 后，普通顶层会话若以 `stop` 结束且完整内容块只有 reasoning，插件会将终止结果改写为 `EMPTY_RESPONSE`，交由宿主现有重试策略处理；普通会话、子代理、辅助请求及含正文或工具调用的结果保持原行为。`fenceFeedback: false` 仍只关闭同回合围栏修正（#259）。
- **完善 GenUI 交付判定与 fence-feedback 重载恢复**：`render_ui` 只有明确返回 `status=rendered` 才计为正式交付，正常返回的 `status=invalid` 会继续进入零交付修正；plugin reload 时主动读取历史会话，恢复当前 turn 的 render fingerprint、delivery turn 和已消费的 correction budget，避免重复发送 delivery reminder 或重新获得修正次数；render fingerprint 去重仅限当前 turn，新 turn 可重新修正相同错误。每 turn 最多两条 correction 的上限由 render failure 与 nothing-delivered reminder 共同使用（#263、#267）。
- **非英文宿主 locale 下围栏永远不渲染**：通用代码块的判定依赖硬编码标题白名单（`Code` / `Code block` / `代码块`），宿主 locale 为其它语言时（如俄语包的 «Код»），本地化标题被当成真实语言，同一份 `dsh-ui` 围栏既不走带标签路径也不进内容识别——界面永远停在代码块。现在判定反转：banner 标签命中**已知真实语言闭集**（语言 id 有限、由插件维护）才视为带语言，空标签与任何本地化通用词一律视为无语言、交给内容校验把关——同一份正文的渲染结果不再因宿主语言而不同（#258）。
- **多行文本/代码的复制不再丢换行**：行内渲染曾把每个 `\n` 变成 `<br>`，而 `<br>` 对 `textContent` 与 `Selection.toString()` **零贡献**——用户选中表格单元格复制出来的是一整行，`python - <<'PY' … PY` 这类 heredoc 结构被毁、必须手工拼回。现在换行在 DOM 里保持为**真实换行符**（选中/复制原样），由容器的 `white-space` 负责呈现：代码形单元格 `.tdCode` 用 `pre-wrap`（换行 + 行首缩进都保留），散文单元格 `.tdMultiline` 用 `pre-line`（换行呈现、空格照常折叠），单行单元格仍是 `nowrap`；`calloutBody`/`liTitle`/`liDesc`/`kvValue`/`tlDesc`/`detailBody`/`accBody` 同步声明 `pre-line`，因为它们此前正是靠 `<br>` 硬断行（#233）。
- **多行表格单元格的缩进**：`.table td` 的 `nowrap`（表格的数据语气）会折叠单元格里的空白，模型写进单元格的代码缩进会消失；行内 `` `code` `` 同步改为 `pre-wrap`，不再吞掉自身空格（#233）。
- **「未转义引号 + 尾部杂字符」叠在一起时围栏不再整条失守**：模型常在 JSON 根值之后追加 `</p>` 或一句解释（真实会话 539 条围栏里 240 条有尾随 `</p>`），这类正文本来靠 `parsePartialGenuiSpec` 的平衡前缀就能渲染；但一旦**同时**还有字符串内未转义的半角引号，tier-1 因为「必须整体 parse 通过」而放弃、tier-2 同样放弃——两个缺陷叠加就把整条围栏变成代码块 + 红横幅。现在 tier-2 在整体 parse 失败时回退到**平衡前缀**（根值结束处）并采用它；tier-1 保持严格（它也在流式期运行，采用前缀可能发布半截正文）。真实语料 37 条不可渲染 → 22 条（救回 15 条，占失败数 40%）。
- SKILL.md 使用规则第 3 条补充：`}` 之后不要再写任何字符（常见错误是追加 `</p>` 或解释）。
- **通用代码块的内容识别接受标点级修复**：宿主会隐去它不认识的语言（高亮器不支持 `dsh-ui`），此时同一份围栏在 DOM 里是一个「代码块 / Code block / Code」标签的普通代码块；当 ChatSnapshot 的语言来源在那一行上不可用时，内容识别是唯一出路。此前它要求 `JSON.parse(raw)` **直接**通过，于是「只差一个未转义引号（tier-1 可修）」的围栏永远不会被接管——真实会话（seq 40530）里模型终于把围栏写进正文、正文经 tier-1 修 14 处后可正常渲染，界面却始终停在代码块。现在内容识别跑与带标签路径**相同的 tier-1 修复**，并且在整体 parse 失败时**裁到第一个平衡根值**（`trimToBalancedRoot`，只裁剪、不补全结构）——真实样本里模型把工具调用模板泄漏在 JSON 之后且围栏没闭合，正是这一种；结构级 tier-2 刻意不参与（兜底不该接管只是"长得像 JSON"的普通代码），canonical 规范 / 未知字段 / 归一化等价的检查保持不变。
- **回合状态的两处漏补救**：① `render_ui` 是否交付由 `tool/result` 决定，只有无内部错误、结果块非 `isError` 且协议明确返回 `status=rendered` 才算成功；结果未到达时回合边界保持静默，不与晚到结果赛跑。② 同回合的合成上下文消息（`agent.inject()` 通知、成员消息等）不会清掉本回合的验证/交付状态；重置只发生在正式的 `turn/start` 边界与直接用户提示（`source.kind === 'user'`）上（#236、#263 review）。

## [0.11.3] - 2026-09-29

### 兼容性

- 支持 DSH `0.2.0-rc.1` / `0.2.x` 宿主（#227）。
- 扩展 `@deepseek-ai/dsh-*` peerDependencies 至 `0.2.x`（#227）。
- 将 CI 宿主兼容目标整理为 minimum / current / next（#227）。
- 将 `dsh-v0.2.0-rc.1` 纳入 host API 与 packed host smoke 验证（#227）。

## [0.11.2] - 2026-09-28

### 新增

- 完成态 GenUI 支持导出 standalone HTML 与 `.genui.json`（#205、PR #212）。
- standalone 页面内嵌运行时、样式、主题、KaTeX 字体及按需选择的图形引擎，可独立打开；成果物保存安全的交互状态、语言和主题。

### 兼容性

- `preview-latest` 与 Release API、packed smoke 宿主检查统一更新为 DSH `0.1.7-rc.2`，并保留 `0.1.7-rc.1` API 标签检查能力。
- Session format v4 的 fence repair feedback 使用 producer-owned source kind `plugin:@changfenhuang/dsh-genui`，修复反馈消息因旧 source kind 被新版 DSH 拒绝、导致会话持久化失败的问题；旧 Session format 继续使用 legacy source，并同时识别两种插件来源（#218、PR #220）。

### 修复

- 去除 `validateGenuiSpec` 与 `processGenuiSpec` 中完全相同的重复校验错误，覆盖 chart、tabs 和 accordion 的嵌套数据（#222、PR #223）。
- `TextareaNode` 恢复时优先使用已持久化的用户值，避免重新挂载后被 spec 默认值覆盖（PR #213）。
- `QuizNode` 的 `id` 改变时重置已作答状态，避免原位换题后保留旧题状态（PR #214）。
- 允许 tab 缺少 `items` 及空 tab，修复相关校验失败（PR #216）。
- 改进行内 Markdown 内容校验与反引号解析，减少误报并保留代码围栏原文（PR #217）。

## [0.11.1] - 2026-09-24

### 兼容性

- 支持 DSH `^0.1.7-alpha.1`，并将 `dsh-v0.1.7-rc.1` 纳入宿主兼容验证；保留 `dsh-v0.1.2-rc.1` 最低版本验证。
- 新版 DSH 隐去 `dsh-ui` fence language 后，从公开 `ChatSnapshot` 原始 Markdown 恢复 source language；streaming 阶段正常识别，settled 后保持 GenUI，不再恢复为 JSON CodeBlock（#203、#204）。
- 适配新版 `CommandClaim.name`、ui-primitives 箭头图标导出和 `DiffBlockLabels` 工具栏文案。

### 新增

- ECharts 增加 `wordCloud` 预设及 `echarts-wordcloud` 扩展支持；新增隔离图片模式 SVG 组件与裸 `svg` fence 预览（#183）。
- 文字字段支持真实换行；浏览器界面文案支持中英文切换，并可跟随 DSH 语言设置。
- 离散控件操作逐次回传，slider 拖动继续合并同一控件的连续变化（#178）。
- 围栏支持逐节点保留有效组件；回合结束时校验最终 `dsh-ui` 围栏正文，为被拒绝的围栏显示诊断，并默认开启同回合修正反馈（#160、#186、#200）。

### 修复

- 修复新版 DSH 移除 `sessions.list.current` 后的会话解析，恢复 action 回传、状态保存和 `panel: true` 发布（#196）。
- 修复堆叠柱状图按分类合计值计算尺度的问题（#206）。
- 修复柱状图合计的浮点显示误差，按分类输入精度显示结果（#209、#210）。
- 修复模型反馈引起的回复语言漂移（#165），以及 Tetris 表格 `columns` 与 `rows` 错位时的围栏解析（#192、#193）。
- 扩展字段别名、根形状识别、表格表头推导和节点校验诊断，减少可恢复输入造成的组件丢失（#163、#172、#175）。
- 修复 Math 行内标记中的转义字符处理，并更新字段规范化规则（#177）。

## [0.11.1-preview.3] - 2026-09-23

### 兼容性

- 增加 DSH `^0.1.7-alpha.1` 支持；真实宿主验收覆盖 `dsh-v0.1.7-alpha.1` 与 `dsh-v0.1.7-alpha.2`。
- 保留 DSH `0.1.2-rc.1` 最低兼容基线检查。
- 增加新版 DSH API 编译检查，确保宿主公开类型变化能够在发布前被发现。
- DSH `0.1.7-alpha.2` 最终 DOM 不再暴露 `dsh-ui` fence language；改从公开 ChatSnapshot 原始 Markdown 恢复 source language，流式阶段即可识别，settle 后保持 GenUI，不回退为原始 JSON（#204）。
- 适配新版 `CommandClaim.name` 与 ui-primitives 箭头图标导出变化。
- 适配 `0.1.7-alpha.2` 的 `DiffBlockLabels` 工具栏文案。

### 新增
- **ECharts 词云**：`echart` 节点新增 `preset: "wordCloud"`，`data:[{label,value}]` 的 value 即权重，颜色按序循环 `palette`（缺省跟随主题调色板）；`option` 模式同步注册 `echarts-wordcloud` 扩展，`series[].type: "wordCloud"` 直接可用。完整版引擎新增约 30 KB（#183）。
- **SVG 图形组件**：`{"type":"svg","code":"<svg …/>"}`（`title`/`height` 可选）以隔离图片模式渲染模型输出的独立 SVG——脚本注入、宿主样式污染在结构上被排除；解析失败或加载失败时保留源码并显示提示（#183）。
- **裸 `svg` 围栏自动预览**：模型直接输出 ` ```svg ` 代码围栏（不带 `dsh-ui` 包装）时，落定后自动显示为图形预览，带「预览/源码」切换，源码可复制；流式生成中保持原样，不闪错误；仅接管语言标签明确为 `svg` 的围栏，其他语言代码块不受影响。registry 与 DOM 两条渲染通道均已接入（#183）。

### 修复
- **堆叠柱状图使用分类总值计算尺度**：纵向堆叠柱的 Y 轴与横向堆叠柱的宽度统一按照最大分类合计值缩放，避免柱体越出绘图区并恢复分类间正确的总长度比例（#206）。
- **dsh-ui 最终围栏反馈默认开启**：回合结束时直接检查 assistant message 的最终围栏正文，并与浏览器 renderer 共用 JSON 修复、组件归一化和坏节点清理流程；无法渲染时在同一回合请求模型修正，`fenceFeedback: false` 可关闭（#200）。
- **Tetris 形 table columns 不再让围栏退化成代码块**：模型把表头数组提前闭合、又把行矩阵写成 `columns` 的**兄弟数组元素**（`"columns":["a","b"],["rows":[[…]]]` 或 `"columns":["a","b"],[["1","2"]]`）。这类正文两侧括号是**配平**的，所以 tier-2 的补括号扫描救不回来；现在 tier-2 先做一次形状重写（把该兄弟数组收编为 `"rows":[…]`、并丢弃错位留下的多余闭合符），整串 parse 通过才采纳。四个真实会话 130 条围栏的未渲染数从 1 归零（#192）。
- **兼容新版 DSH 会话快照**：DOM 通道在宿主移除 `sessions.list.current` 后，改用 `byId[*].retainedBy.mainView` 解析当前会话，恢复 action 回传、状态持久化和 `panel:true` 发布，并在无法解析会话时输出一次诊断（#196）。
- **降低 GenUI 模型反馈导致的回复语言漂移**：强化会话语言规则，将高诱导性的用户可见示例替换为 `<user-language ...>` 占位符，并将 validator / fence repair 的模型反馈改为语言中立的结构化协议（#165）。
- **离散交互不再被防抖合并**：`button` / `checkbox` / `radio` / `switch` / `select` / `input` / `textarea` / `submit` / `quiz` 等一次手势一次事件的交互**立即逐次回传**。此前 300ms 防抖以 action 名为 key，快速连点同 action 名的控件会静默丢弃前几次事件，模型收到残缺交互状态，与 SKILL.md 承诺的 checkbox「默认保持逐次 action 行为」矛盾（#178）。
- `slider` 拖拽保留防抖合并，且 key 从「action 名」改为「action 名 + `id`」：同一滑块的连续拖动仍合并成最后一次的值，多个共享 action 名的滑块互不挤占（#178）。

### 新增
- **文字字段支持换行**：JSON 字符串里的真实换行符（`\n`，含 `\r\n`）在 `text.content`、`callout` 正文、`list` 项、`keyvalue` 值等文字类字段里渲染为换行，不再被 HTML 空白规则折叠成空格；纯换行文本此前根本不进解析器（谓词不认 `\n`），现已修复。不引入 HTML 解析，`<br>` 仍字面显示；单行 chrome 类（nowrap）不含换行、不受影响。SKILL.md 行内标记表新增「该用什么」：多段文字写同一个字段用 `"\n"`，不要为换行拆成多个节点（#177）。
- **界面语言（i18n）**：浏览器侧全部用户可见文案改由 `en` / `zh` 两套词典驱动（`src/client/i18n/`），不再硬编码。语言解析顺序为「宿主语言偏好 → 浏览器 `navigator.languages` → 英文」；英文同时作为**逐键兜底**，因此词典缺键只会回退、绝不会把界面渲染成空白。
- **跟随 DSH 语言设置**：宿主提供 `@deepseek-ai/dsh-client-locale` 时，插件把两套词典注册到 `genui` 命名空间，并镜像宿主的当前语言（含后续切换）。该服务以**可选方式**读取、不写进 `inject`，所以不带该服务的宿主照常渲染（自动降级为浏览器探测）。
- 语言切换在已挂载的界面上**原地生效**：面板、模板中心、成就页与组件 chrome 通过 `useSyncExternalStore` 订阅语言修订号，无需刷新。

### 变更
- `DEFAULT_PANEL_SPEC` → `defaultPanelSpec()`，`GENUI_TEMPLATES` → `genuiTemplates()`：内容含可翻译文案，改为**按调用构建**，避免被模块加载时刻的语言固化。
- 模板分类改用稳定 id（`dashboard`/`data`/`flow`/`chart`/`interactive`/`quiz`/`advanced`），显示名走词典；成就仅持久化 id，名称与描述在读取时解析——切换语言不会丢失已解锁记录。
- 围栏诊断（`describeFenceFailure`，两条通道共用）同样走词典，跟随当前语言。
- 面向**模型**的文案（`[genui-action]` 提示词、注入系统提示的围栏词汇表）刻意不进词典：它属于插件与模型之间的协议，翻译它会改变模型行为而非界面语言。

## [0.11.1-preview.2] - 2026-09-16

### 新增
- DOM 通道对被拒绝的围栏给出**可见诊断**：settled 之后仍无法渲染的 dsh-ui 围栏，会在原始代码块上方显示红色诊断条（字段错误或 JSON 解析原因），原始内容保留；此前只有 `console.warn`，围栏的作者看不到失败原因（#158）。
- 可选的自修闭环 `fenceFeedback`（默认关闭，profile 配置 `fenceFeedback: true` 开启）：回复中的 dsh-ui 围栏未能渲染时，通过宿主的 `agent/turn-stopping` 边界把一条插件来源的修正请求 steer 进**同一回合**，让模型重发修正版。边界：每回合最多一次、同一围栏内容最多一次、子代理会话不触发、精确匹配 `dsh-ui` 围栏、发送前记账、取消的回合不触发（#160）。

### 修复
- 根形状判定不再被重载的 `items` 骗过：根对象带白名单 `type` 时优先按**单组件根**处理（`{"type":"steps","items":[…]}` 此前被当成信封，步骤记录逐个被丢弃后整份围栏被拒）；包装结果改为纯 spec 以免守卫二次包裹，根上的 `title` 在组件无该字段时上提为区块标题（#172）。
- `stat` 指标组 `{"type":"stat","items":[{label,value},…]}` 归一化为一行多个 `stat`（规范的多指标写法），不再丢弃该节点并连坐同围栏里合法的兄弟节点（#172）。
- `radio` / `select` / `quiz` 的 `items` 别名到 `options`，与 #175 的别名表取并集（#172）。
- 字段名错误不再让整条围栏降级为代码块：`callout.content`（模型常写 text/body）、`keyvalue.pairs`（常写 items/rows/entries）、`diff.diffs`（常写 items）、`image`/`audio`/`video.src`（常写 url）、`code`/`copy`、`quiz.question`/`options`（常写 title/choices）补进别名表，规范化后照常渲染并保留 warning（#163、#172）。
- `table` 只在给出行数据（`rows`/`data` 二维数组）而未给 `columns` 时，用首行作为表头推导列名，不再丢弃该节点；行列不齐时按 `列1…列N` 渲染，非二维体仍是契约错误（#172）。
- `list` 的单元格式写法（`[["文本"]]` 会渲染成空列表）与 `{title, description}`（正文丢失），以及 `keyvalue.pairs` 的 `[[key, value]]` 写法，统一在规范化层转成规范形状（#172）。
- 常驻提示词新增「字段名写错 = 整个围栏降级为代码块」的负例清单（callout 用 content、table 要 columns+rows、keyvalue 要 pairs），并压缩既有条目保持 #29 的 3200 字符预算。
- `validate_dsh_ui` 的丢弃诊断从「声明 N / 解析 M」升级为逐节点归因：每个被丢弃节点给出位置、类型、**已写字段**与**缺少的必填字段**（`- items[0]（callout）缺少必填字段 content；已写字段 title`），原始错误列表保留（#163）。

## [0.11.1-preview.1] - 2026-09-15

- 更新 preview 预发布验收宿主至 DSH 0.1.6-alpha.1；发布任务验证同一安装包后发布至 npm preview。

## [0.11.0] - 2026-09-15

### 新增
- 数学公式支持 `$...$`、`$$...$$`、`\(...\)`、`\[...\]`，覆盖文本、表格、标题、步骤、时间线、选项与显示标签，以及强调中的公式、矩阵、分段和多行推导（#162、#168、#169）。使用 KaTeX 渲染，保留交互原值；不提供完整 LaTeX 文档或任意宏包编译，代码、输入原值、原生下拉选项与图形引擎内部标签仍遵循各自格式。
- 提供应用嵌入入口、图形资源入口与技能文档导出；支持宿主传入初始状态、接收交互状态和配置资源地址，修复状态保存回调变化引起的重复回传（#167）。

### 修复
- 图示随宿主浅深主题即时更新配色，修正背景、高度与图例截断，移除水印序号（#152、#157）。
- 浅色卡片恢复明亮卡面，保留描边与阴影层次（#159、#166）。
- 被丢弃组件的校验结果保留具体字段错误；补齐字段速查中的类型与缺失字段（#163、#164、#168）。
- 围栏识别忽略语言标签两端空白，拒绝疑似消息容器时记录结构原因并保留原文，便于定位未渲染问题（#158、#168）。
- 常驻提示与技能明确要求正文和界面文案跟随用户语言（#165、#168）。
- 按宿主插件规范导出插件名称（#155）。
- 保留 ECharts 中有意留空的合法配置，同时继续移除不安全配置（#167）。

### 验证与体积
- 覆盖 Node.js 22/24、DSH 0.1.2-rc.1 与 0.1.5-rc.2，以及 Windows 打包检查；真实安装包验证公式、浅深主题和窄宽布局。
- 数学渲染使浏览器脚本增加约 260 KB（未压缩）。

## [0.10.0] - 2026-09-11

- CI 与发布包验收固定到 DSH 0.1.5-rc.2；保留 0.1.2-rc.1 支持下限验证。
- 入场动画完成后不再随宿主重新插入节点重放；恢复已有交互状态的组件直接展示，保留新组件的首次入场动画（#101）。
- 补充五个可渲染场景范例与短回答反例；新增行内富文本、图表按需加载、表格明细，以及图表缩放与筛选交互修复。

### 新增
- **表格列类型**：`table.types` 支持 `index` / `spark` / `ring` / `bar` / `badge` / `delta` / `num` / `group`；`table.total` 追加合计行（数值列求和）；`group` 首列渲染为**可折叠的分组标题**（chevron + 组内行数），组内行缩进并带引导线，分组内排序不会打乱结构。
- **图表形态**：`chart` 新增 `horizontal`（横向柱）与 `stacked`（series 堆叠）；`line` 支持 `series` 多序列；横向/堆叠/折线/环形图全部支持**即时自绘 tooltip**（堆叠段显示该段数值 + 合计）。
- **指标增强**：`stat.spark` 微趋势线（面积 + 末点，贴卡片下沿）；`stat.size:"hero"` 超大数字；数值与单位自动拆分（单位半字号弱化）。
- **进度组件**：`progress.variant:"ring"` 环形进度；`progress.target` 目标刻度。
- **卡片语气**：`card.tone`（info / success / warning / danger）。
- **流式骨架**：围栏正文仍在流式且尚无完整组件时显示骨架，首个组件解析后换成真组件，settle 仍不可解析则归还原始代码块。
- **采纳度审计**：`scripts/genui-usage-audit.mjs`，扫本地会话日志量化 `dsh-ui` 围栏采纳率与组件分布。

### 变更
- 设计系统 v3–v10：字号下限 12.5px、标题层级拉开、CJK 行高与字距、表格数据化（斑马纹 / 大写表头 / 首列加粗 / 带符号自动着色）；指标卡以数字为主体，单位半字号。
- 常驻系统提示加入硬触发规则与关键组件字段速查，SKILL.md 同步；`echart` 引导改为场景化（≤8 点用 `chart`，多序列/交互/大数据用 `echart`）。
- 移除早期版本引入的强调色竖条/色块，层级改由字号、留白与结构表达。

### 修复
- **分组柱状图无法渲染**：`data: []` + `series` 的合法写法被图表契约整份拒绝，导致含此类图的围栏完全不渲染。
- **图表契约**：`line` + `series` 由「拒绝」改为「支持」；`donut` 仍为单序列。
- **可视化回归脚本**：`scripts/e2e-visual.mts` 在 rc7 之后失效（宿主机路径、缺 `--profile`/`--no-open`、401 token、漏 `await`、空 profile 遮罩拦截指针事件），并新增流式骨架与 tooltip 的真实浏览器断言。


### 修复
- **插件热重载生命周期（issue #121）**：assets 路由与模型工具改由可选服务的依赖 fiber 管理；插件或服务卸载时自动注销，服务重新提供时自动注册，避免热重载残留路由导致新 fiber 启动失败。

## [0.9.9] - 2026-09-09

- 预览宿主验证更新到 DSH 0.1.5-alpha.1，正式宿主仍为 0.1.2-rc.1；安装包验证覆盖 Diff/Code/JSON 渲染及真实复制。

- 测试环境初始化不再预加载生产模块；围栏宿主由需要它的测试显式加载，图表测试可直接使用普通模块 mock（#115）。

### 兼容性
- dsh-genui 0.9.9 的 DSH 支持范围为 `^0.1.2-rc.1 || ^0.1.5-alpha.1`。使用 DSH `<=0.1.1-rc.x` 的用户请固定使用 dsh-genui `0.9.8`。

### 修复
- **Diff 组件适配 rc.1（issue #113）**：为 dsh `DiffBlock`、`CodeBlock` 与 `JsonTree` 补齐调用方负责的中文 labels，并覆盖复制交互，避免 rc.1 必填文案遗漏导致类型检查失败或界面出现 `undefined`。
- **统一 GenUI 组件协议（issue #102）**：新增 runtime schema registry，统一原生字段 alias 归一化、canonical 校验、repair 和 unknown-field 诊断；`validate_dsh_ui`、`render_ui` 与 dsh-ui fence renderer 共用同一处理流水线。`card` / `table` / `callout` / `steps` 的高频字段别名会给出 warning 后归一化，自定义 renderer 类型保持 opaque，真正被 repair 丢弃的原生节点仍会明确报错。

## [0.9.8] - 2026-09-05
### 兼容性
- 支持 DSH 0.1.2-rc.1 与 0.1.3-alpha.1：依赖范围显式允许这两个预发布系列，CI 和发布验收固定到对应官方标签。
- 真机验收使用宿主当前的可编辑输入区发送消息，删除旧文本框路径。

### 修复
- **/panel 候选按 query 前缀过滤（issue #98）**：`createPanelSlashSource` 的 `candidates` 此前无视 `req.query` 恒返回 `panel` 一项——输入与指令/技能都不匹配的 query 时，genui 组成了菜单里唯一 ready 非空的分组，宿主 `menuReduce` 的 `firstHighlight` 落到 `panel` 且后续不让位，默认高亮被抢占；此时按 Enter 走 `pick-highlighted` 会误执行 `/panel` 而非目标命令/技能。现在 query 非空且不是 `panel` 前缀（大小写不敏感）时返回空数组，该分组从菜单消失。`matchEnter` 行为不变（裸 `/panel` 回车照常认领）。

## [0.9.6] - 2026-08-28
### 兼容性
- **dsh 0.1.2-alpha.1**：真机验收改为读取新版 Web 启动时生成的一次性令牌地址，先建立浏览器登录态，再按启动图公告的不可变组合地址检查插件资源；后台启动显式使用 `--no-open`，不再误开用户浏览器。插件运行代码和宿主配置契约无需兼容层，也未修改 dsh 本体；官方标签源码构建在 Node 24.13 下完成 macOS 真机页面激活，启动图资源返回 200。Node 24.11 会令该宿主启动图为空，验收与本机入口已固定使用 24.13。

## [0.9.5] - 未发布
### 新增
- **探索成就（PR #66）**：12 个本地成就（从「初次相见」到隐藏传说「蓝图之魂」），面板 header「成就」按钮打开成就页（由 `dsh-ui` spec 自渲染，dogfooding）。埋点只统计使用事件计数（fence 渲染/交互回传/面板出现/模板试用），去重指纹以哈希形式存储，**localStorage 绝不保存消息或界面内容**；解锁时右下角 toast 提示（3.6s 自动消退），隐藏成就在解锁前显示「？」。

## [0.9.4] - 未发布
### 新增
- **GenUI 模板中心（PR #66，新手引导）**：面板 header 新增「模板」按钮，打开分类模板抽屉（11 个示例：仪表盘/对比表/引导步骤/测验/趋势图/标签页/清单/FAQ/架构图/3D 场景/文件树）。每个模板支持内嵌实时预览（demo spec 由 GenUI 自身渲染）、「试用」（把自然语言指令插入 composer 草稿，走 `conversation.input.for` 标准通道）与「复制指令」；首次出现面板内容时显示一次性 6 秒提示（localStorage 幂等）。

## [0.9.3] - 2026-08-27
### 发布
- **首次经 GitHub Actions 自动发布到 npm（issue #59，PR #61）**：新增 `.github/workflows/release.yml`——GitHub Release 发布时以 OIDC Trusted Publishing 构建并推送 npm（无需仓库内存放 NPM_TOKEN），tag 与 `package.json` 版本强校验，发布前完整执行 `pnpm run check` + verify-pack + lib 一致性门禁；含防回退保护：目标版本低于已发布 `latest` 时拒绝发布。DSH Desktop 插件市场从此可直接安装/更新精确版本。

### 修复
- **quiz 字符串选项兼容（PR #60）**：选项为字符串时按文本判定 answer；无法恢复出合法选项的 quiz 节点整体丢弃而非渲染残缺 UI。
- **表格入场动画闪屏修复（PR #56）**：reveal 动画结束后释放 transform，悬停高亮不再触发整卡重绘闪烁。
- **plot 滚轮缩放不再穿透（PR #64）**：绘图区滚轮缩放时锁定事件，外层对话框不再跟随滚动。
- **窄卡片评分布局（PR #65）**：判题行纵向堆叠，答案在窄卡片中保持可读。
- **copy 芯片剪贴板回退（PR #51）**：剪贴板写入被拒后重试回退通道，仅真实写入成功才播报「已复制」。

## [0.9.2] - 2026-08-24
### 文档
- 在中英文 README 中补充原生 `npm install @changfenhuang/dsh-genui` 命令，并明确它只添加 Node 依赖；安装并激活 DSH 插件仍使用 `dsh plugin add`。
- 修正 npm 包已经公开后仍把 404 解释为“尚未发布”的过时提示；产品站安装命令同步改为 npm 公开包。

## [0.9.1] - 2026-08-22
### 新增
- **编辑级 `diagram` 组件（diagram-design 移植，PR #9）**：白名单新增 `diagram` 节点——27 种 kind（architecture/flowchart/sequence/state/er/timeline/swimlane/quadrant/radar/loop 等）、正交连接器、语义 token 主题（light/dark/editorial 变体）、dotted-paper 底纹、Zone 分组（≤3 个虚线容器 + mono eyebrow 标签）、64px 节点排版与底部 Legend 色板条。复杂度预算由 guard 强制（节点/边/焦点上限），坐标取整 4px 网格、重复 id 自愈、主题色安全校验；`figcaption` 与 SVG `<title>` 分离 id，`aria-labelledby` 稳定指向 `<title>`。

## [0.9.0] - 2026-08-17
### 新增
- **ECharts 集成组件**：新增 `echart` 节点类型，支持模型输出完整 ECharts 图表。两种模式：
  - **Preset 简写**（`preset` + `data`/`series`）：与 `chart` 节点同构的数据格式，模型只需改 `type` 为 `echart` 并加 `preset`（`bar`/`line`/`area`/`pie`/`scatter`）即可升级到 ECharts 渲染；
  - **Full option 逃生舱**（`option` 字段）：直传 ECharts `EChartsCoreOption`，支持 dataZoom、visualMap 等高级特性。
  - ECharts 引擎按需懒加载（`lib/assets/echarts.js`，~1MB），不进主 client bundle。
### 安全
- **full option XSS 防护**：`sanitizeEChartOption` 强制覆盖 `tooltip.renderMode: 'richText'`（ECharts 默认 `'html'` 模式经 `innerHTML` 写入 tooltip，是模型输出的 XSS 向量）；同时过滤所有字符串中的 HTML/脚本注入模式（`<script`、`on[a-z]+=`、`javascript:`、`<img` 等）与 `url()` 外带通道。
- **full option 资源预算**：新增 `maxEChartArrayLen: 500`（单数组上限）与 `maxEChartOptionNodes: 2000`（总遍历条目预算），防止模型输出几十万数据点卡住渲染。
### 修复
- **preset `scatter` 数据映射**：xAxis 从 `type: 'value'`（非数字 label 如「一月」画不出来）改为 `type: 'category'`，data 映射从 `[label, value]` 改为 `value`。
- **懒加载期间 spec 更新丢失**：update effect 依赖加入 `status`，引擎加载完成（`loading → ready`）时重新应用最新 option，避免流式渲染中 spec 变更被旧 option 覆盖。
- **preset tooltip `renderMode`**：所有 preset 路径的 tooltip 统一设为 `richText`，与 full option 安全姿态对齐。
- **preset `series[].color` 对齐**：bar/line/area preset 现在尊重 `series[].color`（与 `chart` 节点行为一致）。
### 无障碍
- ECharts 画布容器添加 `role="img"` 与 `aria-label`（与 PlotBlock 对齐）。
### 可观测性
- ECharts 渲染失败时 `console.warn` 输出诊断信息（asset 404 / 引擎注册失败 / option 异常），遵循「静默失败必须可观测」约定。
### 构建
- `tsdown.config.ts` 的 `assetConfig` 签名放宽为 `'mermaid' | 'three' | 'echarts'`；`asset-loader.ts` 的 `@param` 注释同步三资产。
- `scripts/verify-pack.mjs` 必查列表新增 `lib/assets/echarts.js`（issue #15 发布规范）。
### 测试
- 新增 `tests/genui-echart-guard.spec.ts`：preset 白名单、height 100–800、option 深度/数组/节点预算、函数/url()/HTML 过滤、非法节点拒绝。
- 新增 `tests/genui-echart.spec.tsx`：preset 五种形态渲染容器、error fallback、option 优先于 preset、标题与高度、scatter 中文 label。
- **guard 容错升级 + validate_dsh_ui 丢弃告警（issue #42）**：table 自愈对象形态（`{title,key}` antd 风格列提取表头、`rows`/`data` 对象数组按列键展平为二维行，非标量单元格字符串化保对齐）；tabs 接受 `content` 作 `items` 别名（数组或单组件）；`countGenuiNodes` 补齐 row/col/grid/card 容器递归（此前计数偏低，掩盖丢弃）；`validate_dsh_ui` 新增声明数 vs 解析数对比（`countDeclaredGenuiNodes` + 白名单过滤，避开 file-tree `{type:'file'}` 误报），声明多于解析时返回 ❌ 并给出丢弃数量与常见原因，不再对半空树绿灯放行。

## [0.20.0] - 2026-12-21

- 使用统计默认开启。主人首次打开或升级时显示一次说明，可直接关闭。设置页只保留一个即时生效的上报开关，延续旧版明确关闭或仅在本机统计的选择。关闭时丢弃待发计数。
- 区分卡片挂载、进入前台视口、操作控件和发送动作。空白点击、打开导出菜单不再计入卡片交互。新增首次观察和已知升级计数。
- 仅上报分类计数、随机安装标识、系统类型和插件版本，开发者保留 90 天。本机统计保留 30 天。详见[统计与隐私说明](docs/usage.md)。

## [0.19.0] - 2026-12-21
### 修复
- **GenUI skill 自动进入会话目录**：Host 插件在公开 skill registry 到场时注册包内 `SKILL.md`，新会话可直接发现 `genui`，无需用户复制文件；插件卸载同步移除该 runtime skill。
- **chart 字段错误不再静默变成柱图**：常驻 prompt 携带紧凑 `kind/data` 签名；`validate_dsh_ui` 与 `render_ui` 共同拒绝 `variant`、非法 kind、非字符串 label 和非有限数字 value，且保留未知扩展字段。

### 发布
- npm 发布作用域改为个人账号 `@changfenhuang/dsh-genui`；GitHub 仓库继续保留在 `omdsh-dev` 组织。同步更新运行时模块标识、资源路由、安装脚本、文档和测试，不保留旧 npm 名称兼容层。
- **正式版与测试版分流**：发布版本带预发布后缀时必须勾选 GitHub Pre-release，并只进入 npm `next`；无后缀版本只能作为正式 Release 进入 `latest`。CI 与发布验收固定覆盖 `dsh-v0.1.1-rc.2` / `dsh-v0.1.2-alpha.1`，不再跟随可变的宿主开发分支。

### 兼容性
- **dsh 0.1.0-rc.8**：对齐全部宿主 peer 依赖并补齐实际使用的 conversation、input-trigger、session 直接声明；改用 ui-tool 的公开客户端入口，测试和构建不再读取本机旧源码快照。`tsc`、`tsdown`、Vitest 全通过（316 passed / 104 skipped，0 失败）。
- **peer 范围放宽至 0.1.1-rc 系列（PR #41）**：strict semver 下 prerelease 版本仅在范围含相同 `major.minor.patch` 元组的比较子时才匹配，`^0.1.0-rc.8` 因此不满足宿主 `0.1.1-rc.1`（marketplace/健康检查误报 unmet peer）。全部 `@deepseek-ai/dsh-*` peer/dev 范围放宽为 `^0.1.0-rc.8 || >=0.1.1-rc.0 <0.2.0`：保留 rc.8 API 下限、覆盖整个 0.1.1-rc 列车与后续 0.1.x 稳定版、仍排除 0.2.0；pnpm-lock 随新范围重算。
- **dsh 0.1.1-rc.2**：使用完整 rc.2 宿主依赖验证公开客户端入口、DOM 围栏渲染和面板操作契约；无需增加兼容层，类型检查、构建及 Vitest 全通过（379 passed / 104 skipped，0 失败），并在 rc.2 真实 Web 页面确认客户端激活与资源加载。
### 新增
- **原生音视频组件（issue #35）**：白名单新增 `audio` / `video`，直接播放工具通过 http(s) 或同源相对地址暴露的媒体；两者固定使用原生控制器且不自动播放，支持循环，视频另支持封面、初始静音和 16:9 / 4:3 / 1:1 / 9:16 比例，加载失败原位提示。危险或本地协议被丢弃，未增加播放器依赖。
- **视觉 E2E 脚本（无需模型 key）**：新增 `scripts/e2e-visual.mts`——真实 dsh web + link 安装 → DOM 通道注入组件画廊 → headless Chrome 全页截图 + 本地交互（排序/判题/折叠/对齐）硬断言。与 `e2e.mjs`（需要 DEEPSEEK_API_KEY 的模型闭环）互补，样式/组件改动后一条命令做视觉回归。
### 优化
- **纯展示节点 memo 化**：table/chart/plot/callout/steps/keyvalue/diff/json/code/timeline/file-tree/breadcrumb/quiz/mermaid/scene3d/copy/audio/video 全部包上 `React.memo`——在块内某个输入框打字、单选或交卷时，这些静态兄弟节点不再整树重渲染（spec 节点是稳定引用，默认浅比较即可命中）。tabs/accordion 透传 answers 状态，保持不 memo。
### 强化
- **表格数值感知排序升级**：单元格解析从「裸 `Number()`」升级为 `parseSortableNumber`——支持千分位（`1,234` / 全角 `1，234`）、`k/m/b` 后缀、中文 `万/亿`、`%`、`¥/$/€/£` 前缀、负数；混合列（含非数值单元格）确定性排序：数值在前、文本在后。此前 `'1.2k'` 和 `'950'` 按字典序比较（1.2k < 950 错误）。
- **数值列自动右对齐**：整列单元格都可解析为数值时，该列表头与单元格右对齐 + tabular-nums——数据列与文本列一眼可分。
- **donut 中心总数取整**：非整数合计显示一位小数（`3.3 + 6.6` 曾因浮点显示 `9.899999999999999`，现显示 `9.9`）。
### 美化
- 表格行 hover 高亮、激活排序列表头提亮、排序按钮按压反馈；柱/分组柱/环图扇区/折线点 hover 提亮；进度条顶部微光泽；按钮/复制芯片按压下沉 1px；tabs/accordion 头部 hover 过渡；细滚动条（tableWrap/fileTree/mermaid/panelBody，Firefox + WebKit 双通道）。
- 焦点环补全：checkbox/radio/slider 获得与 input/textarea 一致的 2px accent 焦点环（键盘可达性）。
- `prefers-reduced-motion` 扩展：已触发 chip 动画、进度条/柱图过渡、开关动画一并关闭。
### 可访问性
- 「✓ 已触发」「已复制」确认由视觉隐藏的 `role="status"` 活动区域播报（按钮内容是屏幕阅读器的原子内容，内部活动区域不会播报——播报点放在按钮外的隐藏兄弟节点）。
### 测试
- 新增 `genui-table-smart-sort.spec.tsx`（14 用例）：`parseSortableNumber` 单位解析、装饰值数值排序、混合列确定性、数值列右对齐类名、donut 合计取整、复制/已触发状态播报。
- `install-script.spec.ts` 两个 describe 套件级 timeout 提升到 30s——真实 shell 用例在全量并行时偶发 5s 超时（单跑即过），已消除抖动。
### 诊断
- **客户端激活标记（issue #33）**：两条渲染通道启动时统一打印 `[genui] client active; fence-channel=registry|dom`；文档明确区分“client.js 下载成功”与“客户端入口真正激活”，并列出宿主必须提供的 `slots` / `sessions` 服务和包身份对齐项。
### 修复
- **模型输出缺 `graph TD` 声明时 mermaid 直接降级（本地验证）**：chat 助手生成的流程图常省略首行图类型声明（如 `A[高帧率摄像头 120-240fps] --> B[...]`），此前在渲染前就被白名单门禁拒绝 → 组件直接显示「图语法有误，已降级显示源码」。新增纯函数 `ensureFlowchartKind`（mermaid-safe.ts）：首 token 非已声明 `graph`/`flowchart` 且正文含流程图边（`-->`/`==>`/`-.->`，负向前瞻排除时序图 `-->>` 消息）时自动补 `graph TD` 再渲染；已声明种类、时序图/饼图正文、纯文本一律原样放行——不猜类型。`renderMermaid`（mermaid-core.ts）在种类门禁处接入该修复，其它图类型行为不变。
### 测试
- 21 → 29（+8 `ensureFlowchartKind`：缺声明补全 / 多行粗线虚线 / 已声明 graph、flowchart 不动 / 时序图 `-->>` 不误判 / pie 等已声明种类不动 / 纯文本不动 / 首尾空白 trim）；全量 296 passed / 104 skipped、0 新增失败（14 项失败为本机 Windows 环境既有项：install-script `chmod` 与 skill-md yaml 版本，基线复现一致，与本次变更无关）。
- **对象数组 options 归一化为字符串（PR #43）**：模型有时把 `ask_user_question` 的 `{label,description}` 对象数组格式误用到 select/radio 的 `options`——`repairStrings` 此前只收字符串、对象元素静默丢弃，radio/select 渲染 0 个选项的空白列表。现在对象元素按 `label → value → title → JSON.stringify` 提取可读文本；select/radio options、table columns、submit.groups、breadcrumb items 五处 `repairStrings` 调用点同时受益，纯字符串路径不变。

## [0.8.7] - 2026-08-18
### 兼容性
- **dsh 0.1.0-rc.7 适配核查（无需代码改动）**：rc.6 → rc.7 为全部 `dsh-*` 包整体平移升版，依赖树无增删、`@deepseek-ai/cordis` 保持 `^4.0.1`；peerDeps `^0.1.0-rc.6` 经 semver 验证已覆盖 rc.7。以 rc.7 发布包重跑 `tsc` + `tsdown` + `vitest`：287 passed / 102 skipped、0 失败，`lib` 产物与 rc.6 构建逐字节一致。rc.7 相关 API 变化仅 `dsh-client-ui-primitives` 新增 `useDismissOnOutsidePointer`（纯增量导出，本插件未使用）。

## [0.8.6] - 2026-08-16
### 修复
- **原版 DSH（0.1.0-rc.6）壳上 dsh-ui 围栏全部静默不渲染**：client 入口硬注入声明 `inject: ['slots','sessions','inputTriggers']` 把 `inputTriggers` 当成了激活前置——但 cordis 的 `inject` 是**硬激活门控**：声明的服务永不出现（原版 DSH 壳没有任何插件提供 `inputTriggers` 服务，仅有 vision-toolkit 以 `ctx.inject()` 可选订阅）→ fiber 永久停在 waiting、`apply()` 永不执行 → 渲染器整体未启动：围栏保持代码块、控制台零报错。修复：从硬注入列表移除 `inputTriggers`，`/panel` 改为 `ctx.inject(['inputTriggers'], …)` **可选订阅**（服务与 slots/sessions 由不同 bundle 并发提供，任意到场顺序都能正确注册；缺失时仅不注册 `/panel`，渲染不受影响）；带该服务的宿主行为不变，原版壳上 GenUI 恢复渲染
- **单组件根围栏被静默拒绝（JSON 有效却永远保持代码块）**：`parsePartialGenuiSpec` / `repairGenuiSpec` / `validateGenuiSpec` 三处入口都强制根节点必须带 `items` 数组——而注入的围栏词汇表把单组件（`{"type":"callout",…}` 直接作根）列为合法写法 → 这类围栏 JSON 完全有效、渲染器却拒绝：DOM 通道报一次「does not parse」后保持代码块（控制台有告警，页面无效果）。修复：新增 `wrapSingleComponentRoot`（spec.ts），单组件根自动包裹为 `col`（`panel`/`append` 提升到包裹层，面板路由不受影响），解析/修复/校验三条路径统一归一化，渲染器与 `validate_dsh_ui` 工具行为一致
- **DOM 通道偶发整条最终回答消失（issue #19）**：DOM 通道此前「先 `display:none` 原始块、再挂载替代组件」——挂载一旦失败原始围栏已被隐藏且无替代物（围栏恰为整条回答内容时即整条空白）；且结构兜底只认「标签 `dsh-ui` + 含 `<pre>`」，消息级容器若满足这两点会被整体隐藏（issue #13 的残余变体）。修复：① 先挂载成功再隐藏，任何挂载/重渲染失败清理现场并保留原始代码块（一次性 `[dsh-genui]` 告警）；② 候选表面必须满足「banner + 单一 `<pre>` 代码体」结构，含段落/列表/多个代码体的消息容器直接跳过并告警；③ 宿主抹掉替代容器内容时原地重建 root，宿主换块留下孤儿容器时立即移除并接管新块
### 新增
- **会话面板 ✕ 关闭按钮（issue #23）**：面板头部右端新增 ✕，复用 `/panel clear` 同一本地覆盖 `setLocalPanel(sessionId, null)`——原地卸载、写入 localStorage（刷新保持关闭）、订阅者同步，无导航无刷新；`/panel` 或新 `panel:true` 围栏照常重开
### 测试
- 回归钉更新（数量不变）：`dom-fence.spec.tsx` 的注入列表断言改为 `['sessions','slots']`——原断言含 `inputTriggers`，与硬激活门控语义冲突（见上条修复说明），注释附原因；jsdom 端到端补充验证：DOM 通道在无 `inputTriggers` 的宿主上发现围栏并渲染 callout/chart
- 370 → 380（+10：genui-guard +7（单组件根包裹/panel-append 提升/非组件拒绝/幂等/校验通过/parseGenuiSpec 包裹/垃圾拒绝）、genui-partial +3（单组件根包裹/panel-append 提升/非组件拒绝））；本地环境其余失败均为宿主源码树依赖（install-script chmod / skill-md yaml 版本），与本次变更无关
- 380 → 389（+6：dom-fence +5（issue #19：消息容器不接管/内容被抹自愈/孤儿容器移除/挂载失败保留原始块/防御告警恰一次）、genui-panel +1（issue #23：✕ 关闭 → 快照清空 + localStorage 持久化 → 重开））；全量 287 passed / 102 skipped 0 失败，CI Node 22 + 24 双绿，plugin_check 维持 1 error / 1 warning 基线（均为已知非本仓库可修项）

## [0.8.5] - 2026-08-16
### 发布
- **发布规范对齐 `plugin_check`（issue #15）**：
  - 新增 bundle 源码入口 `src/index.ts`（`import type {}` 先引入 dsh client runtime 的 cordis Context 增广再重导出 `src/plugin/index`，规避 TS 5.9 从根入口进入时全局增广顺序不稳定的类型错误）；tsdown node 入口改为命名入口 `{ index: 'src/index.ts', invariant: 'src/plugin/invariant.ts' }` 并固定 `entryFileNames`，保持发布布局 `lib/index.js` + `lib/invariant.js` 不变；
  - `tsconfig`：`outDir` 改为 `lib`（与 `main` 的 `lib/` 前缀对齐）、新增 `declarationDir: "lib/types"`（类型输出布局不变）、显式 `types: ["node"]`（devDependencies 同步补 `@types/node`，消除隐式 Node 类型依赖）；
  - `files` 增补 `lib`、`src` 目录声明；新增 `scripts.prepack = pnpm run build`，发布 tarball 前强制重建 lib，clean checkout 可复现发布产物。
  - 已知非本仓库可修项：`plugin_check` 的 org-name 政策目前只放行 `@deepseek-ai/*`/`@dsh-external/*`/`dsh-*`，`@omdsh-dev/dsh-genui` 为社区组织公开发布名，保持不变；其 `missing-peer: cordis` 提示基于旧 cordis 键名，本包实际依赖 `@deepseek-ai/cordis@^4.0.1`，不添加幻影 peer。
### 测试
- 全量 373 项（271 passed / 102 skipped）0 失败；`plugin_check` 从 3 errors / 4 warnings 收敛为 1 error / 1 warning（仅剩上述命名政策与旧 peer 键提示）。

## [0.8.4] - 2026-08-16
### 修复
- **genui 与普通代码块共存时整条消息被吞（issue #13）**：同一消息容器里 `dsh-ui` 围栏和 python/ts/bash 等普通代码块共存时，DOM 通道的结构兜底从普通代码块的 `<pre>` 向上回溯，越过它自己的 `.md-code-block` 把共享的 `.markdown` 根容器误判为「dsh-ui 围栏」→ 整条消息 `display:none`、只剩 GenUI，普通代码块丢失。修复两层：① 兜底循环跳过已由已知表面选择器命中的 `<pre>`（这些块已处理，不再向上回溯）；② 标签判定不认领「属于嵌套已知代码块」的 banner（`owner !== block` 即跳过），共享容器不能再通过嵌套围栏的标签自证。未知类名表面的结构兜底能力保持不变（回归测试覆盖：未知表面 + 已知 python 块并存时仍照常渲染）
### 测试
- 275 → 278（+3 issue #13 回归：dsh-ui + python 并存时 dsh-ui 正常接管、python 与共享根容器不被隐藏/接管且无漂移误报；同根两个 dsh-ui 块各自渲染、面板 fold 以第二个为准；未知表面 + 已知 python 块并存时兜底仍生效）

## [0.8.3] - 2026-08-14
### 修复
- **DOM 通道在异形宿主上静默不渲染（issue #6）**：DOM 通道的围栏发现此前依赖单一表面契约——选择器只认 `.md-code-block`，语言标签只认 banner 里的**叶子 `div`**。部分 DSH 0.1.0-rc.6 部署（deepsuite 风格渲染栈）把围栏渲染成 `.code-block` / `.code-block-small`，标签是 `span`，正文还可能被 content div 包裹 → 插件完全找不到围栏：保持代码块、控制台零报错（与报告完全一致）。修复为**多表面发现**：
  - 选择器并集 `.md-code-block, .code-block, .code-block-small`（最外层去重，修饰类子元素不会双计）；
  - **结构兜底**：任何 banner 叶子元素文本恰为 `dsh-ui`（div/span 均可、且必须在 `<pre>` 正文之外——代码体里出现 `dsh-ui` 字面量不得误判）且含 `<pre>` 的元素都会被识别为围栏表面，未知类名的宿主照样渲染；
  - **漂移诊断**：结构兜底命中未知类名时一次性 `console.warn`（`[dsh-genui]` 前缀，每次安装一条），「静默失败」不再可能无迹可查；
  - 已知类名表面保留完整流式能力（按内容流式接管 + 落定标签复核）；未知类名表面在标签出现（落定）后立即渲染，不丢内容。
### 测试
- 268 → 275（+7 多表面回归：`.code-block` 接管（span 标签 + 包裹正文）/`.code-block-small` 接管/未知类名结构兜底 + 漂移告警恰好一次/代码体含 `dsh-ui` 字面量不误判/嵌套修饰类只接管最外层/同行两个异形围栏各自渲染且身份不折叠/异形表面流式接管与落定复核）；370 全绿

## [0.8.2] - 2026-08-14
### 修复
- **页面刷新后面板 dock 冻结（issue #4）**：宿主 anchor key 格式为 `<kindlen>:<kind><id>`（assistant step 的 id 是 `<turn>:<step>`，如 `14:assistant-step3:0`）。DOM 通道 `anchorSeqOf` 旧实现取 key 里**第一个数字 = kind 名称长度常量**（所有 assistant step 都是同一个值）→ 面板 store 的持久化重放屏障（刷新后 replayBarrier = 持久化 maxSeenSeq = 该常量）拒绝一切新 panel 围栏：dock 停在旧快照、`[genui-action]` 还活着、控制台零日志；清 `localStorage['dsh.genui.panel']` 恢复但刷新复发（与报告完全一致）。修复：`anchorSeqOf` 改从 assistant-step key 解析 `<turn>:<step>`，seq = `turn*1000+step`（随消息顺序严格单调，刷新后新消息必然大于持久化屏障）；非 assistant 行 / 无锚点（Safari）行保留文档序兜底。同类隐患一并修复：`/panel` 本地覆盖的 localBarrier 同样依赖该 seq，此前也会冻结后续更新
- **面板静默拒绝可观测（issue #4 建议 3）**：`applyPanelOperation` 的 barrier 拒绝路径加一次性 `console.warn`（`[genui] 面板操作被重放屏障拒绝…`，每 source 每页面会话一条；预算 overflow 后置 append 拒绝仍走既有的 budget 诊断，不重复告警）；`clearSessionPanel` 同步清理 blocked 诊断集
### 测试
- 263 → 266（+3：DOM 通道刷新回归「turn 2/3 面板 → 模拟刷新 → 历史重放保持旧快照 → turn 4 新围栏更新 dock」（旧代码上该测试失败于 `expected '面板B' to be '面板C'`，精确复现报告症状）/同 turn 内 step 单调性；panel-store 屏障拒绝告警一次/条）；363 全绿

## [0.8.1] - 2026-08-14
### 修复
- **Safari 围栏全部静默丢失（issue #1）**：Safari 宿主渲染消息行时不带 `data-chat-anchor-key`（该属性是 React key 派生值，key 为 undefined 时 React 直接不渲染该属性；Chrome 同页 14 个代码块全有锚点、Safari 0 个）→ DOM 通道 `rowOf` 落空 → 每个 `dsh-ui` 围栏在静默 return 点被放弃，控制台零报错。修复：行解析降级链 `[data-chat-anchor-key]` → `[data-chat-flow-key]/[data-chat-flow-kind]`（宿主同一行 div 上的路由属性，kind 与 key 相互独立、可幸存）→ 代码块自身（身份降级为 `dom:unknown:<序数>`，`contextOf` 的 `?? 'unknown'` 分支本就存在）；`fenceIndexOf` 在无行兜底时改按全文档已落定 dsh-ui 块的序数计数，同行兄弟围栏不会撞同一个 `dom:unknown:N`；`anchorSeqOf` 文档序兜底改用联合选择器（锚点行 + flow 行），无锚点行仍得单调 seq 估计。**所有静默 return 点加一次性 `console.warn`（`[dsh-genui]` 前缀，WeakSet 每块一次，1s sweep 不刷屏）**：无锚点降级、落定空体、落定不可修复体各一条诊断
### 测试
- 258 → 263（+5 DOM 通道 Safari 回归：无锚点行渲染/无行直接挂 body/同无锚点行兄弟围栏身份不折叠（面板 fold 以第二个 replace 为准）/无锚点一次告警且锚点行跨 sweep 静默/落定坏体一次告警）；360 全绿

## [0.8.0] - 2026-08-13
### 发布
- **OSS 开源首发**：DSH 正式开源后 `dsh-genui` 随生态开放——仓库迁移至 `omdsh-dev` 组织并公开（topics 保持 `dsh`、`dsh-plugin`）；包名定为 **`@omdsh-dev/dsh-genui`**（与 GitHub 组织 `omdsh-dev` 对齐；`@deepseek-ai` 为官方 scope，第三方插件不再占用），移除 `private: true`，准备公开发布
- **发布前最终改名**：初版 OSS 包名 `@dsh-external/dsh-genui` → **`@omdsh-dev/dsh-genui`**（与仓库组织一致）；运行时硬编码三处（`PACKAGE_NAME`/`ASSET_ROUTE_PATH`/`PLUGIN_ID`）、cordis.patch.yml、README/安装脚本/e2e/测试同步改名，253 测试全绿
- **文档全面转公开**：README/安装脚本/e2e 同步更新——npm 组织尚未创建前以公开 git URL 安装为准，无需 gh/npm 登录或内测资格；双通道渲染描述不再依赖内测快照名
- **peerDeps 对齐 rc.6（0.1.0）+ cordis 4.0.1 稳定版**：8 个 `dsh-*` peer 包 `^0.0.1-rc.1 → ^0.1.0-rc.6`、`@deepseek-ai/cordis` `^4.0.1-rc.1 → ^4.0.1`；代码零改动（运行时值 import 仅 cordis + dsh-client-ui-primitives，其余均 type-only），rc.6 类型下编译与 253 测试全绿；`pnpm-workspace.yaml` 补 63 条 `minimumReleaseAgeExclude`（rc.6 发布未满 pnpm supply-chain 最小年龄，消费者安装必需的白名单）
- **跨机器构建可复现**：CSS Modules 哈希只使用仓库内相对路径，不再混入 `/Users/...` 或 `/home/runner/...`；macOS 与 GitHub Linux 对同一源码生成相同 `lib/client.js`

## [0.7.2] - 2026-08-13
### 发布
- **仓库随 0813 内测收编维持组织内私有**：`dsh-genui` 保持在 `dsh-external` 组织（个人账号迁移已回滚；组织成员可见、对外私有），GitHub topics 补上内测群要求的 `dsh`、`dsh-plugin`（原有 `marisa-plugin`/`web-ui`/`generative-ui` 保留）；README/安装脚本/e2e 中安装与 clone URL、私有仓库前提说明同步更新（私有仓库需 gh 登录）
- **发布渠道红线落地**：package.json 设 `private: true`（`npm/pnpm publish` 被硬拒绝）；npm 上无任何已发布版本（`@deepseek-ai/dsh-genui` / `dsh-genui` 均 404）；分发只走私有 Git URL，不发布 npm/Workshop 等任何公开渠道
### 修复
- **流式渲染回归（0812-final 宿主）**：0812-final 快照移除了 fence-registry 扩展点，插件降级 DOM 通道后只等 `data-streaming` 落定才挂载——dsh-ui 围栏要等整段回复写完才渲染。DOM 通道升级为流式接管：首个完成组件即挂载、正文增长实时重渲染、pre-paint 手术修复（宿主 React 重渲染抹掉外来容器/重置隐藏时在绘制前补回，防原始 JSON 闪回）、settle 转换才带稳定 source 身份发布面板与持久状态；**流式期间宿主不渲染语言标签**（MarkdownText 传 `lang={streaming ? undefined : lang}`），改为按内容识别围栏（partial 解析出 GenUI 组件树即接管），settle 后按标签复核（误识别的其他语言围栏自动还原为代码块）；新增 6 个流式回归测试（流式即挂载/无完成组件保持代码块/面板 settle 后发布/宿主重渲染自愈/空标签内容识别/异语言 settle 还原）

### 新增
- **DOM 渲染通道（纯插件化）**：fence 渲染改为双模——宿主提供 fence-registry 扩展点（契约线）时走原 registry 通道；原版 DSH（无扩展点）时启用 DOM 观察通道：MutationObserver 盯会话内 `.md-code-block`（稳定类名），`[data-streaming]` 落定后按语言标签找到 `dsh-ui` 围栏，解析 JSON 并以插件自有 React 根挂载同一套渲染管线（react-dom/client 平台模块）；原始代码块隐藏保留以承接流式更新，卸载/分支切换自动还原。**零宿主代码改动：原版快照 + 本插件即可用**，同时兼容契约线宿主（自动探测选择）
- **动作上下文插件本地化**：`GenuiActionContext`/`useGenuiAction` 不再依赖宿主导出（原版无此导出）——宿主提供时沿用宿主上下文实例（MarkdownText 注入的 sendGenuiAction 无缝到达），否则回退插件本地上下文；DOM 通道以 `ctx.sessions.scope().get('conversation').send()` 转发 `[genui-action]`（与宿主版消息模板逐字一致）
- **DOM 通道稳定身份**：sourceId = `dom:<data-chat-anchor-key>:<围栏序数>`，order 取锚点键数字段（缺省按行序），面板去重与 durable state 键在无宿主 context 时依旧稳定
### 修改
- fence 渲染管线抽到 `src/client/fence-render.tsx`（registry 与 DOM 两通道共用）；renderGenuiFence 语义不变（不可修复体仍渲染 FenceFallback）
- tsdown externals 增加 `react-dom/client`（平台模块表已有，零体积）
- vitest 别名修正 `dsh-invariants` → `packages/runtime-diagnostics/invariants`（0812-final 线路径）
### 测试
- 355 全绿（+13 DOM 通道：挂载/语言过滤/落定门控/坏体保块/动作转发(300ms 防抖)/panel 发布/卸载还原/无会话渲染 + 6 个流式回归）；registry 通道测试经 setup 特征门控在两条宿主线上均可运行


## [0.7.1] - 2026-08-13
### 修改
- **适配 0812 宿主契约线**：/panel 斜杠命令源从 `ctx.slash`（ui-slash，0812 线上已移除）迁到 `ctx.inputTriggers`（ui-input-trigger 的 `InputTriggerSource`：candidates(session, req) / onPick(pick) / matchEnter(session, line, signal) / submit(args, actx)）；client inject 同步改为 `['slots','sessions','inputTriggers']`
- **tsconfig 宿主类型路径**：`dsh-invariants` → `packages/runtime-diagnostics/invariants`，ui-slash 类型路径 → `packages/client/ui-input-trigger`

### 修复
- **mermaid 管道边标签含方括号解析失败**：`-->|文本 [x]|` 的 `[` `]` 会被当节点语法 → Parse error → 降级显示源码（实测案例 `-->|6. 用户交互 → [genui-action]|`）。`repairMermaidSource` 新增 pipe 标签掩码 + 引号化（`|"文本 [x]"|`，渲染时不显示引号）；已引号、无方括号、节点标签内的管道字符均不受影响


## [0.7.0] - 2026-08-13
### 新增
- **图表 hover 提示**：柱状图/分组柱（title 属性带系列名+数值）、环图与折线图（SVG `<title>` 元素）——悬停可见精确值，零依赖
- **validate_dsh_ui 返回修复版 JSON**：坏 JSON 可修复时（引号/尾随逗号/缺失闭合符），❌ 回复直接附上自动修复后的正文，模型照抄即可，不再手重写（重写是下一个错别字的来源）；fence-repair 逻辑抽到共享模块 src/shared/fence-repair.ts，node 工具与客户端渲染器共用同一实现；tier-2 扫描改为单次统一修复（此前 tier-1 部分修复成果在整体解析失败时被丢弃，叠加缺陷无法合并修复）
- **slider 表单节点**：数值滑块（min/max/step/value/label），带 `id` 跨刷新持久化并进 submit 的 `fields` 收集；拖拽经防抖合并成一次 action；提示词与 SKILL 同步
- **表格本地排序**：表头点击 升序 → 降序 → 还原（数值感知比较 + aria-sort 状态），local-first 零往返
- **plot 系列画法**：series 支持 `kind: line|area|scatter`——area 填色到基线、scatter 散点；提示词与 SKILL 同步
- **面板跨重启持久化**：面板快照 + /panel 本地覆盖持久化到 localStorage（每会话条目、LRU 上限 50），刷新/重开会话秒级恢复、/panel clear 永久生效
- **资产空闲预取**：boot 时注入 `<link rel=prefetch>` 低优先级预取 mermaid/three 资产，首个图通常命中热缓存

### 修复
- **历史滚动重放重复折叠**：被后续 replace 裁掉的旧 append，在滚动历史重新挂载卡片时会再次合并进面板——新增 seen 去重注册表（所有处理过的 sourceId 幂等），并引入持久化重放 barrier（水合后 ≤ 持久化 maxSeenSeq 的旧重放一律死）
- **tier-1/tier-2 组合缺陷不可修复**：尾随逗号 + 缺闭合符并存的坏体此前修不好，统一扫描后一次修复

### 修改
- **GenuiBlock 按族拆分**：1,620 行单文件拆为 blocks/{state,basic,charts,forms,advanced,render-node} + 薄壳 GenuiBlock（状态/防抖/持久化），类型循环通过 state 模块打破，行为零变化（全量测试保绿）
- 提示词与 SKILL 同步 slider/plot kind/表格排序/验证器修复版语义

### 测试
- 315 → 335（+20）：图表提示、slider 三态、表格排序三态、plot 三种画法、预取幂等、validate 修复版返回、面板持久化/水合/重放 barrier、消费后重放不再折叠

## [0.6.0] - 2026-08-13
### 修复
- **SKILL.md frontmatter 从安装起就解析失败**：description 里含 `: ` 序列（`charts: callouts`、`prose: 要点`），被宿主 yaml 解析器判为紧凑嵌套映射 → 技能被 skill-local 静默忽略 → 会话技能目录从不显示 genui、`skill` 工具一直报 "unknown or no longer available"。修复：description 加 YAML 双引号。技能目录是每步活刷新的（digest 机制），修复即刻生效无需重启。新增 `tests/skill-md.spec.ts` 用宿主同款 yaml 解析器钉住 frontmatter，杜绝静默回归。UI 围栏此前一直正常是因为它走系统提示词注入通道（genui:fence section），与技能目录是两条独立通道
- install.sh 技能同步改为双根（`$DSH_HOME/skills` + `$AGENTS_HOME/skills`，AGENTS_HOME 默认 `~/.agents`），沿用七类目标状态安全判定；新增对应测试

### 新增
- **客户端分包（体积 -98%）**：mermaid 与 three.js 引擎不再内联进 client.js——它们单独构建为 `lib/assets/mermaid.js` / `lib/assets/three.js` IIFE（各自注册到 `window.__GenuiAssets__`），首次用到时按需加载；插件 node 端经可选探针（同 tools 注册模式）向宿主 webserver 注册自有资产路由 `/plugins/<id>/assets/*`（最长前缀胜过通用 `/plugins` 路由，无需改宿主源码；文件名白名单 + 无路径穿越）。全部浏览器产物开启 minify（宿主无 gzip）。client.js：9.04 MB → 109 KB（gzip 1.72 MB → 28 KB）；mermaid 资产 3.4 MB / three 资产 700 KB 仅按需下载。旧宿主无资产路由时优雅降级（mermaid 显示源码、scene3d 显示加载失败）
- **系统提示词瘦身（-47%）**：注入每个会话的组件目录从 10,928 字符压到 5,823（去重 radio 行、低频组件并行为一行、规则合并；全部 38 个 type 与关键字段保留，次要字段经实测后补回内联——skill 指针只作增益、不再是负载点）
- **select 补齐表单语义**：新增 `id`（跨刷新持久化 + 进 submit `fields` 收集）与 `selected`（预选下标；缺省显示「请选择…」占位，不静默预选第一项）；action payload 带 `id`
- **link 诚实渲染**：新增白名单 `href`（仅 http(s)/mailto）渲染为真实锚点（target=_blank + noopener）；无 href 渲染为纯文本样式——消灭「假按钮」同类问题
- **file-tree 本地折叠**：目录行可点击折叠/展开（aria-expanded、零模型往返），兑现 spec 文档承诺
- **input/textarea 防空提交**：blur 仅当值自上次投递后变化才发 action（聚焦即离开不再产生空往返）；action payload 附带字段 `id` 帮助模型定位

### 修改
- **流式重渲染削减**：GenuiBlock memo 增加结构相等比较器——流式 chunk 重解析产生的「内容未变的新对象」不再触发整树重渲染（≤200 节点围栏流式期间最多一次实质性渲染）
- **会话内存清理**：dock 组件卸载（宿主剪除会话 scope）时清空该会话的面板快照/操作表/溢出诊断/展开令牌，长期运行不再按会话数增长
- **负值图表钳制**：柱状/分组柱负值渲染零高柱（数值标注照显）、环图负值记零弧（此前非法 strokeDasharray 画出整圆）；line 正常画负区间
- **mermaid 主题跟随宿主**：按 `document.documentElement.style.colorScheme` 选 dark/neutral，浅色主题不再显示深色图
- **scene3d 容器自适应**：ResizeObserver 同步面板/窗口尺寸变化，事件驱动渲染（静止零开销）不变
- **调色板令牌迁移收尾**：PlotBlock 系列色从 v1 硬编码 hex 迁到宿主 `--dsw-static-*` 令牌（设计 v2 漏掉的一处）
- **节点计数统一**：render_ui / validate_dsh_ui 的「N 个组件」改走 guard 共享遍历（tabs/accordion/file-tree 子节点计入，与面板折叠一致）
- **括号诊断方向修正**：validate_dsh_ui 的括号计数提示按差值符号说「缺/多」（此前一律说「多」）

### 安全
- **颜色字段格式白名单**：avatar/chart/plot/mesh/scene 背景的 `color` 只接受 hex/rgb/hsl/`var(--dsw-*)`——`url(...)`、`javascript:` 等任意 CSS 值被丢弃并降级默认调色板（堵住经背景图外带数据的通道）

### 测试
- 新增 24 项测试（315 全绿）：memo 比较器、select 三态（占位/预选/收集）、link 锚点与降级、file-tree 折叠、负值图表、blur 防空提交（input/textarea/Enter 路径）、颜色白名单、括号诊断方向、tabs 内节点计数、面板会话清理、asset-loader（rev 解析/记忆化/失败路径）

## [0.20.0] - 2026-12-21

- 使用统计默认开启。主人首次打开或升级时显示一次说明，可直接关闭。设置页只保留一个即时生效的上报开关，延续旧版明确关闭或仅在本机统计的选择。关闭时丢弃待发计数。
- 区分卡片挂载、进入前台视口、操作控件和发送动作。空白点击、打开导出菜单不再计入卡片交互。新增首次观察和已知升级计数。
- 仅上报分类计数、随机安装标识、系统类型和插件版本，开发者保留 90 天。本机统计保留 30 天。详见[统计与隐私说明](docs/usage.md)。

## [0.19.0] - 2026-12-21
### 新增
- 新增 validate_dsh_ui 工具：模型发出 ```dsh-ui 围栏前可先调用它验证 JSON（纯本地，零 LLM/网络）；失败时返回精确位置、括号计数诊断与常见原因，修正后重验再发——从源头把坏围栏挡在渲染之前。SKILL.md 规则 11 + 宿主 Rules 同步提示：≥3 个组件或含 table 的复杂 UI 先验后发，简单 UI 不必（避免每 UI 一次往返的开销）
### 修复
- dsh-ui 围栏 Tier-2 结构修复盲区：此前只「追加缺失的闭合符」，遇到错位/多余闭合符（典型如行数组的 `]` 被写成 `}`，收尾 `"]}]}]}`）会原样保留、修复失败并弹红色解析失败横幅；现在跳过与开放栈不匹配的闭合符，仅当整体可解析时采纳。新增回归测试（含真实 654 字符坏样本）
- dsh-ui 围栏修复后静默渲染：Tier-1/Tier-2 或 guard 修复成功并渲染后，不再显示黄色「已自动补全/已修复」提示（用户只应看到正确的 UI 或红色报错横幅，不需要被告知补全过程）

## [0.5.1] - 2026-08-12
### 修复
- mermaid 图渲染：修复渲染容器游离导致 flowchart/graph 必然降级的问题——mermaid ≥ 11.16 绘制流程图时经 `document.body` 查找图元素，游离容器渲染必抛 TypeError。临时容器改为离屏挂载到 DOM（不可用 `display:none`，会破坏 dagre 文本测量）；标签自动修复不再给边标签加引号（此前 `H -- 否(流式中) --> J` 会被改坏为 `H -- 否("流式中") --> J`，修复后反而解析失败）
- dsh-ui 围栏 JSON 容错：新增两级自动修复——Tier-1（字符串内未转义半角引号、尾随逗号）流式中即可安全应用，仅当整体可解析时采纳；Tier-2（缺失引号/括号的结构补全）仅对已结束消息生效，流式半截不会被误采纳；修复成功时提示修复数量

## [0.5.0] - 2026-08-12
### 新增（设计系统 v2）
- 令牌层：`.block` 上收敛出五套刻度，全部组件样式经令牌解析——字号（display 24 / h1 20 / h2 16 / h3·body 14 / title 13 / meta 12 / data 11，消灭 9/10/11.5px 等 17 个散值）、间隙（4/8/12/16）、圆角（surface 12 / control 8 / pill 999，消灭 3/6/7/14px 杂值）、色调浓度（统一 8% 弱 / 14% 强两档）、边框与等宽字体单一来源
- 围栏保持透明 inline：`.block` 不设画布/边框/内边距，表面只存在于组件自身（card/quiz/plot/accordion）；「整块围栏套大卡片」的方案已尝试并否决——单个 stat 或文本节点不需要卡片包裹；会话面板 dock 圆角保持 14px
- 图表骨架：柱状图/分组柱状图补基线 + 25/50/75% 网格线，分类标签移出绘图区独立成行（不再压线），分组柱逐根显示数值；折线图补 Y 轴四条刻度线与刻度值；数值标注统一 11px 等宽
- 调色板单一来源：图表与头像调色板改用宿主 `--dsw-static-*` 令牌（deepseek/green/amber/red/blue 族），不再自造与主题脱节的 hex

### 修改
- 正文 13.5→14px 并对齐宿主 markdown 阅读字号；`text.body` 从次级色升为主色；h1 24→20px（会话内不再像文档标题）；caption 去掉对中文无效的 uppercase
- 全量字号/间距/圆角/色调浓度按刻度归一（按钮、输入、表格、徽章、步骤、时间线、quiz、callout 等 40+ 规则）
- 表格：表头去 uppercase、12px/600，单元格 13px；根 gap 默认 14→16；grid 列改为 `minmax(0,1fr)` 防窄列塌缩
- 等宽字体统一 `--ds-font-family-code`（修掉宿主不存在的 `--dsw-font-mono`）

### 修复
- 浅色主题会话面板徽章对比度：硬编码 `#7ba8ff`（≈2.4:1 不达 AA）改为语义令牌自适应（浅色 deepseek-500 ≈5.7:1、暗色 deepseek-400）
- 图表单系列与多系列同屏色值不一致（柱用令牌蓝、环用自造蓝）已消除
- 分组柱条形高度上限 82%/85%，数值标注不再溢出绘图区

## [0.4.0] - 2026-08-12
### 新增
- 面板操作模型：每个来源（围栏/工具结果）带稳定身份与三段顺序进入会话级操作表——不同消息即使局部 key 相同也各追加一次；重放/StrictMode 幂等；乱序到达按真实顺序折叠；`/panel` 变为本地覆盖（默认面板或清空 + 屏障），旧历史重放无法复活面板
- 面板规模边界：整面板默认最多 200 节点 / 200 条追加（可注入调整），超限以 replace 恢复并给出诊断
- 面板、工具卡与内联 UI 的持久化身份改为「会话 + 稳定来源 + 内容指纹」，新内容不再继承旧状态
- 输入法保护：input 回车 / textarea Ctrl/Cmd+Enter 带三层组合态判定（composition ref + 10ms 延迟 + isComposing/229），选词回车不再误提交
- 单次前向扫描的 partial 解析：病态输入从秒级降为毫秒级，解析尝试有界
- scene3d 改为事件驱动渲染：静止零动画帧，拖拽/滚轮才重绘；拖拽走 pointer capture
- 确定构建：CSS 类名固定排序 + 关闭 sourcemap，同源码重复构建产物 SHA 一致；tsdown 直接从 src 构建、tsc 只产声明
- 安装脚本文件安全边界：skill 同步按目标六类状态处理（原子替换/同文件链接跳过/异文件与悬空链接安全失败），profile 参数校验，路径经环境变量传递

### 修改
- 表单：tabs 内 grouped radio/字段/submit 与根层行为一致；答案状态简化为纯字符串表；空字段离开共享注册表、默认值挂载即注册、submit 统一按已填字段计算
- 按钮本地反馈文案由「已响应」改为「已触发」（只证明本地事件触发）
- 依赖归类：图表/3D 引擎（已内联）与 react-dom 移入 devDependencies，安装不再额外下载
- 发布包白名单：不再包含 src/、sourcemap 与中间 JS（压缩约 1.7 MB、解包约 8.7 MB），并新增 `scripts/verify-pack.mjs` 门禁

### 修复
- 面板追加 A→B→A 重放不再重复合并；同消息两个围栏按文本块/围栏顺序折叠而非 effect 顺序
- 同一超限来源只产生一次诊断
- 面板拖拽/3D 不再注册 window 级指针监听，卸载无残留
- 安装脚本在插件 checkout 内运行时不再解析到自身（node self-reference）

### 安全
- 密码输入保持打码渲染，但值不持久化、不进 submit 收集，刷新即清空；教学面禁止索取密码、API Key、访问令牌、恢复码等秘密

## [0.3.5] - 2026-08-12

### 兼容（适配 0811 快照）
- **cordis 改名迁移**：0811 快照把 `cordis` 包重命名为 `@deepseek-ai/cordis`（4.0.1-rc.1）。插件全部 4 处 import、peerDependencies、tsconfig paths、tsdown EXTERNALS、vitest alias 同步迁移——host 侧 `Context` 现在与核心同源，避免双 cordis 实例导致的注入器不匹配
- 验证：tsc + 208 测试 + tsdown 全绿（测试直接 alias 到 0811 的 vendor/cordis 与 ui-primitives 源码），主 GUI（0811）已加载重建 bundle

## [0.3.4] - 2026-08-11

### 新增
- **fence 解析失败诊断条（根治静默退化）**：`dsh-ui` 围栏在消息结束后仍无法解析为 JSON 时，渲染器显示「⚠️ dsh-ui fence JSON 解析失败（含位置）」红色诊断条，原始内容保留在下方代码块——作者一眼可见缺陷，不再无声变成代码块；流式输出中的 partial JSON 不误报（按宿主 `[data-streaming]` 标记判定已结束）

## [0.3.3] - 2026-08-11

### 新增
- **状态持久化（v2.7，刷新/重开不丢）**：交互状态（radio 答案、交卷锁定、带 `id` 的输入值）按「会话 + 块位置 + 内容指纹」存 localStorage——刷新页面、重开会话后同一块 UI 的状态原样恢复；重渲染相同内容（seed 回填）保留用户状态，渲染新内容（换题）自动从头开始；单键存储、200 块 LRU 上限、防抖 300ms 落盘
- **表单回车提交**：`input` 回车 / `textarea` Ctrl+Enter 立即触发 action（payload 带 `submit:true`），不再依赖失焦；`input`/`textarea` 改为受控组件（值可追踪）
- **字段收集**：`input`/`textarea` 新增可选 `id`——带 id 的值进入 submit 的 `fields:{id:value}` 收集（纯表单 = 多个输入 + 一个 submit 提交）；无 group 时 submit 按「任一答案或字段已填」启用
- 系统提示词与 SKILL 同步「持久化」规则（相同内容=保留状态，新内容=重置）

### 修复
- 修复「重置后恢复状态被覆盖」：round 复位 effect 跳过首次挂载，恢复的答案/勾选不再被清掉

### 兼容
- 全部为可选字段：无 `stateKey`/`id` 时行为与 0.3.2 完全一致（旧围栏不持久化，行为不变）
- 测试新增 10 个（store 单测/刷新恢复/内容隔离/重置清空/Enter 提交/fields 收集），全套 199 通过

## [0.3.2] - 2026-08-11

### 新增
- **本地判卷（v2.6，零往返）**：`radio` 新增 `answer`（正确选项下标或标签）+ `explanation`（解析）——带答案的卷子点 `submit` 交卷时**当场本地判卷**：得分、每题 ✓/✗、正确答案、解析全部立即出现在 UI 里，不发模型、不等生成；判卷后题目锁定，点「重新作答」本地重置（可选 `resetAction` 通知模型）。题目没带答案时才退回 v2.5 的聚合 action
- **本地优先原则**：系统提示词与 SKILL 明确——UI 自己能完成的状态变化（判卷、判题、重置、展开、选中）一律本地即时完成，action 只用于必须模型参与的事
- **按钮本地点击反馈**：带 action 的按钮点击后立即显示「✓ 已响应」徽标（1.4s 后消失），模型往返期间用户也能看到点击被接收
- **修复默认选中吞答案**：`radio` 不再默认预选第一项（除非模型显式 `selected`），避免「保持默认即未作答」的静默丢失；模型给了 `selected` 时作为初始答案立即注册
- **重置完整复位**：重新作答同时清空 radio 本地选中态（round 机制），避免上一轮的勾选残留导致 change 事件不触发

### 修复
- guard：`answer` 越界下标从「钳位」改为「丢弃」（钳位会静默判错选项）

### 兼容
- 全部为可选字段：旧 spec 零改动；无 `answer` 数据的 submit 行为与 0.3.1 完全一致
- 测试新增 11 个（本地判卷/锁定/重置/离线判卷/按钮反馈/守卫），全套 189 通过

## [0.3.1] - 2026-08-11

### 新增
- **`submit` 交卷组件（v2.5）**：`{"type":"submit","label":"交卷","action":"grade","groups":["q1","q2"]}` —— 配合带 `group` 的 `radio` 聚合作答：用户在本地答完所有题后点一次交卷，模型一次性收到 `{answers:{题目:选项,...},total,answered}`，不再逐题刷往返；`groups` 列出的题未答完时按钮禁用，旁侧显示「已选 n/m」进度
- **`radio` 聚合模式**：`radio` 增加可选 `group` 字段——设置后选择只本地记录、不发逐次 action（兼容旧行为：不带 `group` 仍逐次回传）
- **`quiz` / `textarea` 支持 `action`**：`quiz` 作答时回传 `{type:'quiz',question,answer,correct}`（本地判题不变）；`textarea` 失焦时回传 `{type:'textarea',value}`
- **诚实交互（消灭假按钮）**：不带 `action` 的按钮渲染为禁用态（`disabled` + 置灰 + `not-allowed` 光标），不再出现"看着能点、点了没反应"的控件；系统提示词同步强调"交互组件必须带 action"

### 修复
- 按钮 hover 样式改为 `:not(:disabled)`，禁用态不再有高亮/悬停反馈

### 兼容
- 全部为可选字段：旧 spec 零改动；`radio` 不带 `group` 时行为与 0.3.0 完全一致
- 测试新增 14 个（v2.5 交互 + 守卫），全套 178 通过

## [0.3.0] - 2026-08-11

### 新增
- **`/panel` 会话面板命令**：slash 命令客户端直开面板（默认组件总览）；`/panel <指令>` 把指令转发给模型定制面板内容（指令不再被命令吞掉）；`/panel clear` 清空收起；面板 dock 收到命令自动展开
- **面板增量追加**：`panel: true` 围栏携带 `append: true` 时按标签页合并进现有面板——同名标签页内容追加、新标签页新增、普通内容追加到尾部；面板可无限累积，不再受单条消息传输大小限制；按 fence key 幂等去重（同一围栏只合并一次）
- **面板高度拖拽**：展开态拖拽面板顶边框调高（120–600px），自定义高度跨折叠/展开保留
- **表格横向滚动**：宽表格在容器内横向滚动（overscroll 约束），不再撑破面板/消息流

### 修复
- **render_ui 工具参数桥接兼容**：`specOf` 递归解包 harness 桥接层的所有参数形态（`{spec:对象}`、`{spec:"<JSON>"}`、`{arguments:包装}`、裸字符串、内层嵌套 spec 键）——此前小参数被包装成错误形状、工具行面板整体不可用；损坏 JSON 现在输出 `[genui-tool]` 诊断日志并给出明确错误
- **mermaid 错误图上屏**：`suppressErrorRendering` + 私有容器渲染——语法错误不再以 "Syntax error in text / mermaid version…" 错误图形式直接显示在页面上，统一走源码降级提示
- **mermaid 自动修复重试**：渲染失败后自动修复常见模型笔误再试一次——剥标签内反引号、引号化中文/空格标签、剥离 `<br/>`；修复成功则正常显示，仍失败才降级源码
- **测试环境**：jsdom PointerEvent polyfill，支持面板拖拽等指针交互测试
- **适配 0810 snapshot 的 `dsh.client` 声明契约**：浏览器端声明从顶层 `dshClient` 迁移到 `dsh.client` 子字段——新版 client-modules 只读取 `dsh.client`，旧字段被静默跳过，导致渲染器不进 boot 图、`/plugins/@deepseek-ai/dsh-genui/client.js` 404、页面上所有 `dsh-ui` 围栏退化为代码块；同批修复 dsh-annotation、better-sidebar 等 5 个插件同款问题

### 兼容
- spec 新增可选 `append` 字段（仅 `panel: true` 时生效），旧 spec 不受影响

## [0.2.2] - 2026-08-10

### 安全
- **mermaid 出口检查**：渲染出的 SVG 上屏前再验一次货——含 `<script>`、`on*` 事件属性或 `javascript:` URI 一律拒绝并回退源码块（入口 kind 白名单之外的第二道防线；mermaid strict 模式之外的最后兜底），新增 5 个测试锁死该门

### 优化
- **组件选择规则**：系统提示词新增「一个主题选一种主组件」决策表（结论→callout、指标→stat、对比→table、趋势→line、占比→donut、流程→steps 等）；SKILL.md 新增数量纪律与反例（同一数据不重复表达、3–8 个组件、3D 仅在内容本身是几何时用）

## [0.2.1] - 2026-08-10

### 优化
- **主动触发**：系统提示的 fence 规范新增 Trigger 规则——要点、强调、对比、流程、步骤、状态、数据、演示等结构化场景应主动用 UI，无需用户开口要图表；纯文字问答保持 prose
- **SKILL.md 路由拓宽**：description 从"可视化专用"改为"结构化呈现通用"；新增「内容类型 → 组件」映射表（要点→list/callout、强调→callout/badge、流程→steps/timeline/mermaid、对比→table/tabs、状态→badge/progress 等）

## [0.2.0] - 2026-08-09

### 修复
- **渲染错误边界**：任一 GenUI 块（fence / 工具卡片 / 面板）渲染异常时降级为内联提示，不再拖垮整个聊天界面（issue #2 白屏事故的根因已在主仓修复：默认分支更新至 fence-registry commit 47d230e）
- 安装说明改为 git URL 方式（`link:` 装干净 clone 会漏装 mermaid/three/react 依赖）

### 新增
- `scripts/install.sh`：一键安装（自检 dsh / pnpm / GitHub 凭据 → 安装 → 提示重启）
- `scripts/e2e.mjs`：真机 e2e（临时 dsh web + 插件 → 模型输出 fence → 渲染 → action 回传 → 模型响应）
- GitHub Actions CI（tsc + 135 测试 + 构建 + lib 与 src 一致性校验）
- README 顶部「dsh 版本要求」警示（需 fence-registry ≥ 47d230e）

## [0.1.1] - 2026-08-09

- panel 停靠（collapsible dock）、panel-only fence、spec 守卫、render_ui 工具通道、quiz/a11y/防抖加固、画廊全词汇
