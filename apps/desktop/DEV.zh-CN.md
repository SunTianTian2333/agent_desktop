# AgentOS 桌面客户端开发与打包指南

本文档适用于本仓库（`agentos-desktop`）的桌面客户端，工作目录为 **`apps/desktop`**。

产品名：**AgentOS**（基于 Hermes Desktop / Hermes Agent）。

---

## 环境要求

| 项目 | 要求 |
|------|------|
| Node.js | `^20.19.0` 或 `>=22.12.0` |
| 依赖安装 | 必须在**仓库根目录**执行 `npm install` |
| Windows 打包 | 建议在 **Windows** 上执行 `dist:win`（交叉编译易出问题） |

---

## 首次准备（只做一次）

在仓库根目录安装 workspace 依赖：

```bash
cd /path/to/agentos-desktop    # 示例：/home/stt/work/agentos-desktop
npm install                    # 或：npm run install:desktop
```

进入客户端目录：

```bash
cd apps/desktop
```

> 若在 `apps/desktop` 直接 `npm run dev` 报错 `Run from repo root: ... npm ci`，说明根目录依赖未安装。

---

## 开发模式

在 `apps/desktop` 目录执行：

```bash
npm run dev
```

作用：

- 启动 Vite 前端（`127.0.0.1:5174`）
- 启动 Electron 窗口
- UI 热更新，改代码自动刷新

### 常用命令

| 命令 | 用途 |
|------|------|
| `npm run dev` | 标准开发模式 |
| `npm run dev:fake-boot` | 模拟启动进度条（测 UI） |
| `npm run profile:main` | 开发 + 主进程调试（`--inspect=9229`） |
| `npm run profile:main:cpu` | 开发 + CPU profiling |
| `npm run start` | 先 `build` 再启动 Electron（非热更新） |
| `npm run preview` | 预览已 build 的前端（端口 `4174`） |

### WSL 本地开发（推荐启动方式）

WSL 里 `npm run dev` 会 **Local 自 spawn** `hermes dashboard`，需要 Hermes 的 **web 前端已构建**。  
Vite 产物在 **`hermes_cli/web_dist/`**（**不是** `web/dist/`）。

**首次构建，或 `web/` 源码有变更时：**

```bash
cd ~/work/hermes-agent/hermes-agent/web   # 按你的 Hermes 源码路径调整
npm install
npm run build
ls ../hermes_cli/web_dist/index.html      # 确认产物存在
```

**每次启动 dev（已验证可用）：**

```bash
# 1. 清进程和端口
pkill -f "electron.*agentos-desktop" 2>/dev/null
pkill -f "hermes dashboard" 2>/dev/null
fuser -k 5174/tcp 2>/dev/null || lsof -ti:5174 | xargs -r kill -9

# 2. 指向 Hermes 源码与 web 产物（必须是 web_dist）
export HERMES_DESKTOP_HERMES_ROOT=~/work/hermes-agent/hermes-agent
export HERMES_DESKTOP_WEB_DIST=~/work/hermes-agent/hermes-agent/hermes_cli/web_dist

# 3. Local 模式：删除 Remote 配置
rm -f ~/.config/AgentOS/connection.json

# 4. 启动
cd ~/work/agentos-desktop/apps/desktop
npm run dev
```

可将第 2 步的 `export` 写入 `~/.bashrc`，避免每次手动设置。

| 日志 / 现象 | 原因与处理 |
|-------------|------------|
| `Frontend not built. Run: cd web && npm run build` | 未 build，或 `HERMES_DESKTOP_WEB_DIST` 指到了 `web/dist` |
| `Port 5174 is already in use` | 上次 dev 未退出，执行上面的 `pkill` / `fuser` |
| 卡在「正在连接桌面网关」且反复 `backend exited (SIGTERM)` | 同上，检查 `desktop.log` 是否有 `Frontend not built` |
| `401 Unauthorized` | 误连外部带认证的 dashboard；保持无 `connection.json` 走 Local |

### 可选环境变量

**Linux / macOS / WSL：**

