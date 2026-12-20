# 153 为什么无法完成 Windows 桌面验收

2026-12-18。此次仅执行了 SSH 只读核验、系统事件查询和隔离环境的离线判分重放。没有使用键鼠、截取屏幕、读取业务内容、修改系统时钟、开启 RDP、登录交互桌面、改变配对、安装服务或启动计费模型。

## 结论

**153 的 SSH 正常。目标账号的 Windows 会话 2 存在，但交互连接已经断开。原生 Codex 对照组另有入口限制。** 两者可能同时出现，判分器只读输入文件，没有联网检查 153。

| 层次 | 实测与结论 |
|---|---|
| SSH | 使用用户此前指定的 153 和 runner，核对独立留存的主机公钥与已登记记录，在目标端复核 IP 和账号。多次只读命令成功。没有读取或复用旧 SSHME 配置 |
| Windows | 按当前账号的 SID 找到会话 2，直接用候选设备仓 3acb13c 的 CoffeeSession 检查函数，三次返回 desktop_session_disconnected。独立随附脚本再查一次，仍然相同。微软说明 [WTSDisconnected](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ne-wtsapi32-wts_connectstate_class) 可以保留登录而没有活动客户端。不能据此断言锁屏、注销或系统睡眠 |
| 默认工具 | 受管测试机配置只列出 151。当前桌面状态只返回 offline 和 ready=true，未返回设备归属。没有将该状态认定为 153，也没有向 151 发起桌面操作 |
| 原生对照 A | 服务器安装的统一插件 26.1212.42035 的 .mcp.json 只声明 browser。前次真实原生调用未列出可连接 153 的桌面。本次未新开计费会话。当前清单不足以取得原生参赛资格，不代表其他平台或版本也不行 |
| 候选 B | 已验证 SSH 及 Windows 会话探测。未获得对准 153 的新窗口观察，未执行真实点击。以前的对照记录中，同一窗口在断开时不可读，恢复 Active 后立即可读。此次没有尝试切换用户或恢复旧控制 |
| 时钟 | 最后一次探测时 Host 为 12:50:43 至 12:50:46 UTC，153 为 04:51:28 UTC，约慢 7 小时 59 分。Windows 时区为 UTC+8，W32Time 采样时停止。实测偏差影响跨机日志对时。未证明它导致断连 |

## 最近一次 RDP 事件

下表全部使用 153 自己的 UTC 时钟，未与 Host 时钟直接拼接。来源只保留设备尾号。Windows 上一次会话重连及断开的来源均指向 164。本次没有访问 164 的日志。

| 设备 UTC 时间 | 事件 | 证据 |
|---|---|---|
| 12 月 17 日 22:44:40.668 | RdpCoreTS 98 | TCP 建立 |
| 22:44:41.333 | LocalSessionManager 25 | 会话 2 重新连接 |
| 22:44:53.700 | RdpCoreTS 226 | FEventCheckAndCompleteReadsFailed，0x8007139F |
| 22:44:53.814 | RdpCoreTS 102 | 主 RDP 连接终止 |
| 22:44:54.054 | RdpCoreTS 103 | 该日志记录 ReasonCode 13 |
| 22:44:54.271 | LocalSessionManager 24 | 会话 2 断开，距重连约 12.94 秒 |

时间窗内没有查到所筛选的系统电源转换事件，返回的 RDP-Tcp 会话时限值均为 0。不能由单一错误码断定是 164 用户关闭、客户端异常退出或链路中断。若要追查那次断连的触发点，还缺 164 客户端对应的 RDP 事件。避免用 153 的原始时间直接过滤 164 的日志。

## 可复现检查

Windows 只读脚本内置目标与当前账号校验。检查失败退出 2，只有已通过会话预检才返回 WINDOW_CHECK_REQUIRED。后者仍需使用指向 153 的受管 inspect 取得有效窗口视图。不要用 Shell 代替 GUI。

```powershell
.\Check-153.ps1
```

本次通过受控 SSH 在 Windows PowerShell 5.1 中以内存脚本方式运行同一文件，结果如下。

```json
{"target":"153","sessionIds":[2],"reason":"desktop_session_disconnected","state":"BLOCKED","windowVerified":false}
```

在 151 的隔离 WSL 中重放原评测输入，未在生产 Linux Host 跑测试。

```sh
node scripts/desktop-score.mjs verdict ../gate.json
```

旧版连续三次返回 BLOCKED / native_qualification。将清单减至必要字段后仍是 browser_only。只在合成样本中将表面改为 windows 会进入 requires_same_target_evidence，总判定仍阻塞。只改变一个布尔声明不能替代真实观察，未改写正式评测输入。

本地修正分支 `fix/153-native-diagnosis-20261218`，提交 `05de1ee`，基于 Server `8dd3759`。只修改判分提示、回归和文档。保留退出码 2 和原有门槛，增加如下原因字段。CLI 回归在修复前失败，修复后基线、单项、候选和总判分共 4 文件 14 项通过，ESLint 与 TypeScript 通过。没有合并、推送或部署。

```json
{"status":"BLOCKED","reason":"native_qualification","nativeReason":"browser_only","missingNativeProofs":["R00","R01"],"candidateStatus":"BLOCKED"}
```

## 上线前需要分别满足的条件

1. 为 B 组准备稳定、获准的 153 交互桌面并绑定到隔离候选。现有授权不包含建立无人值守登录、自动解锁、抢占现有会话或修改安全策略。桌面恢复后先做新窗口只读观察，再在独立授权下验证一次点击和回执。
2. 单独核实原生 A 能否由服务器直接选择同一台 153 的 Windows 桌面。只有浏览器入口时，保留 A 受阻。原生端不借用 Coffee、Oh My Pi 或 HCU，目标机不安装 Codex。先做原生入口资格，不浪费 42 对正式试验。
3. 如果仍无原生入口，可先完成 B 的独立验收。按目前规定，即使 B 通过也不能据此声称严格胜出或发布。变更发布标准需由产品负责人单独决定。
