# Windows 17 · 独立作业显示服务

本目录服务于一次已获准的 Windows testing 原登录试验。仅支持一个独立登记的 Windows 人工客户端，经直连 TCP 3389 使用系统 mstsc。由运营方确认人工来源完整、各端时钟一致、允许在正常断开后使用独立的受管连接。多人、多站点、网关、主动锁屏、接管、身份不明或无法证明全部人工退出时禁止准入。个人 SSHME、空机和健康物理控制台各有独立流程。

本包不含任何授权记录、运行配置、账号、认证材料、题面或目标地址。仅在批准的隔离部署中接入。Host 和运营端使用可信服务身份。模型及任务子进程必须由部署环境隔离，不能写作业目录、服务管道、审批或预约日志。目录权限不能防止拥有同一 UID 且不受隔离的任意进程。没有外部隔离、独立授权或可信观察通道时保持关闭。

## 构建与边界

- Host 由含本补丁的完整 Server 构建。运营端独立包只包含下列入口及其依赖，不含 Host 或模型。Node.js 至少 22.19，依赖内置 SQLite、Linux 原生内核模块、OpenSSH、Xvfb 和 xauth。使用已配置的 Work Runner 及已核实的主机身份。既有 Runner 使用口令时还需 sshpass。153 上需有与候选一致的 0.5.6 主包。此版没有验证干净设备首次安装或替换旧进程。
- 私有 runtime 采用 Debian 13 amd64 的 FreeRDP 3.15.0+dfsg-2.1+deb13u3，原包来源和摘要在 runtime/packages.json。保留动态库相对软链接，宿主需提供匹配的系统动态库。部署目录须为绝对真实路径，不含空白和冒号，属可信服务身份或 root，组和其他人不可写。只有 FreeRDP 子进程使用该库目录。独立包不向系统路径安装任何文件。
- 作业目录、Runner 目录、每台物理桌面唯一的长期预约目录均为不同的服务私有绝对路径，目录 0700，普通文件 0600，无符号链接。作业目录下的 console.sock 全路径最多 103 字节。每次作业使用新目录，不能更换长期预约目录绕开待核实记录。

## 运行顺序

1. 运营方选择已获准的具名项目任务，核实实际代次和唯一 Windows testing 目标。登记与 Host 共用 PI_COFFEE_SESSION_DIR 和唯一的 PI_COFFEE_TOOL_REGISTRY，后者值为 `<scope>/<task>=observe`。scope 不得为空、default 或目录别名。仅接受 `<sessionDir>/<scope>/runners`。不读取默认测试机。
2. 人工客户端正常连接时，运营端从私有目录读取 request.json。其顶级字段只允许 runnerRoot、journalRoot、permit、display、client。permit 含 scope、task、generation、identity、expiresAt，截止时间为未来两小时内的 Unix 毫秒。display 含 host、user、domain、fingerprint、display，依次为与 Runner 相符的 IPv4 和用户、域、经独立核实的证书 SHA-256 十六进制摘要、专用的空闲 X 显示号。client 为实际工作站名。运行 `node dist/src/desktop-register.js <作业目录>`。核对活动且解锁的 WTS 登录、外壳和最近一次登录或重连事件，写入一次性 job.json。该文件记录事实，不签发许可。
3. 独立运营方审核后，通过受保护的通道提供 authorization.json。该记录只含 job.json 的 permit、retained、job、client、registeredRecord 及独立决策 source、allowReconnect、complete、revoked、userLocked、takenOver。仅接受 operator 来源，确认许可有效、人工来源完整、无撤销、无主动锁定、无接管。审批方负责在条件变化时撤销记录。工具、观察器和测试夹具无签发权限。
4. 以专用 Host 模式运行对应 Server，使用 `node dist/src/main.js host`。除上述两个变量，还需 PI_COFFEE_DESKTOP_JOB_ROOT 指向作业目录，PI_COFFEE_DESKTOP_SSH 为 registry，PI_COFFEE_TOOL_ISOLATION 为 on，PI_COFFEE_MISHU 为 off。不要混用旧控制台配置、手工监听或另一套托管源布局。Host 写入唯一的 host.json。核验该任务实际加载的接收器、主备提供方、唯一目标、服务身份和代次。此时勿提前发起窗口观察。
5. 在登记的人工客户端工作站使用 watch-client.ps1。参数 Job 来自登记，ClientProcessId 为原 mstsc 进程，Server 为已核实的地址。将其标准输出通过经认证、独占的运营通道传给监督程序。已登记进程、活动 TCP 连接和客户端名都须匹配。进程真正正常退出且无剩余活动连接后仍需连续报送。最小化、网络掉线、进程崩溃、管道中断都不能证明人工关窗。
6. 由部署方以两个相互独立的继承式 FIFO 启动 `node dist/src/desktop-supervise.js <作业目录> <runtime目录>`。FD 3 是专用一次性认证输入，FD 4 是上述观察流。认证材料不得从模型、SSH 配置、日志或命令行复制。FD 3 只转给显示服务，FD 4 只转给独立观察器。监督程序创建无 TCP 监听的独立 X 显示和临时 Xauthority，随后启动观察器与服务。收到 operator_display_armed 并核实全部条件后才可进入人工退出阶段。
7. 独立观察器从 Windows 助手的受校验脚本和会话事件中核实登录、外壳及工作站。登记的 21 或 25 事件后须紧接同一会话的 24 事件，客户端退出时间相差至多 10 秒，须有两次相符的断开采样。心跳按序到达，间隔不超过 5 秒。批准的退出证据由观察器产生，心跳不能刷新首次准入的 30 秒期限。观察流须持续到归还。
8. 收到 exit_observed 后，具名任务才通过候选工具对获准应用首次 inspect。显示服务只接受登记 Host 的内核 UID、PID 和启动时刻。原登录和断开事件再次核对两遍后，才可能发起一次独立的受管连接。真正的助手交互仍走原通道。这里仅开放观察，不授予窗口写权。
9. 确认业务结束后按原任务停止，核实原号回执。服务也处理失联、过期、撤权和 SIGTERM。只关闭自建客户端，不注销借用登录。客户端结束后，核实原登录、原外壳、非控制台、断开且恢复锁定。结果不明时保留预约，不重发。监督程序收尾时停止自建进程组，尝试清除临时 Xauthority。异常退出或存在其他运行文件时由运营方核对残留。

