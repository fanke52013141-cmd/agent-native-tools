# AI 随手记 — DESIGN.md（鹅黄治愈极简版 V3.0）

## 1. Visual Theme and Atmosphere

- **Surface & Tone**: Warm butter-yellow & cream minimal mobile aesthetic (`#FFFDF7` creamy canvas, `#FFFFFF` soft-bordered cards, `#FFD84D` butter-yellow accents with high-contrast `#1C1917` charcoal ink). Calm, cozy, zero technical jargon.
- **Layout Density**: Clean mobile-first card grid (`max-w-md` centered 390px phone viewport), ultra-subtle warm stone hairlines (`#EFE9DC`), generous rounded corners (`rounded-2xl` / `rounded-3xl`), 3-tab bottom navigation (`助手` / `日程` / `看板`).
- **Interaction Paradigm**: Chat-first Agent creation & analysis, manual todo check-off and lightweight item editing (silently feeding weekly prompt self-optimization), plus 4-domain pure-data dashboards (`账单` / `任务` / `待办` / `记事`) with direct pure-data Excel export and one-tap jump-to-chat AI analysis.

## 2. Color Palette and Roles

### Primary Foundation
- **Cream Canvas** (`#FFFDF7`): Root mobile background surface.
- **Pure Paper** (`#FFFFFF`): Elevated cards, bottom navigation, and edit drawers.
- **Warm Sand** (`#F5F0E4`): Segmented tab track and progress bar tracks.
- **Warm Hairline** (`#EFE9DC`): Subtle 1px card borders and dividers.

### Accent & Interactive
- **Butter Yellow** (`#FFD84D`): Primary brand accent, active pill indicator, user chat bubble fill, primary CTA (`登录`, `保存修改`, `AI 分析`), and expense ranking bars. Always paired with `#1C1917` charcoal text for WCAG AAA readability.
- **Soft Custard** (`#FFF6CC`): Hero summary highlights, quick-example chips, overdue warning container, and reminder modal header.
- **Honey Amber** (`#B45309` / `#D97706`): Secondary warm accents, reminder icons, and active dates.

### Typography Hierarchy
- **Charcoal Ink** (`#1C1917`): Primary headings, monetary totals, active labels, and text on Butter Yellow surfaces.
- **Warm Espresso** (`#57534E`): Section labels and secondary titles.
- **Muted Stone** (`#78716C`): Metadata, timestamps, counts, and inactive tabs.
- **Soft Pebble** (`#A8A29E`): Placeholders and completed strike-through copy.

### Functional Status States
- **Meadow Green** (`#15803D` / `#16A34A`, tint `#ECFDF5`): Completed todos, achieved habit cards, income highlights, and reminder done badges.
- **Berry Rose** (`#BE123C` / `#E11D48`, tint `#FFF1F2`): Unread reminder dots, delete buttons, and validation alerts.
- **Flame Orange** (`#EA580C`): Habit / task card flame icons.

## 3. Typography Rules

- **Font Family**: System CJK sans-serif (`-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`), enforcing `tabular-nums` on all currency values, percentages, and dates.
- **Scale**:
  - **Hero Total**: `30px` (`text-3xl`), ExtraBold (`800`), `tabular-nums`, tight tracking.
  - **Page Header**: `16px` (`text-base`), Bold (`700`), `#1C1917`.
  - **Card Title & Body**: `14px` (`text-sm`), Regular/SemiBold (`400-600`).
  - **Metadata & Pills**: `11px–12px` (`text-[11px]` / `text-xs`), Medium/Bold (`500-700`).

## 4. Component Stylings

- **3-Tab Bottom Navigation**: Fixed bar (`助手`, `日程`, `看板`) with Butter Yellow (`#FFD84D`) capsule highlight behind active icon and Charcoal Ink text.
- **Chat Bubbles**: User messages in `#FFD84D` Butter Yellow with `#1C1917` Charcoal text (`rounded-3xl rounded-br-lg`); Assistant messages in `#FFFFFF` with `#EFE9DC` border (`rounded-3xl rounded-bl-lg`).
- **Dashboard Action Header**: Compact single-row pair of crisp action buttons — `导出报表` (white bordered pure-data Excel export) and `AI 分析` (Butter Yellow pill jumping to Chat with context). Zero explanatory subtitle clutter.
- **Unified Time Bar**: Compact inline switcher (`按月` / `按年` / `自定义`) with `< 2026年12月 >` arrows or dual date inputs shared across all 4 board tabs.
- **Ranking & Progress Bars**: `8px` (`h-2`) `rounded-full bg-[#F5F0E4]` track with `#FFD84D` (in-progress/expense) or `#16A34A` (achieved/income) fill.

## 5. Layout Principles

- **Container**: Centered `max-w-md` mobile frame on web preview; edge-to-edge full-screen on Android APK with safe-area padding.
- **Spacing Grid**: `4px` base unit; generous breathing room (`p-4`, `space-y-3.5`).
- **Copywriting Rule**: Ultra-concise Chinese labels only (2–4 characters per button/tab); never display technical terms like "Agent", "Sheet", or "只读展示" in C-end copy.

## 6. Stitch Generation Notes

- **Atmosphere Keywords**: warm butter yellow mobile app, creamy minimal Chinese finance dashboard, cozy stationery aesthetic, charcoal ink on pastel yellow, ultra-clean zero-jargon UI.
- **Canonical Colors**: Cream Canvas `#FFFDF7`, Pure Paper `#FFFFFF`, Butter Yellow `#FFD84D`, Soft Custard `#FFF6CC`, Warm Hairline `#EFE9DC`, Charcoal Ink `#1C1917`, Meadow Green `#15803D`.
- **Component Prompts**:
  - *Butter Yellow Dashboard*: Mobile 4-tab analytics board (`账单/任务/待办/记事`) with compact top `导出报表` + `AI 分析` buttons, `按月/按年/自定义` time switcher, Butter Yellow total expense hero card (`¥2170.90`), and descending category progress bars.
  - *Butter Yellow Chat Home*: Minimal chat interface on cream canvas with Butter Yellow user bubbles, inline bill/checkin/Excel cards, and a clean bottom input bar.
  - *Schedule with Manual Check*: 3-tab schedule screen (`待办/任务卡/记事`) with warm custard overdue alert, tappable green/stone todo checkboxes, and Butter Yellow habit progress bars.
