# 贡献者

感谢所有通过 GitHub 为Cyrene做出贡献的开发者！

## 代码贡献

列表按**首次可追溯贡献被项目采纳或合入的时间**排序，不按 PR 编号或提交编写时间排序，排名不区分贡献大小。已合并 PR、明确的整理合入记录及共同作者记录均可作为依据。

本次核对截至 2026-12-08，基于 master 提交 [`5c27708`](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/5c27708c3d27e66b0494a718827298995db24413)。仅关闭但未合并的 PR 不自动计入；共同开发及参考修法的贡献保留相应说明。

---

### lll69 ([lll69](https://github.com/lll69))
- 设置面板改进：`max_token` 开关、`thinkingOverride`、`uiThemeRadius`、GPU 渲染开关等。
- 超时配置体系：为 chat-loop、搜索等功能添加可配置超时，优化首轮响应。
- AnySearch 适配、设置缓存机制与 UI 优化，移除不必要的 API Key 校验。
- 以上经 fork 仓库的 `patch-0.9.0` 分支整理合入，未走 PR；可回溯至作者提交 [`4d07213`](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/4d0721360237860a3a93571d55440e111137905a) 与维护者的整理记录 [`aaaad7e`](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/aaaad7ec5eb273c0ee86f2d64baabf63730debe5)。

