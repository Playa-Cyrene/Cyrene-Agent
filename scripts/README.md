# 项目脚本

这些脚本是项目的构建、打包与验证入口；脚本源码需要提交到 Git。

| 目录 | 用途 | 常用入口 |
| --- | --- | --- |
| `build/` | 构建 CLI 与原生截图辅助程序 | `pnpm run build:cli`、`pnpm run build:screenshot-helper` |
| `packaging/` | 为 Windows 发布包准备外部依赖 | `pnpm run prepare:mingit` |
| `verify/` | 手动或自动验证构建产物及运行链路 | `pnpm run verify:screenshot-helper`、`pnpm run smoke:music` |
| `diagnostics/` | 临时诊断脚本；不属于日常打包链路 | 按文件注释单独执行 |

`packaging/prepare-mingit.mjs` 会根据 `vendor/mingit-manifest.json` 下载、校验并解压 MinGit 到 `resources/mingit/`。该目录是本地打包输入，已被 `.gitignore` 忽略。

`pnpm run build:music-component` 使用固定版本的 PyInstaller 将网易云音乐 MCP 封装为 `dist/components/music/`。发布包会预置空的 `resources/components/music/` 目录；用户将整个 `music` 文件夹内容拖入其中即可使用。

Linux 桌面测试在已有的 Hyprland 会话中运行。构建步骤、测试选项和日志位置见 [Linux / Hyprland 主机测试](../docs/linux.md#主机测试与环境清理)。
