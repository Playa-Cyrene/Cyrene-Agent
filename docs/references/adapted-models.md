# 模型适配清单

<!-- 自动生成：pnpm run generate:adapted-models；不要手工修改此文件。 -->

本清单描述仓库中的静态声明，不代表每个型号都经过当前官方接口实测。历史迁移规则统一标为「历史未核验」。

- 型号目录、能力规则和界面预填值均维护在 `src/shared/vendor-registry/entries/`。
- 推理与采样列按预设协议展示；结构化输出分协议列出，仅适用于现有官方端点判定。中转、自定义和本地端点保留提示词 JSON 回退。
- 元数据记录证据，不改变请求策略。型号名称和别名说明不会自动重写用户请求。缺少白名单时采样参数不注入。
- 历史代码中的验证等级保留原值，不能替代本清单的证据核验。未匹配结构化输出规则时保守回退。
- 贡献步骤见 [模型适配贡献指南](../contributing/model-adaptation.md)。

## MiniMax（稀宇科技）

预设协议：anthropic；预填地址：https://api.minimaxi.com/anthropic。

运行默认：anthropic / https://api.minimaxi.com/anthropic / MiniMax-M3。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| MiniMax-M4 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high；自动 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.minimax.io/docs/guides/text-generation>)；核验 2026-12-05；协议 anthropic<br>未知 sampling / anthropic：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / anthropic：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| MiniMax-M3.1-Flash | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high；自动 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.minimax.io/docs/guides/text-generation>)；核验 2026-10-19；协议 anthropic<br>未知 sampling / anthropic：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / anthropic：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| MiniMax-M3 | 主模型 | 思考开关；可关闭（历史未核验） | 温度 / Top-P（历史未核验） | openai：提示词 JSON（专用契约）；等级 M；发送 JSON 对象提示；分离思考（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/minimax.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 structuredOutput / anthropic：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| MiniMax-M2.7 | 主模型 | 强制思考；不可关闭（历史未核验） | 温度 / Top-P（历史未核验） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/minimax.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>未知 structuredOutput / anthropic：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| MiniMax-M2.5 | 主模型 | 强制思考；不可关闭（历史未核验） | 温度 / Top-P（历史未核验） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/minimax.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>未知 structuredOutput / anthropic：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| MiniMax-M3.1-Flash-Preview | 非推荐 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high；自动 high（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/minimax.ts<br>历史清单保留名称；不改写用户请求。<br>未知 sampling / anthropic：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / anthropic：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |

### 人工标注的规则范围

以下为规则说明，实际型号仍按首条匹配生效；系列标签不承诺未来型号兼容。

| 能力 | 系列标签 | 实际匹配 | 声明 | 证据 |
| --- | --- | --- | --- | --- |
| 推理 | MiniMax-M2.x 系列 | /^MiniMax-M2\./i | 强制思考；不可关闭（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/minimax.ts |

## DeepSeek（深度求索）

预设协议：openai；预填地址：https://api.deepseek.com。

运行默认：openai / https://api.deepseek.com / deepseek-flash。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| deepseek-flash | 主模型 | 思考开关与档位；档位 low / high / max；可关闭；默认 high；自动 high（历史未核验） | 温度 / Top-P；仅关闭思考时（历史未核验） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/deepseek.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts |
| deepseek-v4-pro | 主模型 | 思考开关与档位；档位 low / high / max；可关闭；默认 high；自动 high（历史未核验） | 温度 / Top-P；仅关闭思考时（历史未核验） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/deepseek.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts |
| deepseek-v4-flash | 非推荐 | 思考开关与档位；档位 low / high / max；可关闭；默认 high；自动 high（历史未核验） | 温度 / Top-P；仅关闭思考时（历史未核验） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/deepseek.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>历史清单保留名称；不改写用户请求。 |
| deepseek-v4-flash-vision-exp | 非推荐 | 思考开关与档位；档位 low / high / max；可关闭；默认 high；自动 high（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/deepseek.ts<br>历史清单保留名称；不改写用户请求。 |
| deepseek-chat | 非推荐 | 未知（已有规则未确认） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/deepseek.ts<br>历史清单保留名称；不改写用户请求。 |
| deepseek-reasoner | 非推荐 | 未知（已有规则未确认） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/deepseek.ts<br>历史清单保留名称；不改写用户请求。 |

