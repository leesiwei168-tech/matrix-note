# 日程四象限 · Matrix Note (Tauri v2 Windows 桌面小工具)

基于 **Tauri v2 + Vite + Tailwind CSS + Supabase Realtime** 构建的 Windows 桌面四象限效率工具与置顶便利贴。

## 核心特性

1. **Supabase 实时双向云同步 (`src/supabaseSync.js`)**
   - 读取 `.env` 中的 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_PUBLISHABLE_KEY`
   - 内置极简邮箱注册 / 登录弹窗，完整对接 `public.matrix_items` 与 `public.user_settings`
   - 基于 Supabase Realtime (`postgres_changes`) 实现增、删、改、勾选与音效设置的毫秒级多端双向同步

2. **双模式存储 (`src/localFs.js`)**
   - 保留 **纯本地自定义路径模式**：集成 `@tauri-apps/plugin-dialog` 与 `@tauri-apps/plugin-fs`
   - 支持自由选择任意本地文件夹（包括 OneDrive / 坚果云目录）直接读写 `matrix-note-data.json`，重启后自动加载

3. **Windows 桌面原生能力 (`src/nativeDesktop.js` & `src-tauri/src/lib.rs`)**
   - **原生系统通知 (`@tauri-apps/plugin-notification`)**：日程到点同时触发 Windows 原生系统通知 + WebAudio/自定义音频提示音 + 应用内蓝阴影提醒卡
   - **Hook 传送门 (`@tauri-apps/plugin-opener`)**：卡片 Hook 一键打开网址、任意 URL Scheme（`mailto:`、`obsidian://`、`notion://`、`vscode://` 等）以及本地文档或 `.exe` 程序（支持文件选择器一键挂载）
   - **全局快捷键切换置顶便利贴 (`@tauri-apps/plugin-global-shortcut`)**：任意窗口下按 `Alt + M` 一键在 **无边框置顶迷你便利贴模式** 与 **完整四象限控制台** 之间切换，并记忆各自窗口位置

## Supabase Realtime 开启确认

你已在 Supabase 建好 `matrix_items` 与 `user_settings` 并开启 RLS；若尚未将两张表加入 Realtime 发布通道，可在 Supabase SQL Editor 执行一次：

```sql
alter publication supabase_realtime add table public.matrix_items, public.user_settings;
```

## 开发与打包命令

```powershell
# 确保 Cargo 在当前终端 PATH 中（若未全局配置）
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"

# 启动 Tauri 桌面开发模式
npm run tauri dev

# 打包 Windows 安装包 (.msi / .exe)
npm run tauri build
```
