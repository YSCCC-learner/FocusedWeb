# Focused Web (PWA)

**永久免续签、全平台通用的 Focused 网页版 & PWA 应用** —— 支持 **iPhone / iPad / Windows / Mac / Android**，无需苹果 688 元开发者账号、无需 Xcode、无需开发者模式！

## 如何使用（永久不过期）
- **在线访问**：https://ysccc-learner.github.io/FocusedWeb/
- **iPhone / iPad 安装**：用 Safari 打开上面网址 → 点底部 **分享按钮** → **「添加到主屏幕」**，即获得独立暖黄图标与全屏原生体验。
- **Windows / Mac 安装**：用 Chrome 或 Edge 打开上面网址 → 点地址栏右侧 **「安装应用」** 图标，即可像桌面软件一样独立窗口运行。

## 核心功能（已同步原生版最新特性）
- **待办清单 + 专注常驻卡片**：支持多清单管理、去重防重、行内编辑、完成归档与一键回档；点击图钉（📌）可将最多 **3 条核心待办** 钉在顶部「专注常驻」暖橙色卡片中常显。
- **星尘礼花完成动画**：完成待办时播放彩色星尘粒子绽放、光环扩散、触觉震动与「今日第 N 项」成就横幅。
- **提醒事项**：支持日期时间、重复规则（永不/每天/每周/每月）、完成归档、5 秒撤销浮条、行内编辑与浏览器到点通知。
- **周期倒计时（本机独立 + 真实墙钟防归零）**：手机与电脑各自独立计时（不走云端覆盖），基于绝对到期时间 `nextFireDate`，刷新页面/锁屏/重启后不归零；支持自定义生效时段与一键开启浏览器通知。
- **支出统计**：今日/本月汇总、分类占比条、行内编辑、删除 5 秒撤回浮条、实时日报/月报反馈、表格预览与 CSV 导出。
- **移动端输入体验优化**：任意输入框聚焦时自动显示贴合键盘上方的 **「收起键盘 ↓」** 悬浮按钮，点击即可收起软键盘。

## 开启跨端免费云同步（iPhone ↔ Windows ↔ Mac）
1. 注册免费 [Supabase](https://supabase.com/) 账号并新建一个免费项目。
2. 在 Supabase 左侧 **SQL Editor** 运行下面这段建表 SQL：
   ```sql
   create table if not exists public.focused_sync (
     sync_key text primary key,
     payload jsonb not null,
     updated_at timestamptz default now()
   );
   alter table public.focused_sync enable row level security;
   create policy "Allow sync by key" on public.focused_sync
     for all using (true) with check (true);
   ```
3. 打开 **Focused Web** 右上角 **☁️**，填入你的 **Project URL**、**Anon Key** 和自定义 **同步码**（例如 `my-focused-2026`），在所有设备上填同一个同步码即可实时双向同步！
   *(注：周期倒计时按设备本机独立运行，不会被云同步覆盖。)*

## 姊妹项目推荐
- [**Focused 原生版（macOS / iOS / iPadOS）**](https://github.com/YSCCC-learner/Focused) — 原生 SwiftUI 体验，带 macOS 悬浮球待办、专注常驻玻璃便签、iOS 桌面小组件与免费 iCloud 云盘文件夹同步（[下载 Mac DMG](https://github.com/YSCCC-learner/Focused/releases/latest)）。
- [**OrbitDock（macOS 双层悬浮程序坞）**](https://github.com/YSCCC-learner/OrbitDock) — 内圈悬停展开常用软件、外圈限时/无限（`∞`）任务软件、内外圈鼠标直接拖拽调序、微信/Telegram/邮件未读红点同步（[下载 Mac DMG](https://github.com/YSCCC-learner/OrbitDock/releases/latest)）。