## 豆包（火山方舟）

预设协议：openai；预填地址：https://ark.cn-beijing.volces.com/api/v3。

运行默认：openai / https://ark.cn-beijing.volces.com/api/v3 / doubao-seed-2-1-pro-260628。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| doubao-seed-2-1-pro-260628 | 主模型 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/doubao.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| doubao-seed-2-0-pro-260215 | 主模型 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/doubao.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| doubao-seed-2-0-lite-260428 | 主模型 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/doubao.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| doubao-seed-2-0-mini-260428 | 主模型 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/doubao.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |

### 人工标注的规则范围

以下为规则说明，实际型号仍按首条匹配生效；系列标签不承诺未来型号兼容。

| 能力 | 系列标签 | 实际匹配 | 声明 | 证据 |
| --- | --- | --- | --- | --- |
| 推理 | doubao-seed 系列 | /^doubao-seed-/i | 思考开关；可关闭（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/doubao.ts |

## GLM（智谱）

预设协议：openai；预填地址：https://open.bigmodel.cn/api/paas/v4。

运行默认：openai / https://open.bigmodel.cn/api/paas/v4 / glm-5.2。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| glm-5.3 | 主模型 | 思考开关与档位；档位 low / high / max；不可关闭；默认 high；自动 high（历史未核验） | 温度 / Top-P（历史未核验） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts |
| glm-5.3-flash | 主模型 | 思考开关与档位；档位 low / high / max；不可关闭；默认 high；自动 high（历史未核验） | 未知（无采样白名单） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| glm-5.3-flashx | 主模型 | 思考开关与档位；档位 low / high / max；不可关闭；默认 high；自动 high（历史未核验） | 未知（无采样白名单） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| glm-5.2 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；可关闭；默认 high；自动 high（历史未核验） | 温度 / Top-P（历史未核验） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts |
| glm-5.1 | 主模型 | 思考开关；可关闭（历史未核验） | 温度 / Top-P（历史未核验） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts |
| glm-5-turbo | 主模型 | 思考开关；可关闭（历史未核验） | 温度 / Top-P（历史未核验） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| glm-4.7 | 主模型 | 思考开关；可关闭（历史未核验） | 温度 / Top-P（历史未核验） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts |
| glm-5v-turbo | 非推荐 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>历史清单保留名称；不改写用户请求。 |
| glm-4.5 | 非推荐 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>历史清单保留名称；不改写用户请求。 |
| glm-4.6 | 非推荐 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>历史清单保留名称；不改写用户请求。 |

### 人工标注的规则范围

以下为规则说明，实际型号仍按首条匹配生效；系列标签不承诺未来型号兼容。

| 能力 | 系列标签 | 实际匹配 | 声明 | 证据 |
| --- | --- | --- | --- | --- |
| 推理 | glm-4.5 / glm-4.6 / glm-4.7 | /^glm-(4\.5\|4\.6\|4\.7)/i | 思考开关；可关闭（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/glm.ts |

## Kimi（月之暗面）

预设协议：openai；预填地址：https://api.moonshot.cn/v1。

