# Windows 桌面助手 R5 · 0.5.7 候选

目标是用户继续使用前台软件时，网页 Agent 能读对另一扇窗口，改一个数并确认结果。本版把改动集中在发现工具、只读范围、同名选择、后台改值、版本核对。当前适用已绑定的 Windows testing 作业。生产尚未部署。

[153 实测和限制](../../progress/153/r5/README.md) · [变更文件摘要](files.json) · [产品标准](../../WORKFLOW.md)

## 还原代码

在新目录操作，保留原仓与运行中的 R4。以下命令从交接仓根目录开始，示例输出位置须为空。已还原至 R4 时只应用最后两行增量。Git 需要支持二进制补丁。

```sh
W="$PWD"
S="$W/../artifacts/new-server-r5"
D="$W/../artifacts/new-device-r5"
python3 tools/materialize.py server "$S"
python3 tools/materialize.py device "$D"
git -C "$S" apply "$W/tools/r17/return/server-a20f055-resume-r2.patch"
git -C "$S" apply "$W/tools/r17/deadline/server-after-r2.patch"
git -C "$S" apply "$W/tools/r17/interaction/server-after-r3.patch"
git -C "$S" apply --binary "$W/tools/r5/server-after-r4.patch"
git -C "$D" apply "$W/tools/r5/device-after-fdaa936.patch"
```

[Server 增量](server-after-r4.patch)包含 38 个文件，已嵌入主助手 ZIP。[设备端增量](device-after-fdaa936.patch)包含 15 个文件。基线为 Server a20f055 加 R2、R3、R4 和设备 fdaa936。原始来源见 [SOURCES.md](../../SOURCES.md)。还原后署名、第三方许可及维护规则继续按各自原仓执行。未改 Server 总版本或 HCU 主备策略。

## 改动位置

| 路径 | 变化 |
|---|---|
| Server 的 `src/host/tool-registry/` | 识别实际失败的检索词。专用窗口任务只登记设备查询、桌面状态和观察。控制模式另限单步数字设值。使用轮次内的候选 ID，拒绝残缺列表、过期引用和标题变化 |
| Server 的 `src/host/desktop/window-scope.ts`、`operator-job.ts`、`server.ts` | 根据外部已确认决定核对作业、账号、代次、Windows 目标修订、期限及完整标题。撤回后旧任务无法自行恢复。显示、离页查看、原生观察、操作和前台权限分别核对 |
| Server 的 `src/host/codex/observation.ts`、`codex-adapter.ts` | 只在具备独立原生观察预授权的隔离只读实例中生成线程级工具配置。保留显式原生限制和原确认表单。普通会话和写操作没有新增放行 |
| Server 的 `packages/desktop-runner/` 和 `public/desktop.js` | 主 SSH 连接核对运行版和清单摘要。设备确认支持后台限制后才允许相应升级。网页显示当前已核验的版本、仅后台状态和失败原因 |
| 设备端的 `on-demand.mjs`、`desktop.mjs`、`native-driver.mjs`、`windows.ps1` | 查窗和控制升级保持同一组同名 ID。只对可验证的 Windows 数字输入框或滑块放宽普通鼠标活动检查，核对控件、前台和键盘焦点、布局、原值及回读。显式禁止前台时不派发通用按钮、菜单、键鼠或启动操作 |
| Server 的 `src/desktop-register.ts` 及 `src/host/desktop/launch.ts` | 独立登记前可以预备并核验主包。识别无人登录并阻止使用历史断开事件作为当前登录证据 |

## 启用与回退

- 配套 Host 与登记端均须使用 R5。登记端的 `--prepare-assistant` 只适用于已有安装授权的窗口作业。主通道按固定包摘要选择目录，旧包可并存。握手发现运行进程版本或清单不符时停止派发。尚未实现旧进程自动替换和中断恢复。
- 专用 Host 设置 `PI_COFFEE_DESKTOP_WINDOW_SCOPE=required`，并沿用 R4 隔离配置。授权方在模型不可写的作业目录提供 `window-scope.json`。字段、模式与时序见还原后 Server 的 `deploy/desktop/README.md`。缺少有效记录会阻止该路径。交付物没有任何真授权或代签程序。
- 目前数值路径接受规范的十进制整数字符串，最多九位，允许负号。一次提交一个由最新控制视图返回的引用。不能据此推断 Cubase 的自绘旋钮、小数 dB 值或任意游戏已经受支持。
- 回退先按原号核对未决输入、确认授权停止并归还显示。再让新任务使用保留的 R4 Host、登记端和 0.5.6 主包，禁用 R5 专用设置。不得将已发出但结果未知的动作重发到旧版。源码可在干净的 R5 副本用 `git apply -R --binary` 对应增量还原。已在 153 检查两份反向补丁。

## 参考实现

[Oh My Pi 的桌面接口](https://raw.githubusercontent.com/can1357/oh-my-pi/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/native/index.d.ts)把查找节点、读取引用和设值分开。R5 继续使用现有锁定的 Oh My Pi 19.7.1，并在原生 Windows 层独立获取可写引用、验证和读回。没有按控件名称猜测跨引擎对应关系。

[OpenCode 的权限规则](https://opencode.ai/docs/permissions/)按动作和资源决定放行、询问或拒绝。R5 将资源限定为任务和完整窗口标题，将查看与改值拆开。[Codex 的 MCP 单工具配置](https://developers.openai.com/codex/config-reference/)按服务器和工具名生效，故先在 Host 限制实际能力集合，再向隔离线程传递原生策略。实际 CLI 是否免二次确认仍需真实任务核实。