```bash
HERMES_DESKTOP_HERMES_ROOT=/path/to/hermes-agent npm run dev
HERMES_DESKTOP_WEB_DIST=/path/to/hermes-agent/hermes_cli/web_dist npm run dev
HERMES_HOME=/tmp/throwaway npm run dev
HERMES_DESKTOP_USER_DATA_DIR=/tmp/agentos-dev npm run dev
```

**Windows（PowerShell）：**

```powershell
$env:HERMES_DESKTOP_HERMES_ROOT="C:\path\to\hermes-agent"
$env:HERMES_DESKTOP_WEB_DIST="C:\path\to\hermes-agent\hermes_cli\web_dist"
$env:HERMES_HOME="C:\tmp\hermes-dev"
$env:HERMES_DESKTOP_USER_DATA_DIR="C:\tmp\agentos-dev"
npm run dev
```

| 变量 | 作用 |
|------|------|
| `HERMES_DESKTOP_HERMES_ROOT` | 指定 Hermes 源码目录（WSL dev 必填） |
| `HERMES_DESKTOP_WEB_DIST` | dashboard 静态资源目录；WSL dev 设为 `<hermes-root>/hermes_cli/web_dist` |
| `HERMES_HOME` | 隔离 Hermes 运行时配置（不污染真实 `~/.hermes`） |
| `HERMES_DESKTOP_USER_DATA_DIR` | 隔离桌面客户端数据（`connection.json` 等） |
| `HERMES_DESKTOP_DEV_SERVER` | 开发模式由 `npm run dev` 自动设置，一般无需手动指定 |

---

## 构建与打包

均在 `apps/desktop` 目录执行。

### 仅编译（不打包 exe）

```bash
npm run build
```

产出：`dist/`（前端静态资源与编译产物）。

### 本地运行已编译版

```bash
npm run start
# 等价于：npm run build && electron .
```

### 快速打包（免安装目录）

```bash
npm run pack
```

产出示例（Windows）：

```
apps/desktop/release/win-unpacked/AgentOS.exe
```

可直接运行，**不生成安装包**。适合本地快速验证。

### 正式安装包

```bash
# Windows（NSIS + MSI，建议在 Windows 上执行）
npm run dist:win

# 仅 NSIS 安装包
npm run dist:win:nsis

# 仅 MSI
npm run dist:win:msi
```

其他平台：

```bash
npm run dist:mac      # DMG + zip
npm run dist:linux    # AppImage + deb + rpm
npm run dist          # 当前平台默认格式
```

### 打包产物位置

```
apps/desktop/release/
├── win-unpacked/AgentOS.exe           # pack / dist 解压版
├── AgentOS-<version>-win-x64.exe      # NSIS 安装包
└── AgentOS-<version>-win-x64.msi      # MSI 安装包
```

`pack` / `dist:*` 会设置 `HERMES_DESKTOP_BUNDLE_AGENT=1`，将 agent 打入安装包；首次启动可能执行 bootstrap 安装脚本。

---

## 典型部署：WSL 后端 + Windows 客户端

这是本 fork 常见的开发方式：**dashboard 在 WSL 跑，桌面客户端在 Windows 跑**。

### 1. WSL 启动 dashboard

```bash
cd ~/work/hermes-agent/hermes-agent   # 按实际路径调整
hermes dashboard --host 0.0.0.0 --port 9119
```

说明：

- Windows 无法访问 WSL 内的 `127.0.0.1`，必须用 WSL IP（如 `192.168.59.99`）。
- `--host 0.0.0.0` 会启用认证（`auth_required: true`，`basic`），客户端需完成 **Sign in**。
- 查看 WSL IP：`hostname -I`

### 2. Windows 验证网络

```powershell
curl http://<WSL-IP>:9119/api/status
```

应返回 `StatusCode: 200`。

### 3. 配置 Remote 连接

**先完全退出 AgentOS**，在 PowerShell 一键写入 `connection.json`：

```powershell
New-Item -ItemType Directory -Force -Path "$env:APPDATA\AgentOS" | Out-Null
@'
{
  "mode": "remote",
  "remote": {
    "url": "http://192.168.59.99:9119",
    "authMode": "oauth"
  },
  "profiles": {}
}
'@ | Set-Content -Path "$env:APPDATA\AgentOS\connection.json" -Encoding UTF8
```