运行默认：openai / https://api.moonshot.cn/v1 / kimi-k2.7-code。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| kimi-k3.1-pro | 主模型 | 思考档位；档位 low / high / max；不可关闭；默认 high；自动 high | 未知（无采样白名单） | openai：JSON Schema；等级 A；部分型号使用既有慢修复预算<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.kimi.com/docs/guide/kimi-k3-1-pro-quickstart.md>)；核验 2026-10-24；协议 openai<br>输出 openai：官方资料 [链接](<https://platform.kimi.com/docs/guide/kimi-k3-1-pro-quickstart.md>)；核验 2026-10-24；协议 openai<br>K3 的后训练版本（2026-10 发布）；1M 上下文，原生视觉理解。<br>未知 sampling / openai：官方说明 temperature/top_p 为固定值、建议不显式传入；未加采样白名单即不注入采样参数。 |
| kimi-k3.1-pro-highspeed | 主模型 | 思考档位；档位 low / high / max；不可关闭；默认 high；自动 high | 未知（无采样白名单） | openai：JSON Schema；等级 A；部分型号使用既有慢修复预算<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.kimi.com/docs/guide/kimi-k3-1-pro-quickstart.md>)；核验 2026-10-24；协议 openai<br>输出 openai：官方资料 [链接](<https://platform.kimi.com/docs/guide/kimi-k3-1-pro-quickstart.md>)；核验 2026-10-24；协议 openai<br>K3.1 Pro 的高速版，约 2～3 倍输出速度。<br>未知 sampling / openai：官方说明 temperature/top_p 为固定值、建议不显式传入；未加采样白名单即不注入采样参数。 |
| kimi-k2.6 | 主模型 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A；部分型号使用既有慢修复预算（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/kimi.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| kimi-k2.5 | 主模型 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/kimi.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| kimi-k2-thinking | 主模型 | 强制思考；不可关闭（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/kimi.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| kimi-k3 | 非推荐 | 思考档位；档位 low / high / max；不可关闭；默认 high；自动 high（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A；部分型号使用既有慢修复预算（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/kimi.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>历史清单保留名称；不改写用户请求。 |
| kimi-k2.7-code | 非推荐 | 强制思考；不可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A；部分型号使用既有慢修复预算（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/kimi.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>历史清单保留名称；不改写用户请求。 |
| kimi-k2.7-code-highspeed | 非推荐 | 强制思考；不可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A；部分型号使用既有慢修复预算（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/kimi.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>历史清单保留名称；不改写用户请求。 |

## Qwen（通义千问）

预设协议：openai；预填地址：https://dashscope.aliyuncs.com/compatible-mode/v1。

运行默认：openai / https://dashscope.aliyuncs.com/compatible-mode/v1 / qwen-max。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| qwen4-max | 主模型 | 思考开关与档位；档位 low / high / xhigh；可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions>)；核验 2026-11-17；协议 openai<br>输出 openai：官方资料 [链接](<https://www.alibabacloud.com/help/en/model-studio/qwen4-max>)；核验 2026-11-17；协议 openai<br>2026-11-16 发布的正式版；固定型号名，无日期后缀。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| qwen-max | 主模型 | 思考开关；可关闭（历史未核验） | 温度 / Top-P；重复惩罚 qwen；温度上限 1.99（历史未核验） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/qwen.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| qwen-plus | 主模型 | 思考开关；可关闭（历史未核验） | 温度 / Top-P；重复惩罚 qwen；温度上限 1.99（历史未核验） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/qwen.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| qwen-turbo | 主模型 | 思考开关；可关闭（历史未核验） | 温度 / Top-P；重复惩罚 qwen；温度上限 1.99（历史未核验） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/qwen.ts<br>采样：历史未核验：迁自 src/main/orchestrator/vendors/style-sampling.ts<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |

### 人工标注的规则范围

以下为规则说明，实际型号仍按首条匹配生效；系列标签不承诺未来型号兼容。

| 能力 | 系列标签 | 实际匹配 | 声明 | 证据 |
| --- | --- | --- | --- | --- |
| 推理 | qwen-*-thinking 系列（厂商内后缀；跨厂商限明确千问前缀） | /-thinking$/i | 强制思考；不可关闭（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/qwen.ts |
| 推理 | qwen3 系列（3.5 / 3.6 / 3.7 / 3.8） | /^qwen3/i | 思考开关；可关闭（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/qwen.ts |

## ChatGPT（OpenAI）

预设协议：responses；预填地址：https://api.openai.com/v1。

运行默认：responses / https://api.openai.com/v1 / 。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| gpt-6.3-astra | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://developers.openai.com/api/docs/guides/reasoning>)；核验 2026-12-12；协议 openai / responses<br>输出 openai：官方资料 [链接](<https://developers.openai.com/api/docs/models/gpt-6.3-astra>)；核验 2026-12-12；协议 openai<br>2026-12 发布的旗舰款；官方只写明经 Responses 调用工具（预设默认），不支持 pro mode。<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-6.2-astra | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://developers.openai.com/api/docs/guides/reasoning>)；核验 2026-11-18；协议 openai / responses<br>输出 openai：官方资料 [链接](<https://developers.openai.com/api/docs/models/gpt-6.2-astra>)；核验 2026-11-18；协议 openai<br>2026-11 发布的旗舰款；Chat Completions 下不支持工具调用，需走 Responses（预设默认）。<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-6.2-sol | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://developers.openai.com/api/docs/guides/reasoning>)；核验 2026-11-18；协议 openai / responses<br>输出 openai：官方资料 [链接](<https://developers.openai.com/api/docs/models/gpt-6.2-sol>)；核验 2026-11-18；协议 openai<br>2026-11 发布的日常工作款；Chat Completions 下不支持工具调用，需走 Responses（预设默认）。<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-6-astra | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-6.1-sol | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://developers.openai.com/api/docs/models/gpt-6.1-sol>)；核验 2026-10-28；协议 openai / responses<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-6.1-terra | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://developers.openai.com/api/docs/models/gpt-6.1-terra>)；核验 2026-10-28；协议 openai / responses<br>输出 openai：官方资料 [链接](<https://developers.openai.com/api/docs/models/gpt-6.1-terra>)；核验 2026-10-28；协议 openai<br>2026-10 发布的快速款；Chat Completions 下不支持工具调用，需走 Responses（预设默认）。<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-6-sol | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-6-luna | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-5.6 | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-5.6-terra | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gpt-5.6-luna | 主模型 | 思考档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：JSON Schema；等级 A（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / responses：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / responses：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |

### 人工标注的规则范围

以下为规则说明，实际型号仍按首条匹配生效；系列标签不承诺未来型号兼容。

| 能力 | 系列标签 | 实际匹配 | 声明 | 证据 |
| --- | --- | --- | --- | --- |
| 推理 | gpt-5 系列 | /^gpt-5/i | 思考档位；档位 minimal / low / medium / high；可关闭；默认 medium（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts |
| 推理 | o1 系列 | /^o1/i | 思考档位；档位 low / medium / high；可关闭；默认 medium（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts |
| 推理 | o3 系列 | /^o3/i | 思考档位；档位 low / medium / high；可关闭；默认 medium（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts |
| 推理 | o4 系列 | /^o4/i | 思考档位；档位 medium / high；可关闭；默认 medium（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/chatgpt.ts |

## Claude（Anthropic）

预设协议：anthropic；预填地址：https://api.anthropic.com/v1。

运行默认：anthropic / https://api.anthropic.com/v1 / claude-sonnet-5-5。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| claude-sonnet-5-5 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/structured-outputs>)；核验 2026-12-22；协议 anthropic<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |
| claude-sonnet-5-6 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-12-22；协议 anthropic<br>输出 anthropic：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/structured-outputs>)；核验 2026-12-22；协议 anthropic<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |
| claude-opus-5-6 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-12-22；协议 anthropic<br>输出 anthropic：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/structured-outputs>)；核验 2026-12-22；协议 anthropic<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |
| claude-fable-5-2 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2>)；核验 2026-11-10；协议 anthropic<br>输出 anthropic：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/structured-outputs>)；核验 2026-12-22；协议 anthropic<br>2026-11-09 发布；固定型号名，无日期后缀。<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |
| claude-fable-5-1 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/structured-outputs>)；核验 2026-12-22；协议 anthropic<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |
| claude-opus-5-5 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/structured-outputs>)；核验 2026-12-22；协议 anthropic<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |
| claude-fable-5 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A（历史未核验）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / anthropic：现有采样白名单未覆盖该型号。 |
| claude-opus-5 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/structured-outputs>)；核验 2026-12-22；协议 anthropic<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |
| claude-opus-4-8 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A（历史未核验）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / anthropic：现有采样白名单未覆盖该型号。 |
| claude-sonnet-4-6 | 主模型 | 思考开关与档位；档位 low / medium / high / max；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A（历史未核验）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / anthropic：现有采样白名单未覆盖该型号。 |
| claude-haiku-5-5 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-10-08；协议 anthropic<br>输出 anthropic：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/structured-outputs>)；核验 2026-10-08；协议 anthropic<br>2026-10-07 发布；固定型号名，无日期后缀、无别名。<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |
| claude-opus-4-7 | 非推荐 | 思考开关与档位；档位 low / medium / high / xhigh / max；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A（历史未核验）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>历史清单保留名称；不改写用户请求。 |
| claude-opus-4-6 | 非推荐 | 思考开关与档位；档位 low / medium / high / max；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A（历史未核验）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>历史清单保留名称；不改写用户请求。 |
| claude-sonnet-5 | 主模型 | 思考开关与档位；档位 low / medium / high / xhigh / max；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：JSON Schema；等级 A（历史未核验）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://platform.claude.com/docs/en/build-with-claude/effort>)；核验 2026-11-01；协议 anthropic<br>输出 anthropic：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / anthropic：官方说明非默认 temperature/top_p/top_k 返回 400；未加采样白名单即不注入采样参数。 |