## 回执与回退

运营端执行 `node dist/src/desktop-receipt.js <原作业目录>`，无需已启动的服务或尚未过期的许可。只读核对原 Host 申请和 SQLite 预约，保留长期目录和原申请文件。jobRef 和 requestRef 为截短摘要，服务事件和退出观察按 jobRef 关联。日志不得夹带注册文件、原始申请、认证信息或桌面内容。

| state | 结论 |
|---|---|
| not_sent | 同号未送达记录成立且无冲突的预约 |
| not_started | 服务在连接器启动前明确拒绝，空实例记录已归还 |
| returned | 同号借用预约已归还，外壳摘要匹配。另核对健康、启动、真实显示与操作端退出证据 |
| unknown | 无法确认，退出码 2。若有 recordedPhase，它只记录历史阶段。禁止更换申请号重试 |

新模式默认关闭。已归还后停用该作业的独立部署即可。缺少证据或进程异常退出时保留私有现场，待运营方核清原预约和自建进程。不要删除预约库、重新登记同一试次、复用退出记录或将请求切往默认目标。真实验收仍需独立保存首次观察、持有、失联、到期、停止、原登录留存和保护状态的事实。单一回执不能代替全部证据。

## 接单时原登录已经断开

运营端为已获准且原登录仍在的具名任务登记 `mode: "resume-disconnected"`。沿用上文的 Runner、作业目录、预约日志和证书校验。request.json 用 mode 字段取代 client 字段。登记程序实时读取 WTS，要求原登录、外壳、已知锁状态及最近一次断开事件完整可辨。事件可以早于任务。观察仍会检查目前是否断开，RDP 服务按正常 NLA 认证接回原登录。

此模式的 authorization.json 绑定 job.json 中的 mode、permit、retained、job 和 registeredRecord，运营授权字段为 source、allowReconnect、revoked、takenOver。仅在适用许可确认允许恢复、无人接管、决策仍有效时启用。授权应来自已有的无人值守设置或独立运营控制。Host 和部署进程沿用上文启动方式。监督程序只需要 FD 3，等待 operator_recovery_ready 后允许首次观察。服务在启动前再读取同一个断开会话，连接、登录、外壳、事件或权限发生变化即停止。结束后要求原会话恢复断开和锁定。服务事件中的 mode 字段记录实际采用的入口。

人工客户端退出试验使用前文的 FD 4 和独立观察器。没有活动原登录、当前处于物理控制台、设备已重启或登录归属不明时，本模式无法接管。

若正常认证后 Windows 正在切换会话，服务只在准备阶段有界复查暂时缺失的 WTS 元数据。已知不同的登录、外壳和客户端立即拒绝。启动未能就绪时，服务结束自建客户端并检查原会话。只有确认同一登录和外壳仍在、已断开且锁定，原申请才可记为已归还。其余情况保留未知，查询原号。
