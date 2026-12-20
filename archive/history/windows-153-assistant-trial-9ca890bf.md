# 153 Windows 桌面助手实测与开源方案对照

2026-12-19 · 153 来宾本机时间 · 仅此一次试验 · Windows 10 19045

**结果：助手送达及会话探针通过，登录受阻，应用控制未执行。** 本次只运行 PI Coffee 主助手候选 0.5.5 的只读入口。未安装第三方远控软件，未模拟登录，未验证已登录桌面的应用行为。

## 先看开源方案

| 项目 | 已核对的源码 | 对本次实验的意义 |
|---|---|---|
| [RustDesk Windows 实现](https://github.com/rustdesk/rustdesk/blob/master/src/platform/windows.rs#L517-L627) | Windows 服务入口、当前会话识别及进程间通信的授权检查 | 常驻服务可以把设备在线状态与当前交互会话分开管理。服务启动不能充当成功登录的证据 |
| [Chromium Remote Desktop](https://github.com/chromium/chromium/blob/main/remoting/host/desktop_session_win.cc#L196-L292) | 控制台和 RDP 各有会话实现 | 应分别确认操作的是本地控制台还是远程登录，尤其不能把可见的登录界面当作原应用已恢复 |
| [FreeRDP 3.35.0](https://github.com/FreeRDP/FreeRDP/blob/3.35.0/client/Sample/tf_freerdp.c#L236-L280) | 连接、事件循环及断开生命周期 | 可作为正规受管连接的候选。当前 SSH 文件传输无法证明 RDP 认证、原登录接续或应用控制 |

## 现场证据

| 时间 | 结果 |
|---|---|
| 15:29:09 | 当前对话的 153 专用 SSH 配置逐项核对通过。Windows PowerShell 5.1 响应。后续每次操作前重新核对身份与端点 |
| 15:29–15:30 | 经 SSH 上传助手到独立临时目录，包、清单及探针摘要匹配。直接载入 session.ps1 遇到受限策略，记录为手动调用失败 |
| 15:30:12 | TermService 运行，fDenyTSConnections 为 0。不能据此确认 RDP 网络可达或登录成功。当前账号查询仅见会话 2 |
| 15:30:45 | Windows WTS 独立核实会话 2 连接值 4、锁标记 0，未附着在当前物理控制台 |
| 15:31:29 | 按 Server 5c6f820 的 src/host/desktop/launch.ts 使用助手标准只读入口。清单内 60 个文件逐一匹配。回执同时包含 disconnected、locked、matched、unknown。调用前后默认策略均为 Restricted |

Windows 10 的[连接状态](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ne-wtsapi32-wts_connectstate_class)和[锁标记](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ns-wtsapi32-wtsinfoex_level1_w)应独立解读。助手原始原因 desktop_session_disconnected 只覆盖其中一个维度。按候选 packages/desktop-runner/session-probe.ts 的判定，Host 会归为 desktop_session_locked。此为代码推断，未冒充实际 GUI 调用结果。标准探针使用项目既有的[进程级 PowerShell 参数](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_powershell_exe?view=powershell-5.1)，未改持久系统策略。

## 停止位置与下一次判定

- 当前 153 可以执行 SSH 命令，用户登录和外壳仍在。无需发开机唤醒包。显示状态未知，不推断显示器有无信号。
- 该目标来自个人 SSHME。默认 Work 为 151。本轮桌面工具的只读状态为 offline、ready=true，未返回任何目标标识。没有对不明目标调用 inspect，也没有向 151 发送任何操作。没有启动交互式 GUI 进程或发出键鼠输入。
- 候选 transport.ts 的受管恢复只适用于 testing 目标，session-probe.ts 不为锁定状态生成接续证明。本轮没有可用于 153 的已登记 Windows 交互登录通道。没有尝试 RDP 认证，不应把此结果记成 RDP 登录失败。尚未取得锁定到可工作的状态变化证据。
- 17 的下一步是为专用 153 接入获授权的交互会话提供方并核对原登录归属。18 在真实人工关窗后读取新标记。19 从独立现场以 inspect 选定测试记事本，确认控制权后输入、保存一次、关闭和从磁盘重开验证。新建登录不得替代原登录，确认锁定时保持停止。此次三项均未通过。
- 临时目录保留于 153 当前账户的 `%TEMP%\Coffee-153-9ca890bfdb07`，含压缩包及解压文件，未替换原有安装。未注册服务或计划任务，未更改防火墙、登录或锁屏策略。未在 Linux Host 运行测试。

## 脱敏采样

下列记录由本次命令回执整理，省略用户身份、登录指纹和连接配置。

```json
{
  "os": "Microsoft Windows NT 10.0.19045.0",
  "policy": {
    "time": "2026-12-19T15:30:12.6753303+08:00",
    "powerShellPolicy": "Restricted",
    "pwsh": false,
    "service": "Running",
    "rdpDisabled": 0
  },
  "wts": {
    "at": "2026-12-19T15:30:45.3435306+08:00",
    "id": 2,
    "connection": 4,
    "lockFlag": 0,
    "isConsole": false,
    "ps7Installed": false,
    "ps7Store": false,
    "currentPolicy": "Restricted"
  },
  "assistant": {
    "at": "2026-12-19T15:31:29.3528984+08:00",
    "sha": "a633083d49a7740e1f0250611a3fa319e0cf1654da8dd646c5180c9183e610cb",
    "verifiedFiles": 60,
    "policyBefore": "Restricted",
    "policyAfter": "Restricted",
    "reason": "desktop_session_disconnected",
    "loginPresent": true,
    "instancePresent": true,
    "connection": "disconnected",
    "lock": "locked",
    "ownership": "matched",
    "display": "unknown"
  }
}
```