## MiMo（小米）

预设协议：openai；预填地址：https://api.xiaomimimo.com/v1。

运行默认：openai / https://api.xiaomimimo.com/v1 / mimo-v2.6-pro。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| mimo-v2.6-pro | 主模型 / 视觉 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/mimo.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| mimo-v2.6-flash | 主模型 / 视觉 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/mimo.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| mimo-v2.6-pro-ultraspeed | 主模型 | 思考开关；可关闭（历史未核验） | 未知（无采样白名单） | openai：JSON 对象；等级 B（历史未核验）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/mimo.ts<br>输出 openai：历史未核验：迁自 src/main/orchestrator/structured-output/profiles.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |

### 人工标注的规则范围

以下为规则说明，实际型号仍按首条匹配生效；系列标签不承诺未来型号兼容。

| 能力 | 系列标签 | 实际匹配 | 声明 | 证据 |
| --- | --- | --- | --- | --- |
| 推理 | mimo-v2.x 系列（含 V2.5） | /^mimo-v2\./i | 思考开关；可关闭（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/mimo.ts |

## Grok（xAI）

预设协议：openai；预填地址：https://api.x.ai/v1。

运行默认：openai / https://api.x.ai/v1 / grok-4.7。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| grok-4.7 | 主模型 | 思考档位；档位 low / medium / high / xhigh；不可关闭；默认 high（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/grok.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| grok-4.6 | 主模型 | 思考档位；档位 low / medium / high / xhigh；不可关闭；默认 high（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/grok.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| grok-4.5 | 主模型 | 思考档位；档位 low / medium / high；不可关闭；默认 high（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/grok.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| grok-build-0.1 | 主模型 | 未知（无专用规则） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 未知 reasoning / openai：现有推理规则未确认该型号。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| grok-4.20-multi-agent | 非推荐 | 强制思考；不可关闭（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/grok.ts<br>历史清单保留名称；不改写用户请求。 |

