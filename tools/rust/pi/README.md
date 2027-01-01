# Pi 独立接入

`computer-use.mjs` 是按任务加载的 Pi 扩展。它仅调用本地 `computer-use` 可执行文件，不读取 SSH 配置，不向模型提供机器地址、口令或操作号选择权。工具名为 `cu_status`、`cu_inspect`、`cu_run`、`cu_receipt`、`cu_reconcile`、`cu_stop`。同一会话的工具调用依次执行。窗口读取可由模型同时提出，回包仍对应原调用。

## 宿主负责绑定和回收

1. 在已获授权的目标上，用配对的 Host 适配器创建 Provider 和会话。把任务的会话交给 `bindCli(session, {signal})`。V2 已打开的 Rust 会话可由可信启动器用 `selected.bindDesktopCli(binding, receiptId)` 接手。binding 必须为原绑定对象。交接后普通工具不能与 CLI 并行控制该会话。
2. 把返回的 `env` 和 `CU_CLI_BINARY` 绝对路径交给本任务的 Pi 子进程。不要写入用户配置、模型消息或日志。缺少这些变量，扩展不注册工具。Pi 和 Provider 同机可直接使用返回的路径。跨机需由可信宿主将本地命名管道通过已认证 SSH 转发至原任务的 Unix socket，保持令牌不变。测试使用已有 OpenSSH stream-local 通道，没有新增监听端口。
3. 在任务目录用 `pi --mode rpc --no-session --no-builtin-tools --no-context-files --no-extensions -e ./computer-use.mjs` 显式加载。模型和账号从 Pi 既有配置获取。扩展不修改用户平时打开 Pi 时的工具列表。脚本与 Windows CLI 放在同一目录即可，另需宿主先完成上述绑定。
4. 任务结束或取消后，启动器必须在 finally 调用 `await bound.close()`。分别核实 `confirmed`、适用的 `displayReturned` 和 Provider 退役状态。关闭本地转发与本任务子进程，保留原号未决记录。没有收到回执时不能重发写入。

## 动作顺序

先按名称只读观察，同名时按 ID 分别只读核验。编辑前对同一 ID 申请控制，使用最新视图和控件。一次动作后检查派发、效果、应用回读。只在前一步确证未派发且允许前台时考虑激活。像素点击使用实际收到的局部图，传入同一视图的 frame 和局部坐标，并跟随 waitChange。遇到未决停止输入。普通状态查询不会部署助手。

`fixture.mjs` 仅供独立模拟验证。它只有内存中的编辑框，不会访问真实桌面。模拟结果必须单独记录。
