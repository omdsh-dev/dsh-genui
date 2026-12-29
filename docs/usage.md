# GenUI 使用统计与取数

## 默认开启与即时关闭

从 0.20 起，主人首次在前台打开 GenUI 会看到一次说明，升级后也会提示。可当场点「关闭统计」，或在 **设置 → GenUI → 向开发者发送使用统计** 切换，立即生效。开关保存在本机，同一 DSH 数据目录共用。关闭后停止新增和发送，丢弃待发计数，重新开启只发送新增计数。清除本机历史不改变开关。

未配置的安装默认开启，在前台显示说明后开始。旧版明确关闭的继续关闭，仅开启本机统计的仍只存在本机，直到主人另行选择。启动宿主时设置环境变量 `DO_NOT_TRACK=1` 可禁用上报，自动测试环境也禁止上报。没有设置页的宿主也可在 **GenUI 面板 → 成就** 底部随时更改同一个开关。

共享开启期间，宿主将新增的 UTC 日分类计数（见下方指标表）、随机生成的安装标识、操作系统类型和插件版本通过 HTTPS 自动发送到 `https://cczh-usage.taekchef.workers.dev/v1/genui/days`。不发送已有的本机历史、对话、表单值、网址、账号、会话标识或设备序列号。网络服务处理请求时会接触来源 IP，应用数据库不保存 IP。服务端转换随机标识以便去重，GenUI 的开发者可在运营后台查看汇总，保留 90 天。

首次提示后等待一个批次，持续运行期间每五分钟合并发送一次，重启后可恢复待发批次。断网后可补报最近三个 UTC 日及当天已授权的计数，按安装、版本和日期替换快照。「清除统计」同时清除本机计数、待发快照和随机标识，不会撤回已经送达的汇总。自行部署的汇总服务和开发者共享互相独立。

## 从一次操作取数

1. 在主人账户中打开会话，生成一个包含按钮的卡片，点击会发送消息的按钮。几秒后在设置中点 **查看统计** 或 **刷新统计**。可导出 CSV、JSON，也可二次确认清除。关闭开关后历史仍可查。
2. 没有设置页时，在已登录的 DSH 同源浏览器打开 `/api/genui/usage?days=7` 或 `/api/genui/usage?days=7&format=csv`。查询 1 到 30 个 UTC 自然日，含今天，默认 30 天。`/api/genui/usage?status` 的 `enabled` 表示本机统计，`sharing` 表示开发者上报，`notice` 表示仍需在前台显示说明。403 表示缺少主人权限或开关关闭。503 时检查 Node SQLite 支持和目录权限。

也能在 **运行 DSH 的机器** 上直接读库。使用 Node 22.19+，进入安装的 `@changfenhuang/dsh-genui` 包根目录，源码检出后先执行 `pnpm run build`。请用与宿主相同的系统账户与 `DSH_HOME`。数据库默认为 `~/.dsh/genui/usage.sqlite`，多个 profile 共享同一 `DSH_HOME` 会合并到同一份数据。

```sh
node lib/genui-usage.js csv > genui-usage.csv
node lib/genui-usage.js json > genui-usage.json
```

CSV 表头为 `day,metric,count`，如 `2026-01-02,card.inline,3`。JSON 为 `{ "version": 1, "rows": [{ "day": "2026-01-02", "metric": "card.inline", "count": 3 }] }`。主人 API 另有 `days`、`enabled`、`dropped`，最后一项为本次进程已知的宿主写入失败计数。CLI 只读已落库数据。空行集可能是未打开、没有活动、没有权限采集或数据不完整。

## 0.21 起的安装来源与使用结果

安装来源只在允许共享时核对。插件比对当前 DSH 配置中自己的依赖和实际加载包，分类为包仓库、GitHub、其他 Git、远程压缩包、本地路径或未知。只发送固定的 `distribution.*` 标记。包仓库可能使用镜像，市场与命令行也可能得到同一个包，不能由此猜测入口。仓库的 `scripts/install.sh` 安装成功后在当前配置目录写入只含版本号的 `.genui-script-version`。版本、时间和包来源一致时额外标记 `entry.script`，安装脚本本身没有统计请求。清除本机使用历史会重置已观察版本，不删除安装凭据。开启共享后观察到的版本前进计为 `version.upgrade`，可以和首次提示识别的升级重叠。

