# PI Coffee Windows 无人值守桌面 · 01–16 实施报告

**结论为部分完成，暂不发布。** 16 张已批准工单已集成到本地候选分支。现有证据支持会话状态判断、登录服务契约、单写入、停止与重启核对、隔离文档流程和离线评分。还没有证明关闭全部人工 RDP 客户端后，实际 Agent 能独立完成记事本任务。

## 当前能力和界限

- 153 的真实只读快照曾同时显示连接断开和桌面锁定。两者独立，不能推断无人登录。授权不足时保留原状态，未尝试真实登录、解锁、重启或更改 RDP 设置。
- 服务可通过本地 IPC 接受一次性预约。Host 重建后按原号只读核对，查询不能恢复旧权限。主备、不同账号和任务对同一台机器的写权互斥。停止、归还和业务保存分别取证。
- Web 在收到设备回执前显示停止未确认。重启、切账号、通道先行销毁、迟到确认和确认丢失分别检查。主备 0.5.5 的回执边界已同步，超过期限不再返回旧成功，未决标记保留。若 4096 条全是未决记录，系统会拒绝新派发，须先核对原操作。
- 独立核验器能对隔离应用写入的临时文件核验摘要、事件顺序、实际重开来源和新控件内容。正式助手没有测试文档观察器，生产路径缺独立证据会保持未决。只有协议提供方和隔离模拟，尚无真实受管登录提供方。
- Pi 原生压缩与重开后能读到新标记。真实手动 Handoff 在 Windows 失败。Codex 一侧运行实际 Coffee MCP 服务进程，使用模拟协议调用方。没有使用本地 Codex 代做 B 组。
- 17–22 未批准，未执行受管登录、原生对照或真实无人值守业务。没有变更 MISHU、恢复手柄或引入额外模型。

## 版本与交付

两仓分支均为 `integration/windows-unattended-20261219`。未向远端推送代码，未合入 main，未部署。Gitea 上的工单记录与代码发布分开。原有未提交修改和候选目录保留。

| 仓库 | 补丁基点 | 最终本地提交 |
|---|---|---|
| pi-coffee-server | b07712fcd005a62c842aba851f77672027bdd5b5 | 58572ce4c348d6b582ab5a7ff3fdbec9efd5049c |
| pi-coffee | a5919cf75f69f46d595be57630c0bb1a051762c3 | cf589fc9e5c44497843e3fe91c27fa489baafd14 |

Server 基点 b07712f 是原候选 93944dd 加上此前工作区的 12 项改动快照。两个补丁仅包含本次相对这些基点的差异，含主备制品。保留各工单工作树和隔离测试材料供复核，没有批量清理。

