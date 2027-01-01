# 更新记录（CHANGELOG）

## 2027-01-01

### 随心记

- 统一 Android 应用名称、网页标题、登录页、提醒和导出文件名称。正式版沿用原包名、签名和更新地址。

### 习惯补卡与重复提交保护

- 周、月日历的浏览区间和打卡日期分开传递。选中的日期决定打卡周期和历史目标，未选日时按今天，禁止提前打卡。
- 快捷打卡和 Agent 共用条件写入与撤销。打卡、变更记录、计数在 D1 批次内处理，重试复用请求编号，进度变更或已达标时拒绝过期请求。
- 收到成功回执才更新进度，提供 5 秒撤销，达标后可在详情确认额外打卡。详情标识相隔不超过 5 秒的同日同卡记录，历史数据不自动删除。
- 清理日程与看板缓存，补充提交和刷新日志。覆盖跨年周期、并发、超额、超时重试和回滚测试。

### 多图预览与分账修复

- 同一条消息可附 1 至 4 张图片。草稿与日程等入口并排，左右滑动斜叠卡片切换，点击放大，再点关闭。发出时立即使用本地预览，聊天缓存不存图片。
- 每张临时预览的长边上限为 800 像素，编码后不超过 128 KB，仍在周日清理。兼容旧单图。
- 识别带金额和备注的分账要求。工具 JSON 文本不会直接执行或当成成功回执，必要时请求模型重新调用工具，未成功则明确提示。历史异常消息不自动补账。

### 灵感对话图片识别

- 支持选择单张照片或粘贴截图。设备端转为 JPEG，长边最高 2560 像素，超过 10 MiB 自动降低质量，识别图上限 3 MiB。仅将识别图发给配置的模型，原图不入库。
- 单发图片仅识别。文字说明可授权记账、保存笔记、添加待办、创建习惯或打卡。图片内容本身不授权写入。
- D1 v4.5 新增 chat_previews，仅保留不超过 24 KB 的缩略图。每周日北京时间 23:55 清理，清理后显示图片图标，保留聊天文字和业务记录。模型服务和云备份保留周期由相关服务控制。

### AI 偏好与周报

- 我的页面使用单行入口，弹窗分别设置日常表达和周报写作偏好。留空使用默认风格。
- 开启周报后，北京时间周日 23:50 向灵感对话发送一周手账，23:55 补发检查。周报使用两周汇总及周报偏好，发送后作为聊天记录保留。关闭或重置不删除历史消息。
- D1 v4.4 增加两个提示词字段。同步更新 Android WebView 对应的 Workers 前端及 Pages 入口。

## 2026-12-31

### Android 正式签名与更新下载

- 原 3.1.8 使用临时调试证书。首次安装正式版（com.ailife.agent.stable）会保留原应用，使用原账号登录并核对云端数据。本地登录状态、权限与系统提醒独立，避免两端重复提醒。
- main 的 Android 与前端代码变更自动触发发版。版本使用 3.3.构建号，缺少固定密钥或签名指纹、包名、版本不匹配时停止发布。
- 更新接口优先提供按版本缓存的 Cloudflare 下载地址，源站为 GitHub Release。发布后保留历史安装包，禁止替换同版本文件。

### Agent 与分析服务优化（本地开发版）

- 日程默认显示本周。明细继续读取业务记录，统计服务统一金额、完成率和笔记字数口径。
- Agent 按意图加载上下文，按任务复杂度限制轮数，拦截重复写入。工具写入后回查，结果不明确时要求核对。
- 业务接口与工具共享部分写入逻辑。通过变更日志识别过期快照，按受影响日期和业务类型刷新，必要时重建。
- 单账户可设置回复方式和关注重点。自动周报默认关闭，开启后每周日北京时间 23:55 向配置的模型发送两周汇总，只保留最新一期。关闭并保存会清除周报。

发布前备份 D1，先部署 Worker 并确认初始化至 v4.3（新增 personal_settings），检查 /api/health 返回 personal 能力和登录后 /api/personal 读写，再发布前端。旧后端下隐藏偏好入口。验证定时任务时使用测试账户。回退前先关闭周报，保留新增表。

### 3.3.0-dev · 看板、日程与强提醒体验优化（开发版）