客户端按页面内同一卡片和 UTC 日期去重。前台显示过计 `effect.visible`，同一位置先观察到流式生成的另计 `effect.streamed`。其余来源未确认，可能包含历史对话。可操作控件出现在可见区域或被实际操作计 `effect.actionable`，首次操作计 `effect.used`。排除禁用或隐藏的控件、空白和导出菜单。视口统计依赖浏览器的可见性观察能力。加载、切换页面和断网都可能影响汇总。跨日按实际写入日汇总，不做跨页面或跨设备的卡片关联。

成功复制文本或表格、导出文件、回答测验或完成本地批改的卡片计 `effect.result`。文件导出只表示发起下载，不保证落盘。分类次数为 `outcome.copy`、`outcome.table_copy`、`outcome.copy_failed`、`outcome.quiz`、`outcome.graded` 与原有导出计数。表单发送单列 `outcome.form_sent`、`outcome.form_failed`、`outcome.form_unavailable`，分别表示应用接受、失败或没有发送入口。仅记录结果类型，不记录复制内容、表单字段、测验答案、对错、卡片标识、依赖说明、路径或仓库地址。以上行为不能证明用户满意或后续任务完成。

## 如何解释计数

同一时间窗先按指标求和再计算比率。分母为零时显示“暂无数据”。宿主按收到的实时事件计数，浏览器按实际加载与交互计数，两个口径不能直接相除推算端到端转化。

| 要回答的问题 | 计算口径 |
| --- | --- |
| 助手多常使用围栏？ | `assistant.with_fence / assistant.message`。分母为顶层会话的实时非空助手正文消息，排除推理、子会话与恢复历史。每条消息可有多个围栏，总数见 `assistant.fences`。 |
| 浏览器有多少围栏回退到代码？ | 令 F 为 `fence.invalid_json`、`fence.invalid_spec`、`fence.trailing` 之和。回退率为 F / (F + `fence.inline` + `fence.panel`)。只算有稳定来源的定稿或中断围栏。语法恢复 `fence.syntax_recovered`、部分渲染 `fence.partial` 与 `fence.warning` 可以重叠。 |
| 哪些卡片和组件被使用？ | `card.inline`、`card.tool`、`card.sidechat` 统计首次挂载。每张卡每种 `component.<type>` 计一次，含嵌套与条件隐藏节点。首次进入前台视口或实际操作计 `card.viewed`。首次点击或更改卡内控件计 `card.interacted`，排除空白和导出菜单。 |
| 如何识别升级？ | 首次显示说明时，如发现旧版配置、本机计数或浏览器中已有 GenUI 存储键，计 `onboarding.upgrade`。否则计 `onboarding.first_seen`，仅表示首次观察，不能断定新安装。 |
| 动作发送是否顺利？ | `action.sent / (action.sent + action.failed + action.unavailable)`。按 `action.inline`、`action.panel`、`action.sidechat` 看尝试入口。控件发出动作记 `control.<type>`，滑块防抖后计。发送完成只表示宿主发送调用兑现。成功耗时按 <250ms、250ms–<1s、1s–<5s、≥5s 分桶。 |
| 校验和自动纠错有用吗？ | `validate.valid/warning/repaired/invalid` 是互斥的工具执行结果，repaired 表示给出了可修复的 JSON，仍需模型采纳。另看 `render_ui.valid/invalid` 与 `feedback.repair/delivery/failed`。工具重复展示不会增加调用数。 |
| 哪些功能需要排查？ | `panel.*`、`template.*`、`achievements.open`、`settings.*`、`export.*`、`mermaid.*`、`render.error`、`qr.*`、`native.*`。例如二维码链接生成、确认后投递分开计数，未点击的扫码预览不会记投递。 |
| 0.22+ 本机扩展指标有哪些？ | `panel.tools_open`、`panel.continue_with_state`、`card.refine`、`tool.save/update/open/delete/undo/reset/import`、`control.quiz-explain`、`visual.state_save/action_blocked/timeout`、`export.svg/png` 及失败计数、`settings.skill_compact/full`、`native.degraded`、`native.fence_skipped`、`native.tool_null`、`native.degrade_unmapped/unsupported/panel_only`。 |

### 指标分层：远端 v1 冻结词汇与本机扩展词汇

[src/shared/usage.ts](../src/shared/usage.ts) 将计数词汇明确分为两层：

- **远端 v1 冻结词汇（`REMOTE_V1_CLIENT_METRICS` / `REMOTE_V1_HOST_METRICS`）**：与远端 Worker `/v1/genui/days` 契约严格对齐，仅这一层指标会写入 `report_counts` 并参与匿名汇总上报。
- **本机扩展词汇（`LOCAL_CLIENT_METRICS` / `LOCAL_HOST_METRICS`）**：只写入本机 SQLite（`daily` 表），用于设置页 `UsageSummary` 展示以及本机 CSV / JSON 导出，**不会**上传到远端 v1 Worker，确保旧版或未升级的汇总端零破坏兼容。

