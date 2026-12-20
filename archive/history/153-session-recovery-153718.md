# 153 原桌面恢复记录

2026-12-19，153 来宾本机时间。目标为保留原 Windows 登录和原有应用，人工远程桌面全部退出后仍能操作。

**未恢复。** 原登录与原桌面外壳在两次采样间相同。两次均为 disconnected、locked。当前没有获得任何应用窗口的读取或操作权。

## 已核对的条件

| 检查项 | 结果和限制 |
| --- | --- |
| 15:35:35 设备主助手 0.5.5 | 60 个文件核对通过。SSH 能访问 153，用户归属匹配、锁定、断开。不能据此认定有可用交互桌面 |
| 15:36:26 设备信息 | Microsoft Corporation / Virtual Machine，来宾远程桌面集成服务和 TermService 运行。未核实宿主控制台模式。没有发起 RDP 认证 |
| Host 接口 | 在当前 Host 文件系统未找到项目默认服务端点 /run/pi-coffee/console.sock。Server 候选 5c6f820 的 console-broker.ts 指向此端点。即使启动已有 vm-console.ts，也只能核对现存可用控制台 |
| 目标隔离 | Work 默认指向 151。SSH 操作逐次核验本对话对应的 153。未对 151 发起桌面操作 |
| 恢复规则 | 候选 session-probe.ts 对已锁定的会话不给出可接续证明，transport.ts 受管流程仅用于已登记测试目标。没有将个人 SSHME 视为无人值守作业登记 |

## 连续性核对

153 上原测试目录新增 prior-locked-session.json，仅记录时间及两个用于比较的摘要，不含登录密码、窗口内容或授权凭据。第一次创建使用独占新建，随后由独立 SSH 调用读取基准并重新采样。只比较实际观测区间，不能用来证明之前所有历史记录属于同一实例。

```json
{
  "baseline": "2026-12-19T15:36:57.1622005+08:00",
  "sample": "2026-12-19T15:37:18.8411117+08:00",
  "sameLogin": true,
  "sameShell": true,
  "connection": "disconnected",
  "lock": "locked",
  "verdict": "still_locked"
}
```

## 仍需完成

在有权管理 153 的虚拟化控制台上，通过 Windows 正常登录原账号。若使用 Hyper-V，可以用 [VMConnect 基本会话](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/enhanced-session-mode)做对照，增强会话本身走 RDP。遇到要求注销、替换其他登录或强制关闭应用时停止。登录后退出查看窗口，复核原登录摘要、外壳摘要、活动状态和锁标志。仅在原实例仍可交互且桌面工具绑定到 153 时，重新读取目标应用的新标记。验证应用保存及磁盘重开需独立授权和回读。

这条人工恢复路径仅用于保留现场和诊断，不计入无人干预的 G1 成绩。未修改安全策略、重启、注销、注入输入或安装常驻服务。