### 人工标注的规则范围

以下为规则说明，实际型号仍按首条匹配生效；系列标签不承诺未来型号兼容。

| 能力 | 系列标签 | 实际匹配 | 声明 | 证据 |
| --- | --- | --- | --- | --- |
| 推理 | grok-4 系列 | /^grok-4/i | 思考档位；档位 low / medium / high；不可关闭；默认 high（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/grok.ts |

## Gemini（Google）

预设协议：openai；预填地址：https://generativelanguage.googleapis.com/v1beta/openai。

运行默认：openai / https://generativelanguage.googleapis.com/v1beta/openai / gemini-3.8-flash。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| gemini-4-hydrogen | 主模型 | 思考档位；档位 low / medium / high / xhigh；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://ai.google.dev/gemini-api/docs/openai>)；核验 2026-11-13；协议 openai<br>输出 openai：官方资料 [链接](<https://ai.google.dev/gemini-api/docs/models/gemini-4-hydrogen>)；核验 2026-11-13；协议 openai<br>2026-11-12 正式发布（GA），免费层与付费层均可用；固定型号名，无日期后缀。<br>未知 sampling / openai：官方说明 temperature/top_p/top_k 应移除，传入会被忽略；未加采样白名单即不注入采样参数。 |
| gemini-helium | 主模型 | 思考档位；档位 minimal / low / medium / high / xhigh；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://aistudio.google.com/docs/openai#thinking>)；核验 2026-12-22；协议 openai<br>输出 openai：官方资料 [链接](<https://aistudio.google.com/docs/models/gemini-helium>)；核验 2026-12-22；协议 openai<br>支持五档思考，默认 high；关闭偏好回退到 minimal。<br>未知 sampling / openai：官方说明 temperature/top_p/top_k 应移除，传入会被忽略；未加采样白名单即不注入采样参数。 |
| gemini-4-neon | 主模型 | 思考档位；档位 low / medium / high / xhigh；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://ai.google.dev/gemini-api/docs/openai>)；核验 2026-11-19；协议 openai<br>输出 openai：官方资料 [链接](<https://ai.google.dev/gemini-api/docs/models/gemini-4-neon>)；核验 2026-11-19；协议 openai<br>2026-11-18 正式发布（GA），仅付费层可用；固定型号名，无日期后缀。<br>未知 sampling / openai：官方说明 temperature/top_p/top_k 应移除，传入会被忽略；未加采样白名单即不注入采样参数。 |
| gemini-4-carbon | 主模型 | 思考档位；档位 low / medium / high；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://ai.google.dev/gemini-api/docs/openai>)；核验 2026-11-11；协议 openai<br>输出 openai：官方资料 [链接](<https://ai.google.dev/gemini-api/docs/models/gemini-4-carbon>)；核验 2026-11-11；协议 openai<br>2026-11-10 正式发布（GA）；固定型号名，无日期后缀。<br>未知 sampling / openai：官方说明 temperature/top_p/top_k 应移除，传入会被忽略；未加采样白名单即不注入采样参数。 |
| gemini-4-argon | 非推荐 | 思考档位；档位 low / medium / high；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://ai.google.dev/gemini-api/docs/openai>)；核验 2026-10-18；协议 openai<br>输出 openai：官方资料 [链接](<https://ai.google.dev/gemini-api/docs/models/gemini-4-argon>)；核验 2026-10-18；协议 openai<br>官方已弃用；2026-12-15 起官方 API 请求自动转发至 gemini-4-carbon 并按 Carbon 费率计费；建议选择 Carbon；保留名称，不改写用户请求。<br>未知 sampling / openai：官方文档未说明 temperature/top_p 取值约束；未加采样白名单即不注入采样参数。 |
| gemini-3.8-flash | 主模型 | 思考档位；档位 low / medium / high；不可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/gemini.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gemini-3.1-pro | 主模型 | 思考档位；档位 low / medium / high；不可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/gemini.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gemini-3.5-flash | 主模型 | 思考档位；档位 low / medium / high；不可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/gemini.ts<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gemini-3.5-flash-lite | 主模型 | 思考档位；档位 minimal / low / medium / high；不可关闭；默认 minimal | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://aistudio.google.com/docs/openai#thinking>)；核验 2026-11-29；协议 openai<br>官方推荐的 2.5 Flash 后继型号；默认最低思考档，不支持关闭。<br>未知 sampling / openai：官方说明 temperature/top_p/top_k 应移除，传入会被忽略；未加采样白名单即不注入采样参数。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gemini-2.5-flash-lite | 非推荐 | 思考开关与档位；档位 low / medium / high；可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/gemini.ts<br>不属于 2026-12-01 的官方转发范围，仍可关闭思考；官方仅向过去活跃使用 2.5 系列的用户开放。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gemini-2.5-flash | 非推荐 | 思考开关与档位；档位 low / medium / high；可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/gemini.ts<br>官方已弃用；2026-12-01 起转发至 gemini-3.5-flash-lite 并按新型号计费；官方 OpenAI 端点按 UTC 日期切换推理能力，旧关闭偏好仅在运行时回退最低档；保留名称和中转站原推理规则。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：预设协议没有专用结构化输出规则，保留提示词 JSON 回退。 |
| gemini-2.5-pro | 非推荐 | 思考档位；档位 low / medium / high；不可关闭；默认 medium（历史未核验） | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：历史未核验：迁自 src/shared/vendor-registry/entries/gemini.ts<br>官方已弃用；2026-12-01 起转发至 gemini-3.8-flash 并按新型号计费；保留名称，不改写用户请求。 |