### Unknownuserfrommars ([Unknownuserfrommars](https://github.com/Unknownuserfrommars))
- 修复截图辅助进程先退出时主进程崩溃的问题（[#28](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/28)，cherry-pick 进 master）。
- Windows SMTC 控制 QQ 音乐、本地音乐文件夹导入与播放器入口（[#46](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/46)）；修复播放器未就绪时的拖动、多歌单滚动及拖拽区域问题（[#197](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/197)）。
- 修复切换设置时隐藏的桌宠自动出现，以及插件市场刷新未重新拉取列表的问题（[#86](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/86)、[#196](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/196)）。
- 数据目录迁移改为只执行一次，避免旧目录覆盖当前数据（[#195](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/195)）。
- 适配 Claude Haiku 5.5 与 Gemini 4 Argon 模型注册信息（[#183](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/183)、[#221](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/221)）。
- 浏览器地址栏输入省略协议时自动补全（[#213](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/213)）。
- 持续适配新模型的注册信息与推理档位规则：MiniMax M3.1 Flash 正式版与 M4、Kimi K3.1 Pro、GPT-6.1 Terra、GPT-6.2 Astra 与 Sol、Claude 当前型号与 Fable 5.2、Gemini 4 Carbon / Hydrogen / Neon、Qwen4-Max（[#244](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/244)、[#251](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/251)、[#268](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/268)、[#292](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/292)、[#324](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/324)、[#337](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/337)、[#346](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/346)、[#351](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/351)、[#372](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/372)、[#373](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/373)、[#426](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/426)）。
- 内置浏览器网页显示模式新增「自动」，面板较窄时以移动版访问（[#243](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/243)）。
- 通用设置显示数据目录并支持打开文件夹；更新说明按 HTML 渲染（[#210](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/210)、[#291](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/291)）。
- 主进程 Node 请求跟随代理设置（[#270](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/270)）。
- 支持指定工具把图片作为结果交给主模型（[#370](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/370)）。

### Wang Xiaomei ([Asuna404-not-found](https://github.com/Asuna404-not-found))
- 修复构建编译过程中的 Bug（[#33](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/33)，维护者参考其修法自行合并）。

### Tobi1chi ([Tobi1chi](https://github.com/Tobi1chi))
- NapCat OneBot 频道适配器支持（[#40](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/40)）。

### boring9720 ([boring9720](https://github.com/boring9720))
- 主进程日志落盘至 `userData/logs/cyrene.log`，支持滚动 3 份 × 5 MB，方便打包版用户附日志反馈问题（[#47](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/47)）。
- 补充真实 logger → sink 链路的日志轮转、滚动上限回归测试，并整理测试标准输出（[#49](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/49)）。

### 梨衣、 ([liyi3068238601-oss](https://github.com/liyi3068238601-oss))
- 运行时插件系统 v1：清单校验、生命周期状态机、资源所有权隔离与串行队列。
- 插件 ZIP 安全导入与原子安装：staging 隔离解压、路径穿越 / ZIP 炸弹防护、失败自动回滚。
- 用户插件安全卸载、插件设置页与启停管理。
- 以上由 [#42](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/42)、[#48](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/48) 推进，最终随 [#48](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/48) 合入；[合并记录](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/c21236bad172ca3337fb264aab809d0df026ade6)明确包含 #42 的全部内容。

### LZhWi ([LZhWi](https://github.com/LZhWi))
- 插件上下文取消信号与托管清理机制：`onDispose` 逆序清理、AbortSignal 与超时防护；命名空间事件总线的防伪造、监听器超时及自动退订（[#52](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/52)、[#53](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/53)）。
- 插件动态提示词 Provider 的模式过滤与配额限制，以及仅含元数据的 `host:turn:completed` 宿主事件，统一桌面与外部渠道的完成事件契约（[#55](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/55)、[#56](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/56)）。
- 待蒸馏缓存的来源校验与 SQLite 持久化；后台 Shell 任务元数据持久化及重启后的查询恢复（[#192](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/192)、[#193](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/193)）。
- 修复图片、图表和工作区弹窗被原生网页遮挡，以及 SVG 预览关闭后的焦点恢复（[#201](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/201)、[#204](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/204)、[#211](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/211)）。
- 改善问答输入框的回车翻页 / 提交，拒绝过期的末轮回退并刷新权威会话状态（[#202](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/202)、[#219](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/219)）。
- 修复原子替换重试、朋友圈队列失败恢复、迁移失败时的启动保护，以及 Git 监视和 Windows refs 元数据事件过滤；补充相关测试与 CI 维护（[#200](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/200)、[#203](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/203)、[#206](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/206)、[#207](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/207)）。
- 修复网易云歌单分页加载、失败重试与大列表渲染，以及实际播放曲目、元数据和下载缓存标识的一致性（[#225](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/225)、[#227](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/227)）。
- QQ 可选模块：宿主契约、专属进程运行时、媒体桥接、安装安全、旧数据接管与切换，并接通受控安装、恢复与配置生命周期（[#338](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/338)、[#339](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/339)、[#341](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/341)、[#342](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/342)、[#343](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/343)、[#344](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/344)、[#349](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/349)）；QQ 宿主媒体清理、重启等待与升级验收（[#390](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/390)、[#415](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/415)）。
- 收紧桌面工具与聊天内容边界，以及 Git 写入与受限 Shell 的执行边界（[#315](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/315)、[#332](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/332)）。
- 启动时优先显示聊天历史、按本轮依赖放行请求；修复启动中退出后的推进与资源清理、桌面运行时进程判定与截图路径（[#350](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/350)、[#289](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/289)、[#347](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/347)）。
- 补齐后台 Shell 任务结束的唤醒链路；隔离学习会话的运行与进度写回（[#214](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/214)、[#240](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/240)）。
- 补全上下文请求投影的历史消息预算计量；主动消息复用 Chat 模型档案并从同一份会话列表读取历史（[#265](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/265)、[#267](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/267)、[#420](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/420)）。
- 修复文档工具的 ExcelJS 导入与 PDF 字体回退；本地模型补齐分词器配置校验，原生分词器改为延迟加载（[#283](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/283)、[#284](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/284)、[#282](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/282)、[#262](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/262)）。
- MCP 启动恢复跳过内置同步已连接的服务；渠道绑定等待桌面对话校验后保存；更新 Gemini 旧型号转发兼容（[#281](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/281)、[#419](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/419)、[#413](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/413)）。
- 用户表情包删除入口、多语言条款与权限风险确认、反斜杠括号数学分隔符兼容、本地 JetBrains Mono 字体（[#296](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/296)、[#310](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/310)、[#326](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/326)、[#253](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/253)）。
- 安装器关键文件校验、回归测试精简与 CI 覆盖，以及 1.3.5～1.3.7 发版准备（[#287](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/287)、[#391](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/391)、[#290](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/290)、[#293](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/293)、[#317](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/317)、[#334](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/334)、[#336](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/336)）。

### lucifergzsz414 ([lucifergzsz414](https://github.com/lucifergzsz414))
- 外部聊天渠道可绑定桌面对话并共享文字上下文，支持消息双向镜像写入与绑定关系持久化（[#62](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/62)）。
- 绑定渠道消息以桌面聊天气泡展示，保留发送者和隐藏模型上下文，保护渠道镜像的末轮编辑 / 重新生成边界（[#68](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/68)）。
- 统一会话顶部的渠道来源提示，优化私聊 / 群聊发送者展示，并同步内置表情（[#69](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/69)）。

### Modusensus ([modusensus](https://github.com/modusensus))
- 修复厂商与模型家族错配时思考控制失效：托管端点按模型名跨家族找回推理规则，解决下拉禁用与请求缺字段的问题（[#67](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/67)）。
- 修复推理面板 Segmented 滑块在 antd v6 下白块盖字的问题（[#67](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/67)）。
- 动态发帖接入插件提示词 Provider，新增 `moments-post` 场景与显式 `sources` opt-in，同时保持旧插件调用范围不变（[#75](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/75)）。

### yuxingyuzhong ([yuxingyuzhong](https://github.com/yuxingyuzhong))
- 自动语音早播文本切分设置：支持按句、按段或关闭切分后整段朗读，完善设置持久化、模式 UI、短回复朗读及相关回归测试（[#65](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/65)；作者提交 [`4e11ef0`](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/4e11ef08484f8e704c83d67c472b3350e0f334fe)、[`95ebb0a`](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/95ebb0ad917ec45584269b9a6f7717c88b0d48f8)）。

### proobker ([proobker](https://github.com/proobker))
- 注册英文语言并补齐聊天窗口英文翻译，覆盖通用操作、输入框及聊天 / 面板命名空间，保留插值变量并统一提示文案（[#83](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/83)、[#89](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/89)）。

### ahwhshen ([ahwhshen](https://github.com/ahwhshen))
- 作为共同作者参与应用内更新入口调整与差分更新支持：将更新入口迁至设置页和头像菜单，完善检查 / 下载 / 安装状态及 blockmap 产物校验（[`e2d8696`](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/e2d86969d32fa24378311df1f85e2650906a4c39)、[`205d923`](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/205d923100d836000db611b560031a48a6ffa4eb) 的 `Co-authored-by` 记录）。
- 修复插件设置面板被 CSP 拦截而空白的问题，为 `frame-src` 补充 `cyrene-plugin:` 协议（[#131](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/131)）。
- 收紧权限边界：阻止未声明风险的 MCP 工具与未沙箱化的 `git_push` 按只读放行，校验下载、文档与源码工具的真实路径，并保留 MCP 响应失败后的不确定副作用（[#302](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/302)、[#306](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/306)、[#308](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/308)、[#304](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/304)）。
- 升级与安装：升级迁移以构建基准保留用户修改，打包内置文件系统 MCP 的完整依赖，静默升级保留开机启动设置，冲突备份失败时保留两份用户数据（[#321](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/321)、[#322](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/322)、[#323](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/323)、[#393](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/393)）。
- 记忆队列的异步有效性检查与错误传播修复（[#298](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/298)、[#300](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/300)）；子任务准备失败后的状态清理（[#368](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/368)）。
- 设置页分层搜索与定位提示（[#271](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/271)）；聊天记录按持久化消息投影分页读取（[#412](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/412)）。
- 修复分数缩放下拖动 Live2D 时窗口变大、微信扫码登录过期后未取消（[#377](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/377)、[#408](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/408)）。
- 移除未使用的 LanceDB 依赖，稳定文档工具与学习进度相关测试（[#280](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/280)、[#241](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/241)、[#378](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/378)）。

### 1971687396 ([1971687396](https://github.com/1971687396))
- 参与跨协议对话历史互通的问题反馈与联合排查，并作为共同作者参与统一模型执行与兼容修复（[Issue #167](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/167)、提交 [`bcedee2`](https://github.com/Playa-Cyrene/Cyrene-Agent/commit/bcedee274f73ce2d0f63b5f56d952087b73e2b9d) 的 `Co-authored-by` 记录）。

### ActorF ([ActorF](https://github.com/ActorF))
- 问答卡增加“暂不回答”入口、中英日文案和推荐选项提示，补充交互及提交链路测试（[#208](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/208)）。
- 修复已打开 Markdown 预览时的行号跳转与重复定位（[#217](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/217)）。
- MCP 配置在 JSON 与表单间切换时保留参数边界；定时任务重启后保留用户选择的模式（[#224](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/224)、[#246](https://github.com/Playa-Cyrene/Cyrene-Agent/pull/246)）。

## Issue 贡献

列表按各作者**首次提交 Issue 的时间**排序，仅记录用户名与对应 Issue 链接，不展开具体问题内容。GitHub 上现存 151 条 Issue（含已关闭与仍开启），其中维护者本人提交的 6 条不计入；部分作者同时有代码贡献，已在上文「代码贡献」中列出。本次核对截至 2026-12-08，共 42 位外部反馈者（含账号已注销、Issue 已不可访问的 1 位）。

- [@genghaosan](https://github.com/genghaosan)：[#1](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/1) [#2](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/2) [#4](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/4)
- [@yaxuan97](https://github.com/yaxuan97)：[#3](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/3) [#41](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/41) [#70](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/70)
- 高远（@GaoYuan522）：#6 #11 #18 #20 #21（账号已注销，原 Issue 已不可访问）
- GimmeX（[@GimmeCyy](https://github.com/GimmeCyy)）：[#8](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/8)
- 没雷石东呢（[@MainRedstoner](https://github.com/MainRedstoner)）：[#9](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/9) [#12](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/12)
- [@Coriodu](https://github.com/Coriodu)：[#15](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/15) [#16](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/16)
- Gali_bailan（[@Galibailan](https://github.com/Galibailan)）：[#22](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/22)
- [@System1145141](https://github.com/System1145141)：[#19](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/19)
- Firefly♡Trailblazer（[@RickyYang0325](https://github.com/RickyYang0325)）：[#17](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/17)
- [@bephbin35](https://github.com/bephbin35)：[#23](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/23)
- Tianzzi（[@Unknownuserfrommars](https://github.com/Unknownuserfrommars)）：[#25](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/25) [#27](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/27) [#85](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/85) [#92](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/92) [#94](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/94) [#186](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/186) [#209](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/209) [#212](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/212) [#328](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/328) [#374](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/374)
- 雨行雨中（[@yuxingyuzhong](https://github.com/yuxingyuzhong)）：[#29](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/29) [#30](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/30) [#78](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/78)
- [@ZMKFZJ](https://github.com/ZMKFZJ)：[#34](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/34)
- [@harunaahmadwada-sudo](https://github.com/harunaahmadwada-sudo)：[#35](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/35)
- [@Tobi1chi](https://github.com/Tobi1chi)：[#39](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/39)
- Zehao Liang（[@LZhWi](https://github.com/LZhWi)）：[#58](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/58) [#191](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/191) [#199](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/199) [#215](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/215) [#218](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/218) [#222](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/222) [#226](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/226) [#242](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/242) [#247](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/247) [#252](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/252) [#263](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/263) [#264](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/264) [#266](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/266) [#272](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/272) [#273](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/273) [#274](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/274) [#275](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/275) [#286](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/286) [#288](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/288) [#294](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/294) [#309](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/309) [#311](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/311) [#314](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/314) [#325](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/325) [#327](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/327) [#333](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/333) [#348](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/348) [#416](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/416) [#417](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/417) [#418](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/418)
- 梨衣、（[@liyi3068238601-oss](https://github.com/liyi3068238601-oss)）：[#60](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/60) [#96](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/96) [#97](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/97)
- [@lucifergzsz414](https://github.com/lucifergzsz414)：[#61](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/61)
- [@Lambunge520](https://github.com/Lambunge520)：[#63](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/63) [#66](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/66) [#71](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/71) [#77](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/77) [#80](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/80) [#81](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/81) [#90](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/90)
- [@modusensus](https://github.com/modusensus)：[#72](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/72)
- wuuuuu（[@lang338](https://github.com/lang338)）：[#82](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/82) [#88](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/88) [#101](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/101) [#184](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/184)
- Fid落花（[@Fid-falling](https://github.com/Fid-falling)）：[#87](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/87)
- [@ahwhshen](https://github.com/ahwhshen)：[#98](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/98) [#118](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/118) [#153](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/153) [#169](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/169) [#177](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/177) [#181](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/181) [#248](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/248) [#249](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/249) [#250](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/250) [#297](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/297) [#299](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/299) [#301](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/301) [#303](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/303) [#305](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/305) [#307](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/307) [#318](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/318) [#319](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/319) [#320](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/320) [#330](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/330) [#331](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/331) [#352](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/352) [#353](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/353) [#354](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/354) [#355](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/355) [#356](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/356) [#357](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/357) [#358](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/358) [#359](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/359) [#360](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/360) [#361](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/361) [#362](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/362)
- [@Downfallofthedownfall](https://github.com/Downfallofthedownfall)：[#134](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/134)
- Liu Zhixing（[@samas3](https://github.com/samas3)）：[#135](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/135)
- 雩风（[@shenDyufeng](https://github.com/shenDyufeng)）：[#136](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/136)
- 被win11吃掉的磁贴（[@citie114514](https://github.com/citie114514)）：[#146](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/146) [#147](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/147) [#148](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/148) [#149](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/149) [#150](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/150) [#151](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/151)
- [@Cyrene-xl](https://github.com/Cyrene-xl)：[#137](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/137)
- [@1971687396](https://github.com/1971687396)：[#157](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/157) [#158](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/158) [#159](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/159) [#160](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/160) [#161](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/161) [#162](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/162) [#163](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/163) [#167](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/167)
- Starripple（[@starripple-lian](https://github.com/starripple-lian)）：[#154](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/154) [#164](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/164) [#165](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/165)
- [@ttttxzzzz](https://github.com/ttttxzzzz)：[#166](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/166)
- Jeffery Cai（[@superme535](https://github.com/superme535)）：[#172](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/172)
- tiansy（[@scclovez](https://github.com/scclovez)）：[#171](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/171)
- [@cjw-1007](https://github.com/cjw-1007)：[#175](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/175)
- Tianming Bi（[@TianmingBi](https://github.com/TianmingBi)）：[#173](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/173)
- done（[@berhbro](https://github.com/berhbro)）：[#180](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/180)
- 忆过往昔不得（[@Elysia0927](https://github.com/Elysia0927)）：[#182](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/182)
- [@a8068578-boop](https://github.com/a8068578-boop)：[#185](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/185)
- [@xiaolin-create](https://github.com/xiaolin-create)：[#187](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/187)
- [@GameLef](https://github.com/GameLef)：[#190](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/190)
- Ying Fang（[@ActorF](https://github.com/ActorF)）：[#194](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/194) [#216](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/216) [#223](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/223) [#245](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/245)
- [@Wandering233](https://github.com/Wandering233)：[#424](https://github.com/Playa-Cyrene/Cyrene-Agent/issues/424)

## 插件仓库贡献

列表按各作者**首次合入 PR 的时间**排序，仅记录用户名与对应 PR 链接，不展开具体内容。仅统计已合入的 PR，关闭未合入与仍开启的 PR 不计入；维护者本人提交的记录不计入。本次核对截至 2026-12-08，范围为 [Cyrene-Plugins](https://github.com/Playa-Cyrene/Cyrene-Plugins)，共 26 个已合入 PR，其中外部贡献 25 个，来自 10 位作者。

- [@1971687396](https://github.com/1971687396)：[#4](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/4) [#5](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/5) [#7](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/7) [#14](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/14) [#15](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/15)
- [@Downfallofthedownfall](https://github.com/Downfallofthedownfall)：[#3](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/3) [#10](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/10) [#31](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/31)
- [@modusensus](https://github.com/modusensus)：[#6](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/6)
- chuxuan（[@boring9720](https://github.com/boring9720)）：[#2](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/2) [#8](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/8)
- Tianzzi（[@Unknownuserfrommars](https://github.com/Unknownuserfrommars)）：[#9](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/9) [#11](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/11) [#22](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/22)
- [@ahwhshen](https://github.com/ahwhshen)：[#12](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/12) [#13](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/13) [#23](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/23) [#24](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/24) [#32](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/32) [#33](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/33)
- 被win11吃掉的磁贴（[@citie114514](https://github.com/citie114514)）：[#19](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/19) [#20](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/20)
- Zehao Liang（[@LZhWi](https://github.com/LZhWi)）：[#25](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/25)
- [@yuzu-tanuki](https://github.com/yuzu-tanuki)：[#28](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/28)
- 柒柒（[@bestlike093](https://github.com/bestlike093)）：[#29](https://github.com/Playa-Cyrene/Cyrene-Plugins/pull/29)

---

## 特别鸣谢

- [是依七哒](https://space.bilibili.com/457683484)— 制作并分享 Live2D 模型相关资源，为桌宠展示提供了重要参考与支持。

---

*本列表按可追溯记录整理，贡献摘要不代表相关功能全部由单人独立完成。社区贡献持续增长，如有遗漏或归属需要补充，欢迎提供对应 PR、提交或采纳记录。*
