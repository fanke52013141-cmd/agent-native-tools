# 更新记录（CHANGELOG）

## 2026-12-31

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
