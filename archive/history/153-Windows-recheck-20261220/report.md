# Windows 153 补测与 RDP 启用能力核查

2026-12-20，按 153 本机日期。测试仅在 target-153 执行。未启动模型任务或操作桌面。

## 助手 0.5.6

在独立目录解包上轮的实际测试归档，核对到设备仓提交 `fdaa936` 的 70 个受版本控制文件全部一致。微软签名有效的便携 PowerShell 7.6.8 与三份固定版本离线归档均已核验。只在本次进程内指定 `COFFEE_ACCEPTANCE_PWSH` 和 `COFFEE_ACCEPTANCE_OFFLINE_ROOT`。

Windows 设备包 `npm run check` 共 102 项，全部通过，失败、跳过和取消均为 0。Node.js 22.23.5，测试运行器计时 7.46 秒。

| 上轮跳过项 | 本次核验 | 结果 |
|---|---|---|
| 81 | PowerShell 7 编译会话、管道、停止面板、视觉保护和可访问性类型，未启动 GUI | 通过 |
| 86 | 便携 PowerShell 执行实际恢复判定逻辑，使用模拟的登录、锁定、重连和桌面外壳样本 | 通过 |
| 89 | 从离线归档首次准备 Oh My Pi 19.7.1，二次复用缓存，加载 Windows 原生桌面模块并核对接口 | 通过 |
| 102 | 便携 PowerShell 枚举逻辑对顶层、从属和已失效窗口的归属处理，使用模拟窗口句柄 | 通过 |

## 能否经 SSH 打开 RDP

**有条件可以。** SSH 提供执行通道。根据[微软对远程桌面主机和权限的说明](https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/remotepc/remote-desktop-allow-access)，Windows 专业版、企业版、教育版和 Windows Server 支持接收入站远程桌面连接。系统设置需要管理员权限。网络可达、防火墙放行以及账号有远程登录权均须另行确认。

[微软官方 SetAllowTSConnections 接口](https://learn.microsoft.com/en-us/windows/win32/termserv/win32-terminalservicesetting-setallowtsconnections)可设置是否允许新连接，允许单独保留现有防火墙规则。由组策略管理该设置时，本机修改可能被拒绝。开启功能不会替代 Windows 身份验证，也不代表已有可交互桌面。

### 153 的实际状态

- Windows 10 专业版。当前 SSH 进程拥有管理员权限，系统提供相应管理接口。
- RDP 已开启且有监听端点，网络级身份验证开启。根据 [PolicySourceAllowTSConnections 字段](https://learn.microsoft.com/en-us/windows/win32/termserv/win32-terminalservicesetting)，该项来自本机设置。
- 既往记录验证过 RDP 已开启时的断线恢复和重启后首次登录。本轮未关闭、重开 RDP，未变更防火墙、系统策略或登录方式。

### 项目已有覆盖

153 上另行执行 Server 的 `test/desktop-console-rdp.test.ts`，18 项全部通过，未跳过。该组通过模拟管理适配器验证按授权启用、回读、再连接，以及忙碌、策略禁止、未知状态、授权撤回和禁止重放等情形。项目有 `/rdp-enable` 调度接口，当前候选仍依赖部署方提供实际启用动作。

**结论范围**　以上分别为助手包测试、Server 模拟管理测试与 Windows 只读核查。未证明真实关闭状态下从 SSH 启用、从另一台机器建立新连接并取得桌面的全过程。未重新运行模型 R00、R01 或整仓发布验收。
