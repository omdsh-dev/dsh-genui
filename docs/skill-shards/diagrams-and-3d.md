# GenUI 分片参考：函数图、3D 场景与轻量辅助组件

覆盖组件：`plot` · `scene3d` · `arrow` · `icon` · `breadcrumb`。

## 数学函数图 `plot`
- `plot`：`{"type":"plot","title":"..."?,"xMin":-6.28,"xMax":6.28,"series":[{"expr":"a*sin(b*x)","label":"...","kind":"line|area|scatter"?,"color":"#hex"?,"params":[{"name":"a","value":1,"min":0,"max":5,"animateTo":3?,"durationMs":4000?,"loop":true?}]}]}`
- 限制：最多 8 条序列（`maxPlotSeries=8`），每条最多 6 个参数（`maxPlotParams=6`）。
- 交互：`params` 渲染为实时滑块（拖动即时重绘且锁定 Y 轴）；配置 `animateTo` 自动显示播放按钮；SVG 支持拖拽平移与滚轮缩放。
- 表达式白名单：`sin/cos/tan/asin/acos/atan/sqrt/cbrt/exp/log/ln/abs/floor/ceil/round/min/max/pow`，常量 `pi/e/tau`，自变量 `x`（其余字母作为参数名）。仅用于连续函数演示，离散业务数据用 `chart` / `echart`。

## 3D 几何场景 `scene3d`
- `scene3d`：`{"type":"scene3d","title":"..."?,"meshes":[{"shape":"box|sphere|cone|cylinder|torus","color":"#hex"?,"size":n|[w,h,d]?,"position":[x,y,z]?,"rotation":[rx,ry,rz]?,"scale":n|[sx,sy,sz]?}],"ambient":0-2?,"background":"#hex"?}`
- WebGL 交互：支持拖拽旋转与滚轮缩放；`meshes` 数量 1–5 个（`maxMeshes=5`）。仅用于空间/几何教学，勿作非空间装饰。

## 连接件、图标与面包屑
- `arrow`：`{"type":"arrow","dir":"down|right","length":16-96,"label":"..."?}` — 两个块之间的细线连接件（1.4px 线宽 + V 形箭头）；上下流程图用它代替文字箭头 `↓`。
- `icon`：`{"type":"icon","name":"Nodes","tone":"info|success|warning|danger|muted|default"?,"size":16|20|24|32?,"tile":true?,"label":"<user-language 无障碍名>"?}` — 内置 749 个图标（64 个内联秒开，其余首次使用按需载入）；`tile:true` 画淡色圆角方底；完整图标名见同目录 `ICON-NAMES.md`，勿凭猜编造。
- `breadcrumb`：`{"type":"breadcrumb","items":["<user-language text>","..."]}` — 路径层级导航，最多 12 项（`maxBreadcrumbItems=12`）。
