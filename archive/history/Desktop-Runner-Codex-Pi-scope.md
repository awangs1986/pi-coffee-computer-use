# Desktop Runner 功能与验收清单 · Codex 和 Pi

本期只支持 Codex 和 Pi。只验收 Windows 桌面助手、SSHME、Work 测试机与独立窗口。其他客户端移至未来版本，保留已有适配代码，不新增开发或专项验收。沿用不引入小模型的决定。

核对范围为 [Server 1.35 候选 477183a](https://github.com/awangs1986/pi-coffee-server/tree/477183a107853c21e862e8c35006bfaacc79f4ad) 和 [Windows 助手 0.2.1 e671eba](https://github.com/awangs1986/pi-coffee/tree/e671ebaf6bdd9ada428c404c31a8937ac36fcc49/packages/desktop-runner)。本次按源码和既有验收记录核对，未复测、未查生产环境。以下“已实现”只描述候选代码。

## 怎样使用

| 入口 | 使用方式 | 限制 |
|---|---|---|
| 独立桌面 | 在空闲对话输入 /desktop，选共享窗口和权限 | 不确认该窗口与 SSH 目标同机 |
| 自己的电脑 | /sshme 加请求，选 Windows 并勾选“同时共享窗口” | 验证 SSH，再核对窗口，工具就绪后才投递请求。取消可能留下空对话 |
| 项目测试机 | Work 对话 → 配置测试服务器 → 关联桌面 | 关联不发送新任务。Windows 与其 WSL 共用 SSH 目标 |
| 仅命令或文件 | SSH 执行、上传和下载 | 不需要桌面权限。Linux、macOS SSH 可用，桌面助手仅支持 Windows |

## 已实现的能力

| # | 功能 | 行为和限制 |
|---|---|---|
| 01 | 内网连接 | Windows 主动连接 Host，使用 WSS、证书指纹和设备证书。Windows 无需新增入站端口 |
| 02 | 设备管理 | 五分钟一次性配对码、在线状态、共享窗口、占用、解除配对。支持原有 v2 配对 |
| 03 | 目标核对 | 通过 Windows SSH 确认本次共享创建的随机空文件，防止同名设备误选。需要同一 Windows 用户，不能证明物理硬件身份 |
| 04 | 对话隔离 | 按账号、对话、目标用途和连接代次授权。编辑 SSH 配置后旧关联失效 |
| 05 | 权限分级 | 默认查看，允许操作需设备端和 Web 双方同意。一个共享设备同一时间仅一个授权 |
| 06 | SSHME 首条消息 | 按对话核对请求编号、内容摘要和目标版本，十分钟有效。抑制同轮默认测试机指引 |
| 07 | Codex 原生发现 | Coffee 管理的交互进程关闭内建 computer_use。新 Work 线程用 coffee_remote_status 查询状态和下一步。未修改上游 Rust 源码 |
| 08 | Codex 实际动作 | 授权后通过 coffee_desktop MCP 执行。核对原生线程工具清单，查看只有 inspect，操作追加 run |
| 09 | Pi 原生工具 | 按权限注册 coffee_desktop_inspect、coffee_desktop_run。Work 或已连接时拦下三个已知旧工具名，普通 Chat 保留零系统提示 |
| 10 | 工具就绪 | Codex 核对线程清单，Pi 核对已激活工具。SSHME 共享窗口请求等就绪后再发送 |
| 11 | 控件读取 | Windows UI Automation 优先，旧 WinForms 可通过 MSAA 补充信息，过滤受保护编辑字段 |
| 12 | 小范围观察 | 按名称查询、分页、短引用，每页至多 60 个控件。默认不发送图片 |
| 13 | 增量同步 | 可只返回变化和移除项，最多四份短期基线，60 秒有效。不能比较时明确要求重读 |
| 14 | 按需截图与 OCR | PrintWindow、WGC、可选外部 v4 只读 OCR。单图不超过 1280 × 896 和 256 KiB。不能保证图片中敏感内容自动遮盖 |
| 15 | 图像变化 | 变化矩形、采样序号和耗时，相同编码图可省略。省略图片时不提供新的点击依据 |
| 16 | 点击复核 | 检查前台、窗口身份、DPI、遮挡、图像时效和局部变化。拒绝黑帧、旧目标，允许无关局部动画 |
| 17 | 九种动作 | set 赋值、select 选择、expand 展开或收起、scroll 滚动、invoke 触发、click 坐标点击、wait 等待、check 断言、pulse 测试游戏限时输入 |
| 18 | 本机批量执行 | 每批最多 12 步，默认 8 秒、上限 15 秒。坐标点击限批次首步。可用 when 条件跳过不必要动作 |
| 19 | 结果验证 | 修改后回读。触发或点击后要用 wait/check 确认新状态再继续。分别报告已验证、仅送达、效果未知等 |
| 20 | 短期流程复用 | 最多八个命名流程，十分钟内有效。新观察后重新定位，排除旧坐标、任意文本写入和游戏动作，撤权清空 |
| 21 | 操作回执 | 设备端按授权和操作编号保存摘要和进度，最多 4096 条，24 小时后按需清理。同编号可识别重复，跨新编号不保证去重 |
| 22 | 中断与停止 | Web 停止、Ctrl+Alt+F9、本机关闭、切换对话、隐藏网页及失联撤权。就绪后每五秒续期，失联约十五秒到期，不自动重放 |
| 23 | 游戏测试 | 支持已适配测试构建的限时移动、转向、位置和方向回读、松开确认。需 GamePort 和本机授权，每步 30–750 毫秒 |
| 24 | 性能观测 | 区分设备观察、输入、应用响应、Host 往返及传输估算。没有单独测得模型推理和完整公网时延 |
| 25 | 离线安装 | Windows 离线安装包、校验和、配对和分享脚本。不需要新增推理模型或在 Windows 再登录模型账号 |

## 开源复用顺序

优先使用已安装的上游接口和已有组件，再评估可直接依赖的开源库，然后考虑改编小段实现。引入前核对许可证、版本、离线安装、资源开销、授权范围和异常回收。新增依赖须以实测收益为依据。

| 任务 | 优先复用 | Coffee 负责 |
|---|---|---|
| 新旧对话发现 | [Codex 动态工具](https://github.com/openai/codex/blob/main/codex-rs/core/src/tools/handlers/dynamic.rs)、已接入的 MCP 和 [Pi 扩展](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) | 对旧线程独立验证工具可用性。未启用或未授权时，给出准确下一步。停止后清除过时的就绪提示 |
| 断线结果恢复 | 现有设备 Journal，参考 [MCP Tasks 的状态及结果查询](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/tasks) | 由 Host 持久关联对话、批次、授权和结果。旧授权只能核查已提交结果，不能恢复输入。该协议仍为实验性，先不把它设为运行依赖 |
| 远程验收 | [Playwright](https://playwright.dev/docs/actionability) 和已有 Windows 测试程序 | 对每个引擎分别走 SSHME、测试机两条路径，核对真实应用状态、误选设备和断线。模拟提供方仅用于回归 |
| 弹窗和控件 | 先用现有 UIA/MSAA，评估 [FlaUI](https://github.com/FlaUI/FlaUI) 对 UIA2 和 UIA3 的适配 | 只跟随已确认的应用所属弹窗，保存后回原窗口，跨应用则停下 |
| 浏览器与批次 | [Playwright 定位器](https://playwright.dev/docs/locators) 和 [Microsoft Hybrid Computer Use](https://github.com/microsoft/Hybrid-Computer-Use) | 指定标签页、显式授权、本机等待、次数及时间上限。对比调用次数与总耗时 |
| 图像与游戏 | 沿用 [Freefall](https://github.com/walidboulanouar/freefall) 的变化判定和 [Cua](https://github.com/trycua/cua) 的采集适配 | 分开记录 DXGI 直取和 WGC 回退。游戏动作用产品测试构建回读 |
| 后台测试 | 复用现有授权续期和停止回执 | 明确区分停止和后台运行，未经单独授权仍隐藏即停。不得自动恢复已撤销的桌面操作 |

## 本期完成标准

| 优先级 | 未闭环项 | 怎样才算完成 |
|---|---|---|
| P0 | 新旧对话的工具发现与切换 | 新 Work、旧 Work、显式 SSHME Chat 分别用自然语言提出 GUI 目标。核对真实工具调用和应用结果。助手未启用时给出明确恢复步骤 |
| P0 | 两条真实远程路径 | 从浏览器分别走 SSHME 和测试机，真实编译或打开应用、修改设置、回读并核对结果。选择另一台同名机器时应零输入 |
| P0 | 失联后结果可核对 | 在动作提交后模拟丢回包。重连能查原批次进度，明确已完成、未知和剩余动作，不能重复保存 |
| P0 | 发布验证 | 同一最终提交跑完完整检查，再按发布规则合并、部署并探测实际版本及桌面监听 |
| P1 | 后台运行策略 | 区分离开标签页与要求停止。若要离开后继续，需另设明确的有时限授权和停止入口。当前隐藏即停 |
| P1 | 跨窗口和浏览器 | 保存对话框等关联窗口的授权与返回、指定浏览器标签页的 DOM 操作、有限循环及后台控件操作仍在路线中 |
| P1 | 游戏实机 | 区分 WGC 与 DXGI 真正采集成功。用产品游戏测试构建验证动作效果、失焦、释放、缩放和遮挡 |
| P2 | 扩展方向 | macOS / Linux 原生桌面、脱敏轨迹回看、更多输入设备。若产品需要这些平台，应单独提升优先级 |

## 未来支持

Claude、Cursor、Grok 和 Antigravity 等客户端独立排期。当前不将它们列入验收门槛。

## 已有证据

- 0.2.0 的 WinForms 六步样本共 30 轮，设备本地中位数 158.5 毫秒、p95 为 180 毫秒，零截图。自建 DX11 Flip / DX12 动画菜单在默认和指定 WGC 路径分别为 4/4。DXGI 直取超时后回退 WGC，未算直取成功。这些数据不代表当前版本完整链路。
- 1.35 的真实 Codex CLI 使用模拟提供方验证了状态回调和后续推理输入。真实 Pi 核对了 Work / Chat 工具清单。Chromium 使用模拟 SSH 验证单次投递，真实 Windows SSH 单独核对了标记。尚无真实模型自动选择工具并完成真实窗口操作的整条记录。
- 首轮 Server 全量检查有 6 个失败。最终提交覆盖这些失败项的复测通过 153 项、跳过 1 项，另通过 3 项隔离测试和 18 个浏览器探针。设备仓通过 24 个设备用例和 6 个安装用例。尚未在最终 Server 提交完成一次全量检查。

[远程路由规格](https://github.com/awangs1986/pi-coffee-server/blob/477183a/docs/spec/desktop-routing.md) · [游戏与图像验收](https://github.com/awangs1986/pi-coffee-server/blob/477183a/docs/reviews/desktop-realtime-20261216.md) · [1.35 验收记录](https://github.com/awangs1986/pi-coffee-server/issues/182#issuecomment-7771424041)
