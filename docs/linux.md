# Linux / Hyprland 开发与验收

更新于 **2026-12-27**。本文记录 Hyprland x64 Linux 适配的安装、验收和排障。

上游 PR 已同步到 `master@0e73a426`。PR 中的 Linux 包版本、更新元数据和发布来源跟随上游。

## 范围与现状

使用 Electron 离屏渲染与 Rust 原生 Wayland 宿主。实机验证范围限于 **Arch Linux / Hyprland 0.57.2 / Electron 44.7.2 / x64**；其他桌面及 X11 不验。早期的 XWayland 备选方案已放弃，历史草图不再作为施工要求。

86 项中 **72 项完成、7 项部分完成、2 项未完成、5 项不适用**。通过范围见各条记录。完整 Caelestia 的热插拔、真实输入设备和最终包交互仍待验证。原测试期间确认 **26 次 Quickshell SIGSEGV**，后续隔离调查另复现 7 次。

本次读取到 Quickshell 0.3.2（AUR `quickshell-git`，revision `4f508be500dea6e5732cc3d50382a0048b17e7b1`）、Qt 6.12.0。13:59—14:03 的复核中，Caelestia 实例存活，35 个相关子进程为僵尸状态；03:20 至文档合并时未查到新增 Quickshell core。随后根因追查在隔离会话新增 7 次复现，主桌面的 Caelestia 实例保持原 PID；见“隔离复现与项目修复”。当前 Caelestia 的进程名是 `qs`（`qs -c caelestia -n -d`），不是 `quickshell`；生命周期探针现同时识别 `qs/quickshell` 和对应 core 名，使用 live Caelestia 的 5 次 hide/show 回归通过，未新增 core。当前单输出为 HDMI-A-1，2238×1492@120Hz、scale=1；PATH 缺少 socat。

## 安装、开发与打包

需要 Node.js 24（本机 24.14.0）、pnpm 10.33.0、Rust stable 与 Wayland 会话。Arch Linux 系统依赖：

```bash
sudo pacman -S --needed git bash gcc mpv ffmpeg libsecret grim slurp wl-clipboard bubblewrap socat ripgrep python pkgconf libxkbcommon
pnpm install --frozen-lockfile
pnpm run build:overlay-host
pnpm run build
pnpm start
```

mpv 用于音乐，ffmpeg/ffprobe 用于音频处理，libsecret 配合桌面密钥环；grim/slurp 用于截图，python3 用于 Hyprland 快捷键脚本与 AppImage 更新 worker（需 Python 3.11+）；bubblewrap、socat、ripgrep 用于受限 Shell。`cyrene doctor` 会检查这些命令并读取 Python 版本；AppImage（存在 `APPIMAGE`）中 Python 低于 3.11 判为错误，源码运行只给出警告。当前缺少 socat，受限命令会拒绝执行；历史成功结果来自当时补齐依赖的探针。Linux 使用系统 Git/mpv，无需 Windows 的截图助手、MinGit 或 mpv 打包命令。

Ubuntu 24.04 的 Linux CI 和发布工作流需要 `pkg-config` 和 `libxkbcommon-dev`。在相同环境复现宿主检查：

```bash
sudo apt-get update
sudo apt-get install -y g++ pkg-config libxkbcommon-dev
cargo test --manifest-path native/cyrene-overlay-host/Cargo.toml
pnpm run build:overlay-host
(cd resources/bin/linux && sha256sum -c SHA256SUMS)
```

```bash
pnpm run dev                  # main/preload/CLI + Vite/Electron
pnpm run build:overlay-host   # 首次或修改 Rust 后执行
pnpm run package:linux:dir    # 解包目录
pnpm run package:linux        # AppImage + tar.gz，本地构建，不发布
pnpm run verify:linux-artifacts
```

产物在 `release/`。打包时将 `resources/bin/linux/` 下的两个宿主、`cyrene-fd-bridge.node` 和 `SHA256SUMS` 放入包内 `resources/bin/`。校验检查版本、AppImage 路径、大小和 SHA-512，以及宿主摘要和更新源。Linux 更新源指向 `Playa-Cyrene/Cyrene-Agent`；其他平台沿用原配置。目录版没有 `APPIMAGE` 时只支持手动更新。本地双版本整包替换、健康检查和回滚已验；正式发布后的真实下载与升级仍待验收。

Hyprland 不在 Electron 默认识别的 Linux 桌面列表中，`safeStorage` 会退回 `basic_text`。应用在 `app.ready` 前显式选择 `gnome-libsecret`，用户传入 `--password-store` 时保留其选择。2026-11-29 在主机隔离用户目录中实测：频道密钥以 `enc:` 写入 `channels-settings.json`，应用重启后解密为原值；sticker 文件选择器打开了 `xdg-desktop-portal-gtk` 的 “Open File” 窗口。

Electron 自身的文本 clipboard 在本次 Hyprland 会话中无法被 `wl-paste` 读取。文本复制现经 `cyreneClipboard` IPC 交给主进程，优先调用 `wl-clipboard` 的 `wl-copy`；文件 URI 粘贴优先调用 `wl-paste`，命令缺失或运行失败时回退 Electron clipboard。2026-11-29 用实际 main/preload/renderer 链路验证：渲染页写文本后 `wl-paste` 读到相同内容，系统文本可粘贴进渲染页，`text/uri-list` 可还原文件路径；sticker 文件选择成功后生成了 `stickers/portal-probe.png` 和 manifest，取消未写盘。

同版本 Electron 的最小可见窗口继续用 UInput 操作原生 portal：选择指定 PNG 时返回该绝对路径，第二次按 Escape 返回 `canceled: true`。另用 Thunar 向实际 preload 的目标窗口拖拽 `drag-me.png`，页面收到 `dataTransfer.files`，`webUtils.getPathForFile` 与 `CHAT_INGEST_FILES` 返回 `/tmp/cyrene-drag-source/drag-me.png`。完整 Cyrene 的隔离 UI 自动化曾因 `ready-to-show` 超时被测试脚本强制结束；随后 Chromium 子进程退出产生 SIGTRAP，这属于清理时序，不是本次已完成的 clipboard/drag 路径失败。

`WIN-06` 用 Electron 44.7.2 和 `WebRTCPipeWireCapturer` 触发 `getDisplayMedia` 与 portal ScreenCast。Hyprland share picker 授权后返回 `screen:1:0:s / Entire screen`，实际视频帧为 2238×1492，非黑像素 3,338,989，证明 PipeWire 取流不是黑屏。UInput 点击显示器与 Share 后 `desktopCapturer` 返回完整屏幕源；点击 Cancel 返回 source acquisition failure；同一隔离配置连续重启两次均再次获得 `Entire screen`。完成该流程的进程正常退出，没有产生 SIGTRAP。

## 诊断与操作入口

构建后可直接调用 CLI，桌面控制命令要求应用正在运行：

```bash
node dist/cli/index.js doctor
node dist/cli/index.js control show-chat
node dist/cli/index.js control show-settings
node dist/cli/index.js control show-notifications
node dist/cli/index.js control show-pet-menu
node dist/cli/index.js control toggle-pet
node dist/cli/index.js control screenshot
node dist/cli/index.js control screenshot-window
node dist/cli/index.js control ping
```

需要全局 `cyrene` 时执行 `pnpm link --global`。托盘“提醒中心”或 `show-notifications` 主动打开可聚焦窗口，支持 Tab/Enter/Space/Escape；后台 Toast 保持非聚焦。外观设置的截图快捷键可录制、输入、应用及启用/禁用；录制期间暂停绑定，取消恢复，冲突或拒绝授权保留旧配置。

