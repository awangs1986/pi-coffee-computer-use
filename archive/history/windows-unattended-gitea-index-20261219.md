# Windows 无人值守桌面 · Gitea 工单索引

依据 [开发执行方案](windows-unattended-desktop-plan-20261219.md) 与 [拆票提案](windows-unattended-tickets-preview-20261219.md) 发布前 16 张。设备仓为 awangs/pi-coffee，Server 为 awangs/pi-coffee-server。以下链接采用 Gitea 返回的仓库地址。

| 提案 | Gitea 工单 | 交付内容 | 直接前置 |
|---|---|---|---|
| 01 | [设备仓 #81](http://gitea:3000/awangs/pi-coffee/issues/81) | 同时报告连接、锁定和登录实例 | 无 |
| 02 | [Server #38](http://gitea:3000/awangs/pi-coffee-server/issues/38) | 证明人工 RDP 已退出且无人代操作 | 无 |
| 03 | [Server #39](http://gitea:3000/awangs/pi-coffee-server/issues/39) | 让会话预约独立于一次助手连接 | 无 |
| 04 | [Server #40](http://gitea:3000/awangs/pi-coffee-server/issues/40) | 跨任务和主备通道只允许一个写入者 | [Server #39](http://gitea:3000/awangs/pi-coffee-server/issues/39) |
| 05 | [Server #41](http://gitea:3000/awangs/pi-coffee-server/issues/41) | 在 Host 或管理服务异常时收尾 | [Server #39](http://gitea:3000/awangs/pi-coffee-server/issues/39) |
| 06 | [Server #42](http://gitea:3000/awangs/pi-coffee-server/issues/42) | 区分 RDP 关闭、不可达、被拒绝和结果未知 | [Server #39](http://gitea:3000/awangs/pi-coffee-server/issues/39) |
| 07 | [Server #43](http://gitea:3000/awangs/pi-coffee-server/issues/43) | 首次观察按真实初态选择复用、恢复或准备 | [设备仓 #81](http://gitea:3000/awangs/pi-coffee/issues/81)、[Server #42](http://gitea:3000/awangs/pi-coffee-server/issues/42) |
| 08 | [Server #44](http://gitea:3000/awangs/pi-coffee-server/issues/44) | Web 与模型同步显示可恢复阶段 | [Server #43](http://gitea:3000/awangs/pi-coffee-server/issues/43) |
| 09 | [设备仓 #82](http://gitea:3000/awangs/pi-coffee/issues/82) | 区分控件可读、可写、可取图和前台可用 | [设备仓 #81](http://gitea:3000/awangs/pi-coffee/issues/81) |
| 10 | [Server #45](http://gitea:3000/awangs/pi-coffee-server/issues/45) | 主备切换时维持环境并交还写权 | [Server #40](http://gitea:3000/awangs/pi-coffee-server/issues/40)、[Server #43](http://gitea:3000/awangs/pi-coffee-server/issues/43) |
| 11 | [Server #46](http://gitea:3000/awangs/pi-coffee-server/issues/46) | 断线后按原操作核对保存进度 | [Server #40](http://gitea:3000/awangs/pi-coffee-server/issues/40) |
| 12 | [Server #47](http://gitea:3000/awangs/pi-coffee-server/issues/47) | 记事本新文档输入与首次保存 | 无 |
| 13 | [Server #48](http://gitea:3000/awangs/pi-coffee-server/issues/48) | 关闭测试文档，从原路径重开并独立核验 | [Server #47](http://gitea:3000/awangs/pi-coffee-server/issues/47) |
| 14 | [Server #49](http://gitea:3000/awangs/pi-coffee-server/issues/49) | Codex 与 Pi 按当前用途发现和恢复桌面工具 | [Server #40](http://gitea:3000/awangs/pi-coffee-server/issues/40)、[Server #43](http://gitea:3000/awangs/pi-coffee-server/issues/43) |
| 15 | [Server #50](http://gitea:3000/awangs/pi-coffee-server/issues/50) | 在五种状态退回原入口并保留未决记录 | [Server #41](http://gitea:3000/awangs/pi-coffee-server/issues/41)、[Server #45](http://gitea:3000/awangs/pi-coffee-server/issues/45)、[Server #46](http://gitea:3000/awangs/pi-coffee-server/issues/46) |
| 16 | [Server #51](http://gitea:3000/awangs/pi-coffee-server/issues/51) | 把无人值守证据加入独立评分入口 | [Server #38](http://gitea:3000/awangs/pi-coffee-server/issues/38) |

## 发布结果

已回读 16 张开放工单，正文、标题、ready-for-agent 标签及 17 条原生依赖均与批准范围吻合。正文共含 300 个勾选项，含各票独立的禁止效果检查。这些是待验收项。

无前置票的入口为 [设备仓 #81](http://gitea:3000/awangs/pi-coffee/issues/81)、[Server #38](http://gitea:3000/awangs/pi-coffee-server/issues/38)、[Server #39](http://gitea:3000/awangs/pi-coffee-server/issues/39)、[Server #47](http://gitea:3000/awangs/pi-coffee-server/issues/47)。跨仓依赖为 [Server #43](http://gitea:3000/awangs/pi-coffee-server/issues/43) 依赖 [设备仓 #81](http://gitea:3000/awangs/pi-coffee/issues/81)。

17–22 仍保留在提案中。真实受管连接、授权范围及真机验收不在本次发布内。G1 要求实际关闭所有人工 RDP 客户端后保留原登录并独立完成记事本输入、保存、关闭、重开和核验。纯控制台与空机的记录均不能抵扣。

本次仅发布工单。既有 GitHub 工单、父票、代码、线上服务及 153 的系统设置均未改动。

后续实施仅限本索引中的已发布工单，仍须遵守各自的依赖和授权边界。

`/implement-spec ../ssh-p6-server/docs/development/windows-unattended-desktop-plan-20261219.md 仅实施 ../artifacts/windows-unattended-gitea-index-20261219.md 所列的 01–16，17–22 保持暂缓。`