将 `192.168.59.99` 替换为当前 WSL IP。

一行版：

```powershell
'{"mode":"remote","remote":{"url":"http://192.168.59.99:9119","authMode":"oauth"},"profiles":{}}' | Set-Content "$env:APPDATA\AgentOS\connection.json" -Encoding UTF8
```

### 4. 启动 Windows 客户端

```powershell
# 开发模式（在 apps/desktop 目录）
npm run dev

# 或运行打包产物
& "C:\path\to\agentos-desktop\apps\desktop\release\win-unpacked\AgentOS.exe"
```

### 5. 完成网关登录

启动后进入 **设置 → Gateway**：

1. 确认模式为 **Remote**，URL 指向 WSL dashboard
2. 点击 **Sign in / 登录**
3. 在弹出窗口输入 dashboard 的 **basic 用户名和密码**

未 Sign in 会出现「正在重新连接 AgentOS」循环。

### 全在 WSL 开发（更简单）

若不需要跨 Windows/WSL，可在 WSL 内：

```bash
cd apps/desktop && npm run dev
```

Gateway 使用 **Local** 模式，无需 Remote 配置。

---

## 配置与日志路径

### Windows

| 路径 | 内容 |
|------|------|
| `%APPDATA%\AgentOS\connection.json` | 本地/远程连接配置 |
| `%APPDATA%\AgentOS\` | 桌面客户端用户数据 |
| `%LOCALAPPDATA%\hermes\` | Hermes 运行时（Local 模式 bootstrap） |
| `%LOCALAPPDATA%\hermes\logs\desktop.log` | 启动与后端日志 |

查看配置：

```powershell
Get-Content "$env:APPDATA\AgentOS\connection.json"
Get-Content "$env:LOCALAPPDATA\hermes\logs\desktop.log" -Tail 40
```

打开配置目录：

```powershell
explorer "$env:APPDATA\AgentOS"
```

### Linux / macOS / WSL

| 路径 | 内容 |
|------|------|
| `~/.config/AgentOS/connection.json`（Linux） | 连接配置 |
| `~/Library/Application Support/AgentOS/`（macOS） | 用户数据 |
| `~/.hermes/` 或 `$HERMES_HOME` | Hermes 运行时 |
| `$HERMES_HOME/logs/desktop.log` | 启动日志 |

---

## 本 fork 相关说明

相较原版 Hermes Desktop，本仓库（AgentOS）已做部分调整：

| 改动 | 文件 | 说明 |
|------|------|------|
| 跳过 BFF 账号登录门禁 | `src/app/index.tsx` | 直接进入桌面，不经过 LoginScreen |
| 解锁 Gateway 设置 | `src/app/settings/gateway-settings.tsx` | 可切换 Local/Remote，Remote URL 示例 `127.0.0.1:9119` |
| 移除 BFF 退出登录 | `src/app/shell/gateway-menu-panel.tsx` | 网关菜单无 BFF 登出 |
| 恢复 token Remote | `electron/main.cjs` → `resolveRemoteBackend` | 同时支持 `oauth` 与 `token` 远程连接 |
| 登出不再清 connection | `electron/main.cjs` → `logoutDesktopPasswordAuth` | BFF 登出不重置 `connection.json`、不重载窗口 |
| 启动失败不触发 BFF logout | `use-gateway-boot.ts` | 重连失败不再调用 `auth.logout()` |

**Remote 认证模式：**

| dashboard 类型 | `authMode` | 客户端操作 |
|----------------|------------|------------|
| loopback / `auth_required: false` | `token` | 设置里填 URL，可填 session token（或留空由探测刷新） |
| `0.0.0.0` + basic | `oauth` | 设置里 **Sign in**，输入 dashboard 用户名密码 |

**配置路径（注意 WSL dev ≠ Windows 客户端）：**

| 环境 | `connection.json` |
|------|-------------------|
| WSL `npm run dev` | `~/.config/AgentOS/connection.json` |
| Windows 打包客户端 | `%APPDATA%\AgentOS\connection.json` |

遗留 BFF 凭据可删除（可选）：

```bash
rm -f ~/.config/AgentOS/auth.json          # WSL
```

```powershell
Remove-Item "$env:APPDATA\AgentOS\auth.json" -ErrorAction SilentlyContinue  # Windows
```

**默认连接模式：**

- 无 `connection.json` 时默认为 **Local**（dev 会自 spawn `127.0.0.1` 无认证后端）
- Windows 打包客户端 Local 模式会尝试本机 bootstrap

---

## 质量检查（提 PR 前）

在 `apps/desktop` 目录：

```bash
npm run fix
npm run typecheck
npm run lint
npm run test:ui
npm run test:desktop:all
```

---

## 故障排查

### WSL dev：`Frontend not built` / 卡在「正在连接桌面网关」

`desktop.log` 出现：

```text
404: {"error":"Frontend not built. Run: cd web && npm run build"}
```

处理：在 Hermes 仓库执行 `cd web && npm run build`，启动 dev 时设置：

```bash
export HERMES_DESKTOP_WEB_DIST=~/work/hermes-agent/hermes-agent/hermes_cli/web_dist
```

详见上文 [WSL 本地开发（推荐启动方式）](#wsl-本地开发推荐启动方式)。

### 「正在重新连接 AgentOS」循环

常见原因：

1. 没有 `connection.json`，仍在 **Local** 模式
2. Remote URL 错误或 WSL IP 已变
3. dashboard 未运行或 Windows 访问不到 WSL IP
4. `authMode: oauth` 但未完成 **Sign in**
5. 配置了 `authMode: token` 但 URL 指向需 OAuth 的 dashboard → 改 `oauth` 并 Sign in

日志关键词：

- `远程登录状态已失效` / `远程登录状态已过期`
- `AgentOS backend did not become ready`
- `401: {"detail":"Unauthorized"}`（Remote oauth 未 Sign in）

### 强制重新 bootstrap（Windows）

```powershell
Remove-Item "$env:LOCALAPPDATA\hermes\hermes-agent\.hermes-bootstrap-complete" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\hermes\hermes-agent\venv" -ErrorAction SilentlyContinue
```

### 强制重新 bootstrap（Linux / macOS / WSL）

```bash
rm -f "$HOME/.hermes/hermes-agent/.hermes-bootstrap-complete"
rm -rf "$HOME/.hermes/hermes-agent/venv"
```

---

## 速查表

```bash
# === WSL dev（推荐）===
cd ~/work/hermes-agent/hermes-agent/web && npm run build   # 首次或 web 变更后
pkill -f "electron.*agentos-desktop" 2>/dev/null; pkill -f "hermes dashboard" 2>/dev/null
fuser -k 5174/tcp 2>/dev/null || lsof -ti:5174 | xargs -r kill -9
export HERMES_DESKTOP_HERMES_ROOT=~/work/hermes-agent/hermes-agent
export HERMES_DESKTOP_WEB_DIST=~/work/hermes-agent/hermes-agent/hermes_cli/web_dist
rm -f ~/.config/AgentOS/connection.json
cd ~/work/agentos-desktop/apps/desktop && npm run dev

# === 仓库根目录（首次） ===
cd /path/to/agentos-desktop
npm install

# === apps/desktop 目录 ===
cd apps/desktop

# 开发（需已设置 HERMES_DESKTOP_*，见上）
npm run dev

# 编译
npm run build

# 快速打包（免安装 exe）
npm run pack

# 正式 Windows 安装包（在 Windows 上执行）
npm run dist:win
```

```powershell
# Windows：一键 Remote 配置（先退出客户端）
'{"mode":"remote","remote":{"url":"http://<WSL-IP>:9119","authMode":"oauth"},"profiles":{}}' | Set-Content "$env:APPDATA\AgentOS\connection.json" -Encoding UTF8
```

---

## 相关文档

- [apps/desktop/README.md](./README.md) — 英文原版说明
- [electron/main.cjs](./electron/main.cjs) — 后端解析、bootstrap、Remote 连接逻辑