- **看板与记录卡片**（#28、#30）简化四张汇总卡标题，移除重复日期、账单装饰图标和右上角数量提示。统一卡片间距、标签和文字层级。看板、日程根据浮动顶栏实测高度留白，移动端上下间距统一为 12px。
- **日期选择**（#26、#27、#33）日、周、月导航等宽，切换日期时保持居中。日历弹窗改用日期下方圆点标记今天，选中日期用黄色圆底，点击直接选择，支持遮罩、Esc 和 Android 返回键关闭。
- **记录与搜索**（#29、#32、#34）账单大类改为响应式等宽图标网格。移除笔记搜索占位文字，保留无障碍名称，软键盘弹出时隐藏底部导航。
- **消息与版本**（#23、#24）向上滚动自动加载较早消息并补偿滚动位置，失败可重试。区分 Web 构建、Android 安装和远程发布时间，Web 不提供 APK 安装入口。
- **Android 强提醒**（#31）增加关闭、轻柔、标准、强烈及测试震动，按模式使用通知渠道，避免重复震动。旧安装包需更新原生桥接后才能使用新设置。
- **验证与范围** Web 生产构建通过，本地浏览器已检查日期切换、分页、分类网格、搜索、版本和看板布局。Android 仅完成 Java 语法及震动模式静态检查，APK 构建、真机软键盘和通知震动仍待验证。本次不含图片上传（#25）、数据库迁移或线上发布。

### 0.5 AI 对话 SSE 流式输出（首字实时吐出 + 卡片抢先呈现）
- **双通道流式适配**（`backend/src/agent/gemini.ts`）：新增 `callGeminiStreamWithRetry()`，原生支持 Gemini `:streamGenerateContent?alt=sse` 与 OpenAI 兼容 `stream: true`，自动过滤 `<think>` 隐藏块；仅在尚未吐出任何字符时安全回退重试，杜绝半截重复文本。
- **统一流式 Agent 引擎与接口**（`backend/src/agent/runtime.ts`、`backend/src/index.ts`）：`runAgentTurn()` 新增 `onEvent` 回调，新增 `POST /api/chat/stream`（保留 `POST /api/chat` 全量兼容），实时推送 `status`（理解/读取/写入/整理）→ 工具完成后立即抢先推送 `cards` → 逐字推送 `delta` → 末尾 `done` 落库权威结果；幻觉拦截触发时发送 `reset` 清空临时气泡。
- **前端流式客户端与实时气泡 UI**（`mobile-app/src/lib/api.ts`、`mobile-app/src/pages/ChatPage.tsx`、`mobile-app/src/index.css`）：新增 `sendChatStream()`（支持跨分片 UTF-8 SSE 解析、无感续期、`401/409` 拦截与旧环境自动降级）；聊天区实时显示阶段状态、抢先卡片与暖黄色闪烁光标。
- **测试与部署**：新增 `backend/tests/stream.test.mjs`（`SSE01 / SSE02` 2/2 全绿），后端 Worker `1a79c3f9-ceb3-4a11-b300-a3c641150030`、前端 Worker `462d8919-453c-4531-ad71-d86fec6deec2`。

### 0. P0 全链路提速（冷启动 / 同源代理 / 并行工具 / 乐观更新）
- **干掉冷启动 ~50 次串行迁移**（`backend/src/db/bootstrap.ts`）：新增 `bi_meta['schema_version'] = 'v4.2'` 快路径哨兵，版本匹配时仅查 1 行（`0.5ms`）跳过全部 `ALTER/CREATE TABLE`，`POST /api/auth/login` 实测从 **`2,580ms` → `637ms`（4.0×）**。
- **前后端同源 Service Binding 代理**（`mobile-app/worker.js`、`wrangler.jsonc`、`storage.ts`、`logger.ts`、`LoginPage.tsx`、`App.tsx`）：`/api/*` 在 Cloudflare 边缘内网直连 `ai-life-agent-backend`，Web 与 APK（`server.url`）自动走同源相对路径，消除二次 TLS 握手（省 `~1.2s`）与所有写请求的 CORS `OPTIONS` 预检（每次省 `~250~500ms`），同时保留原生强提醒绝对地址回退与旧 APK 直连兼容。
- **工具分批并行执行**（`backend/src/agent/runtime.ts`）：按 `0(建卡) → 1(写) → 2(打卡) → 3(读)` 依赖组内并行执行（`chunk = 10`），`M05`（100 笔账单压力测试）从 **`807ms` → `139ms`（5.8×）**。
- **高频交互 0ms 乐观更新**（`mobile-app/src/pages/SchedulePage.tsx`）：待办勾选、逾期待办顺延、习惯打卡 `+1` 立即更新界面与本地缓存（`< 16ms`），后台静默同步并在异常时自动回滚提示。
- **账单看板精简查询**（`backend/src/index.ts`）：`GET /api/views/stats/bills` 对侧收支改用 `COALESCE(SUM(amount), 0)` 聚合替代二次全量扫表，实测从 **`833ms` → `230ms`（3.6×）**。
- **线上部署版本**：后端 Worker `42a5cfb3-f43c-45b5-8fa2-7a6ee3f0bf4f`；前端 Worker `8149d5b8-84bb-404b-8de5-5a6f2cb42d93`。