### 人工标注的规则范围

以下为规则说明，实际型号仍按首条匹配生效；系列标签不承诺未来型号兼容。

| 能力 | 系列标签 | 实际匹配 | 声明 | 证据 |
| --- | --- | --- | --- | --- |
| 推理 | gemini-3 系列 | /^gemini-3/i | 思考档位；档位 low / medium / high；不可关闭；默认 medium（历史未核验） | 历史未核验：迁自 src/shared/vendor-registry/entries/gemini.ts |

## OpenCode Go

预设协议：openai；预填地址：https://opencode.ai/inference/go/openai/v1。

运行默认：openai / https://opencode.ai/inference/go/openai/v1 / deepseek-v4.1-flash。

工具支持：厂商级声明 支持，未逐型号核验。视觉推荐仅表示目录推荐用途，未逐型号核验。

| 型号 | 界面推荐 | 推理（预设协议） | 采样（预设协议） | 结构化输出（官方端点） | 证据与限制 |
| --- | --- | --- | --- | --- | --- |
| deepseek-v4.1-flash | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>需在 Go 工作区隐私设置中将 Regions 设为 Global 后使用。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| deepseek-v4-pro | 主模型 | 思考档位；档位 high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>需在 Go 工作区隐私设置中将 Regions 设为 Global 后使用。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| glm-5.3 | 主模型 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| grok-4.7 | 主模型 / 视觉 | 思考档位；档位 low / medium / high / xhigh；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>部分国家或地区无法使用该型号。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| glm-5.3-flash | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| gpt-5.6-luna | 主模型 / 视觉 | 思考档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| gpt-6-luna | 主模型 / 视觉 | 思考档位；档位 low / medium / high / xhigh / max；可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>部分国家或地区无法使用该型号。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| claude-haiku-5-5 | 主模型 / 视觉 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| kimi-k3 | 主模型 / 视觉 | 思考档位；档位 max；不可关闭；默认 max | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| mimo-v2.6-flash | 主模型 / 视觉 | 强制思考；不可关闭 | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| mimo-v2.6-pro | 主模型 / 视觉 | 强制思考；不可关闭 | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| minimax-m3 | 主模型 / 视觉 | 强制思考；不可关闭 | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| minimax-m3.1-flash | 主模型 / 视觉 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| qwen3.8-max | 主模型 / 视觉 | 思考档位；档位 low / medium / xhigh；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| qwen3.8-flash | 主模型 / 视觉 | 思考档位；档位 low / medium / xhigh；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| qwen3.7-plus | 主模型 / 视觉 | 强制思考；不可关闭 | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| kimi-k3.1-pro | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 max | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| iceman-contributor-free | 非推荐 | 强制思考；不可关闭 | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>OpenCode 文档限定免费聊天模型仅在 OpenCode 客户端内使用；其他 Harness 即使携带 Go 密钥也会收到 HTTP 403。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| gemini-4-argon | 主模型 / 视觉 | 思考档位；档位 low / medium / high；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| hy4 | 主模型 / 视觉 | 思考档位；档位 high；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| qwen4-max | 主模型 / 视觉 | 思考档位；档位 low / high / xhigh；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| longcat-2.5 | 主模型 / 视觉 | 强制思考；不可关闭 | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>需在 Go 工作区隐私设置中将 Regions 设为 Global 后使用。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| step-5 | 主模型 / 视觉 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| hy4-flash | 主模型 / 视觉 | 思考档位；档位 high；可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| beam-contributor | 非推荐 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>OpenCode 文档限定免费聊天模型仅在 OpenCode 客户端内使用；其他 Harness 即使携带 Go 密钥也会收到 HTTP 403。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| glm-5.4 | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| minimax-m4 | 主模型 / 视觉 | 思考档位；档位 low / medium / high / xhigh / max；不可关闭；默认 max | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| muse-ember-1.1 | 主模型 / 视觉 | 思考档位；档位 minimal / low / medium / high / xhigh / max；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>部分国家或地区无法使用该型号。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| deepseek-v4.1-flash-fast | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| glm-5.3-fast | 主模型 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| kimi-k3.1-pro-fast | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 max | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| kimi-k3.2-flash | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| subq-savant-1.4 | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>部分国家或地区无法使用该型号。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| subq-savant-1.5 | 主模型 / 视觉 | 思考档位；档位 low / high / max；不可关闭；默认 high | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-30；协议 openai<br>部分国家或地区无法使用该型号。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| hy3 | 非推荐 | 思考档位；档位 low / high；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-03；协议 openai<br>历史清单保留名称；不改写用户请求。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| hy4-preview | 非推荐 | 思考档位；档位 high；可关闭；默认 high | 未知（无采样白名单） | openai：未知（提示词 JSON 回退）<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-03；协议 openai<br>历史清单保留名称；不改写用户请求。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。<br>未知 structuredOutput / openai：官方模型目录未声明该型号支持结构化输出；保留提示词 JSON 回退。 |
| muse-spark-1.2-contributor | 非推荐 | 思考档位；档位 minimal / low / medium / high / xhigh；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-03；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-03；协议 openai<br>历史清单保留名称；不改写用户请求。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |
| muse-spark-1.3-contributor | 非推荐 | 思考档位；档位 minimal / low / medium / high / xhigh；不可关闭；默认 medium | 未知（无采样白名单） | openai：JSON Schema；等级 A<br>anthropic：未知（提示词 JSON 回退）<br>responses：未知（提示词 JSON 回退） | 推理：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-03；协议 openai<br>输出 openai：官方资料 [链接](<https://opencode.ai/inference/go/v1/models>)；核验 2026-12-03；协议 openai<br>历史清单保留名称；不改写用户请求。<br>未知 sampling / openai：现有采样白名单未覆盖该型号。 |

## 自定义端点

`custom-cloud`（云端自定义端点）与 `custom-local`（本地模型端点）不维护内置型号推荐；用户填写实际服务提供的名称和协议。