设置页的 `UsageSummary` 除原始计数外，直接展示**可交互使用率**（`effect.used / effect.actionable`）、**产出结果**（`effect.result`）、**回退率**、**动作送达率**、**本地高频交互**汇总与 **dsh-go 原生降级**汇总；当任一比率的分母为 0 时统一显示 `—`。

完整允许列表见 [src/shared/usage.ts](../src/shared/usage.ts)。不收集正文、表单值、代码、动作名、URL、错误文本、用户或会话 ID。浏览器每页最多记住 4096 个去重键，仅在内存中使用。重载、历史回放和缓存淘汰可再次计数。随机标识可用于估算上报安装的回访，无法代表独立用户和全部安装。

浏览器在等待开关状态时仅在内存暂存分类计数，确认开启后才会提交，约 1.5 秒汇总一次，每批至多尝试 3 次，宿主按随机批号去重。批号保留今天与昨天用于防重复写，清除时保留短期回执。宿主事件约 1 秒落库。跨日按写入时间计，数据库下次访问时清理超出 30 天的数据。断网、提前关页、异常退出、只读目录、开关切换都可能漏计。后续收到 `client.dropped` 或非零 `dropped` 时应标记数据不完整。清除前建议关闭统计并等其他标签页同步。

## 可选的多实例汇总

适用于能单独管理的受信实例。每个来源只拿自己的写令牌，汇总查询单独使用读令牌。来源名由运营者分配，例如 `east`、`west`，请勿使用个人信息。下列命令在同一台机器上演示一次完整流程，先用临时令牌验证。长期使用时由密钥管理服务注入稳定令牌，不要提交到代码库或浏览器。

```sh
export GENUI_USAGE_READ_TOKEN="$(openssl rand -hex 24)"
export GENUI_USAGE_WRITE_TOKEN="$(openssl rand -hex 24)"
export GENUI_USAGE_WRITERS="$(printf '{"east":"%s"}' "$GENUI_USAGE_WRITE_TOKEN")"
export GENUI_USAGE_FILE="$HOME/genui-rollup.sqlite"
node lib/genui-usage.js serve &
collector_pid=$!
# 等待终端显示 Listening on 127.0.0.1:9419
export GENUI_USAGE_PUSH_URL=http://127.0.0.1:9419/v1/usage
node lib/genui-usage.js push
curl -fsS -H "Authorization: Bearer $GENUI_USAGE_READ_TOKEN" "$GENUI_USAGE_PUSH_URL"
curl -fsS -H "Authorization: Bearer $GENUI_USAGE_READ_TOKEN" "$GENUI_USAGE_PUSH_URL.csv" > rollup.csv
kill "$collector_pid"
```

- 中心只监听 `127.0.0.1`，端口由 `PORT` 控制。跨机器使用 HTTPS 反向代理，对访问来源和频率设限，避免记录令牌及正文。中心需要 `GENUI_USAGE_READ_TOKEN` 和 `GENUI_USAGE_WRITERS`（来源名到写令牌的 JSON 对象）。来源名限 1 到 48 个小写字母、数字、下划线或连字符，所有令牌互不相同，限 32 到 128 个 URL 安全字符。
- 每个实例只需设置自身的 `GENUI_USAGE_WRITE_TOKEN`、`GENUI_USAGE_PUSH_URL=https://<汇总域名>/v1/usage` 与本机 `DSH_HOME`。显式执行 `push` 才会发送每日分类总数，可交给现有定时任务每小时串行运行并监控退出码。不要同时推送同一来源的不同快照，最后到达的快照生效。
- 每次成功 PUT 整体替换单一来源，重复上传不会累加。GET 返回按日、指标求和后的 JSON 或 CSV。中心数据库保留来源名和计数，启动时及每小时删除超过时间窗的行。关闭或清除本地统计不会撤回已有快照。要撤回，请关闭并清除本地统计后再推送空快照，确认成功后撤销对应令牌。
- 从源码回归可在构建后运行 `node scripts/check-usage.mjs`，覆盖两个独立数据库、重复推送、读写权限、异常字段、原子回滚和清空单一来源。安装包验收可在仓库的 `--smoke --compat` 测试上追加 `--usage`，用隔离 profile 和本地回复回放确认浏览器及宿主都有数据。