### 1. 统计数仓止血与五域二阶分析指标（`b25afc3`）
- **根治快照膨胀**：
  - `bi_snapshot` 从 `23,838` 行（`44.0 MB`）压缩至 `105` 行（`0.88 MB`），体积下降 **97.9%**，与 `bi_manifest` 严格 1:1 对齐。
  - 新增增量水位短路（`sourceRevision / asOf` 未变且无待处理 `bi_job` 时直接跳过写入）。
  - 改为仅物化顶层范围与活跃分类；分类最后一笔账单被删空时自动写入 0 值快照覆盖旧 manifest，避免残留幽灵金额。
  - 每次原子切换 `bi_manifest` 后自动 GC 旧 `generation`、过期 `as_of` 及 7 天前已完成队列。
- **全写入口补齐 `change_log` 与自动增量刷新**：
  - 补全账单改删、待办勾选/顺延/改删、提醒完成/推迟、笔记改删、习惯打卡/撤卡、软删恢复、请求重试等所有手动与工具写入口的 `change_log`、`postpone_count`、`todo_events`、`original_date` 记录，并统一走 `waitUntil` 异步增量刷新。
- **补全 `bi_job` 消费链路**：
  - `reader.ts` 保持 100% 严格只读隔离（缺快照返回 `202 pending`）；`/api/analytics/query` 在 `202` 时由 `waitUntil` 异步消费 `bi_job`；AI 工具 `get_analytics_snapshot` 命中未物化区间时即时构建单一 `customScope` 并首轮直出结果；每周 Cron 顺带兜底维护。
- **五域二阶分析指标（代码预计算，AI 零手算明细）**：
  - `bill`：月底预测（`projection`）、日/周/月趋势（`trends`）、工作日/周末均值对比与集中度（`structure`）、异常大额检测（`anomalies.outliers`）、涨跌分类贡献榜、`topTags`、`topTransactions`。
  - `task`（习惯）：对齐起止日期（`v1` 初始规则兼容更早 `start_date`，`v2+` 严格保护历史周期）、保留已归档历史周期、归档评级分布（优秀/完成/失败）、连续达标（`currentStreak / bestStreak`）、星期分布与薄弱星期（`weakestWeekday`）、最难/最稳习惯榜。
  - `todo`（待办与提醒）：接管 `todos` 表定时提醒履约率（`reminderStats`）、实时逾期积压 `overduePendingCount`、平均拖延天数（`procrastination.avgDelayDays`）、顺延钉子户榜（`chronicPostponed`）、`topTags`。
  - `note`（纯笔记）：活跃天数、累计字数、篇均字数、`topTags`、`dailySeries`。
  - `overview`（跨域总览）：补齐四域上期环比 `comparisons.previous`、跨域标签聚合 `crossDomainTags`、客观事实亮点 `highlights`。
- **统一 AI 分析路由**：系统提示词与工具描述明确「分析/趋势/预测/对比 → `get_analytics_snapshot`，明细 → `query_*_stats`，搜索 → `search_records`」，`query_todos_stats` 与 `query_notes` 同步补齐一致指标。
- **测试与部署**：新增 `backend/tests/analytics-v2.test.mjs`（`GC01 / JOB01 / MET01 / MET02` 4/4 全绿），`tsc --noEmit` 通过，后端 Worker 版本 `56d77d35-086b-4e89-9092-64baa44544a0`。

### 2. 日程快捷添加预填文案精简（`7b7e13e`）
- 日程页点击 `+` 跳转输入框时，预填文案统一精简为 `添加待办：`、`添加习惯：`、`添加笔记：`（所选日期通过隐藏 `context.selectedDate` 静默传递）。
- 前端 Worker 版本：`04df80bf-8fe3-455c-bcb0-0c808469be35`。

### 3. 四页面渐进式高斯模糊特效（`1d109d4` / `ae93b95`）
- 新增 `ProgressiveBlurEdge.tsx`（4 层递增模糊 `2px / 6px / 12px / 22px` + 错位渐变蒙版 + `pointer-events-none`），覆盖 `灵感`、`日程`、`看板`、`我的` 四个主页面及穿透式悬浮顶栏/底栏。
- `灵感` 页底部虚化使用 `ResizeObserver` 动态严格贴合白色对话框上沿（1～3 行自适应），上方 3 只趴边萌宠背后内容保持清晰锐利。