| 票 | Gitea | 内容 | 首次集成 | 通过 / 失败 / 缺证 |
|---|---|---|---|---|
| 01 | [pi-coffee #81](http://gitea:3000/awangs/pi-coffee/issues/81) | 同时报告连接、锁定和登录实例 | e952a163a | 11 / 0 / 5 |
| 02 | [pi-coffee-server #38](http://gitea:3000/awangs/pi-coffee-server/issues/38) | 证明人工 RDP 已退出且无人代操作 | 0629265e1 | 8 / 0 / 5 |
| 03 | [pi-coffee-server #39](http://gitea:3000/awangs/pi-coffee-server/issues/39) | 让会话预约独立于一次助手连接 | 0223bcbc1 | 8 / 0 / 10 |
| 04 | [pi-coffee-server #40](http://gitea:3000/awangs/pi-coffee-server/issues/40) | 跨任务和主备通道只允许一个写入者 | 3a900fb1f | 10 / 0 / 9 |
| 05 | [pi-coffee-server #41](http://gitea:3000/awangs/pi-coffee-server/issues/41) | 在 Host 或管理服务异常时收尾 | 2a0061774 | 10 / 0 / 9 |
| 06 | [pi-coffee-server #42](http://gitea:3000/awangs/pi-coffee-server/issues/42) | 区分 RDP 关闭、不可达、被拒绝和结果未知 | 007032333 | 10 / 0 / 9 |
| 07 | [pi-coffee-server #43](http://gitea:3000/awangs/pi-coffee-server/issues/43) | 首次观察按真实初态选择复用、恢复或准备 | 0fd9cb352 | 9 / 0 / 16 |
| 08 | [pi-coffee-server #44](http://gitea:3000/awangs/pi-coffee-server/issues/44) | Web 与模型同步显示可恢复阶段 | a799ced36 | 7 / 0 / 12 |
| 09 | [pi-coffee #82](http://gitea:3000/awangs/pi-coffee/issues/82) | 区分控件可读、可写、可取图和前台可用 | dde2fa8cc | 7 / 0 / 11 |
| 10 | [pi-coffee-server #45](http://gitea:3000/awangs/pi-coffee-server/issues/45) | 主备切换时维持环境并交还写权 | 1d604d217 | 9 / 0 / 11 |
| 11 | [pi-coffee-server #46](http://gitea:3000/awangs/pi-coffee-server/issues/46) | 断线后按原操作核对保存进度 | cb401d93b | 9 / 0 / 8 |
| 12 | [pi-coffee-server #47](http://gitea:3000/awangs/pi-coffee-server/issues/47) | 记事本新文档输入与首次保存 | e5370ee84 | 6 / 0 / 14 |
| 13 | [pi-coffee-server #48](http://gitea:3000/awangs/pi-coffee-server/issues/48) | 关闭测试文档，从原路径重开并独立核验 | 16d1ebeb7 | 5 / 0 / 15 |
| 14 | [pi-coffee-server #49](http://gitea:3000/awangs/pi-coffee-server/issues/49) | Codex 与 Pi 按当前用途发现和恢复桌面工具 | 10c0ccaeb | 6 / 1 / 15 |
| 15 | [pi-coffee-server #50](http://gitea:3000/awangs/pi-coffee-server/issues/50) | 在五种状态退回原入口并保留未决记录 | e47655bc7 | 6 / 0 / 14 |
| 16 | [pi-coffee-server #51](http://gitea:3000/awangs/pi-coffee-server/issues/51) | 把无人值守证据加入独立评分入口 | 542b5fb80 | 11 / 0 / 4 |

01、09 和 13 的设备工作已纳入设备分支。后续修复按合并记录追踪，首次集成不等同验收。最终版本以两仓完整提交为准。

## 检查记录

所有执行均在 Windows 153 隔离目录内完成。Linux Host 用于调度、代码与文档处理及制品归档，未在本机运行测试。各组数据有重叠，不合并成一个“总通过率”。

| 检查 | 结果 | Windows 记录 |
|---|---|---|
| 设备包 npm run check | 102/102，启用离线资产 | device-577f5c2b |
| Server tsc --noEmit | 通过 | server-59ebfb09 |
| Server ESLint | 通过 | server-2036453f |
| Server npm run build | 通过 | server-f823b283 |
| Chromium 隔离页面 | 1280、390 像素通过 | server-47a15cfd |
| Server 三组聚焦 | 36 文件，316/316 | 见下方 |
| 另列的三个平台相关文件 | 5 通过、42 失败 | server-28d6c5c8 和基点 basewa-10c042cb |
| Server 全量 npm run check -- --without-mishu | e47655b 为 1312 通过、682 失败、144 跳过。af2608c 为 1328 通过、682 失败、144 跳过 | server-b93e5236、server-5f8ebb37 |

全量运行在 Windows 的 Vitest 阶段失败，后续通用浏览器脚本未进入。上述两次全量检查早于最终停止、提交防重和设备补丁。最终版复跑了受影响的所有桌面测试文件、关联工具箱及独立浏览器探针，未第三次重跑全仓。不能用聚焦通过代替全量通过。

Windows 基点单独对照 desktop-core、tool-registry 和 desktop-pi-continuity。两次各 47 项，失败用例名称差集为空。分别有 32、8、2 项失败。可见 Linux 文件租约前置、隔离源码搜索返回空、Pi 手动交接中断等现象。没有对其他全量失败做同样的逐项基点比较。单文件运行日志记录至少 174 次，其中 68 次退出码为零，其余含预期红测和受阻运行，不按独立用例相加。

### server-fef955d4 · 15 个文件，219 项通过

desktop-console.test.ts、desktop-console-service.test.ts、desktop-console-rdp.test.ts、desktop-console-recovery.test.ts、desktop-console-restart.test.ts、desktop-rollback.test.ts、desktop-switch.test.ts、desktop-handoff.test.ts、desktop-writer.test.ts、desktop-hcu.test.ts、desktop-receipt-fence.test.ts、desktop-ssh.test.ts、desktop-diagnostics.test.ts、desktop-notepad.test.ts、desktop-windows-observation.test.ts
### server-e8186036 · 14 个文件，70 项通过

desktop-client-continuity.test.ts、desktop-client-pi.test.ts、desktop-runner-ui.test.ts、desktop-runner-http.test.ts、desktop-runner-history.test.ts、desktop-score.test.ts、desktop-candidate.test.ts、desktop-verdict.test.ts、desktop-connections.test.ts、desktop-admission.test.ts、desktop-baseline.test.ts、desktop-realtime.test.ts、tool-registry-rollout.test.ts、coffee-catalog.test.ts
### server-e13a54f9 · 7 个文件，27 项通过

desktop-bundle-receipts.test.ts、desktop-delivery.test.ts、desktop-components.test.ts、desktop-offline-assets.test.ts、desktop-shell.test.ts、desktop-ssh-windows.test.ts、desktop-route.test.ts

## 验收材料

- [300 条验收明细](acceptance.csv) 按工单原始勾选项逐行保留。132 通过、1 失败、167 缺证。通过仅对应授权内实际核验的范围。缺证中 146 条属于 X 编号的禁止效果核查，21 条属于其他要求。含同一禁止效果在多票中的重复检查，不能解读成同等数量的产品故障。
- [测试断言](claims.md) 共 116 条。按新增或更新的断言定义列举，参数组按定义合并。关联编号按票归组，仍需结合逐行边界判断。
- [场景和代码审核](audit.md) 包含 14 项场景、三轴审查与后续条件。
- [变异抽查](mutations.md) 初次 1/15 存活，补测后 0/15 存活。
- [Server 补丁](server.patch) · [设备补丁](device.patch) · [文件摘要](SHA256SUMS)

## 发布判定

G1、G2.1、G2.2 均未取得真实业务完成证据。Pi 手动 Handoff 失败尚未解决。正式 32 项资格和 42 对 A/B 未进行。不能宣称替代原生 Codex，不能关闭工单或进入生产。当前只完成允许范围内的候选实现与部分验证。
