# Desktop Runner 配对冲突核查

任务 `REDACTED-TASK` · 2026-12-18 北京时间 · 私有诊断记录，勿原样发布到公开工单

**最新一轮确认了触发动作。没有证据表明 164 在这次请求中拒绝了桌面连接。** 结合对话的用户轮次、实际工具回执和运行中的 Host 版本，普通 Work 请求已回到默认测试机 151。版本 1.39 的拒绝回执不包含目标身份，因此这里区分直接记录与路由推断。

| 时间 | 对话或工具行为 | 可以确定的事实 |
|---|---|---|
| 02:10:41 | 从 SSHME 发出安装请求，确认 164 | 本轮具有独立的协助请求标识 |
| 02:11:28–39 | 桌面状态和窗口检查 | 返回 SSHME 控制权限及观察成功。164 在这次请求中可用 |
| 02:13:44 | 普通消息继续项目 | 本轮注入测试机指引。已部署逻辑重新选择 Work 的默认目标 151 |
| 02:13:53–02:14:17 | 连续查看两个应用窗口 | 配对冲突早于窗口筛选，更换窗口名不能修复 |
| 02:22:45、02:27:12、02:32:20 | 核对 164 的 SSH 配置，随后请求桌面观察 | SSH 核对成功。桌面调用只有窗口与授权参数，没有新的 SSHME 目标绑定 |
| 02:38:03 | 任务暂停并汇报 | 最近请求为 W3Editor、requestControl=true、image=false。返回 refused / desktop_profile_conflict。未执行该次点击、键入或截图 |

## 两个独立问题

1. **目标选择没有跨轮保存。** [请求校验](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/runners.ts#L79-L91)消费一次性请求。[路由](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/desktop/routing.ts#L10-L26)在下一次普通 Work 请求改选测试机。聊天选择或本地脚本确认 SSH 地址不会改变当前工具的路由。
2. **配对拒绝原因过于笼统。** [Host 配对检查](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/packages/desktop-runner/bridge.ts#L171-L190)要求设备 ID、账号范围及证书指纹一致。[配对探测](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/desktop/enrollment.ts#L16-L41)将已有身份不匹配和某些异常探测输出归到同一个错误。[调用顺序](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/packages/desktop-runner/bridge.ts#L333-L367)表明此次失败发生在助手安装、启动、读窗之前。只读检查确认 151 有助手和配对文件，当前账号的 Host 登记中没有同名设备。单凭名称不能判定是旧登记、其他身份、证书变化或异常输出，未查看另一账号的资料。

## 处理边界

- 暂停保持不变。未向该任务发消息、重装、重新配对、删除文件、检查桌面或部署。未证明 164 的每次历史请求均成功。
- 现版如需恢复，待用户决定继续时，在原对话用同一条 `/sshme` 请求选择 164 并描述具体图形任务。不要先单独安装再发普通“继续”。
- 已选择的新行为为保存每个对话的目标。普通“继续”、压缩、重开、断线后仍指向 164。失败停在 164，绝不自动改投 151。只允许显式切回测试机、换连接或解除绑定。每轮独立核验目标和授权范围，旧输入和旧权限不延续。此项仍是待实现的工单。
