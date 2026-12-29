<div align="center">

<img src="./assets/genui-logo.svg" width="380" alt="GenUI for DeepSeek Harness">

<p align="center">
  <strong>为 DeepSeek Harness (DSH) 赋予原生交互式界面</strong><br>
  文字回答依旧完整，富交互组件即刻上线。
</p>

[![npm version](https://img.shields.io/npm/v/@changfenhuang/dsh-genui.svg?style=flat-square&color=3B82F6)](https://www.npmjs.com/package/@changfenhuang/dsh-genui)
[![DSH Compatibility](https://img.shields.io/badge/DSH-Web%20compatibility-10B981?style=flat-square)](.github/workflows/compatibility.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg?style=flat-square)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Topic: dsh-plugin](https://img.shields.io/badge/ecosystem-dsh--plugin-purple?style=flat-square)](https://github.com/topics/dsh-plugin)

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://omdsh-dev.github.io/dsh-genui/"><strong>🌐 在线产品站</strong></a> · 
  <a href="#-真实界面预览"><strong>🎬 界面演示</strong></a> · 
  <a href="#-快速开始"><strong>🚀 快速开始</strong></a> · 
  <a href="#-核心能力全景"><strong>🧩 核心特性</strong></a> · 
  <a href="./SKILL.md"><strong>📖 组件语法 (SKILL.md)</strong></a>
</p>

</div>

---

GenUI 将大模型的文本回答无缝升级为**安全、可交互的原生 DSH 界面**。

> [!IMPORTANT]
> 安装 GenUI 时请使用完整 npm 包名 **`@changfenhuang/dsh-genui`**。安装步骤见[快速开始](#-快速开始)。

例如当你询问「这个月订单表现如何？」，模型给出的回答不再只是一串文字，而是边打字边在正文中展开一张**可排序的数据面板**、一段**内嵌音视频**、一个**可拖拽调参的函数图像**、一组**即时判卷的测验**，或是一个**常驻的会话工作区**——文本与 UI 和谐共存，浑然一体。

---

## 🎬 真实界面预览

> [!NOTE]
> **真实截图与录屏：** 以下界面素材均直接截取自 DSH 真实对话环境中的渲染结果，无任何概念样机或预渲染伪造。

### 40 秒完整体验

<div align="center">

https://github.com/user-attachments/assets/f5db33ec-7471-4d4a-a85b-79c9962ab4ef

<p align="center">
  <a href="./assets/demo.mp4"><img src="./assets/demo-thumb.png" width="88%" alt="dsh-genui 完整演示录屏封面"></a>
  <br><em>（若 GitHub 视频播放器加载较慢，点击封面即可直接下载查看 <a href="./assets/demo.mp4">原始 MP4</a>；四幕测试提示词详见 <a href="./demo-prompts.md">demo-prompts.md</a>）</em>
</p>

</div>

### 回答中的三类典型输出

| 1. 监控面板：回答即仪表盘 | 2. 探索绘图：本地即时重绘 | 3. 结构排版：构建工作界面 |
| :--- | :--- | :--- |
| ![监控面板](./assets/showcase-panel.png) | ![函数图](./assets/showcase-plot.png) | ![排版与卡片](./assets/showcase.png) |
| **数据洞察：** 指标卡（Eyebrow）、可筛选可钻取的服务表、分组合计与 Spark/Ring 单元格直接内嵌在回答中。 | **即时交互：** `plot` 绘制数学曲线；拖动参数滑块在浏览器端实时重绘，零模型往返延迟。 | **层级工作区：** 标题引言、指标卡片、环形进度与章节分隔线，由模型声明式灵活编排。 |

---

## ✨ 对比：装之前 vs 装之后

| 场景 | 传统纯文本回答 | 安装 dsh-genui 之后 |
| :--- | :--- | :--- |
| **业务监控** | “本月收入 ¥128,430，环比 +12.4%，转化率稍有下滑……” | 一行文字分析 + 紧贴正文的**收入/订单/转化率指标卡**、**动态趋势图**与**进度条**。 |
| **数据筛选** | 必须再发送一段提问要求模型重新生成表格。 | 表格自带**本地点击排序**与**实时过滤框**，无需重新请求模型。 |
| **深入探索** | 想要调整参数看趋势，必须反复调用模型对话。 | 拖动参数滑块，函数曲线在前端**毫秒级重绘**，带播放动画演示。 |
| **后续操作** | 复制文本自己另找工具处理。 | 面板自带「刷新」「切换视图」按钮，点击通过 **Action 闭环**驱动模型执行下一步。 |

---

## 🚀 快速开始

### 1. 环境准备

安装前请确认满足以下条件：
- **DSH 兼容性**：安装包在真实 Web 回放会话中验证从 `0.2.0-rc.1` 到 `0.3.0-rc.2` 的 25 个 npm 精确版本。**唯一例外：不支持原版 `0.2.3-alpha.1`**，该版本在加载插件前就[启动失败](https://github.com/deepseek-ai/deepseek-harness/discussions/14062)，请升级到 `0.2.3-alpha.2` 或更新版本。Web 矩阵使用 Node.js 24.22.3，不代表原生 Desktop 已验收。
- **pnpm 处于 PATH 中**：`dsh plugin` 底层依赖 pnpm。如尚未安装，请执行 `corepack enable` 或 `npm i -g pnpm`，之后**重新打开终端**，确认 `pnpm -v` 可正常输出。

### 2. 一键安装与激活

在终端中执行以下命令（一键全自动拉取依赖）：

```sh
# 安装并激活至 DSH web profile（公开包，无需登录 npm）
dsh plugin --profile web add @changfenhuang/dsh-genui
```

> [!TIP]
> **仅作为依赖引入？** 若仅作为 Node 项目依赖引入而不注入 DSH 宿主，执行 `npm install @changfenhuang/dsh-genui` 即可。

### 3. 60 秒验证

1. 重启 DSH web 服务，并在浏览器中执行**硬刷新**（`Cmd + Shift + R` 或 `Ctrl + F5`）。
2. 在 DSH 中开启一个**新会话**，发送以下指令：
   ```text
   用 dsh-ui 画一个带可排序服务表的统计看板。
   ```
3. **预期效果**：回答中的代码块将实时转变为精美的交互式仪表盘，而非原样文本。
4. **控制台激活检测**：打开浏览器开发者工具 Console，若看到输出 `[genui] client active; fence-channel=dom`，说明客户端已成功激活。

---

> [!WARNING]
> ### ⚠️ 安装避坑指南
>
> 1. **切勿使用 `link:` 安装刚 git clone 的目录**：
>    纯 `link:` 不会自动安装 Mermaid、Three.js、React 等对等依赖，导致前端渲染报错。日常使用请走 npm 安装；仅本地源码开发时才使用 link（见[开发者指南](#-开发者指南)）。
> 2. **从旧包名 `@omdsh-dev` 迁移**：
>    若在 v0.9.2 之前使用过 GitHub 源或旧组织名安装，请执行：
>    ```sh
>    dsh plugin --profile web remove @omdsh-dev/dsh-genui
>    dsh plugin --profile web add @changfenhuang/dsh-genui
>    ```

---

## 🧩 核心能力全景

`dsh-genui` 的所有组件与交互受严格的白名单规范约束，兼顾丰富表现力与高安全性。完整字段定义见 [SKILL.md](./SKILL.md)。

```
dsh-genui 核心能力矩阵
├── 🌊 1. 边流边渲染 (Streaming UI)
├── 🎨 2. 66 种内置组件生态 (Components Matrix)
├── ⚡ 3. 本地优先即时交互 (Local-First Experience)
├── 🔄 4. 闭环事件回传系统 (Action Event-Loop)
├── 📌 5. 常驻会话工作台、我的工具与模板中心 (Session Panel, My Tools & Templates)
└── 🛡️ 6. 安全沙箱与容错自愈 (Safety & Self-Healing)
```

### 1. 🌊 边流边渲染 (Streaming UI)
- **回答即界面**：组件内嵌在回复正文中，跟随模型 Token 流式吐出，边生成边即时挂载，**无需等待整段回复输出完毕**。
- **零破坏降级**：若未安装或禁用插件，`dsh-ui` 围栏将退回为优雅的 Markdown 代码块，绝不破坏会话内容。

### 2. 🎨 66 种内置组件生态 (Components Matrix)
- **自由展示区（`visual`）**。模型可以在回复里排一张票、预览界面、画示意图，或做一个能直接操作的小工具。每块接收一段自包含的 HTML，可以内嵌 CSS、SVG 和 JavaScript。提供两种可配置写法：**文件模式**（默认）通过 `write_visual_file` 工具把片段写入插件的可视化目录（≤1 MB，经插件路由实时读取，一张长海报可以不断开），并按内容生成不可变的版本化文件名——改图会写新文件，旧消息继续显示原版本；**内联模式**把片段直接写进围栏（≤12,000 字符）。也兼容同源文件引用 `src`。导出独立 HTML 时会尝试内嵌文件内容。创作规范见 [docs/visual-guide.md](docs/visual-guide.md)（吸收 Codex visualize 的思路并按本插件契约改写）。
  - 组件选集里的「印间」海报编辑器支持修改标题、切换配色和图案、调整线条密度，以及在编辑和预览之间切换。[组件选集](https://omdsh-dev.github.io/dsh-genui/anthology.html) · [原型源码](src/client/examples/poster-studio.ts)
- **展示与排版**：包含指标卡（`stat`，支持 Hero 超大字号与微趋势线 Sparkline）、表格（`table`）、时间线（`timeline`）、日程与甘特图（`schedule` / `gantt`）、代码对比（`diff`）、步骤条（`steps`）、文件树（`file-tree`，支持展开折叠与宿主侧栏打开文件）、Markdown 编辑器（`editor`）、社交帖预览（`x-post` / `linkedin-post`，支持绑定 `editor` 实时预览与一键复制）、提示卡（`callout`）、徽章（`badge`）等。
- **内容字号**：卡片字号会随宿主「设置 → 外观 → 内容字号」增大；宿主设置为 17px 或更小时保留各组件原有字号。独立导出的 HTML 保留原有字号。
- **高级表格**：
  - 点击表头**纯本地排序**（升序/降序/还原，支持千分位、百分比、货币及万/亿数值感知）；
  - 单元格支持 `bar` 进度条、`ring` 环形、`spark` 趋势线，带正负符号数值自动着色；
  - 一键支持数据导出（复制 Markdown / CSV）与即时文本过滤（Filter）。
- **ECharts 深度集成 (`echart`)**：
  - **预设简写模式**（`preset`）：支持 `bar`、`line`、`area`、`pie`、`scatter`、`radar`、`gauge`、`funnel`、`treemap`、`sankey`、`graph`、`heatmap`、`bigline`、`wordCloud` 等数十种图形，配色自动匹配 DSH 主题；
  - **完整配置模式**（`option`）：支持原生 ECharts 选项，轻松开启 DataZoom、VisualMap 等高级特性；
  - **按需异步加载**：ECharts 引擎（~1MB）独立打包，未调用图表组件的会话绝不加载多余代码。
- **数学函数绘图 (`plot`)**：
  - 支持多曲线绘制（line / area / scatter），公式支持三角函数、对数、幂运算等；
  - **动态参数滑块**：拖动滑块前端毫秒级重绘，锁定 Y 轴，支持自动动画循环演示。
- **Mermaid、图表导出与 3D 场景**：支持流程图、序列图及轻量 3D 模型渲染，引擎按需异步加载。渲染完成的图表与 Mermaid 图支持点击放大查看（滚轮缩放、拖拽平移、键盘 Esc 返回）以及一键导出 **SVG / PNG**。
- **原生多媒体**：支持浏览器可直达的音频（`audio`）与视频（`video`）嵌入播放，包含封面图、比例自适应及播放控制。
- **二维码**：`qrcode` 在客户端把文本或 URL 绘制成 SVG 二维码。带 `scan` 时会话主人查看内容并允许生成链接。持码人打开链接后需要确认发送，消息才会作为用户消息进入会话。链接默认十分钟内可用一次，仅在允许重复投递时使用 `once: false`。宿主经反向代理或局域网地址访问时配置 `publicOrigin`；`localhost` 地址无法被手机访问。
- **数学公式集成**：基于 KaTeX，支持行内公式 `$...$`、块级公式 `$$...$$`，支持矩阵与多行推导。

### 3. ⚡ 本地优先即时交互 (Local-First Experience)
- **本地优先原则**：前端界面能够独立完成的操作（表格排序、过滤、内容展开/收起、标签切换、参数重绘、测验判题），**一律在浏览器本地即时完成**，绝不进行不必要的模型往返。
- **测验与本地判卷 (`quiz` / `submit`)**：
  - 单题测验点击即在本地判题、展示解析、持久化作答并支持重试与「让 AI 讲解错题」；
  - 多题测验自动汇总得分，支持「只重做错题」与「全部重置」；多题问卷/表单可通过 `submit` 统一交卷，支持 `groups` 必填项控制与进度感知。
- **状态持久化与带状态续聊**：表单输入、单选多选、测验作答与 `visual` 本地状态基于「会话 + 内容指纹」（或显式 `stateId`）自动存入缓存（LRU 200 块），刷新页面或重开会话无缝恢复；支持在面板「`⋯`」菜单使用「带当前状态继续对话」或卡片「针对此卡微调」一键把当前脱敏状态带入下一轮。

### 4. 🔄 闭环事件回传系统 (Action Event-Loop)
- **真实动作闭环**：当按钮或表单带上 `action` 字段时，用户的点击或提交会即时组装为结构化事件回传给大模型，触发下一轮智能分析。
- **诚实交互设计**：未声明 `action` 的按钮自动渲染为禁用态，杜绝“看起来可点但无反应”的假交互；点击有效按钮触发即刻给予视觉反馈。
- **智能防抖**：按钮与切换项单次手势单次发送，连续滑块拖动自动开启尾沿防抖，仅回传最终停顿值。

### 5. 📌 常驻会话工作台、我的工具与模板中心 (Session Panel, My Tools & Templates)
- **常驻 Dock 面板与斜杠直达**：支持通过 `/panel` 指令或 `panel: true` 将 UI 固化在输入框上方；支持鼠标拖拽边框调整高度与 `append: true` / `patch` 增量更新；新增 `/panel tools`、`/panel templates` 以及 `/panel tool <名称>`（唯一命中直开工具，多命中自动带词检索）。
- **我的工具、模板中心与成就系统（面板右上角 `⋯` 菜单）**：
  - **我的工具**：任意卡片或面板均可「收藏为工具」并在打开后支持「更新当前工具」或「另存为新工具」，跨会话持久化独立状态，支持搜索、重命名、导入/导出 `.genui.json` 与独立 `.html`，删除后提供 5 秒「撤销」恢复；
  - 新版沿用已有工具库，首次成功保存变更时建立独立副本。降级后仍可打开旧版工具库，两版之后的编辑各自保留。
  - 下载文件默认不含自定义图表保存的状态。需要保留时，在卡片导出菜单中勾选「附带自定义图表状态」，仅对本次导出有效。分享前请检查文件内容。备份时请一并保留图表目录，旧消息可能仍在引用历史文件。
  - **模板中心**：提供 **7 大分类 / 21 个精选模板**（覆盖仪表盘、表格对比、diff、流程/日程/甘特、ECharts/函数绘图、交互表单/草稿编辑器、测验、自由展示区与社交帖），支持实时交互预览与一键插词唤起模型；
  - **探索成就**：内置探索趣味成就，本地计数记录使用足迹。

### 6. 🛡️ 安全沙箱与容错自愈 (Safety & Self-Healing)
- GenUI 会校验组件字段。`visual` 的内容和脚本在与聊天页面隔离的浏览器沙箱中运行。GenUI 禁止索取密码、API Key 等敏感凭据，原生密码输入框始终打码且不持久化。
- **同回合轮内自修 (Fence Steer Repair)**：若模型生成的 `dsh-ui` 围栏存在格式缺陷，插件自动捕获错误并在**同一回合内**将精确节点诊断反馈给模型，触发自主纠正与重发（可配置 `fenceFeedback: false` 关闭）。
- **节点级自愈降级**：单个语法异常节点被静默舍弃，同级其他正常组件继续完好渲染，绝不因个别节点错误拖垮整屏界面；Mermaid 常见语法缺陷自动修复重试。

---

## 💻 快速示例

### 示例 1：核心业务指标看板

模型在正文中输出以下 `dsh-ui` 围栏（规范化 JSON）：

```dsh-ui
{
  "title": "2026 Q3 业务运行概览",
  "items": [
    {
      "type": "row",
      "items": [
        { "type": "stat", "label": "总营收", "value": "¥128,430", "delta": "+12.4%", "spark": [40, 55, 60, 85, 120] },
        { "type": "stat", "label": "支付订单数", "value": "1,024", "delta": "-3.1%", "spark": [90, 85, 80, 75, 70] },
        { "type": "progress", "label": "季度目标完成率", "value": 82, "variant": "ring" }
      ]
    }
  ]
}
```

### 示例 2：ECharts 丰富折线与柱状图

```dsh-ui
{
  "title": "月度营收走势分析",
  "items": [
    {
      "type": "echart",
      "title": "2026 上半年走势",
      "preset": "bar",
      "data": [
        { "label": "1月", "value": 98 },
        { "label": "2月", "value": 112 },
        { "label": "3月", "value": 128 },
        { "label": "4月", "value": 145 },
        { "label": "5月", "value": 160 }
      ]
    }
  ]
}
```

> 更多高级组件（函数绘图、表格排序过滤、测验表单等）的完整协议规范，请参阅 [SKILL.md](./SKILL.md)。

---

## ⚙️ 架构与运行机制

```mermaid
sequenceDiagram
    autonumber
    actor User as 用户
    participant Host as DSH 宿主 / 大模型
    participant DOM as DSH 对话 DOM
    participant GenUI as GenUI 客户端渲染器
    participant Assets as 动态资产服务 (ECharts/Three)

    User->>Host: 提问（例如："分析近期订单趋势"）
    Host-->>DOM: 流式输出 Markdown 正文与 ```dsh-ui 围栏
    DOM->>GenUI: 捕获围栏节点并进行白名单结构规范化
    alt 依赖重型图表引擎
        GenUI->>Assets: 动态按需加载引擎脚本
        Assets-->>GenUI: 注入完成
    end
    GenUI->>DOM: 原地挂载独立 React 组件树，实时流式上屏
    opt 本地即时交互
        User->>GenUI: 点击表单排序 / 拖动函数滑块 / 答题判卷
        GenUI-->>User: 毫秒级即时前端重绘与状态持久化
    end
    opt 触发闭环 Action
        User->>GenUI: 点击触发模型交互的按钮
        GenUI->>Host: 回传结构化 Action 数据流
        Host-->>DOM: 模型响应下一轮分析或更新常驻 Panel
    end
```

### 成果导出能力
对渲染完成的 GenUI 内容，支持点击菜单导出为：
- **独立 `.html`**：内嵌渲染核心、样式、KaTeX 字体、所用图表引擎，以及导出时能读到的同源图片，脱离 DSH 也能在任意浏览器中离线打开与交互。
- **`.genui.json`**：完整保存规范化后的 Spec 结构与持久化交互状态。

---

## 🧑‍💻 开发者指南

### 本地开发联调（Link 模式）

```sh
git clone https://github.com/omdsh-dev/dsh-genui.git
cd dsh-genui
pnpm install

# 本地联调构建并软链至 DSH
dsh plugin --profile web add link:$PWD
```

### 常用命令

```sh
pnpm run check           # 类型检查 + 单元测试 + 构建
pnpm run test            # 运行 Vitest 测试套件
pnpm run check:host-api dsh-v0.2.1-rc.3  # 检查保留的 rc.3 宿主公开接口
pnpm run check:host-api dsh-v0.2.1-rc.4  # 检查此前的 rc.4 公开接口
pnpm run check:host-api dsh-v0.2.1-rc.5  # 检查此前的 rc.5 接口、完整测试与构建
pnpm run check:host-api dsh-v0.2.2-rc.1  # 检查较早的 0.2.2 RC 接口、完整测试与构建
pnpm run check:host-api dsh-v0.2.2-rc.5  # 检查当前 RC 接口、完整测试与构建
pnpm run check:host-api dsh-v0.2.2-alpha.2  # 检查受支持的 npm alpha 接口、完整测试与构建
node scripts/verify-pack.mjs --keep  # 生成并打包校验 tarball
```

Windows CI 校验检出后的 `SKILL.md` 文档头和示例，并执行 `npm pack --json`。Linux CI 运行完整测试套件，包括 DOM 和 `install.sh` 测试。

### 端到端 E2E 验证

CI 与发布任务通过 `scripts/prepare-published-host.mjs` 从 npm 安装精确的 `0.2.2-rc.5` 和 `0.2.2-alpha.2`，在独立 Web 配置中验收插件安装包。设置 `DSH_HOST_LAYOUT=registry` 和精确的 `DSH_HOST_VERSION`，并使用脚本返回的 `DSH_ROOT`、`DSH_BIN`。脚本根据宿主发布清单固定 Cordis 依赖版本。图片集合、计算字段和 Linux 地图验收使用官方本地回放。源码宿主继续固定到官方标签，第三方侧栏接入在 `0.2.1-rc.3` 上验收。

CI 用正式打包后的插件在 `0.2.3-alpha.3` 与 `0.2.3-alpha.4` 上验收提示词组装和真实 Web 会话，使用 Node.js `24.22.3`。[精确版本矩阵](scripts/compat-host-versions.json) 对从 0.2.0-rc.1 到 0.3.0-rc.2 的 25 个受支持 npm 版本逐个安装同一份包、验证真实 Web 会话里的表格与时间表，并确认一次按钮动作只回传一次。整个矩阵和既有深度检查通过后，发版流程发布的就是这份包。Web 验收不等同于原生 Desktop 或移动设备实机验收。

- **视觉回归 E2E（无需模型 API Key）**：
  ```sh
  npx tsx scripts/e2e-visual.mts          # 生成全量组件截图与交互验证断言
  ```
- **真机闭环 E2E（调用模型真实响应）**：
  ```sh
  export DSH_ROOT=/path/to/deepseek-harness-0.2.1-rc.3
  export DSH_BIN="$DSH_ROOT/apps/cli/lib/bin.js"
  DEEPSEEK_API_KEY=sk-... node scripts/e2e.mjs
  ```

### 进阶配置项

从 0.20 起，使用统计**默认开启**。主人首次打开页面或升级时会看到一次说明，可当场关闭，也可到 **设置 → GenUI → 向开发者发送使用统计** 随时关闭，立即生效。旧宿主也可从 **GenUI 面板 → 成就** 找到同一个开关。保留旧版明确关闭或仅本机统计的选择。仅发送每日分类计数、随机安装标识、系统类型和插件版本，开发者保留 90 天。不发送对话、表单值或文件。可查看、导出或清除近 30 天的本机统计。详见[取数与隐私说明](docs/usage.md)。

从 0.21 起，分类计数还包括安装来源和卡片使用结果。不上传安装路径、仓库地址、复制内容或测验答案。

若需自定义插件行为，可在用户 profile 的 `cordis.patch.yml` 中调整：

```yaml
- id: genui
  name: '@changfenhuang/dsh-genui'
  config:
    renderUiTool: false   # 关闭额外注入的 render_ui 工具调用，仅保留正文 dsh-ui 围栏与 panel
    fenceFeedback: false  # 关闭模型生成失败时的同回合自动 steer 纠错
    fenceSection: full    # 可选 full（默认）、minimal、strict 或 false
    skillMode: full       # 可选 full（默认）或 compact（常用组件速查，低频组件按需读取完整 SKILL.md）
    customPrompt: ''      # 可选的自定义提示词（最多 1200 字符），也可在设置页编辑
    promptMode: append    # append（默认）追加在内置段后；override 整段替换
    publicOrigin: ''      # 可选，qrcode 扫码链接使用的公网或局域网源地址（如 https://dsh.example.com）
    qrScanTtlMs: 600000   # 可选，qrcode 扫码确认链接有效期（毫秒，默认 10 分钟）
    baseUrl: ''           # 可选，本插件根相对地址（assets 与 /api/genui/*）的前缀
    visualMode: file      # file（默认）：用 write_visual_file 写成不可变的版本化文件并按名引用；inline：直接内联 html
    visualDir: ''         # 空 = ~/.dsh/dsh-genui/visuals；支持 ~、绝对路径或相对 DSH_HOME 的路径
```

在 DSH 0.3+ 中，上述字段也可从 **设置 → GenUI** 图形化编辑（宿主 `settings.section` + `configForms`）：页面通过宿主配置编辑器保存，所有字段均为 volatile，改动无需重启 DSH 即可生效。

`baseUrl` 为本插件用到的所有根相对地址加前缀（`/plugins/@changfenhuang/dsh-genui/assets/*`、`/plugins/@changfenhuang/dsh-genui/visual/*`、`/api/genui/usage`、`/api/genui/qr/mint`）。留空（默认）保持现状。相对值（`ws-1`，不带前导斜杠）在浏览器按 `document.baseURI` 解析，带路径前缀的网关自动继承前缀；以 `/` 开头的值会被拒绝，因为它会锚到 origin 根并静默丢掉前缀。绝对 http(s) 值原样使用，并同时作为宿主为 `qrcode` `scan` 生成的扫码链接前缀，该链接上优先于 `publicOrigin`——宿主无法解析相对值，因此带前缀部署下的扫码需要绝对 `baseUrl`。既不是 http(s) URL 也不是纯路径前缀的值（`javascript:`、`data:`、带凭据、query、fragment）一律拒绝：mint 路由返回 HTTP 400；浏览器只告警并保持不带前缀的地址，因为客户端抛错会打断资源加载与渲染。浏览器端经宿主 `configForms` 服务读取该字段，绑定生效前发出的请求仍是根相对路径；没有 `configForms` 的宿主与独立导出页不会应用前缀。前缀变更时，GenUI 作废旧用量状态与待发送计数、重读统计偏好，并用新地址重试仍在加载中且失败的引擎请求；已显示源码的 Mermaid 卡片也会重新尝试渲染。文档基址本身已带前缀时用 `.`，即直接继承文档基址。`baseUrl` 只能在 `cordis.patch.yml` 中配置，设置页不提供该项。

`fenceSection` 同时控制围栏提示的详略与使用倾向：

| 档位 | 行为 |
| --- | --- |
| `full`（默认） | 提供语法和基本规则，主动用组件呈现共同维度的比较、数值趋势、流程依赖和用户交互，无需用户每次提醒。 |
| `minimal` | 只保留围栏示例和加载 GenUI Skill 的要求，使用倾向由用户指令决定。 |
| `strict` | 流程、链路、架构、状态、对比取舍、方案、排查诊断、指标趋势等可图形化逻辑默认 MUST 出 `dsh-ui` 围栏，并给出内容类型 → 推荐组件映射；仅一句话事实、闲聊、用户明确要求纯文字等真正例外用纯文字，不设每条必须出卡或组件数量配额。 |
| `false` | 不注册 `genui:fence` 提示段。 |

`skillMode` 选择技能加载器读取的内置 `genui` 技能正文。`full`（默认）保留完整参考；`compact` 加载 [SKILL.compact.md](./SKILL.compact.md)，提供常用布局、数据展示、图表、表单和交互规则的速查；高级/低频组件、`Computed` 以及完整的 `visual`/`echart`/`mermaid` 约束会提示模型按需从技能的 `resourceBase` 读取完整 `SKILL.md`。精简版为 8,482 字符，完整版为 46,208 字符（均含 frontmatter）；用到速查中省略的细节时，模型需要额外读取一次完整说明。`skillMode` 不改变围栏能渲染的内容，不改变 `genui:fence`，也不会改写用户安装的 `genui` 技能。DSH 0.3+ 下切换后在下一次技能读取时生效，无需重启。

如果选择精简后仍读到完整版，请检查项目或个人技能目录中是否已有同名 `genui` 技能。它们优先于内置技能，包括 `scripts/install.sh` 同步到个人目录的副本。

`customPrompt`（最多 1200 字符）默认（`promptMode: append`）追加在 `genui:fence` 段之后，设为 `override` 时整段替换该段；`fenceSection: false` 时自定义提示词不注入。GenUI 的 fence + reference 两段合计始终不超过 3400 字符预算：`append` 模式下超出的自定义文本会按剩余空间裁剪，设置页实时显示字数与当前档位余量并阻止超限保存。

规则强度按 [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) 区分：合法 JSON、当前字段规范及用户明确的语言与呈现要求属于 MUST；`full` 对比较、趋势、流程依赖和交互使用合适 UI 属于 SHOULD，可因场景合理取舍；card 容器属于 MAY。`full` 不按要点条数或回答长度触发，没有组件数量配额；普通解释和短清单默认正文。档位调整提示倾向，不保证固定触发率。

正文内联内容用围栏，工具结果区域的独立 UI 用 `render_ui`，持续更新的会话面板用 `panel:true`。围栏和工具都支持交互状态保存，按呈现位置选择。`card` 是可选容器，不默认套卡片不等于不用 GenUI。

长表格只在单元格中保留短语，把解释写进正文。可按独立主题拆成多份分别校验，相互引用的控件和提交按钮留在同一份内。`validate_dsh_ui` 的 `spec` 接受 JSON 文本或对象。若外层工具参数的 JSON 损坏，提供方可能在调用工具前就报 `MALFORMED_RESPONSE` 并中止回合。此时可缩小单次请求后重试。

Skill 是否可用按当前 Agent 的工具视图判断，支持预设提供的工具，不要求存在全局 `skill`。可见工具必须符合 Skill 加载接口，且 `genui` 允许模型调用。技能已包含当前字段时，不再注入组件参考，追加用户偏好也不会触发整份参考。

如果本地同名 `genui` 技能版本较旧，插件先为围栏规则和自定义提示词预留空间，再用 `genui:reference` 补充缺失或变化的字段说明。剩余空间不足时，插件改用精简示例和校验提示。当前系统字段优先于旧技能中的字段。插件不会改写用户的技能文件。自定义提示词中的 `{{fieldId}}` 会按原文传给模型。

没有兼容的加载工具或允许模型调用的 GenUI 技能时，围栏指导开启或 `render_ui` 可用时，提供精简字段速查。`fenceSection: false` 关闭围栏指导；围栏指导和 `render_ui` 都关闭时，不注入参考。这些设置不禁用围栏渲染或 Panel。dsh-go 的 `genui:native` 提示段及工具定义独立计算提示与 Token 消耗。实际生成 UI 时加载完整技能仍会消耗上下文；此次移除的是无条件重复注入，并非让技能加载免费。

---

### dsh-go 接入

dsh-go 适配使用 App 已有的原生卡片、正文选择与确认、插件面板，无需修改或重新安装 App。网页版继续读取完整的 GenUI 规格；原生面板支持选择、开关、按钮、提交、本地判卷、页签、折叠、复制和受控链接。正文围栏由验证工具生成网页与原生共用的 JSON。面板交互目前需要本机引擎提供 dsh-go 桥接；SSH、中转仍可显示原生工具卡。高级图形和自由输入等缺口会明确提示。详见[接入能力与验证范围](docs/dsh-go.md)。

### Sidechat surface 接入（可选）

GenUI 可在 provider 明确提供的 sidechat surface 上渲染已结算的 `dsh-ui` 围栏。BetterSidebar 使用现有的 `registerSidechatSurfaceAdapter` 能力；其他 provider 可提供可选的 `genuiSidechat` Cordis service。每个 surface 都携带所属线程身份和专属 prompt 回调，因此动作与交互状态留在对应子线程。流式内容及不支持或无效的围栏保留原 Markdown。

请参阅 [sidechat surface adapter 接口说明](docs/sidechat-surfaces.md)。BetterSidebar 侧边对话渲染需要包含[配套 provider 实现](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1033)的发布版本；已发布的 0.28.0 尚未提供 `registerSidechatSurfaceAdapter`。启用 DSH 原生 Side Chat 接入需要其 provider 提供 `genuiSidechat`。

## ❓ 常见问题排查 (FAQ)

<details>
<summary><strong>Q: 为什么生成的 dsh-ui 仍然显示为普通代码块？</strong></summary>

1. 打开浏览器开发者工具（F12），切换到 Console 面板；
2. 检索是否有 `[genui] client active; fence-channel=dom` 日志：
   - **若没有**：说明客户端 Bundle 尚未被 DSH 宿主激活。请检查 `dsh plugin list` 确认插件已正确安装，并尝试重启 DSH web 与硬刷新浏览器；
   - **若已有**：检查模型输出的代码块标签是否准确为 `dsh-ui`，且内容为合法的 JSON。
</details>

<details>
<summary><strong>Q: 提示 "pnpm not found on PATH"？</strong></summary>

DSH 的插件管理需要调用宿主系统的 `pnpm`。请在系统终端执行 `corepack enable` 或 `npm i -g pnpm`，安装完成后**新开一个终端窗口**再执行 `dsh plugin add`。
</details>

<details>
<summary><strong>Q: npm install 返回 404？</strong></summary>

本包是公开包（无需任何 npm 账号授权）。可先执行 `npm view @changfenhuang/dsh-genui version` 查看最新公开版本。若刚发布可能存在几分钟镜像同步延迟，请稍后重试。
</details>

<details>
<summary><strong>Q: 3D 场景、Mermaid 或 ECharts 无法渲染？</strong></summary>

图形重型引擎采用按需加载机制（首次使用时通过插件内置的静态路由拉取）。请先硬刷新网页（`Cmd + Shift + R`）；如果仍失败，可尝试重新安装插件：
```sh
dsh plugin --profile web remove @changfenhuang/dsh-genui
dsh plugin --profile web add @changfenhuang/dsh-genui
```
</details>

<details>
<summary><strong>Q: 渲染 dsh-ui 时界面出现白屏？</strong></summary>

当前版本要求 DSH `^0.2.0-rc.1 <0.2.3-alpha.1 || ^0.2.1-alpha.1 <0.2.3-alpha.1 || ^0.2.2-alpha.2 <0.2.3-alpha.1 || ^0.2.3-alpha.2 || ^0.3.0-alpha.1 <0.4.0-0`。如运行在较老版本的 DSH 上可能存在 React 上下文兼容问题，请升级 DSH 宿主。
</details>

---

## 🗺️ 路线图评估 (Roadmap)

| 探索方向 | 评估结论 | 决策理由 |
| :--- | :---: | :--- |
| **增量 Diff Patch** | 暂不做 | 一条围栏仅消耗 200–800 Token，全量重发代价极小且极其稳定；Patch 差异协议的模型遵循成本与出错率反而偏高。 |
| **细粒度 Action 回传** | ✅ 已上线 | 按钮/表单离散手势立即回传；连续滑块拖动尾沿防抖，确保流畅度与模型上下文整洁。 |
| **跨会话深度状态继承** | 暂不做 | 新一轮对话由模型更新新 UI，状态重置是更合理的自然行为；流式输出期间状态已完整保留。 |
| **独立画廊与多语言抽取** | 暂不做 | 画廊素材已由 `demo-prompts`、`gallery.ts` 与 README 全面覆盖；核心内置文案仅数处，保持极简轻量。 |

---

## 🔗 链接与致谢

- [🎨 一起来美化 dsh-genui！征集组件设计、样式灵感和 PR](https://github.com/omdsh-dev/dsh-genui/discussions/510)
- [Linux.do 社区讨论](https://linux.do)
- 欢迎访问 [在线产品站](https://omdsh-dev.github.io/dsh-genui/) 体验更多特性

---

## 📄 开源许可

本项目遵循 [MIT License](LICENSE) 开源协议。

### 交互式地图

`map` 使用延迟加载的 MapLibre 标记和内联路线，并始终提供可键盘操作的地点列表。
地点选择只在本地更新，可通过既有字段机制持久化并由独立提交按钮发送地点 ID。
默认是无街道底图的离线坐标地图；外部样式仅由可信宿主配置，不接受模型 JSON URL。
详见 [地图契约与嵌入、导出说明](docs/map.md)。
