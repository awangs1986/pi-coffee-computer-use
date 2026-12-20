# Desktop Runner 两项 P0 修复

本地评审候选。两个仓库均在各自的 `codex/desktop-target-profile-fix` 分支，未推送、合并或部署。

| 仓库 | GitHub main 基线 | 本地提交 | 补丁 |
|---|---|---|---|
| pi-coffee-server | 94a3a6ca576950cbeddaf19393398610f2ee9b22 | a55944c6b7afb3c758d882d3ca2f92308f65467c | server.patch |
| pi-coffee | b207aeef38c225abc45b9301b2e4be44719c61c8 | 218d060e890a8218d07092803a277117fa3d463f | windows-companion.patch |

Server 内置助手 `coffee-032.zip` 的 SHA-256 为 `5bc54dc2b0a89bc2c84c74531239475028b8eb7d04fd049318ce8273c29258a9`。由设备仓 0.3.2 的锁定依赖和打包脚本生成，构建后摘要一致。

## 变更

Host 消费一次性 Web SSHME 确认后，按账号和对话持久保存目标。普通继续、追问、压缩和重开后继续用该目标。配置改变或核验失败时停止。可在输入区切回测试机或解除绑定。已有旧连接不会仅凭保存记录被当成已确认。每轮输入需要单独确认。

Windows 在同一登录下按 Host 和 Coffee 账号隔离新配对、回执和启动状态，已核验旧配对原地复用。并发首次申请串行核对，丢回包后只恢复配对，不重放输入。冲突保留原件，Web 和工具显示选定目标、阶段和关联号。Host 内存诊断限 512 条及 24 小时，可按账号和对话清除。

## 验证范围

- 在指定测试机的独立 WSL 副本完成 Server lint、build、12 个专项文件 78 项及 desktop-route 另外 3 项。Windows 助手 npm run check 32 项通过。
- 先复现普通继续误回测试机、无目标状态、自动同意控制和缺失配对隔离，再验证修复。Web 使用 jsdom 控制器。Host HTTP、WSS 与模拟 SSH 设备覆盖同名窗口、10 轮继续、中途重开、离线时另一台零读写、显式切回、旧输入失效、重复操作只执行一次。
- 真实 Windows PowerShell 临时目录配对探针覆盖并发首次连接、写入前中断、写入后丢回包再重启 Host、两个账号交替 20 次、两个 Host、撤销、旧配对、证书与密钥不符、缺少登记、损坏配置及异常输出。仅在临时目录运行。
- WSS 双向 TLS、stdio MCP、模拟动作及两端重启后只读找回丢失回执探针通过。
- 未运行 Server 整仓 npm run check、模型、真实图形窗口、本机快捷键或部署探针。未接触在线桌面、真实配对、手柄分支及生产配置。共享 Windows 登录的分目录隔离无法防止有权任意读写该登录文件的进程。
