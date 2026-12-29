# GenUI 分片参考：媒体、画廊、扫码与社交帖预览

覆盖组件：`audio` · `video` · `carousel` · `image-group` · `avatar` · `qrcode` · `x-post` · `linkedin-post`。

所有媒体 `src` / `poster` / `avatar` / `images` 仅接受 `http(s)` 或同源相对路径（本机文件走 `/api/file?path=<绝对路径 percent-encoded>`），不接受 `file:` / `data:` / `javascript:`。

## 媒体与画廊
- `avatar`：`{"type":"avatar","name":"...","color":"#hex?"}`。
- `audio`：`{"type":"audio","src":"/api/file?path=...","alt":"<user-language description>","loop":true?}` — 原生控制条，不自动播放。
- `video`：`{"type":"video","src":"/api/file?path=...","alt":"<user-language description>","poster":"..."?,"loop":true?,"muted":true?,"aspectRatio":"16:9|4:3|1:1|9:16"?}` — 原生播放/音量/全屏控制，不自动播放。
- `carousel`：`{"type":"carousel","title":"<user-language title>","items":[{"type":"card","title":"...","items":[...]}],"itemWidth":240?,"gap":3?}` — 原生节点横向滚动；最多 24 项，宽度 80–640px（默认 240，≤轨道宽 85%）；`gap`×4px（默认 12px）；不自动播放，支持左右键 / Home / End，浏览不发 action。
- `image-group`：`{"type":"image-group","title":"<user-language title>","items":[{"src":"...","alt":"...","caption":"..."?}]}` — 最多 24 张图自适应换行，点击原生 lightbox 放大（左右键/Home/End/Esc），不发 action；完整说明见 `docs/gallery.md`。

## 二维码扫码
- `qrcode`：`{"type":"qrcode","content":"https://example.com","size":180?,"caption":"..."?,"alt":"..."?,"scan":{"message":"...","once":true?}?}` — 客户端绘制 SVG 二维码；`content` 必填，`size` 64–512（默认 180），`caption` 在码下、`alt` 在码上。带 `scan` 时生成绑定当前会话的扫码链接（默认一次性、10 分钟过期），手机扫码确认后将 `message` 发回会话；`localhost` 不可扫码，导出 HTML 时回退普通二维码显示 `content`。

## 社交帖预览（发布前审阅草稿）
正文逐字保留换行与空行，不写 Markdown（平台不渲染 `**`），`\n` 表示换行。
- `x-post`：`{"type":"x-post","author":{"name":"Alex","handle":"alex","avatar":"..."?,"verified":true?},"timestamp":"Draft"?,"posts":[{"text":"第一段\n\n第二段","images":["..."]?,"quote":{"name":"...","handle":"...","text":"..."}?}],"limit":280?}` — 单条或多条串推（最多 25 条，每条最多 4 图，单条正文 ≤10,000 字符）；按 `twitter-text` 加权计数（URL=23，CJK/emoji=2，换行=1），最后 20 字变黄，超限或含非法字符变红。
- `linkedin-post`：`{"type":"linkedin-post","author":{"name":"Alex","headline":"..."?,"avatar":"..."?},"text":"开头钩子\n\n正文","images":["..."]?,"device":"desktop|mobile"?,"timestamp":"1h"?}` — 估算折叠位置（桌面 ≈210 字符 / 手机 ≈140 字符，且最多 3 行），点击本地展开/收起；正文 ≤6,000 字符，超 3,000 字符标红提示。
