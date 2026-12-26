# Focused Web (PWA)

**永久免续签、全平台通用的 Focused 网页版 & PWA 应用** —— 支持 **iPhone / iPad / Windows / Mac / Android**，无需苹果 688 元开发者账号、无需 Xcode、无需开发者模式！

## 如何使用（永久不过期）
- **在线访问**：https://ysccc-learner.github.io/FocusedWeb/
- **iPhone / iPad 安装**：用 Safari 打开上面网址 → 点底部 **分享按钮** → **「添加到主屏幕」**，即获得独立暖黄图标与全屏原生体验。
- **Windows / Mac 安装**：用 Chrome 或 Edge 打开上面网址 → 点地址栏右侧 **「安装应用」** 图标，即可像桌面软件一样独立窗口运行。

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
