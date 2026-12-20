# Windows 桌面会话与恢复

Desktop Runner 0.5.2 候选 · #238、#239、#240

仅适用于本次 SSH 主备包。旧手动分享和历史 WSS 制品保留原版本。Host 与 Windows 助手沿用已选 SSH 端口，用户界面仍使用原有观察和控制授权。设备不会通过命令行模拟输入或改变 Windows 登录策略。

| 场景 | 判定和动作 | 必须停止的情况 |
|---|---|---|
| 已有活动桌面 | 复用当前有效通道，读取本轮窗口。WTS 枚举与 SSH 身份、Explorer 所在会话一致。 | 多个登录、其他身份、账号查询失败或握手期间实例改变。 |
| 助手未启动 | 首次观察按需核对包摘要、启动助手、验证本机管道和急停面板。 | 仅查状态、搜索、传文件不启动 GUI。 |
| 助手退出 | 只读观察途中通道意外关闭时，对原目标和明确窗口最多重新观察一次，移除 since。其余情况在下一次合法观察准备。 | 写权、翻页、拒绝、停止、目标改变或结果未知。禁止重发 run。 |
| 显示器熄灭 | GUI 进程检查当前可见监视器数量、虚拟桌面宽高、输入桌面与窗口。仅熄屏不影响可读的桌面。 | 无有效显示区域报告 desktop_display_unavailable。桌面改变、睡眠或恢复时撤销旧授权。 |
| 远程会话断开 | 保留原身份，等待 750 毫秒复核一次。仅在原会话和原 Explorer 实例恢复时继续。 | 持续断开返回 desktop_session_disconnected。不会执行强制重连或切换用户。 |
| 重启后无人登录 | 只有 WTS 证实控制台空闲且没有其他或不明登录时，专用机才有申请资格。已登录但没有外壳为 desktop_shell_pending。 | 未预授权或缺提供方时不新建 Windows 登录。个人 SSHME 不申请。 |
| 用户锁定 | 设备收到锁屏通知即结束本轮授权，Host 保留锁定诊断。 | 禁止切换备用、自动解锁和恢复旧输入，等待用户新请求。 |

Windows 会话状态依据 [WTS 枚举](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/nf-wtsapi32-wtsenumeratesessionsw) 和 [会话信息](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ns-wtsapi32-wtsinfoex_level1_w)。显示拓扑使用 [GetSystemMetrics](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getsystemmetrics)。这些信息只用于准备与拒绝，窗口观察才提供可读证据。

## 受管控制台提供方

默认关闭。只有运营方已具备受管 Windows 登录服务时，才能配置 Host 的 PI_COFFEE_DESKTOP_CONSOLE。环境值是仅含 scope、task、generation、revision、identity、expiresAt 的 JSON。前五项为字符串，revision 为内部目标配置的完整 SHA-256，generation 为任务当前代次，identity 是专用账号的运营标识。expiresAt 为毫秒时间戳，最多两小时。配置不包含密码或令牌。无效或过期配置不会影响普通 SSH。主备共享同一份一次性许可，只有主路径能申请。

Host 通过本地 IPC 发送 HTTP POST 和 JSON。Windows 为命名管道 `\\.\pipe\pi-coffee-console-v1`，Unix 为 `/run/pi-coffee/console.sock`。不监听网络端口。运营方须独立限制管道访问、验证调用者身份和一次性许可，跨 Host 重启拒绝已经使用的许可。不能把环境字符串或请求数据当作开通登录的凭据。未提供受信任服务的环境请保持关闭。

| 请求 | 请求体 | 成功应答 |
|---|---|---|
| /prepare | 六项许可字段及随机 id | 回显 id，返回 instance 和 state=ready |
| /current | id、instance | 回显两项及 state=ready |
| /release | id、instance | 回显两项及 state=released |

应答限 HTTP 200 和 2048 字节。提供方必须独立核实受管账号、设备与实际控制台，在准备完成后返回该登录外壳的实例摘要。可用设备包中 Get-CoffeeSession 的 Instance，计算规则为 UTF-8 编码的 SID、WTS 会话号、最早 Explorer PID、其创建时间的 UTC FILETIME 以斜线连接，再取 SHA-256 小写十六进制。先按创建时间、再按 PID 升序。禁止将其作为授权凭据。

准备限 20 秒，当前状态与归还各限 2.5 秒。Host 在连接前后复核，持续每秒检查。提供方应负责超时、撤权、未送达回执和 Host 退出后的独立收尾。只释放本次预约，不能注销已有用户。回执不一致、失联或状态无法判断时停用当前授权。若准备或归还结果未知，保持隔离，需运营方核对。部署方的真实 Windows 登录服务与管理员授权是无人值守实测的独立前置条件。本仓库包含调用端和测试替身，不提供登录凭据或系统登录服务。

## Windows 命令解释器

普通 SSH 与桌面 SSH 共享解释器选择。先按 PATH 查 powershell.exe 和 pwsh.exe，再检查用户 WindowsApps 别名、系统 Windows PowerShell 和 Program Files 下 PowerShell 7 的稳定路径。探测命令成功后才执行一次实际载荷，失败退出不重发。包预检沿用当前解释器路径。助手也独立检查候选路径，PowerShell 7 下额外提供 WinForms 和绘图的 .NET 引用。未硬编码 Microsoft Store 版本号。

在 Windows 隔离副本中设置 COFFEE_ACCEPTANCE_PWSH 指向经过核验的便携版 pwsh.exe。运行设备包 npm run check，再在 Server 上运行 test/desktop-shell.test.ts、desktop-console、desktop-ssh、desktop-ssh-windows、desktop-runner-ui、desktop-switch、desktop-delivery、desktop-diagnostics 和 desktop-runner-http。只在测试进程内改变 PATH。未取得 GUI 权限时不启动真实窗口，类型编译、模拟管道和会话预检均不代替 GUI 验收。