Linux 后台提醒在没有应用窗口聚焦且自定义 toast 尚未显示时，会额外发送原生桌面通知；点击和业务结算分别通过 activation broker 或关闭对应通知处理。实测 QS 收到 Electron `Notify` 并发出 `ActionInvoked(id, "default")`，Electron 回调执行并显示目标窗口。当前 QS 0.3.2 没有发出 `ActivationToken`，compositor 未授予焦点；Electron/libnotify 已在收到该信号时设置下一窗口 token，剩余工作由 [PR #1351](https://github.com/quickshell-mirror/quickshell/pull/1351) 解除。

桌宠右键的“键盘菜单”、托盘“桌宠菜单（键盘）”或 `show-pet-menu` 打开独立普通窗口。Tab/方向键选择，Enter/Space 执行设置、隐藏桌宠或退出；Esc 和失焦关闭。菜单只有固定动作，没有文本输入；桌宠 layer 继续不接收键盘焦点。

`doctor` 检查依赖、会话、AppArmor 和本地宿主，缺项显示 ✗，当前不改变退出码，也不能证明沙箱执行或桌面交互正常。

## Wayland 实现与契约

```text
Electron offscreen BrowserWindow
  ├─ bitmap/input renderer: JSON 帧头 + premultiplied BGRA
  │  → Unix socket → Rust wl_shm ARGB8888
  └─ DMA-BUF opt-in paired renderer: ordered controls + JSON frame + SCM_RIGHTS plane fd
     → SOCK_SEQPACKET → zwp_linux_dmabuf_v1

宿主 pointer / drag / position / frame_ack
  → 主进程输入转发、坐标转换和位置持久化
```

layer 后端使用 `zwlr_layer_shell_v1`，fullscreen 后端使用全屏 `xdg_toplevel`；fullscreen 只在 Hyprland 强制启用验过，GNOME/Mutter 未验。layer 按 alpha 和 4/6px 网格设置输入区域，边缘不是逐像素精度。fullscreen 用一个静态透明父 buffer 加宠物局部 subsurface；宠物子 surface 设置 alpha 输入区域，透明父 surface 不接收输入。Hyprland 对强制 xdg fullscreen 的 input region 未实现可靠穿透，旧全屏 buffer 路径同样会捕获透明区点击，因此 Hyprland 生产路径仍使用 layer。崩溃按 500/1500/3000ms 重试，不可恢复时回退普通窗口；回退窗口透明角落仍可能拦截点击。

开发时查询 `native/cyrene-overlay-host/target/release` 或 `debug`，打包时查询 `resources/bin/`。Electron 创建 socket 并启动宿主，宿主连接该 socket。控制选项：

```bash
CYRENE_PET_OVERLAY=0 pnpm start
CYRENE_OVERLAY_BACKEND=fullscreen pnpm start
CYRENE_FULLSCREEN_LEGACY_FULL_BUFFER=1 pnpm start
CYRENE_OVERLAY_HOST_BIN=/path/to/cyrene-overlay-host pnpm start
CYRENE_OVERLAY_SCALE=2 pnpm start
CYRENE_PET_DMABUF=1 pnpm start
```

宿主版本为 **0.2.1**、协议为 2；两侧要求 `ready.version/protocol` 完整匹配，`init.protocol` 和帧 `seq` 也是必填字段。两个宿主在首个不匹配或缺失字段错误后停止处理后续消息并关闭，不再因排队中的重复握手写出第二个错误。bitmap 帧由一行 JSON 头加 `stride × height` 字节组成，物理尺寸由逻辑尺寸和整数 buffer scale 决定。主进程使用全局坐标，wire `init/move` 使用输出内坐标，`position` 回传输出名称/原点/scale。拖拽累计全局位移，松手后选输出并重建 surface。

```json
{"type":"init","protocol":2,"width":400,"height":500,"x":100,"y":100,"scale":2,"output":"HDMI-A-1","dmabuf":true}
{"type":"layer","layer":"bottom"}
{"type":"move","x":200,"y":200}
{"type":"frame","seq":1,"width":800,"height":1000,"stride":3200}
```

还有 `size/show/hide/interactive/cursor/quit` 控制，两个宿主共用有界流解析器，拒绝帧先于初始化、重复/倒序 seq、截断和超长输入。精确格式见 [Rust 协议](../native/cyrene-overlay-host/src/protocol.rs)与 [TS 协议](../src/main/pet-overlay/protocol.ts)。

`CYRENE_PET_DMABUF=1` 只对 layer 后端生效，并要求打包的 `cyrene-fd-bridge.node` 存在。DMA-BUF 模式下，`init/size/show/hide/move` 等表面控制与帧共用一条有序 `SOCK_SEQPACKET` 通道；控制消息不带 fd，DMA-BUF 帧携带一行 JSON 头和恰好一个 `SCM_RIGHTS` fd。这样 `show` 不会晚于随后发送的帧，且 configure 前到达的最新帧会先排队。fd 通道与普通帧流复用同一 `ControlState`，在分配前校验 init 顺序、尺寸、scale 和 128 MiB 上限。宿主只接受单 plane、BGRA、`DRM_FORMAT_ARGB8888 + linear modifier`；输出切换时先清空旧 feedback 并宣告 `dmabuf=false`，为新 `wl_surface` 收到当前 proxy 的反馈后再恢复能力。主进程最多保留 4 个 in-flight texture，只有收到宿主在 `wl_buffer.release` 后返回的 `frame_ack` 才调用 Chromium `texture.release()`。隐藏、未 configure、尺寸变化、surface 替换和 stale 拒绝属于可重试状态；modifier/plane 不合法、mmap/params/import 失败或连续 8 次通道背压属于终止性错误。切到 bitmap 前会向普通通道重放最新 init/layer/cursor/interactive/visibility 快照，避免普通流未初始化或尺寸状态落后。当前实现从 DMA-BUF 内核对象导出 acquire fence；NVIDIA、Vulkan、其他 compositor 和显式 syncobj 矩阵仍未验。

真实回归命令：`pnpm run verify:fd-bridge` 验证 fd 跨 Node/Electron 进程边界；`pnpm run verify:linux-dmabuf-overlay` 启动真实 OSR 桌宠、抓取 Wayland 可见像素，并验证 2x 尺寸、compositor import、release ack、hide/show 和清理。2026-11-29 当前 Hyprland/AMD/Mesa 环境通过，本轮重显为 288–363ms；测试会轮询可见像素，并断言恢复时间低于 3 秒。

输出断开时保存局部位置并迁到可用屏幕；同名重连可恢复，期间手动移动取消待恢复。Electron offscreen 缩小不可靠，返回低倍率屏保留本 renderer 生命周期达到的最高倍率超采样；逻辑大小和输入契约不变，完全降倍率需重建 renderer。fullscreen 固定 1x：父 surface 只挂一张透明全屏 buffer，动画帧写入两张宠物尺寸局部 buffer；`CYRENE_FULLSCREEN_LEGACY_FULL_BUFFER=1` 可回退旧的全屏帧路径，缺少 `wl_subcompositor` 时也会自动回退。layer 不接收键盘/IME；桌宠菜单使用独立普通窗口。触控按主触点映射鼠标，其他触点不抢占，取消会释放按键；真实触屏与触控笔未验。

聊天、音乐、欢迎、表情包、通话、标注、提醒中心和键盘菜单已接入普通窗口定位。仅匹配同进程唯一且已映射的窗口；先明确 `float(action="enable")`，再 `resize` 和 `move`。支持记忆的窗口把实际 compositor 坐标与浮动/平铺模式原子写入 `userData/hyprland-window-bounds.json`，重建时恢复；欢迎、标注和菜单只定位，不保留上次尺寸。隐藏重显重新匹配 xdg 地址，真正全屏/最大化按 Hyprland 状态判断。需要持续置顶的普通回退窗口、splash 和 toast 使用 Hyprland floating+pinned；其它平台仍调用 Electron `setAlwaysOnTop`。

| 代码入口 | 用途 |
|---|---|
| [Rust host](../native/cyrene-overlay-host/src/main.rs) / [fullscreen](../native/cyrene-overlay-host/src/bin/cyrene-overlay-fullscreen.rs) | surface、输入、拖拽、输出和帧提交 |
| [stream.rs](../native/cyrene-overlay-host/src/stream.rs) / [output_layout.rs](../native/cyrene-overlay-host/src/output_layout.rs) | 流边界与布局选择 |
| [controller.ts](../src/main/pet-overlay/controller.ts) / [host-client.ts](../src/main/pet-overlay/host-client.ts) | 离屏渲染、socket、坐标、恢复 |
| [window-placement.ts](../src/main/linux/window-placement.ts) | 普通窗口布局和保存 |
| [hyprland-always-on-top.ts](../src/main/linux/hyprland-always-on-top.ts) | Hyprland floating+pinned 持续置顶与 remap 恢复 |
| [cursor.rs](../native/cyrene-overlay-host/src/cursor.rs) / [touch_input.rs](../native/cyrene-overlay-host/src/touch_input.rs) | Chromium 光标名称转换、主触点与取消 |
| [pet-menu-window.ts](../src/main/pet-overlay/pet-menu-window.ts) | 主动打开的普通键盘菜单与动作权限 |
| [screenshot-lifecycle.ts](../src/main/screenshot/screenshot-lifecycle.ts) | 截图、快捷键与 IPC |
| [toast-accessibility.ts](../src/main/toast/toast-accessibility.ts) | 主动打开的键盘提醒窗口 |
| [overlay-host.mjs](../scripts/build/overlay-host.mjs) / [linux-artifacts.mjs](../scripts/verify/linux-artifacts.mjs) | staging、打包完整性校验 |

## 验证结果与限制

以下是已执行的结果，最近一次根因追查重新执行了项目检查；历史主桌面结果与隔离复现分别注明：

| 检查 | 结果与适用范围 |
|---|---|
| 全量 JS/TS | 合并 Gemini 兼容更新后本地 7646 项通过、50 跳过；677 个文件通过、8 个跳过 |
| 产物校验回归 | 18 项通过，含发布 dry-run/tag 安全门、替换/截断、错误元数据、宿主/staging/更新源不符及安装 worker 缺失/旧版 |
| 类型检查与构建 | main/preload/renderer、Vite/CLI/Rust 及 Linux 打包通过；有既有编译/大包警告 |
| Rust | 当前提交 `d4866b9b` 的 layer 28 项、fullscreen 31 项通过，包含严格握手/帧序号、局部位图、池对齐、父/子坐标、旧路径裁剪、主触点/多点/取消边界 |
| 桌宠与缩放 | 历史透明区域穿透、点击/拖拽、2x 与 1.25、位置保存通过；1.5 未单独验 |
| 跨屏 | 历史右侧 1x→2x→1x 输入迁移通过；后期多次失败与 QS/锁屏异常并存，当前包交互需复测 |
| 普通窗口 | 主机实测位置/模式恢复、项目聊天最大化/还原、音乐透明像素/显式激活/重建，以及提醒 fallback 不抢焦点；左侧 2x 为历史结果，当前单输出跳过 |
| 快捷键 | 在 Hyprland 实测注册、占用保护、暂停恢复、禁用和退出。截图键按本次注册的对象解绑。同一组合键改绑给其他程序后，退出会保留新绑定。 |
| 截图与标注 | grim 全屏/区域/窗口与剪贴板有实测；矩形内部无对角线，同尺寸 PNG 与 0600、取消/撤销通过 |
| Portal 截图 | `Screenshot` 交互请求经真实区域拖拽返回 response 0；输出 701×501 PNG，351,201 像素中 348,801 非黑 |
| Toast | 历史右下角 440×100、点击激活；独立提醒窗口 Tab/Enter/Space/Escape 通过 |
| 沙箱网络 | SRT + bubblewrap 真实 HTTPS：allowlist 内域名经父代理和 DNS 成功，改白名单后请求在父代理前被拒绝 |
| 自启动/启动 | 较早 AppImage/目录版和 XDG autostart 有实测；提交 `52cf9b65` 的预览 AppImage 已通过 systemd 用户服务在当前 Hyprland 原生 Wayland 启动，控制接口与提醒/桌宠菜单/Toast/桌宠开关均成功 |
| 最终本地包 | 2026-11-29：预验证分支包（`1.3.7-l`），AppImage 1,487,962,392 字节、tar.gz 1,434,085,609 字节；宿主 0.2.0；AppImage 的版本/路径/大小/SHA-512/更新源通过；tar 完整 gzip 校验通过，`app.asar`、两宿主、fd bridge、worker 和 `SHA256SUMS` 的摘要及权限与最终打包目录一致 |
| 前序 CI 预览包 | 2026-11-29 提交 `52cf9b65`：AppImage 809,533,388 字节、tar.gz 788,824,259 字节；`latest-linux.yml` 版本/路径/大小/SHA-512 与下载产物一致；临时 HOME/userData 启动后聊天、提醒中心、桌宠菜单窗口为原生 Wayland，两宿主存活，无新增 cyrene/QS core |
| 性能 | 历史 60s 主进程 RSS -7.0%、CPU 6.7%、fd 157→156；4K@120Hz 输出、600×750 layer 10s 发送 551 帧 |

2026-11-29 的主机 `OVL-02` 验收在 2238×1492 fullscreen 上发送了 80×100 测试帧：首帧、移动到 600×400、隐藏/重显、改为 60×70、退出再进入 fullscreen 后，截图像素均符合预期。Wayland trace 显示父池为一张 13,356,416 B 的透明 buffer，宠物池为 64 KB，局部扩容后为 33,664 B；未出现 SHM 池意外翻倍。真实 UInput 点击同时证明 Hyprland 的强制 xdg fullscreen 会捕获透明区点击，切回 legacy 全屏路径也有相同行为，因此该限制不被计作局部 buffer 回归，也不宣称强制 fullscreen 路径具备点击穿透。

帧发送上限为 60fps；约 1ms 是 host ack 延迟，0 dropped 是发送路径计数，均不代表显示呈现延迟或 120fps 渲染。短时主进程采样不能排除长期、宿主/renderer 或桌面 shell 的泄漏。出现 QS 崩溃或锁屏遮挡后，主应用单测、产物摘要和历史通过结果都不能替代完整桌面交互验收。

### 本轮窗口与输入验证

2026-11-17 的后续施工使用独立 runtime、私有 D-Bus 和关闭 XWayland 的嵌套 Hyprland。只在该实例创建/移除输出；主桌面的 QS/锁屏配置未改。

普通窗口探针发现两个原定位问题：Lua 绝对 resize 对平铺窗口不会自动改为浮动，且 Electron 的 maximized 标志也可能来自普通平铺窗口的 xdg configure。现在明确启用浮动，先调整尺寸再移动；全屏/最大化以 Hyprland 的 fullscreen 状态区分。隐藏重显会更换 xdg 地址，每次 show 都重新匹配，旧异步任务不能覆盖新一轮位置。用户切回平铺后保留模式，重建不再强制浮动。父窗口坐标从 compositor 读取，越界位置收回工作区。

光标原先只取得 ThemedPointer，没有调用 set_cursor。现在转发 Electron cursor-changed，宿主在 enter 后设置并缓存形状，重新 enter 使用新 serial；无 cursor-shape 时由 SCTK 读取系统主题并回退默认图标。隔离 trace 已验证手形、文本、隐藏和 grab 的请求。通过测试代理仅隐藏 cursor-shape global，已验证 Adwaita 手形、文本、隐藏、grab 的旧主题路径、enter serial 和截图像素；截图人工检查一致。2026-11-18 主机改用屏幕中央及宿主实际 bounds 后，warp 和真实 UInput motion 均收到 enter，主题回退截图也通过。旧左上角固定点超时不能据此断言锁屏阻断；custom 光标图片暂回默认图标。

两个宿主共用按 ID 跟踪的触控状态，只把第一触点映射为鼠标，其他触点不抢占或提前释放。cancel、隐藏、surface/seat 移除会清理；主进程把取消的 mouseUp 发到页面外并重置连击状态。真实 2x 离屏页面确认取消及宿主断连不触发按钮点击，下一次点击只执行一次。此结果是输入契约验证，不能替代真实触屏或触控笔测试；尚未接 tablet-v2，也未完成触控拖动手势。

键盘菜单为独立普通窗口，只有所属 webContents 可执行固定动作。后台不主动打开；加载失败可重试，关闭、失焦、退出会清理。真实 Electron 窗口验证 Tab、方向键、Enter、Space、Esc 和失焦行为；单测另验外部 sender、未知动作和重复打开。没有可编辑文本，IME 不作为该菜单的验收项。

```bash
pnpm run build:main
pnpm run build:preload
pnpm run build:overlay-host
pnpm run verify:linux-overlay-lifecycle
pnpm run verify:linux-window-input
pnpm run verify:linux-appimage-update
pnpm run verify:linux-window-behavior
```

这一阶段的隔离回归验证了光标 enter serial、5 次输出生命周期、普通窗口和 2x 取消点击；当时包内 0.1.4 宿主也通过。后续脚本已改为直接主机测试，结果见下一节。历史输出移除记录不能代替当前主机真实热插拔验收。

### 主机测试与环境清理

2026-11-17 23:45 后，按用户要求改为直接连接主机 Hyprland，不再新建嵌套 compositor、私有 D-Bus 或第二份 QS 配置。已清理 18 个临时环境目录，463 份日志、截图和复现配置归档到 `/tmp/cyrene-test-evidence-20261117`；当前只有主 Hyprland PID 1066，Caelestia PID 3038358。QS 已退出的僵尸子进程属于原父实例，无法通过 kill 回收，不计作运行中的嵌套环境。

```bash
pnpm run verify:linux-overlay-lifecycle                # 宿主实际 bounds 内测试光标
node scripts/verify/linux-overlay-lifecycle.mjs --surface-only
node scripts/verify/linux-overlay-lifecycle.mjs --cursor-theme
node scripts/verify/linux-overlay-lifecycle.mjs --real-motion
pnpm run verify:linux-window-behavior
pnpm run verify:linux-window-input
pnpm run verify:linux-appimage-update
pnpm run verify:linux-window-behavior
```

脚本只使用现有输出，单屏不增删 headless 输出；窗口测试会在主桌面创建临时窗口，移动/全屏只作用于测试进程。测试结束恢复原光标位置和可识别的活动窗口。发现 QS 活进程退出/新增进程或新增 core 即失败，失败日志保留在 `/tmp/cyrene-host-*`。

主机已通过普通窗口移动、重显、重建、平铺和全屏；键盘菜单 Tab/方向键/Enter/Space/Esc/失焦；2x 离屏输入取消/断连无误点击；5 次 surface 隐藏重显与 configure 顺序。主机没有左侧 2x 输出，该项明确跳过。00:26 的菜单复测遇到失焦后关闭，测试访问已销毁对象报错；修正提示后，00:34 单独复测通过，失败记录没有计为应用崩溃。旧左上角固定点的完整光标探针曾在 pointer enter 超时。2026-11-18 02:36 后将测试 surface 移到中央 [1079,696,80,100] 并按实际 bounds 定位，warp 与 UInput motion、重新 enter serial 均通过，Adwaita 回退手形/文本/隐藏/grab 及截图像素也通过。没有修改或绕过锁屏状态。Electron 退出时出现 `zwp_tablet_pad_group_v2/zwp_tablet_pad_v2 still attached` 清理警告，进程正常退出，未产生 QS core；该警告属于设备/退出路径的剩余观察项。

### 普通窗口显示与焦点复核

2026-11-18 主机测试使用项目聊天/音乐窗口工厂，页面为专用测试内容。聊天最大化控制原先读取 Electron `isMaximized()`，Hyprland 普通平铺窗口也可能返回 true；现在查询同进程唯一窗口的 compositor `fullscreen` 模式，以 1 表示最大化、2 表示真正全屏，并通过 `hl.dsp.window.fullscreen(mode="maximized",action="set/unset")` 切换。并发切换只执行一次，查询失败或窗口歧义不修改其他窗口。主机最大化、还原和隐藏重显通过。

音乐窗口透明区域的截图像素为 [250,5,249]，显示后方品红测试窗口；内容区域为 [13,242,13]，显示绿色卡片。主动显示、重复激活、关闭重建均通过，窗口为原生 Wayland。

测试另确认 Electron `focusable:false` 不能独自保证 Hyprland 原窗口保留焦点：新窗口自己 `isFocused=false`，compositor 却切换 activewindow，原窗口失焦。普通提醒 fallback 现于显示前安装只匹配随机 initialTitle 的内存规则（`no_initial_focus/no_focus`），随后恢复用户标题；每次 remap 重新登记，关闭/受控退出禁用并检查。先等待页面加载再设置随机标题，避免页面 title 覆盖匹配。规则不写入个人配置，失败不显示；队列在异步准备期间清空则不映射，销毁后不重建。主机非聚焦窗口和真实 reminder 工厂的显示/重显/清理均保持原键盘焦点。最终 app.asar 的同一回归也通过；规则禁用后查询 is_enabled=false，无新增 Hyprland 配置错误。

2026-11-29 的持续置顶测试使用重叠的红/蓝临时窗口：红色目标设置为 floating+pinned 后，蓝色窗口获得焦点并执行 `alter_zorder(top)` 仍位于红色目标下方；目标 hide/show 后的新 xdg 顶层重新 pin 成功；切到工作区 4 仍可见；关闭 pin 后再次 raise 蓝色窗口即恢复蓝层。辅助函数只调用 float/pin，不调用 focus，也不安装用户配置文件中的长期规则。Hyprland 的 pinned window 会跨工作区显示，这是已记录的 compositor 语义；其它桌面继续回退 Electron 原生实现。

### AppImage 更新与回滚

Linux AppImage 使用项目更新事务；Windows/macOS 保留原安装路径。点击安装后先复制到 AppImage 所在文件系统的 `.<文件名>.cyrene-update/stage-*`，验证真实 sha512、保留旧字节并 fsync。准备成功才进入受控退出；独立 Python worker 等旧 PID/启动时间消失后原子替换固定 AppImage 路径，保留自定义文件名，并只重放白名单内的 profile、密码存储、Wayland、沙箱兼容和 autostart 启动参数。未知参数、调试端口和位置参数不会写入 journal；旧 journal 的非字符串或无界 `restartArgs` 同样会被拒绝。

更新重启时，核心服务和调度器启动成功后，应用核对安装文件的 SHA-512、宿主与 fd bridge 的 SHA-256，以及两个宿主的版本。校验通过才写入健康标记。重排模型和截图等可选预热随后进行，全部后台任务结束后应用才进入 `ready`。如果新版提前退出，或 90 秒内没有健康确认，更新进程会停止它启动的新版并恢复旧版。

更新中断后，若 `state.json` 仍为 `armed` 或 `installed`，即使 `lock.json` 为空或只写了一半，下次启动也会先尝试取得原文件的独占锁。其他进程仍持锁时会跳过恢复。取得锁后，若当前文件仍是旧版，就清理未完成的安装。若已替换为新版，就验证备份并回滚。文件或备份摘要不符时保留现场。请勿手动删除锁文件。

成功安装后保留 `previous.AppImage`。排障时查看更新目录中的 `state.json`、`result.json` 和 `last-launch.log`。回滚只恢复 AppImage，已迁移的 userData 会保留。

Python 3.11+ 为更新 worker 的依赖，缺失、目录不可写、摘要/版本校验失败时安装准备报错，当前文件保留。工作目录必须属于当前用户且为 0700，目标、缓存和日志拒绝符号链接；flock 防止并发安装。安装 worker 纳入 Linux 包和产物源码摘要校验。

若系统启用 AppImageLauncher，候选包首次启动可能被桌面集成层从固定路径移动到 `~/Applications`，使事务目录与健康确认失去目标。worker 启动新版和回滚版时显式设置 `APPIMAGELAUNCHER_DISABLE=1`，只跳过桌面集成，仍保留 AppImage 自身运行和 FUSE 路径。

```bash
pnpm exec vitest run src/main/updater/appimage-transaction.test.ts src/main/application/background.test.ts src/main/screenshot/hyprland-hotkey.test.ts
pnpm run build:main
pnpm run build:overlay-host
pnpm run verify:linux-appimage-update
pnpm run verify:linux-window-behavior
```

事务测试使用真实子进程和文件锁，覆盖中断恢复、并发、取消、摘要不符和启动超时。后台启动测试用模拟时钟让重排模型预热 100 秒，验证健康确认先于预热。`verify:linux-appimage-update` 通过本地更新源验证正常升级、启动退出、宿主不配套和 SHA-512 错误。

2026-11-28 在主机 Hyprland 上完成两版整包测试。Codex 进程直接挂载返回 `Operation not permitted`；改用登录用户的临时 systemd 服务后，两版均通过原生 FUSE 启动。测试进程使用独立的 XDG 目录和 `APPIMAGELAUNCHER_DISABLE=1`，沿用主机 Wayland 会话。

两包取自提交 `4511ab6a`，使用相同的 Electron 和宿主 0.1.5。复验时先运行 `pnpm run build` 和 `pnpm run build:overlay-host`，再用临时配置执行 `pnpm exec electron-builder --linux AppImage --x64 --publish never --config <测试配置>`。配置将 `publish` 和 `linux.publish` 设为指向 `127.0.0.1` 的 generic 更新源，分别用 `extraMetadata.version` 设置 1.3.7 和 1.3.8。用候选包和它生成的 `latest-linux.yml` 提供本地更新。

- 升级：应用检查、下载并安装 1.3.8。重启保留自定义文件名和 `--autostart`；应用校验两个宿主后写入健康标记。`result.json` 为 `healthy`，当前包与 1.3.8、`previous.AppImage` 与 1.3.7 的 SHA-512 分别一致。再次启动 1.3.8，能读回旧版保存的界面设置与测试会话。
- 回滚：在另一份临时用户目录中，在健康确认前停止更新 worker 启动的候选包进程组。`result.json` 为 `rolled_back`；固定路径恢复 1.3.7，SHA-512 与旧包一致。旧版自动重新挂载并启动，再次打开仍能读回测试设置和会话。

2026-11-29 又用 CI 预览包 `52cf9b65`（1.3.7）和同源码本地候选 1.3.8 完成当前代码端到端复验。首次运行复现了 AppImageLauncher 移动候选包并使健康确认超时的问题；worker 修复后在临时 `~/Applications` 固定路径升级，`state.json` 为 `healthy`、宿主验证版本为 0.1.5。journal 和真实进程都保留了 `--user-data-dir`、`--password-store=basic`、`--ozone-platform=wayland`、`--no-sandbox` 与 `--autostart`，基础启动才需要的 `--remote-debugging-port` 没有传入新版。`previous.AppImage`、当前 AppImage 的 SHA-512 分别与 1.3.7、1.3.8 记录一致，设置、会话数据库和 skills 仍从同一 userData 读取；进程退出无新增 cyrene/QS core。

这次验证覆盖同一份应用代码的整包替换和数据读回。之后又用本地 tag `v1.3.7`（`cac89b41`）源码构建旧版并写入隔离用户目录，再由提交 `75be55e3` 的当前分支启动。旧版保存的会话 ID/标题、`uiThemeRadius`、`petZoom`、`language` 和免责声明版本均被读回；当前版本补齐 `screenshotHotkeyEnabled` 默认值，随后保存 `petZoom=1.25` 也未覆盖旧字段。关闭应用后 `PRAGMA integrity_check` 为 `ok`，数据库中仍有 1 个同名会话。两版会话数据库、设置存储和 `schema_migrations` 源码相同，设置层仅增加向后兼容的可选字段。

上游 `v1.3.7` Release 只有 Windows 资产，没有可下载的正式 Linux AppImage；旧 tag 也没有当前 Linux overlay 和事务更新器。因此上述 tag 验证只补上跨代码版本的数据兼容证据。跨正式 Linux 发行版的升级，以及同时变更 Electron/宿主后的兼容性，仍归 UPD-05。

## Quickshell 崩溃记录

### 确认次数和时间

2026-11-28 的 AppImage 验收前后，主机 Caelestia 的 Quickshell 进程未重启；该时段未查到新增 Quickshell core 或崩溃报告。

2026-11-17 13:59—14:03（Asia/Shanghai）只读检查了 `coredumpctl`、systemd journal、QS runtime 日志和本地 crash report。自原会话开始 **2026-11-15 23:50** 起，共找到 **26 次 `/usr/bin/quickshell` 的 SIGSEGV**：11 月 16 日 8 次，11 月 17 日 18 次。其中 17 次集中于 11 月 17 日 02:01—03:07 的跨输出测试/复测阶段。

`coredumpctl list` 通常显示收集记录的时间，比实际 signal/重启日志晚几秒。下面分别列出 core 元数据中的崩溃时间与 journal 收集时间；两份截断 core 延迟约 30 秒。

<details>
<summary>26 次崩溃明细（全部为 SIGSEGV）</summary>

| 崩溃时间（2026，CST） | 收集时间（同日） | PID | 栈信息 |
|---|---|---:|---|
| 11-16 07:13:18 | 07:13:22 | 1769127 | Qt Quick / layer-shell 销毁栈 |
| 11-16 07:16:02 | 07:16:04 | 1772068 | Qt Quick / layer-shell 销毁栈 |
| 11-16 07:16:28 | 07:16:30 | 1773076 | Qt Quick / layer-shell 销毁栈 |
| 11-16 07:18:46 | 07:18:48 | 1775872 | Qt Quick / layer-shell 销毁栈 |
| 11-16 14:11:38 | 14:11:43 | 2623435 | Qt Quick / layer-shell 销毁栈 |
| 11-16 14:20:54 | 14:20:57 | 2635965 | Qt Quick / layer-shell 销毁栈 |
| 11-16 14:26:09 | 14:26:12 | 2657849 | Qt Quick / layer-shell 销毁栈 |
| 11-16 14:26:49 | 14:26:51 | 2659218 | Qt Quick / layer-shell 销毁栈 |
| 11-17 00:33:17 | 00:33:22 | 3204692 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:01:22 | 02:01:25 | 3313101 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:03:37 | 02:03:40 | 3314959 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:07:03 | 02:07:05 | 3317764 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:09:30 | 02:09:32 | 3319714 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:20:45 | 02:20:47 | 3327086 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:27:32 | 02:27:34 | 3331797 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:29:22 | 02:29:24 | 3333531 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:32:04 | 02:32:06 | 3335550 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:52:54 | 02:53:27 | 3383084 | 截断，仅确认信号 |
| 11-17 02:54:55 | 02:54:57 | 3384727 | Qt Quick / layer-shell 销毁栈 |
| 11-17 02:59:03 | 02:59:05 | 3387637 | Qt Quick / layer-shell 销毁栈 |
| 11-17 03:01:09 | 03:01:11 | 3389586 | Qt Quick / layer-shell 销毁栈 |
| 11-17 03:02:23 | 03:02:25 | 3390913 | Qt Quick / layer-shell 销毁栈 |
| 11-17 03:03:07 | 03:03:10 | 3391827 | Qt Quick / layer-shell 销毁栈 |
| 11-17 03:04:33 | 03:04:35 | 3393207 | Qt Quick / layer-shell 销毁栈 |
| 11-17 03:05:09 | 03:05:11 | 3394035 | Qt Quick / layer-shell 销毁栈 |
| 11-17 03:06:47 | 03:07:23 | 3395253 | 截断，仅确认信号 |

</details>

### 栈和前置日志

24 份可读主线程栈都经过 `QQuickItemPrivate::derefWindow`、`ProxyWindowContentItem` 和 `WlrLayershell` / `WaylandPanelInterface` 销毁；其中 21 份含 `QQuickWindowPrivate::cleanup`，3 份直接落在 derefWindow/销毁链。PID 3383084、3395253 的 core 截断，不能从它们确认具体崩溃栈。

例如 PID **3313101** 的 core 时间为 **2026-11-17 02:01:22**；QS 日志在 **02:01:22.306** 记录 crash 和重启。对应本地 `report.txt` 给出的调用链为：

```text
QQuickWindowPrivate::cleanup
→ QQuickItemPrivate::derefWindow
→ QQuickItem::setParentItem / destructor
→ ProxyWindowContentItem destructor
→ WlrLayershell destructor
→ WaylandPanelInterface destructor
```

崩溃前约 0.1 秒，Caelestia 的 `Workspaces.qml`、`Brightness.qml`、`BarWrapper.qml`、launcher/OSD 等报屏幕/monitor 对象为空：`activeWorkspace`、`name`、`height` 无法读取。多份 runtime 日志重复出现相同序列。QS 随后自动重启配置 `/etc/xdg/quickshell/caelestia/shell.qml`，一些栈含 `checkCrashRelaunch`。

这把排查方向指向 **输出移除时的 Caelestia/QS/Qt Quick 窗口生命周期**：测试脚本反复在主桌面创建 headless 输出、配置 scale/位置，并在 `finally` 删除输出，时间与屏幕对象失效、销毁栈吻合。原始证据只能说明关联；后续隔离复现已证明 **Caelestia/QS 在没有 Cyrene 时也会崩溃**，具体 Qt/QS 内存损坏源仍待外部修复。不应写成“Cyrene 崩溃”，也不能将这条桌面稳定性缺陷视为不影响验收。

### 隔离复现与项目修复

2026-11-17 的后续调查在独立 runtime、独立 D-Bus、`xwayland.enabled=false` 的嵌套 Hyprland 中执行。测试输出只在该实例创建/移除，主桌面未增删输出，Caelestia PID 3038358 保持存活。临时 Caelestia 副本移除了锁屏与全局快捷键模块，系统安装目录和个人配置未改。

| 对照 | 结果 |
|---|---|
| 无 Cyrene，最小 QS PanelWindow，5 次输出创建/移除 | 通过，无 QS crash/restart |
| 无 Cyrene，Caelestia 的 Background/Drawers 模块 | 第一次移除输出就崩溃；PID 3753351 的 core 与原 3313101 同栈 |
| 无 Cyrene，仅 Caelestia Background | 崩溃；仍落在窗口内容项销毁路径 |
| Caelestia 改用 basic render loop，或去掉 Drawers 的 MultiEffect | 仍崩溃；不能归结为 threaded loop 或该单个阴影效果 |
| 最小 QS 面板带 layer/MultiEffect | 3 次输出循环通过；仅开启层效果不足以触发 |
| 项目脚本 `--quickshell-only` + Caelestia 临时配置 | 捕获 crash 后返回失败；没有启动 Cyrene host，PID 3850500/3882438 |
| 修复后项目 host + 最小 QS，5 次切屏/隐藏/重显/移除 | 缓存帧映射、configure 顺序、QS 状态全部通过 |

这确认了原来 26 次事故的触发链：**测试删除 headless 输出 → Caelestia 每屏对象撤销/销毁 → QS 内容项销毁调用 Qt Quick → 损坏指针访问/SIGSEGV → QS 自动重启**。Caelestia 2.5.0、QS 0.3.2 revision 4f508be、Qt 6.12.0 是本次可复现组合。调查新增 7 次隔离 SIGSEGV，与上表原始 26 次分开统计；其余“配置加载失败”不算崩溃。

对原 core 3313101 的 GDB 检查发现，`QQuickWindowPrivate::cleanup()` 进入 Qt 容器操作时在 `cmpl $0x1,(%rdx)` 崩溃，`rdx=0x41c80000524f4e44` 是无效地址。Qt 源码显示这里向 `cleanupNodeList` 追加待销毁节点；QS `ProxyWindowBase::~ProxyWindowBase` 调用 `deleteWindow(true)`，`disownWindow(true)` 保留内容项与 backing window 的父项关联，随后 `ProxyWindowContentItem` 销毁进入 `derefWindow/cleanup`。这是可疑的销毁顺序，但缺少 Qt 私有调试符号和 ASAN 分配历史，**尚不能把损坏地址定性为哪一行首次造成的 use-after-free**。

相关外部报告 [QS #1340](https://github.com/quickshell-mirror/quickshell/issues/1340)、[QS #1493](https://github.com/quickshell-mirror/quickshell/issues/1493) 也描述输出消失时的 Qt Quick 销毁栈。它们用于交叉核对，不能代替本地复现，也不表示上游已修复。

项目同时有独立、可复现的 Wayland 生命周期错误：

1. 新 layer surface 在 configure 到达前就收到帧；旧宿主日志明确出现 `layerSurface was not configured, but a buffer was attached`。
2. `hide` 的空 buffer commit 会重置 layer-shell 状态；立即 `show` 直接补发旧帧，同样违反重新 configure 的要求。
3. 输出切换丢掉最新帧，在没有下一次 paint 时留下空 surface；fullscreen 先销毁 SHM pool 再释放 buffers，也有资源顺序风险。

**0.1.3 已修复项目问题**：每个 surface 有 configure 状态，替换/隐藏后重新等待；重显先提交角色属性；保留最新 bitmap，在目标 configure 后附加；旧 surface 回调仍按身份过滤；fullscreen 先清 buffers 再释放 pool。修复前隔离回归稳定失败，修复后 5 次循环通过，Wayland trace 检查各 surface generation 的首次 attach 与 remap 都在 configure 后。此修复没有改 QS/Qt，因此不宣称消除了外部 Caelestia 崩溃。

上述隔离回归是历史根因证据。后续按用户要求改为主机会话；当前命令和清理结果见“主机测试与环境清理”，不再启动临时 QS 或加载第二份配置。

本地证据已归档到 `/tmp/cyrene-test-evidence-20261117`，源码/GDB 栈仍在 `/tmp/cyrene-qs-investigation/`。原始/新增 core 按 PID 查询。18 个嵌套 runtime/配置目录已清理；日志、截图和复现 QML 保留，完整 core 和个人环境不入库。

### 实际影响与当前状态

测试时多次出现 QS 崩溃/重启提示，随后屏幕显示锁屏崩溃恢复提示，桌宠收不到 pointer/drag，跨屏复测失败。截屏和测试日志已在本机留存。QS 子进程为僵尸状态表示退出后尚未被父进程回收，不能把 35 个僵尸 PID 算成 35 次额外崩溃；当前是 1 个存活实例、35 个僵尸子进程。文档合并时未查到 03:20 后新增 core；随后隔离复现记录见上节，未在主会话重做输出测试。

OVL-07、OVL-10 继续部分完成，OVL-08 保留早先限定场景通过，但**旧 0.1.2 包的交互验收待复测**；项目新增的 0.1.3 生命周期修复已通过隔离回归。没有修改系统安装的 QS/锁屏配置、恢复安全锁状态、删除 core 或发送上游问题。临时副本和隔离输出仅用于本地复现。原先“后台 shell 未报错即可继续”的测试判断不充分；后续输出测试应将 QS crash/restart 与应用自身故障一起检查。

### 证据位置与复核命令

本机证据不复制到仓库，避免把 core、环境变量、用户名和个人配置入库：

- systemd core：`/var/lib/systemd/coredump/`，按崩溃明细表的 PID 查询；core 仅能证明所列信号/栈。
- QS runtime：`$XDG_RUNTIME_DIR/quickshell/by-id/<id>/log.log` / `log.qslog`，例如 `ue4t1hnslot` 末尾记录 02:01:22 的 null screen；`ue4t1aqwlot` 开头记录 PID 3313101 重启。
- QS crash report：`$XDG_CACHE_HOME/quickshell/crashes/<id>/report.txt`（未设置时为 `~/.cache/quickshell/...`）；PID 3313101 的 report 位于 `ue4t1hnslot`。
- 当前运行配置用 `qs list --all` 查询。跨屏测试日志为 `/tmp/cyrene-cross-*.log`；锁屏提示截图为 `/tmp/cyrene-cross-popup.png`，临时文件不保证长期保留。

```bash
quickshell --version
pacman -Q quickshell-git qt6-base qt6-declarative hyprland
qs list --all
coredumpctl list --since '2026-11-15 23:50:00' --no-pager /usr/bin/quickshell
coredumpctl info --no-pager 3313101
journalctl -t systemd-coredump --since '2026-11-17 02:00:00' --until '2026-11-17 03:20:00' --no-pager
qs log --id <instance-id> --tail 80
hyprctl -j monitors
hyprctl -j layers
```

运行跨屏测试前保存时间戳、输出清单与 QS 实例信息；每次输出移除后核对新增 core 和 runtime crash/restart。出现第一条崩溃就停止继续堆叠输出，在独立 Hyprland 会话里依次比较“QS 关闭/开启、无 Cyrene/有 Cyrene、scale=1/2”，每次只创建/删除一个 headless 输出。恢复锁屏状态需要用户掌握当前会话，测试不能自动绕过锁屏。确认桌面健康后再验证拖拽、托盘、快捷键和最终包。

## 已修复的复核问题

原报告的 9 个 P2 根因保留为一张表，历史失败结论不再重复陈列：

| 问题 | 修复与验证 |
|---|---|
| Hyprland 快捷键仅启动时注册 | 接入 replace/suspend/resume/shutdown；真实绑定与失败恢复回归通过 |
| 副屏坐标混用 | 全局/输出内坐标转换，先选输出再 clamp，回传输出原点；副屏恢复回归通过 |
| bottom 被 top 覆盖 | 启动/设置/重启使用 bottom，置顶启用时明确 overlay |
| 快捷键不在搜索索引 | 注册稳定 ID，三语搜索完整性通过 |
| 输入框旧颜色变量 | 改用 --rb-* 角色令牌，主题契约通过 |
| CI 监听分支不一致 | Linux 作业监听 `master` push/PR，并加入宿主与产物测试 |
| Linux 更新源不一致 | publish 固定指向上游 `Playa-Cyrene/Cyrene-Agent`，新包配置校验通过 |
| 矩形画对角线 | 直线仅在 arrow 分支，矩形 PNG 像素/撤销/取消/权限测试通过 |
| 只检查 sha512 字段存在 | 校验实际 AppImage 摘要、大小、版本/路径、完整宿主摘要与 staging/更新源 |

## 86 项任务清单

✅ 已有注明范围内的验证；🟡 有实现但缺验收或仍有问题；❌ 未完成/暂缓；➖ 当前范围排除。测试环境中的 QS 稳定性问题由上节统一记录，不在各行重复长日志。

### Overlay

| ID | 状态 | 任务 | 实现/证据 | 剩余或验证范围 | 优先级 |
|---|---|---|---|---|---|
| OVL-01 | ✅ | Fullscreen 后端 | Hyprland 强制 xdg_toplevel fullscreen 显示成功，2238×1492；GNOME 未验 | 视觉/configure 已验；Hyprland 的 xdg input region 穿透限制见上 | P0 |
| OVL-02 | ✅ | Fullscreen 局部 buffer | 透明父 surface + 宠物 subsurface；截图验证首帧/移动/隐藏/重显/改尺寸/再次 configure，父 SHM 13.36 MB、局部池 64 KB | 强制 Hyprland 验证；GNOME input region 未验，旧全屏路径可回退 | P0 |
| OVL-03 | ➖ | GNOME 全屏态副作用 | 仅 GNOME 相关；按范围不做跨 DE | 不适用 | P0 |
| OVL-04 | ✅ | HiDPI buffer scale | 真实 HEADLESS output scale=2 实机：layer 400x500、buffer 800x1000；强制 2x 穿透/点击也验证 | 已验 | P0 |
| OVL-05 | ✅ | 分数缩放 1.25 | 真实 HEADLESS scale=1.25：layer 400×500、buffer 800×1000（ceil→2x 超采样），逻辑坐标正确 | 1.25 已验；1.5 未单独实测 | P0 |
| OVL-06 | ✅ | 按 `init.output` 选择输出 | 主进程全局/局部转换，宿主先选输出再约束；x=2238 输出局部 x=262 实测全局 x=2500；左右副屏恢复单测通过 | 已验；更复杂布局另行回归 | P0 |
| OVL-07 | 🟡 | 热插拔与位置恢复 | live `qs -c caelestia` 下 5 次 hide/show、configure 顺序和 proc/core 稳定性通过；项目 0.1.3 configure/缓存帧修复已回归 | 真实硬件热插拔和输出销毁仍待验 | P0 |
| OVL-08 | ✅ | 跨输出拖拽 | 松手按全局指针迁移 surface；历史 1x→2x→1x 往返通过，后期复测被 QS/锁屏状态阻断 | 保留历史通过；环境恢复后复测当前修复包 | P1 |
| OVL-09 | ✅ | `petAlwaysOnTop=false` 语义 | TS 协议和 controller 启动/切换/重启统一 bottom；真实宿主/AppImage bottom layer 通过 | 已验 | P1 |
| OVL-10 | 🟡 | 全屏/锁屏/通知层级 | 主机中央 surface 光标/enter 和 5 次重显通过；旧角落超时已纠正为测试点问题，不能当作锁屏证据 | 全屏游戏/锁屏/通知中心/面板遮挡仍需逐项验证 | P1 |
| OVL-11 | ✅ | 宿主崩溃自动重启/watchdog | 3 次退避重启（500/1500/3000ms）；实测 kill -9 后新宿主启动、layer/位置恢复；不可恢复错误直接回退；普通 Wayland 窗口回退同样通过 Hyprland 定位、拖动和位置保存 | 长时间 watchdog 仍可加强 | P1 |
| OVL-12 | ✅ | 协议版本握手 | 真实宿主 e2e：`verify:overlay-protocol` 触发 `PROTOCOL_MISMATCH`；客户端握手/错误测试通过 | 已验（无能力协商） | P1 |
| OVL-13 | ✅ | socket/多实例/stale 清理 | 唯一 socket（pid+时间+随机）、启动前清理 stale、0600、stop 删除；fake host 集成测试覆盖 | 已验 | P1 |
| OVL-14 | 🟡 | shared texture/DMA-BUF 零拷贝 | feature-gated 原型：fd 跨进程、linear BGRA 导入、release ack、活动 renderer 输入/IPC、CPU 回退和真实 hide/show 已通；当前 Hyprland/AMD/Mesa E2E 重显约 0.3–0.4 秒。详见 [OVL-14 研究](design/2026-11-29-ovl14-linux-dmabuf-research.md) | 60s 压力、持续动画、fd/RSS、透明点击和 NVIDIA/Vulkan/arm64 矩阵未验；生产默认关闭 | P2 |
| OVL-15 | ✅ | 4K/120Hz/大尺寸性能 | 4K@120Hz 输出、600×750 layer：10s 发送 551 帧（60fps cap）、0 次发送丢弃、host ack 约 1ms | 已验（渲染 60fps cap） | P1 |
| OVL-16 | ✅ | 丢帧/背压/延迟指标 | host ack + controller 的发送统计；历史 557 帧、0 次发送丢弃、ack 约 1ms；非显示呈现延迟 | 已验 | P2 |
| OVL-17 | ✅ | 滚轮/axis 输入 | 宿主转发 axis 增量；实测 uinput wheel → `mouseWheel` → 渲染页 `wheel`（±15） | 已验 | P1 |
| OVL-18 | ✅ | 双击/右键/上下文菜单 | 右键渲染 HTML 菜单（设置/隐藏/退出）并实测显示；clickCount 双击/三击单测；长按未测 | 已验 | P1 |
| OVL-19 | ✅ | 主题指针 | 主机 warp/真实 motion 和 cursor-shape、Adwaita 旧主题回退均通过；enter serial、截图像素、人工检查 | 主机当前路径已验；custom 图片回默认 | P2 |
| OVL-20 | 🟡 | 触摸/触控笔 | 两宿主共用主触点状态；多点不抢占，cancel/隐藏/移除清理；2x Electron 取消/断连无误点击、下一次点击正常 | 真实触屏、触控笔和拖动手势仍待验；无 tablet-v2 转发 | P2 |
| OVL-21 | ✅ | 键盘/IME（桌宠菜单） | 独立普通窗口，托盘/CLI/右键入口；真实 Tab/方向键/Enter/Space/Esc/失焦通过，动作限制 sender 和固定集合 | 菜单为固定动作，无文本输入；layer 保持非聚焦 | P2 |
| OVL-22 | ✅ | input region 精度/CPU | 大帧 >300k 像素使用 6px 网格、小帧 4px；600×750 全不透明帧区域计算单测 <50ms | 已验（自适应量化） | P2 |
| OVL-23 | ✅ | 不可见时停止渲染 | 隐藏时帧流停止、offscreen 60→2fps；show 恢复 60 并补发最新帧；无锁屏/遮挡通知 | 已验（帧流停止） | P2 |
| OVL-24 | ❌ | arm64/多架构 | 只构建当前 x64 | arm64 交叉构建/打包 | P1 |
| OVL-25 | ✅ | 宿主 CI/校验和 | 预验证分支的 `native` 作业通过 47 项 Rust 测试，构建两份宿主并校验 SHA-256 | Ubuntu 24.04 x64 | P1 |
| OVL-26 | ❌ | AppImage glibc/依赖兼容 | 本机 Arch 构建 | 旧发行版验证；libwayland 依赖声明 | P1 |
| OVL-27 | ➖ | KDE/Sway/GNOME/多屏 E2E | 按用户要求不做跨 DE | 不适用 | P0 |

### 截图、提醒、快捷键与焦点

| ID | 状态 | 任务 | 实现/证据 | 剩余或验证范围 | 优先级 |
|---|---|---|---|---|---|
| SHOT-01 | ✅ | portal 截图 | Hyprland 交互请求返回 response 0；UInput 选区生成 701×501、非黑 PNG；结果临时文件已清理 | Hyprland portal 已验；其他桌面范围外 | P0 |
| SHOT-02 | ✅ | 全屏/区域/窗口截图 | Hyprland：grim 全屏/区域实测；`screenshot-window` 在 activewindow 为空时只考虑当前工作区、mapped 且未隐藏的窗口，并按 `focusHistoryID` 选择栈顶项；实机捕获 1019×1374 窗口 PNG | 已验 | P0 |
| SHOT-03 | ✅ | 截图标注 | 矩形对角线已修复；撤销/保存/取消单测和真实 PNG 像素/0600 验证通过 | 当前工具已验；文字/马赛克可后续 | P0 |
| SHOT-04 | ✅ | 剪贴板/文件保存 | 截图/标注写入 userData/screenshots；热键 ClipboardItem 写剪贴板（Electron 实测读回 image/png）；标注保存实测 | 已验 | P0 |
| SHOT-05 | ✅ | 多屏/HiDPI 截图 | 多输出 grim 全屏 6396×2984；HEADLESS 2x 输出截图正常；区域选择修复后真实产出 PNG | 已验（未暴露单输出选择） | P0 |
| SHOT-06 | ✅ | 截图后端选择 | Hyprland 且有 grim 时走 grim/slurp；其他情况走 portal | Hyprland 路径已验，未做其他桌面验收 | P1 |
| SHOT-07 | ✅ | 全局截图热键 | hl.bind→控制 socket→grim，uinput 实键产生 PNG；绑定带归属标记，重启只清理自身残留；`Page_Up`/`Page_Down`/`Return`/`BackSpace` 等 keysym 已映射 | Hyprland 路径已验 | P0 |
| SHOT-08 | ✅ | 权限/隐私/临时文件 | 0600；portal 原文件删除；启动清理 7 天/100 个；标注取消清理原图；无独立权限弹窗 | 已验（无权限弹窗） | P1 |
| TOAST-01 | ✅ | Toast 使用原生 overlay host | 真实主应用 `control toast-test` 触发：offscreen toast 页 → layer host，内容截图有 1229 色；宿主退出后按 500/1500/3000ms 有界重连，重显可重置重试状态 | 宿主动画恢复仍需真实强杀复测 | P0 |
| TOAST-02 | ✅ | Toast 光标/角落定位 | 实测 layer 位于 [1798,1392,440,100]（右下角）；高度协议 28/58/100 正常 | 单屏已验；多屏定位仍需复测 | P0 |
| TOAST-03 | ✅ | Toast 穿透/点击 | 点击卡片中心后聊天窗口被激活（`昔涟 · 聊天（React）`）；host alpha input region + 指针转发生效 | 已验 | P0 |
| GS-01 | ✅ | 直接接 GlobalShortcuts portal | 打包版+desktop 文件：portal 注册成功；BindShortcuts 结果必须包含请求的 `screenshot` ID；合成 Activated 触发后 `startFromHotkey` 生成截图 PNG；仅 Hyprland | 已验（合成 Activated） | P0 |
| GS-02 | ✅ | 授权/冲突/拒绝 | 组合键校验、Hyprland 占用检查、portal 拒绝不绕过；启用开关、配置失败恢复、错误提示回归通过 | 当前 Hyprland 范围已验；其他 DE 授权未验 | P0 |
| GS-03 | ✅ | 真实按键触发验证 | Hyprland `hl.bind` + uinput Alt+Shift+S 生成截图；portal 合成 Activated 也生成截图；真实物理键盘未人工按压 | 已验（Hyprland） | P0 |
| GS-04 | ✅ | per-DE 兜底 | Hyprland `hl.bind` 实机按键生成截图；其他 DE 按用户要求不验证 | 已验（仅 Hyprland） | P1 |
| GS-05 | ✅ | 快捷键录制/设置/持久化 | 录制 key/code、Esc/失焦/卸载恢复，应用后等待后端完成保存；冲突/禁用/恢复单测与真实绑定检查通过 | 已验 | P1 |
| TRAY-01 | ✅ | 托盘宿主检测 | gdbus NameHasOwner 与单测通过，历史 quickshell 托盘宿主可用 | QS 崩溃/无宿主时用 control；异常后需复核托盘 | P0 |
| TRAY-02 | ✅ | 无托盘降级入口 | `cyrene control` 使用 `$XDG_RUNTIME_DIR/cyrene-control.sock`（0600）；缺少运行时目录时回退到 UID 专属 0700 目录；实测 `control show-chat` 打开聊天窗 | 已验 | P0 |
| TRAY-03 | ➖ | GNOME AppIndicator 提示 | GNOME 专属；按范围不做 | 不适用 | P1 |
| FOCUS-01 | 🟡 | `xdg-activation` 支持 | Electron 44/Chromium 会使用通知 `ActivationToken` 和托盘 `ProvideXdgActivationToken` 设置下一窗口 token；当前 QS 0.3.2 只声明通知信号而未发送 | 等待 QS 上游合并 [PR #1351](https://github.com/quickshell-mirror/quickshell/pull/1351) 后实测通知焦点；不使用 `hyprctl focuswindow` 伪造 | P0 |
| FOCUS-02 | ✅ | 后台主动弹窗焦点 | Toast overlay 非聚焦、不抢焦点；点击激活聊天；未用 xdg-activation token | 已验（不抢焦点策略） | P0 |
| FOCUS-03 | ✅ | 第二实例激活 | 实机第二实例退出后，第一实例打开聊天窗（`昔涟 · 聊天（React）`） | 已验 | P1 |
| FOCUS-04 | ✅ | 通知动作打开窗口 | 后台原生通知经 `ActionInvoked(default)` 回调显示目标窗口；结算/超时关闭对应通知 | Hyprland QS 通知服务 | P2 |

### 平台集成

| ID | 状态 | 任务 | 实现/证据 | 剩余或验证范围 | 优先级 |
|---|---|---|---|---|---|
| AUTO-01 | ✅ | XDG autostart | 打包版以临时 `XDG_CONFIG_HOME` 实测写入/移除 `autostart/cyrene.desktop` | 已验 | P0 |
| AUTO-02 | ✅ | AppImage/目录版路径 | AppImage 实机：`XDG_CONFIG_HOME/autostart/cyrene.desktop` 的 Exec 指向 AppImage + `--autostart`，桌宠正常出现 | 已验 | P0 |
| AUTO-03 | ✅ | `--autostart` 静默启动 | 打包版 `--autostart` 实测只显示桌宠/overlay，不显示聊天窗 | 已验 | P0 |
| AUTO-04 | ✅ | 设置与文件同步/测试 | `launch-at-login.test.ts` 覆盖写入/移除/AppImage 转义/dev 跳过 | 路径失效实机验证 | P1 |
| UPD-01 | ✅ | AppImage 更新 feed | `latest-linux.yml` 生成（version/sha512/AppImage path）；`verify:linux-artifacts` 校验通过；上传/升级归 UPD-02/QA-06 | 已验（本地 feed） | P0 |
| UPD-02 | 🟡 | Linux release 资产 | 分支手动运行只打包、校验并上传 7 天预览产物；tag push 才发布，且要求 tag 与 package 版本一致 | 真实 tag Release、下载和升级验证 | P0 |
| UPD-03 | ✅ | `APPIMAGE` 检测/手动更新 | 打包 Linux 无 `APPIMAGE` 时更新状态为 `error: unsupported`，UI 已加中/英/日文案；AppImage 才启用 | 已验 | P0 |
| UPD-04 | ✅ | 更新签名/校验 | `latest-linux.yml` 提供 sha512；`verify:linux-artifacts` 校验宿主/产物校验和；脚本核对版本/路径/大小/AppImage sha512/完整宿主摘要/staging/更新源；无 GPG/minisign | 已验（sha512 校验） | P1 |
| UPD-05 | 🟡 | Electron/宿主配套更新 | 当前代码完整 AppImage 1.3.7→1.3.8 已验：FUSE、AppImageLauncher 固定路径、白名单参数、宿主摘要与版本、健康确认、同 userData 读回 | 跨正式发行版的数据迁移及更换 Electron/宿主后的兼容性 | P1 |
| UPD-06 | ✅ | 回滚/旧版本保留 | 文件与进程回归通过；主机上中断候选整包启动后，固定路径恢复旧包，SHA-512 一致，旧版自动重启 | 用户数据迁移不随包回滚 | P2 |
| SBX-01 | ✅ | SRT Linux 初始化 | 补齐 socat 后实机 `SandboxManager.initialize` + `wrapWithSandboxArgv`，bwrap 执行 `echo sandbox-ok` 成功 | 已验 | P0 |
| SBX-02 | ✅ | 沙箱系统依赖 | bwrap/socat/rg 检测已实现；历史补 socat 后可执行，本次 PATH 缺 socat | 先安装依赖再测受限 Shell | P0 |
| SBX-03 | ✅ | seccomp 二进制 asarUnpack | electron-builder asarUnpack 增加 `@anthropic-ai/sandbox-runtime/vendor/seccomp/**`；打包目录验证解包路径 | 已验 | P1 |
| SBX-04 | ✅ | 档位映射 | Linux config 省略 windows；实机 read/write allowWrite 档位 bwrap 执行成功；Linux 单测覆盖 | 已验 | P0 |
| SBX-05 | ✅ | 网络 allowlist/DNS/代理 | SRT bubblewrap 空网络命名空间；allow/deny 域名单和上游 HTTP/HTTPS/NO_PROXY 已接入；真实 HTTPS 经 DNS、父代理成功，非白名单在父代理前被拒 | 当前 Hyprland；默认空白名单即禁网 | P1 |
| SBX-06 | ✅ | AppArmor/userns 检测 | 启动警告 + `cyrene doctor` 检测 `/proc/sys/kernel/apparmor_restrict_unprivileged_userns`；未做 Ubuntu 实机 | 已验（检测/提示） | P1 |
| SBX-07 | ✅ | fail-closed 错误/测试 | 缺 socat 时 not_ready；补齐依赖后真实 bwrap 命令成功；单测覆盖两条路径 | 已验 | P1 |
| SBX-08 | ✅ | GUI 命令 Wayland socket | 实机 bwrap 内可访问 `/run/user/1000/wayland-1` 与 lock 文件，`WAYLAND_DISPLAY=wayland-1` | 已验 | P2 |
| WIN-01 | ✅ | 普通窗口定位/恢复 | 辅助工厂接入；float→resize→move，原子保存坐标/平铺模式，重显匹配新地址；隔离真实移动、重建、全屏、负坐标 2x 通过 | 当前 Hyprland 范围；真实硬件重连另列 OVL-07 | P1 |
| WIN-02 | ✅ | 普通窗口置顶 | Hyprland floating+pinned 持续层级；重叠窗口换焦点/raise、hide/show 重映射、跨工作区和关闭 pin 实测通过；splash/toast/桌宠普通回退已接入 | Hyprland 版本相关且 pinned 跨工作区；其它平台回退 Electron | P1 |
| WIN-03 | ✅ | 全局光标查询 | 仅 Hyprland：`hyprctl -j cursorpos` 回退（100ms 缓存），用于 toast/窗口显示器选择；Electron 返回 0,0 已规避 | 仅 Hyprland；跨 DE 不做 | P1 |
| WIN-04 | ✅ | 透明/焦点/激活 | 主机项目聊天最大化/还原、音乐透明像素/激活/重建通过；普通提醒 fallback 显示/重显不夺焦点，取消/规则清理有回归 | 当前 Hyprland 场景已验；activation token 另列 FOCUS-01 | P1 |
| WIN-05 | ✅ | 剪贴板/文件选择/拖放/密钥环 | `gnome-libsecret`、Wayland 文本/文件 URI、portal 选择/取消、sticker 保存和 Thunar 原生拖放均通过 | Hyprland 当前桌面已验证 | P1 |
| WIN-06 | ✅ | 屏幕录制/desktopCapturer | Hyprland portal 实取 `Entire screen`；PipeWire 帧 2238×1492 且非黑；Cancel 与连续重启通过 | 当前 Hyprland 输出、桌面捕获 | P2 |
| WIN-07 | ➖ | X11 回归 | 无 X11 路径；按范围不做 | 不适用 | P1 |
| DOC-01 | ✅ | 安装/排障/升级文档 | 本文统一依赖、运行、诊断、验收和 QS 事故记录 | 已合并；旧重复文档移除 | P1 |
| DOC-02 | ✅ | 桌面验证范围 | 仅 Hyprland，其他桌面/X11 明确未验与范围排除 | 见本文范围说明 | P1 |
| DOC-03 | ✅ | 诊断命令 | `cyrene doctor` 输出会话/桌面/依赖/宿主/截图目录；单测覆盖；实机输出正常 | 日志导出可后续 | P2 |

沙箱网络策略在首次执行受限 Shell 时读取；白名单变化会重置 SRT 会话。默认空 allowlist 表示禁止全部出网。可用变量如下，域名列表支持逗号或空白分隔，`*.example.com` 只匹配子域：

```bash
CYRENE_SANDBOX_ALLOWED_DOMAINS=api.github.com,*.example.com
CYRENE_SANDBOX_DENIED_DOMAINS=telemetry.example.com
CYRENE_SANDBOX_HTTP_PROXY=http://127.0.0.1:7890
CYRENE_SANDBOX_HTTPS_PROXY=http://127.0.0.1:7890
CYRENE_SANDBOX_NO_PROXY=localhost,.internal.example.com
```

未设置 `CYRENE_SANDBOX_*_PROXY` 时回退到标准 `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`。SRT 在宿主侧完成 DNS 和连接，解析后的回环/内网保护仍由运行时执行；允许宽泛域名仍可能扩大数据外发面。

### 质量与 CI

首轮 [Linux / Wayland](https://github.com/Wandering233/Cyrene-Agent/actions/runs/44170049698) 失败：Ubuntu runner 缺少 `xkbcommon.pc`；QQ 测试在模块进入 `running` 前发入站消息，AppImage 测试在更新进程收尾前删除临时目录。已补齐构建依赖和测试同步。

2026-11-28，[复跑](https://github.com/Wandering233/Cyrene-Agent/actions/runs/46108923555)在提交 `05d9364a` 上通过。两项作业均执行到最后：`node` 通过三项类型检查、7,134 项测试（36 项跳过）和 17 项产物校验测试；`native` 通过 47 项 Rust 测试及两份可执行文件的摘要校验。

2026-11-29，[最终分支 CI](https://github.com/Wandering233/Cyrene-Agent/actions/runs/46186132825)在提交 `62124d09` 上通过。`node` 通过 7,146 项测试（36 项跳过）、三项类型检查和 18 项产物回归；`native` 继续通过 47 项 Rust 测试和两份宿主摘要校验。

2026-11-29，[局部叠加与置顶/沙箱 CI](https://github.com/Wandering233/Cyrene-Agent/actions/runs/46192387414)在提交 `7f4777d4` 上通过。`node` 通过 7,154 项测试（37 项跳过）、三项类型检查和 18 项产物回归；`native` 通过 53 项 Rust 测试，构建两份宿主并校验 SHA-256。

2026-11-29，[协议与更新器修复 CI](https://github.com/Wandering233/Cyrene-Agent/actions/runs/46196282791)在提交 `1901dbea` 上通过。`node` 通过 7,163 项测试（37 项跳过）、三项类型检查和 18 项产物回归；`native` 通过 57 项 Rust 测试，构建两份宿主并校验 SHA-256。

2026-11-29，[DMA-BUF 原型 CI](https://github.com/Wandering233/Cyrene-Agent/actions/runs/46222285406)在提交 `d4866b9b` 上通过。`node` 校验 fd bridge，通过 7,186 项测试（37 项跳过）、三项类型检查和 18 项产物回归；`native` 通过 31 项 fullscreen 与 28 项 layer 测试，并构建两份宿主和 fd bridge。

同日，[Release Linux 预览运行](https://github.com/Wandering233/Cyrene-Agent/actions/runs/46203534271)在分支提交 `52cf9b65` 上通过；产物校验确认 AppImage 809,533,388 字节及包内宿主摘要，预览 artifact 为 1,596,556,081 字节，未创建 GitHub Release。下载后的 AppImage SHA-512 与 `latest-linux.yml` 完全一致。

| ID | 状态 | 任务 | 实现/证据 | 剩余或验证范围 | 优先级 |
|---|---|---|---|---|---|
| QA-01 | ✅ | 宿主集成测试 | 隔离 Hyprland/QS 生命周期回归通过； 假宿主 ready/init/pointer/失败路径 + 真实宿主协议不匹配 e2e + alpha input region 单测；未做假 compositor | 已验（无假 compositor） | P0 |
| QA-02 | ➖ | 合成器 E2E 矩阵 | 按用户要求不做跨 DE | 不适用 | P0 |
| QA-03 | ✅ | 资源采样 | 历史 60s 主进程 RSS -7.0%、CPU 6.7%、fd 157→156 | 仅短时主进程采样；QS 异常期间数据不能代表正常桌面 | P1 |
| QA-04 | ✅ | 失败路径 | 新回归会捕获 QS crash/restart 与 Wayland 协议错误； fake host 覆盖：协议错、启动超时、二进制 spawn 失败、ready 前退出；0600/停止/清理 | 已验（Hyprland fake host） | P1 |
| QA-05 | ✅ | 协议流/边界 | 两宿主共用 Decoder：有界行、分片/合并、截断、frame-before-init、seq 重复/倒序、尺寸/缩放验证、2000 例流 fuzz；真实宿主测试通过 | 当前协议测试已验；长期 fuzz 可增强 | P2 |
| QA-06 | ✅ | 本地打包产物 | 预验证包 AppImage/tar.gz 已完成摘要、更新源、gzip 完整性和关键成员/权限比对；最终 `linux-unpacked` 在当前 Hyprland 启动并进入 ready，普通窗口、控制接口、两宿主和 fd bridge 通过 | 输入/升级/旧发行版另列 | P1 |
| QA-07 | ✅ | Linux CI | 预验证分支上同一提交的 `node` 和 `native` 均通过 | 包含产物校验测试；发布另列 | P0 |
| QA-08 | ✅ | 无障碍/减少动画 | 非聚焦 overlay 保留；托盘/CLI 主动打开提醒中心，真实普通窗口 Tab/Enter/Space/Escape 通过；reduced-motion/高对比保留 | 键盘提醒入口已验；桌宠菜单键盘/IME 另列 OVL-21 | P2 |

Linux AppImage 预览工作流仅支持手动触发，只上传 `linux-release-preview-<sha>` artifact，不创建 Release。工作流会先运行 `pnpm rebuild electron`，再用 `--no-sandbox` 仅做版本探测。发布流程继续由上游现有 Release 规范负责。

[最终包含剪贴板修复的 dry-run](https://github.com/Wandering233/Cyrene-Agent/actions/runs/46181531313) 在提交 `c44eea70` 上完成 Linux 打包、产物校验和预览上传。预览产物约 1.60 GB；测试期间未创建 Release。

## 后续方案与顺序

后续按用户要求直接在主机 Hyprland 测试，不再创建嵌套环境。使用当前输出和个人设置；完整 Caelestia 的输出销毁、真实硬件热插拔、桌宠输入仍需单独验收。全屏游戏、锁屏、录屏授权不能由单测推导通过。

| 任务 | 方案 | 必要验收 |
|---|---|---|
| OVL-07/08/10 | 在主机健康桌面状态下复测热插拔、跨屏和遮挡 | 单次输出生命周期无 QS 新 crash；左右/上下布局、1x/2x、反复硬件重连与当前包 |
| OVL-20 | 指针主题回退已验；继续真实触控/笔与拖动手势 | 真实触屏取消/多点、tablet-v2、触控笔；菜单无需 IME 输入 |
| OVL-14 | 原型已覆盖有序控制/帧通道、configure 前排队、全局帧高水位、输出 feedback 刷新、release ack 和终止性失败回退；继续以默认关闭方式保留 CPU 路径 | 60s 压力、fd/RSS、透明点击真实性、NVIDIA/Vulkan/arm64 和显式同步 |
| FOCUS-01 | 项目侧继续依赖 Electron/Chromium 的 `app.setActivationToken` 与 tray/notification 调用链；主机升级到真正发送 token 的 QS 版本 | 通知/托盘用户动作后获得焦点；后台触发不抢焦点 |
| UPD-05 | 用有实际代码或数据结构差异的正式版本复验，记录 Electron 和宿主版本 | 验证迁移前后的会话、设置及失败回滚后的可读性 |
| UPD-02 | 先确定新版本号和 tag；获得发布授权后再推送 tag，或从 tag 手动勾选发布 | 在 fork 核对 Release 中的 AppImage、tar.gz、更新元数据及实际下载升级 |
| OVL-24/26 | arm64 工具链与目标机；旧 glibc 环境内重构建宿主/AppImage | 架构和动态依赖/运行兼容性，Arch 包不能代替旧发行版验收 |

## 开发检查

```bash
pnpm run check:main
pnpm run check:preload
pnpm run check:renderer
pnpm test
pnpm run test:linux-artifacts
cargo test --manifest-path native/cyrene-overlay-host/Cargo.toml
pnpm run build
pnpm run build:overlay-host
pnpm run verify:linux-artifacts
pnpm run verify:overlay-protocol
pnpm run verify:fd-bridge
pnpm run verify:linux-dmabuf-overlay
pnpm run verify:linux-overlay-lifecycle
pnpm run verify:linux-fullscreen-overlay
pnpm run verify:linux-srt-network
pnpm run verify:linux-window-input
pnpm run verify:linux-appimage-update
pnpm run verify:linux-window-behavior
```

真实宿主测试如 `verify:overlay-protocol` 使用主机 Wayland 会话；反复创建/删除输出需收集 QS 证据，当前回归脚本只使用已有输出。产物校验通过后仍要执行启动、输入和升级验证。安装包生成与 core 截断期间出现过配额写入错误，清理应只针对已确认属于测试的临时解包目录。
