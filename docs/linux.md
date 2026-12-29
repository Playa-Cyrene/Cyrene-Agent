# Linux / Hyprland 使用与开发指南

Linux 版面向 **Hyprland x64**。实机验证环境为 Arch Linux、Hyprland 0.57.2 和 Electron 44.7.2。其他 Wayland 桌面和 X11 暂不在支持范围内。

- [安装、开发与打包](#安装开发与打包)
- [诊断与操作入口](#诊断与操作入口)
- [AppImage 更新与回滚](#appimage-更新与回滚)
- [Wayland 实现与契约](#wayland-实现与契约)
- [Quickshell 崩溃记录](#quickshell-崩溃记录)
- [开发检查](#开发检查) · [主机测试与环境清理](#主机测试与环境清理) · [验证结果与限制](#验证结果与限制)

## 安装、开发与打包

### 运行 AppImage

将 AppImage 放在当前用户可写的固定目录中，例如 `~/Applications/`。给文件添加执行权限后即可启动。以下命令以文件名 `Cyrene.AppImage` 为例：

```bash
chmod +x ~/Applications/Cyrene.AppImage
~/Applications/Cyrene.AppImage
```

应用内更新会保留原路径和文件名。目录版和解压后的 `tar.gz` 需要手动更新。开启登录自启动后，`${XDG_CONFIG_HOME:-$HOME/.config}/autostart/cyrene.desktop` 会记录启动路径。移动程序后，可在设置中关闭再开启自启动，刷新路径。

用户数据默认存放在 `${XDG_CONFIG_HOME:-$HOME/.config}/Cyrene/`，可通过 `--user-data-dir` 指定其他目录。设置、会话和技能与安装包分开保存。截图在 `screenshots/`，表情包在 `stickers/`，普通窗口的位置和布局保存在 `hyprland-window-bounds.json`。

### 系统依赖

在 Arch Linux 上安装桌面功能所需的工具：

```bash
sudo pacman -S --needed git bash mpv ffmpeg libsecret grim slurp wl-clipboard bubblewrap socat ripgrep python
```

| 功能 | 依赖与行为 |
|---|---|
| 截图与快捷键 | Hyprland 下优先用 `grim` 截图、`slurp` 选区。快捷键使用 `hyprctl` 和 Python。 |
| 剪贴板 | 文本复制优先用 `wl-copy`，粘贴文件 URI 优先用 `wl-paste`。命令不可用时回退到 Electron 剪贴板。 |
| 文件选择与屏幕共享 | 需要可用的桌面 Portal 后端。屏幕共享还需要 PipeWire 和用户授权。 |
| 密钥存储 | 需要 `libsecret` 和可用的桌面密钥环。Hyprland 下默认选择 `gnome-libsecret`，显式传入的 `--password-store` 优先。 |
| 音乐和音频 | `mpv` 用于播放，`ffmpeg` 和 `ffprobe` 用于转换与读取音频信息。 |
| 受限 Shell | 依赖 `bubblewrap`、`socat` 和 `ripgrep`。缺少必要依赖时拒绝执行受限命令。 |
| AppImage 更新 | 需要 Python 3.11 或更高版本，以及可写的安装目录。 |

### 从源码运行

准备 Node.js 24、pnpm 10.33.0 和 Rust stable。在仓库根目录执行：

```bash
sudo pacman -S --needed gcc pkgconf libxkbcommon
pnpm install --frozen-lockfile
pnpm run build:overlay-host
pnpm run build
pnpm start
```

开发时使用 `pnpm run dev`。修改 Rust 宿主后需重新运行 `pnpm run build:overlay-host`。Ubuntu 24.04 的构建环境需安装 `g++`、`pkg-config` 和 `libxkbcommon-dev`。

### 本地打包

```bash
pnpm run package:linux:dir    # 仅生成解包目录
pnpm run package:linux        # 生成 AppImage 和 tar.gz
pnpm run verify:linux-artifacts
```

两种打包命令都会构建应用和原生宿主。重编原生依赖时，脚本在已有的 `CXXFLAGS` 后追加 `-std=gnu++20`，避免 tree-sitter 的 C++17 参数覆盖 Electron 的要求。

产物位于 `release/`。完整打包后，校验脚本会比对 `latest-linux.yml` 中的版本、文件名、大小和 AppImage 的 SHA-512，并检查解包目录中的两个宿主、`cyrene-fd-bridge.node`、更新脚本和更新源。

手动运行 [Linux AppImage Preview](../.github/workflows/release-linux.yml) 可生成预览包。工作流将产物保留 7 天，不创建 GitHub Release。

### 系统状态插件

在「功能插件」中点击右上角的「添加插件」，导入 `system-status-0.2.1-l.zip` 并启用。已有同名插件时，确认替换即可。更新 AppImage 不会替换已安装的插件。

磁盘面板按设备号合并重复挂载。比如 Btrfs 的 `/` 和 `/home` 共用设备号时，面板只显示 `/`，仍可通过「磁盘占用查询」单独查询 `/home`。不指定挂载点时查询 `/`。

从本分支已提交的源码生成插件包：

```bash
node --test scripts/verify/system-status.test.mjs
mkdir -p release
git archive --format=zip --output=release/system-status-0.2.1-l.zip HEAD:examples/system-status
```

## 诊断与操作入口

在源码目录完成构建后，运行 `node dist/cli/index.js doctor` 检查 Wayland 会话、依赖、AppArmor 限制和本地宿主。缺项显示为 `✗` 或 `⚠`，退出码不反映检查结果。`APPIMAGE` 环境变量存在时，Python 版本低于 3.11 会标为错误。

应用运行时，即使桌面没有托盘，也可以通过 CLI 操作窗口：

```bash
node dist/cli/index.js control ping
node dist/cli/index.js control show-chat
node dist/cli/index.js control show-settings
node dist/cli/index.js control show-notifications
node dist/cli/index.js control show-pet-menu
node dist/cli/index.js control toggle-pet
node dist/cli/index.js control screenshot
node dist/cli/index.js control screenshot-window
```

执行 `pnpm link --global` 后，可用 `cyrene` 代替 `node dist/cli/index.js`。控制套接字位于 `$XDG_RUNTIME_DIR/cyrene-control.sock`，权限为 `0600`。未设置 `XDG_RUNTIME_DIR` 时，应用在系统临时目录下为每个用户创建独立的私有目录。

### 截图与快捷键

在「外观」中可以录制、手动输入或停用截图快捷键。录制时暂停原绑定，取消或遇到冲突时恢复原配置。退出时，Cyrene 只移除自己注册的绑定。如果同一组合键已改绑给其他程序，新绑定会保留。

`screenshot-window` 优先截取活动窗口。没有活动窗口时，只在当前工作区、光标下的可见窗口中按焦点历史选择。没有可用的 `grim` 时，截图改用桌面 Portal。命令连接超时为 3 秒，连接后最多等待 5 分钟供用户保存或取消标注。

“清空”移除笔迹并恢复原图，可用“撤销”找回笔迹。截图和标注以 PNG 保存，取消标注会清理原图。启动时自动清理超过 7 天的截图，最多保留 100 张。

### 桌宠菜单与提醒

桌宠图层不接收键盘焦点。通过桌宠右键菜单、托盘或 `show-pet-menu` 打开键盘菜单，用 Tab 或方向键选择操作，Enter 或空格执行，Esc 或失焦关闭。托盘的「提醒中心」和 `show-notifications` 也支持键盘操作。

后台提醒浮层不会主动抢焦点。应用没有聚焦窗口且浮层尚未显示时，Linux 还会发送桌面通知。点击通知可显示目标窗口。测试使用的 Quickshell 0.3.2 发送了 `ActionInvoked`，但没有发送 `ActivationToken`，因此窗口可能显示在屏幕上却没有键盘焦点。

### 受限 Shell 的网络设置

受限 Shell 默认禁止出网。以下变量在应用启动前设置，域名用逗号或空白分隔。`*.example.com` 只匹配子域。

```bash
export CYRENE_SANDBOX_ALLOWED_DOMAINS='api.github.com,*.example.com'
export CYRENE_SANDBOX_DENIED_DOMAINS='telemetry.example.com'
export CYRENE_SANDBOX_HTTP_PROXY='http://127.0.0.1:7890'
export CYRENE_SANDBOX_HTTPS_PROXY='http://127.0.0.1:7890'
export CYRENE_SANDBOX_NO_PROXY='localhost,.internal.example.com'
```

未指定专用代理时，沙箱读取 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY`。宿主侧代理负责 DNS 查询和连接。首次执行受限命令时加载网络策略，允许列表变化后会重建沙箱会话。

## AppImage 更新与回滚

应用通过 `APPIMAGE` 确定安装路径。Linux 包从 `Playa-Cyrene/Cyrene-Agent` 获取更新。更新源由 [electron-builder.yml](../electron-builder.yml) 中的 `linux.publish` 指定，可在解包目录的 `resources/app-update.yml` 中核对。

1. **准备安装**。应用在安装包旁创建 `.<文件名>.cyrene-update/`，校验新包的 SHA-512，备份旧包并将两者写入磁盘。准备失败时保留原文件。
2. **替换并重启**。独立的 [Python 更新进程](../scripts/update/appimage-worker.py) 等待旧进程退出，再原子替换原路径上的 AppImage。重启时只保留用户目录、密码存储、Wayland、沙箱兼容和自启动等[允许的参数](../src/main/updater/appimage-restart-args.ts)。更新进程设置 `APPIMAGELAUNCHER_DISABLE=1`，避免桌面集成工具在启动时移动安装包。
3. **确认健康状态**。核心服务和调度器启动后，应用核对安装包的 SHA-512、两个宿主及 fd 桥接模块的 SHA-256 和宿主版本。通过后写入健康标记，再开始模型和截图等可选预热。后台任务结束后应用进入 `ready`。
4. **处理失败**。新版提前退出或 90 秒内没有确认健康状态时，更新进程会停止它启动的新版，恢复并重启旧版。回滚只还原程序文件，已迁移的用户数据会保留。

更新目录归当前用户所有，权限为 `0700`。`state.json` 记录安装阶段，`result.json` 记录结果，`last-launch.log` 保存启动日志。成功后旧包保留为 `previous.AppImage`。

如果更新中断时处于 `armed` 或 `installed` 阶段，下次启动会尝试取得 `lock.json` 原文件的独占锁，即使文件为空或内容不完整也一样。其他进程持锁时跳过恢复。取得锁后，若安装路径仍是旧包，应用会清理未完成的安装。若已换成新包，则校验备份后回滚。摘要不符时保留文件供排查。手动删除锁文件会破坏进程间互斥。

## Wayland 实现与契约

Hyprland x64 默认使用 Electron 离屏渲染和 Rust `layer-shell` 宿主。Electron 创建 Unix 套接字并启动宿主，宿主连接后接收控制消息和图像，回传指针事件、拖拽、位置和帧确认。

### 图层与输入

- **桌宠图层**使用 `zwlr_layer_shell_v1`。关闭置顶时使用 `bottom`，开启时使用 `overlay`。宿主按透明度生成输入区域，以 4 × 4 的逻辑像素网格计算命中范围。图层面积超过 30 万逻辑像素时，网格改为 6 × 6。边缘的透明像素可能与可见像素落在同一格内。
- **全屏后端**使用 `xdg_toplevel`，固定为 1 倍缩放。静态透明父表面覆盖屏幕，桌宠动画只更新局部子表面。缺少 `wl_subcompositor` 时改用全屏缓冲区。两种全屏模式在 Hyprland 下都可能拦截透明区域的点击。
- **输入**由宿主转发给渲染进程。主触点映射为鼠标，其他触点不会抢占。触控取消、隐藏或设备移除时释放按键，取消事件在页面外结束，避免误触按钮。
- **宿主异常退出**后，应用最多重试 3 次，间隔依次为 500、1500 和 3000 毫秒。无法恢复时回退到普通窗口，透明角落可能拦截点击。

### 输出与窗口位置

主进程使用全局坐标。`init` 和 `move` 使用输出内坐标，`position` 返回输出名称、原点和缩放。拖拽结束后按全局指针位置选择输出并重建表面。显示器断开时保留原位置并迁至可用屏幕，同名显示器重连后可恢复。期间手动移动桌宠会取消恢复。

图层使用整数缓冲区倍率，1.25 倍缩放会以 2 倍渲染。由于 Electron 离屏窗口缩小后尺寸可能不准确，移回低倍率屏幕时会保留该渲染进程用过的最高倍率。逻辑尺寸和输入坐标保持不变。

普通窗口只在同进程内能唯一匹配已映射窗口时调整布局。浮动窗口先启用浮动，再调整尺寸和位置。重显时重新匹配窗口地址，恢复时保留浮动或平铺模式。最大化与全屏以 Hyprland 的 `fullscreen` 状态区分。

插件从自身目录加载本地页面时，可聚焦的独立窗口默认浮动，避免被聊天窗口遮挡。插件子窗口和离屏渲染窗口不参与定位。

需要持续置顶的普通窗口使用 `floating` 和 `pinned`，会跨工作区显示。提醒浮层回退到普通窗口时，应用在显示前为该窗口注册临时的 `no_initial_focus` 和 `no_focus` 规则，避免打断键盘输入。规则只保存在内存中。

### 帧协议

宿主版本为 `0.2.1`，协议版本为 `2`。主进程校验 `ready.version` 和 `ready.protocol`，宿主校验 `init.protocol`。握手失败即关闭连接。位图帧由一行 JSON 帧头和 `stride × height` 字节的预乘 BGRA 数据组成，由宿主写入 `wl_shm` 的 `ARGB8888` 缓冲区。

下面的消息将逻辑尺寸 400 × 500 的桌宠以 2 倍倍率显示在指定输出上。最后一行之后紧跟像素数据。

```jsonl
{"type":"init","protocol":2,"width":400,"height":500,"x":100,"y":100,"scale":2,"output":"HDMI-A-1"}
{"type":"layer","layer":"bottom"}
{"type":"move","x":200,"y":200}
{"type":"frame","seq":1,"width":800,"height":1000,"stride":3200}
```

两个宿主共用有界解析器。它会拒绝截断或超长的输入、初始化前的帧，以及 `seq` 缺失、重复或倒序的帧。控制消息还包括 `size`、`show`、`hide`、`interactive`、`cursor` 和 `quit`。字段定义见 [Rust 协议](../native/cyrene-overlay-host/src/protocol.rs) 和 [TypeScript 协议](../src/main/pet-overlay/protocol.ts)。

### DMA-BUF 实验模式

桌宠默认传输位图。DMA-BUF 仅适用于 `layer` 后端，需要 `cyrene-fd-bridge.node`。控制消息和帧共用有序的 `SOCK_SEQPACKET` 通道。每帧通过 `SCM_RIGHTS` 传递一个文件描述符，控制消息不携带文件描述符。宿主只接受单平面、线性布局的 BGRA 数据，单帧上限为 128 MiB。

宿主在 `configure` 前暂存最新帧，切换输出时等待新表面的格式反馈。已提交的纹理在合成器发出 `wl_buffer.release` 后才由宿主确认，主进程按 `seq` 释放对应纹理，最多同时保留 4 个在途帧。格式不兼容、导入失败或持续背压时，主进程向位图通道重发初始化、层级、光标、交互和可见性状态，再恢复位图传输。

### 调试选项

```bash
CYRENE_PET_OVERLAY=0 pnpm start                 # 使用普通窗口
CYRENE_OVERLAY_BACKEND=fullscreen pnpm start   # 测试全屏后端
CYRENE_OVERLAY_BACKEND=fullscreen CYRENE_FULLSCREEN_LEGACY_FULL_BUFFER=1 pnpm start
CYRENE_OVERLAY_HOST_BIN=/path/to/cyrene-overlay-host pnpm start
CYRENE_OVERLAY_SCALE=2 pnpm start              # 固定缓冲区倍率
CYRENE_PET_DMABUF=1 pnpm start                 # 启用实验模式
```

| 代码入口 | 用途 |
|---|---|
| [图层宿主](../native/cyrene-overlay-host/src/main.rs) / [全屏宿主](../native/cyrene-overlay-host/src/bin/cyrene-overlay-fullscreen.rs) | 表面、输入与帧提交 |
| [stream.rs](../native/cyrene-overlay-host/src/stream.rs) / [output_layout.rs](../native/cyrene-overlay-host/src/output_layout.rs) | 消息解析与输出选择 |
| [controller.ts](../src/main/pet-overlay/controller.ts) / [host-client.ts](../src/main/pet-overlay/host-client.ts) | 离屏渲染、通信与故障恢复 |
| [window-placement.ts](../src/main/linux/window-placement.ts) / [hyprland-always-on-top.ts](../src/main/linux/hyprland-always-on-top.ts) | 普通窗口布局与置顶 |
| [cursor.rs](../native/cyrene-overlay-host/src/cursor.rs) / [touch_input.rs](../native/cyrene-overlay-host/src/touch_input.rs) | 光标形状与触控 |
| [pet-menu-window.ts](../src/main/pet-overlay/pet-menu-window.ts) / [toast-accessibility.ts](../src/main/toast/toast-accessibility.ts) | 键盘菜单与提醒中心 |
| [screenshot-lifecycle.ts](../src/main/screenshot/screenshot-lifecycle.ts) / [hyprland-hotkey.ts](../src/main/screenshot/hyprland-hotkey.ts) | 截图与快捷键 |
| [overlay-host.mjs](../scripts/build/overlay-host.mjs) / [linux-artifacts.mjs](../scripts/verify/linux-artifacts.mjs) | 原生组件构建与打包校验 |

## Quickshell 崩溃记录

### 触发条件与影响

在 Caelestia 2.5.0、Quickshell 0.3.2（`4f508be`）和 Qt 6.12.0 的组合下，移除虚拟显示器可能导致 Quickshell 收到 `SIGSEGV` 并自动重启。桌面面板或锁屏界面异常时，桌宠可能收不到指针和拖拽事件，此时无法可靠判断跨屏操作是否正常。

2026 年 11 月 16 日至 17 日的主机测试共记录 **26 次** Quickshell 崩溃，其中 17 次集中在跨屏测试期间。24 份可读的主线程栈都涉及 Qt Quick 窗口内容项与图层销毁，另外 2 份转储被截断，只能确认信号。部分日志在崩溃前出现屏幕对象为空、无法读取 `activeWorkspace`、`name` 或 `height` 的错误。典型调用栈如下：

```text
QQuickWindowPrivate::cleanup
→ QQuickItemPrivate::derefWindow
→ QQuickItem::setParentItem / destructor
→ ProxyWindowContentItem destructor
→ WlrLayershell destructor
→ WaylandPanelInterface destructor
```

隔离对照实验另记录 **7 次** Quickshell 崩溃。关闭 Cyrene 后，仅加载 Caelestia 的 Background 模块也能在移除输出时复现。最小 `PanelWindow` 连续创建和移除输出 5 次未复现。切换到基础渲染循环或移除 Drawers 的 `MultiEffect` 仍会崩溃。

这些结果将触发条件缩小到输出移除时的每屏窗口销毁过程。调试器在 `QQuickWindowPrivate::cleanup` 中观察到无效指针访问，现有转储无法定位最早损坏内存的位置。相似的调用栈见 [Quickshell #1340](https://github.com/quickshell-mirror/quickshell/issues/1340) 和 [#1493](https://github.com/quickshell-mirror/quickshell/issues/1493)。

### Cyrene 的表面生命周期

Cyrene 宿主曾在新建或重新显示图层时过早提交缓冲区，产生 `layerSurface was not configured, but a buffer was attached`。从宿主 0.1.3 起，新建、隐藏后重显或切换输出时，宿主先提交角色属性，收到对应表面的 `configure` 后再附加缓存的最新位图。旧表面的回调会被丢弃。全屏后端先释放缓冲区，再释放共享内存池。

修复后，连续 5 次隐藏与重显的协议跟踪均显示首次附加发生在 `configure` 之后。这个测试覆盖了应用侧的提交顺序。完整 Caelestia 下的显示器热插拔仍需单独验证。

### 排查方法

先记录测试开始时间、输出列表和 Quickshell 实例。桌面出现重启提示或输入中断时，停止切换输出，对照实例、日志与转储的时间。`qs` 和 `quickshell` 都可能是进程名。僵尸进程的数量不能用来统计崩溃次数。

```bash
qs list --all
hyprctl -j monitors
hyprctl -j layers
coredumpctl list --since today --no-pager /usr/bin/quickshell
journalctl -t systemd-coredump --since today --no-pager
```

用 `coredumpctl info PID` 查看对应转储，用 `qs log --id 实例ID --tail 80` 查看运行日志。其他线索包括：

- 运行日志：`$XDG_RUNTIME_DIR/quickshell/by-id/<id>/log.log` 或 `log.qslog`。
- 崩溃报告：`${XDG_CACHE_HOME:-$HOME/.cache}/quickshell/crashes/<id>/report.txt`。

## 开发检查

[Linux / Wayland 工作流](../.github/workflows/linux.yml) 分别检查应用和原生组件。安装依赖后可在本地运行：

```bash
pnpm run check:main
pnpm run check:preload
pnpm run check:renderer
pnpm test
pnpm run test:linux-artifacts
cargo test --manifest-path native/cyrene-overlay-host/Cargo.toml
pnpm run build:overlay-host
(cd resources/bin/linux && sha256sum -c SHA256SUMS)
pnpm run verify:fd-bridge
```

### 主机测试与环境清理

先完成[源码构建](#从源码运行)。在已登录的 Hyprland 会话中运行以下命令。窗口测试会创建临时窗口、移动指针或切换焦点。

```bash
pnpm run verify:overlay-protocol          # 宿主握手与版本不匹配
pnpm run verify:linux-overlay-lifecycle   # 光标、隐藏重显、已有输出间切换
pnpm run verify:linux-window-input        # 窗口布局、键盘菜单、输入取消
pnpm run verify:linux-window-behavior     # 最大化、透明度和提醒焦点
pnpm run verify:linux-fullscreen-overlay  # 全屏后端的局部绘制
pnpm run verify:linux-dmabuf-overlay      # 纹理导入、释放、重显与位图回退
pnpm run verify:linux-overlay-soak 60     # 主进程资源采样，单位为秒
pnpm run verify:linux-srt-network         # 受限 Shell 的网络策略
```

[生命周期脚本](../scripts/verify/linux-overlay-lifecycle.mjs) 只使用已有输出，单屏环境跳过跨屏检查。如果 Quickshell 正在运行，脚本会监测进程是否退出或重启。

运行窗口行为测试时，可将 `CYRENE_TEST_CODE_PATH` 设为 `app.asar` 的绝对路径，让 `verify:linux-window-behavior` 加载包内的主进程代码。

```bash
node scripts/verify/linux-overlay-lifecycle.mjs --surface-only
node scripts/verify/linux-overlay-lifecycle.mjs --cursor-theme
node scripts/verify/linux-overlay-lifecycle.mjs --real-motion
```

`--surface-only` 跳过光标检查。`--cursor-theme` 通过协议代理测试系统光标主题回退。`--real-motion` 使用 UInput 生成指针移动，需要 `python-evdev` 和访问 `/dev/uinput` 的权限。

脚本结束时关闭测试进程，并尝试恢复光标位置和原活动窗口。检测到 Quickshell 实例变化、新增崩溃转储或 Wayland 协议错误时，测试失败，诊断日志保留在系统临时目录的 `cyrene-host-*` 下。成功时自动删除临时目录。

### 更新与回滚测试

```bash
pnpm exec vitest run src/main/updater/appimage-transaction.test.ts src/main/application/background.test.ts
pnpm run verify:linux-appimage-update
```

事务测试覆盖文件锁、并发安装、中断恢复、取消、摘要错误和超时。后台启动测试使用模拟时钟验证耗时预热不会推迟健康确认。`verify:linux-appimage-update` 使用本地更新源和测试程序，检查正常升级、提前退出、宿主版本不符和校验失败。

验证完整 AppImage 时，使用两份版本号递增的包、独立的用户数据目录和本地更新源。将新版与对应的 `latest-linux.yml` 放在同一更新源下，分别检查：

1. 正常升级后，`result.json` 中的 `result` 为 `healthy`，安装路径和自启动参数保留。新版和 `previous.AppImage` 的 SHA-512 分别对应新旧包，原设置、会话和技能可读取。
2. 在另一个测试目录中，让新版在健康确认前退出。`result.json` 中的 `result` 应为 `rolled_back`，原路径恢复旧版，旧版能启动并读取已有数据。

## 验证结果与限制

86 项检查中，72 项在指定条件下通过，7 项仅覆盖部分场景，2 项尚未完成，5 项不在支持范围内。

### 待验证与未完成项

| 编号 | 优先级 | 状态 | 验证边界 |
|---|---|---|---|
| OVL-07 | P0 | 部分验证 | 已有输出间切换和重显通过。仍需在完整 Caelestia 下拔插真实显示器，核对桌宠位置、输入恢复和 Quickshell 稳定性。 |
| FOCUS-01 | P0 | 部分验证 | 通知动作可以打开窗口。需在发送激活令牌的通知和托盘服务下验证键盘焦点，参见 [Quickshell #1351](https://github.com/quickshell-mirror/quickshell/pull/1351)。 |
| UPD-02 | P0 | 部分验证 | 已校验本地包和工作流预览产物。仍需从正式发布渠道下载 AppImage、tar.gz 和更新元数据，验证应用内升级。 |
| OVL-10 | P1 | 部分验证 | 普通桌面的图层和输入已验证。全屏游戏、锁屏、通知中心和面板遮挡需分别检查。 |
| UPD-05 | P1 | 部分验证 | 本地两版完整 AppImage 使用相同的 Electron 和宿主。仍需验证跨正式版本的数据迁移、组件升级和回滚后的数据可读性。 |
| OVL-24 | P1 | 未完成 | 仅构建 x64，尚无 arm64 构建与实机验收。 |
| OVL-26 | P1 | 未完成 | 旧发行版的 glibc 和 libwayland 兼容性尚未确认。 |
| OVL-14 | P2 | 部分验证 | AMD/Mesa 下已验证纹理导入、释放、重显和位图回退。持续动画、资源占用、透明区域点击、其他驱动和显式同步仍待验证。 |
| OVL-20 | P2 | 部分验证 | 已验证主触点、多点取消和断连时的点击行为。真实触屏和拖动手势尚未验证，未接入 `tablet-v2` 触控笔事件。 |

跨屏拖拽（OVL-08）仅在 1 倍与 2 倍虚拟输出间验证过往返操作。实际多屏环境仍需用安装包复测拖拽、位置恢复和提醒定位。

### 已验证的场景

<details>
<summary>桌宠、输入与渲染</summary>

| 编号 | 优先级 | 验证范围 |
|---|---|---|
| OVL-01 | P0 | 在 Hyprland 强制启用全屏后端，验证显示与 `configure`。透明区域的点击穿透受限。 |
| OVL-02 | P0 | 在全屏后端检查局部绘制的首帧、移动、隐藏重显、缩放和重新进入全屏。 |
| OVL-04 | P0 | 2 倍输出下，400 × 500 的逻辑区域对应 800 × 1000 缓冲区，输入坐标正确。 |
| OVL-05 | P0 | 1.25 倍分数缩放使用 2 倍缓冲区。1.5 倍未单独验证。 |
| OVL-06 | P0 | 按 `init.output` 选择输出，转换全局和局部坐标，覆盖左右副屏位置恢复。 |
| OVL-08 | P1 | 桌宠在不同倍率的虚拟输出间往返拖拽，松手后迁移到目标输出。 |
| OVL-09 | P1 | 启动、切换置顶和重启后，`petAlwaysOnTop=false` 对应 `bottom` 图层。 |
| OVL-11 | P1 | 终止宿主进程后恢复图层和位置。不可恢复的错误会切换到可拖动的普通窗口。 |
| OVL-12 | P1 | 使用真实宿主验证协议版本不匹配时返回 `PROTOCOL_MISMATCH`。 |
| OVL-13 | P1 | 多实例使用独立套接字，权限为 `0600`。启动时清理失效文件，停止时删除套接字。 |
| OVL-15 | P1 | 4K、120 Hz 输出下，600 × 750 图层在 10 秒内发送 551 帧，发送上限为 60 fps。 |
| OVL-16 | P2 | 统计发送帧、丢弃帧与宿主确认耗时。确认耗时不包含屏幕呈现延迟。 |
| OVL-17 | P1 | UInput 滚轮输入经宿主转发后，渲染页面收到 `wheel` 事件。 |
| OVL-18 | P1 | 实机验证右键菜单，单元测试覆盖双击和三击计数。 |
| OVL-19 | P2 | 验证光标重新进入时的事件序号、系统形状和 Adwaita 主题回退。自定义图片回退到默认光标。 |
| OVL-21 | P2 | 桌宠键盘菜单支持导航、执行和失焦关闭。仅允许所属窗口执行预定义操作。 |
| OVL-22 | P2 | 测试透明度网格和输入区域生成，覆盖 600 × 750 的不透明帧。 |
| OVL-23 | P2 | 隐藏后停止发帧，离屏帧率降到 2 fps，重显后恢复。 |
| OVL-25 | P1 | Ubuntu 24.04 x64 工作流构建两个宿主和 fd 桥接模块，并校验 SHA-256。 |

</details>

<details>
<summary>截图、快捷键、托盘和焦点</summary>

| 编号 | 优先级 | 验证范围 |
|---|---|---|
| SHOT-01 | P0 | 通过 Portal 交互选区，检查返回状态和 PNG 的非黑像素。 |
| SHOT-02 | P0 | 使用 `grim` 截取全屏、选区、活动窗口和无活动窗口时光标下的窗口。 |
| SHOT-03 | P0 | 检查矩形内部无对角线、标注前后尺寸相同，以及撤销和取消行为。 |
| SHOT-04 | P0 | 截图和标注保存至 `screenshots/`，快捷键截图可从剪贴板读回 `image/png`。 |
| SHOT-05 | P0 | 覆盖多输出全屏截图和 2 倍虚拟输出，尚无单独选择显示器的入口。 |
| SHOT-06 | P1 | 在 Hyprland 下按 `grim` 可用性选择原生工具或 Portal。 |
| SHOT-07 | P0 | 验证 `hl.bind` 到本地控制接口再到截图的流程，以及重启清理和解绑归属。 |
| SHOT-08 | P1 | 检查文件权限 `0600`、Portal 临时文件清理、取消标注和启动时的过期清理。 |
| TOAST-01 | P0 | `control toast-test` 验证原生图层显示提醒。宿主异常退出后的动画恢复仍需实测。 |
| TOAST-02 | P0 | 单屏下验证右下角定位和不同高度的提醒卡片。 |
| TOAST-03 | P0 | 点击卡片可激活聊天窗口，透明区域使用图层输入区域。 |
| GS-01 | P0 | 打包版成功注册 GlobalShortcuts，模拟 `Activated` 信号后生成截图。 |
| GS-02 | P0 | 快捷键占用或 Portal 拒绝授权时保留旧配置。 |
| GS-03 | P0 | 通过 UInput 发送 Alt+Shift+S 触发截图，未使用实体键盘手动测试。 |
| GS-04 | P1 | 在 Hyprland 下验证 `hl.bind` 绑定和按键触发。 |
| GS-05 | P1 | 录制时暂停绑定，取消、失焦或卸载时恢复。应用新设置后检查持久化结果。 |
| TRAY-01 | P0 | 通过 D-Bus 检测托盘宿主，覆盖 Quickshell 托盘可用的场景。 |
| TRAY-02 | P0 | 无托盘时，`control show-chat` 可打开聊天窗口。 |
| FOCUS-02 | P0 | 后台显示提醒浮层时保留原窗口焦点。 |
| FOCUS-03 | P1 | 启动第二个实例后，原实例显示聊天窗口，第二个实例退出。 |
| FOCUS-04 | P2 | 桌面通知收到默认动作后打开对应窗口，处理完成或超时后关闭通知。 |

</details>

<details>
<summary>启动、升级、沙箱与桌面集成</summary>

| 编号 | 优先级 | 验证范围 |
|---|---|---|
| AUTO-01 | P0 | 在临时 XDG 配置目录中写入、移除 `autostart/cyrene.desktop`。 |
| AUTO-02 | P0 | 检查目录版和 AppImage 的启动路径，AppImage 自启动指向安装包并带有 `--autostart`。 |
| AUTO-03 | P0 | 静默启动时仅显示桌宠，不打开聊天窗口。 |
| AUTO-04 | P1 | 测试设置同步、路径转义和开发模式跳过注册。 |
| UPD-01 | P0 | 从本地更新源读取 `latest-linux.yml`，核对版本、下载路径和 SHA-512。 |
| UPD-03 | P0 | 目录版缺少 `APPIMAGE` 时，界面提示不支持应用内更新。 |
| UPD-04 | P1 | 校验安装包、宿主、桥接模块和更新脚本的摘要，未使用 GPG 或 minisign 签名。 |
| UPD-06 | P2 | 本地整包更新时中断新版启动，确认旧包恢复、摘要一致且自动重启。 |
| SBX-01 | P0 | 初始化沙箱运行时后，通过 `bwrap` 执行受限命令。 |
| SBX-02 | P0 | 检测 `bwrap`、`socat` 和 `rg`。 |
| SBX-03 | P1 | 在解包目录中确认 seccomp 辅助程序位于 ASAR 外。 |
| SBX-04 | P0 | 验证只读和允许指定路径写入的权限配置。 |
| SBX-05 | P1 | 允许列表内的 HTTPS 请求通过 DNS 和父代理，其他域名在到达父代理前被拒绝。 |
| SBX-06 | P1 | 测试 AppArmor 对非特权用户命名空间的限制检测，未在 Ubuntu 桌面实测。 |
| SBX-07 | P1 | 缺少 `socat` 时返回 `not_ready`，补齐依赖后命令可运行。 |
| SBX-08 | P2 | 验证沙箱内的图形程序可访问当前会话的 Wayland 套接字。 |
| WIN-01 | P1 | 普通窗口移动、重显和重建后恢复位置及布局，覆盖负坐标的 2 倍虚拟副屏。 |
| WIN-02 | P1 | 置顶窗口经过焦点切换、其他窗口上移、隐藏重显和工作区切换后仍可见。 |
| WIN-03 | P1 | 用 `hyprctl -j cursorpos` 获取全局指针位置，供窗口和提醒选择显示器。 |
| WIN-04 | P1 | 验证聊天窗口最大化与还原、音乐窗口透明度与激活、普通提醒窗口重显时不抢焦点。 |
| WIN-05 | P1 | 验证密钥环重启读回、文本和文件剪贴板、Portal 选择与取消、表情包保存及 Thunar 拖放。 |
| WIN-06 | P2 | 通过 Portal 授权后，PipeWire 返回非黑屏幕帧。覆盖取消授权和进程重启。 |

</details>

<details>
<summary>构建、回归与文档</summary>

| 编号 | 优先级 | 验证范围 |
|---|---|---|
| QA-01 | P0 | 用模拟宿主检查连接与输入转发，用真实宿主检查协议和表面生命周期。 |
| QA-03 | P1 | 采样 60 秒的主进程 CPU、常驻内存和文件描述符，未覆盖长期运行及其他进程。 |
| QA-04 | P1 | 覆盖启动失败、握手超时、提前退出、协议错误和 Quickshell 重启检测。 |
| QA-05 | P2 | 两个宿主共用的解码器覆盖分片、合并、截断、乱序帧、尺寸和缩放边界。 |
| QA-06 | P1 | 验证本地 AppImage、tar.gz 完整性及解包目录启动，检查控制接口、宿主和 fd 桥接模块。 |
| QA-07 | P0 | Linux 工作流覆盖三端类型检查、应用测试、Rust 测试和原生组件摘要校验。 |
| QA-08 | P2 | 提醒中心支持 Tab、Enter、空格和 Esc，后台浮层保持非聚焦。 |
| DOC-01 | P1 | 安装、排障与升级说明。 |
| DOC-02 | P1 | 支持范围及实机验证条件。 |
| DOC-03 | P2 | `doctor` 依赖检测、会话信息和截图目录提示。 |

</details>

### 支持范围以外

GNOME 全屏行为（OVL-03）和 AppIndicator（TRAY-03）、其他桌面的多屏测试（OVL-27）、跨合成器测试（QA-02）及 X11 回归（WIN-07）均不计入 Hyprland 验收。
