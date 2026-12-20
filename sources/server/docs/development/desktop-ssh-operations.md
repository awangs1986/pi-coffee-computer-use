# Windows SSH 桌面候选运行与回退

本页为操作说明。未完成正式验证前保留现有线上配置。保护范围和协议见[桌面直连规格](../spec/desktop-ssh.md)。

## 准备制品

1. 在获准的独立 Windows 环境核实两仓提交、设备包版本及锁文件。设备仓 `packages/desktop-runner` 安装锁定依赖。完整 Windows 回归应同时提供 `COFFEE_ACCEPTANCE_PWSH`（已核验签名的便携 PowerShell）与 `COFFEE_ACCEPTANCE_OFFLINE_ROOT`（已核对摘要的 `bun.tgz`、`omp.tgz`、`ompwin.tgz` 目录）。仅给验证进程设置这两项。未提供时部分用例会跳过。
2. 运行设备包 `npm run check`。按用例名记录执行、跳过、取消与失败。便携编译、会话恢复、离线加载缓存及窗口归属必须实际执行。0.5.6 的 153 样本为 102 通过、零跳过，后续按适用清单核对，不能固定总数。
3. 以 Server [ssh-packages.ts](../../src/host/desktop/ssh-packages.ts) 的主备文件名为准。在新的空目录分别输出制品。0.5.6 对应 `python3 pack-windows.py coffee-056.zip` 和 `python3 pack-windows.py hcu-056.zip --hcu`。核对两份压缩包及各自 `files.json` 的 SHA-256，核对 `ssh-wire.mjs` 与同版设备文件。保留旧包。
4. 按 [components.ts](../../src/host/desktop/components.ts) 核对运行组件及适用平台。主路需固定的 Bun 和 Oh My Pi 归档，备用使用受限微软提供方。离线 Node 制品与执行验证的 Node 版本分别记录。组件不得从用户工作区解析。
5. Server 专项覆盖解释器、离线资源、传输、许可、停止与回收。通过真实 SSH 等待问候后再发送第一帧，分别记录主备是否收到授权、观察和停止回执。Windows 本机管道不替代此项。Server 整仓另按[验证工作流](verification-and-release.md)在兼容的独立环境执行。

## 开启与核对

配置 COFFEE_DESKTOP_ASSETS 指向受保护的离线组件目录。精确灰度用 PI_COFFEE_DESKTOP_SSH=registry，并用 PI_COFFEE_TOOL_REGISTRY 的账号/任务=observe 或 control 选择范围。先只读，实际编辑前需本轮授权。all 只用于后续获准扩大范围。没有手动分享需求时可以不设置 PI_COFFEE_DESKTOP_BIND 和 PI_COFFEE_HCU_BIND。纯 SSH 无需启动设备监听，旧 WSS 初始化失败不会导致 SSH 直连失效。已有手动分享需要保留对应绑定。不得将裸配置值、原始调用和屏幕内容写到公开工单。

首次请求从指定任务发起。核对同一目标代号、SSH 直连、窗口、权限、诊断编号和最近核验时间。助手离线时只检查同一台电脑。操作结果未知时用原任务查回执，不再点击。无可用桌面时停止该组，保留命令和文件通道。

## 专用机无人登录时的接入边界

[七种会话状态与受管提供方配置](windows-session-manager.md)。默认部署保留无人登录诊断。现有 SSHME 密码或控制请求均不能打开无人值守登录。单机受管环境可由管理员通过 Host 构造参数注入同一个 `managed` 实例给 DesktopBridge 和 HcuTransport。实例仅代表一份 `ConsolePermit`。仅在授权有效、目标未变且主路径明确返回 `desktop_login_required` 时调用提供方。准备和二次检查合计最多 30 秒，有效期不得超过助手的两小时上限。运维方应按用途设置更短有效期。

提供方须独立校验专用身份和实际登录实例，监听撤回，处理取消及超时，保证 Host 崩溃后租约仍会到期。归还只限同一申请号，禁止关闭借用会话或丢失未保存工作。释放回执丢失时保持隔离，由运维核实。上层不得复制授权对象以延长使用。提供方接入前须另行确认授权和收尾约定。内置模拟用例只校验该接口，无法代替无人登录起步的 153 实测。

## 收回与回退

1. 先冻结该任务的新写入，用现有 withdrawToolRegistry 接口停止主、备派发。按原任务核对最后一次写入和本地急停。旧执行权未确认失效时禁止用另一套程序重做操作。
2. 移除灰度范围时同时核对 SSH 和工具注册中心选择。保留旧 WSS 绑定、用户配对、操作日志、制品与配置备份。经批准的维护窗口内回退到已验证的 Server 提交，重启前复核运行任务。旧 WSS 也必须使用新的用户授权。
3. 分别演练空闲、等待授权、图像传到一半、断网、已执行但回执丢失。保留两个提供方的停止记录与应用侧计数。确认旧客户端只在原范围内工作，其他账号、正在运行的对话和文件传输未受影响。
4. 真正发布前须通过新鲜检出检查、独立 A/B 和真实回退验证。按发布流程升级 Server 版本并保证 GitHub、Gitea 同提交。核对发布身份、静态资源、真实 UI/API、插件版本和 MISHU 不可派发。MISHU 专项不进入发布检查。

## 五种状态的隔离回退演练

在已获准的 Windows 隔离测试目录运行 `npm test -- test/desktop-rollback.test.ts test/desktop-handoff.test.ts test/desktop-runner-ui.test.ts test/desktop-receipt-fence.test.ts`。需 Node、OpenSSL 和系统 tar。命令与文件往返另使用 COFFEE_ACCEPTANCE_PWSH 指向已核实的 pwsh。另测传输时，指定 COFFEE_ACCEPTANCE_OFFLINE_ROOT 为已核验的离线资源目录，运行 `test/desktop-offline-assets.test.ts`、`test/desktop-components.test.ts`、`test/desktop-delivery.test.ts`、`test/desktop-ssh-windows.test.ts` 和 `test/desktop-shell.test.ts`。

演练在临时目录内为旧版 coffee-032.zip 配对，保留独立作业预约，再调用 Host 的 withdrawToolRegistry。分别覆盖空闲、等待控制确认、图片分块传输中、断线后未确认停止、保存已执行却没有回执。停止与归还均确认才重新打开手动 WSS，只读观察后核实停止。保存结果未知时另核原操作号，继续阻断提交。释放回包丢失单测应返回 confirmed=false。

测试使用回环 TLS、真实旧客户端模块、模拟桌面及提供方、临时文件和本地传输替身。没有改动真实配对、已有安装、Windows 登录或生产服务。真实 Web 历史重开、原生桌面、现场 SSH、Linux 租约及真正的发版回退仍须单独验证。

即使 Registry 先于撤回关闭，也应保留未决任务的原代次信息。Host 重建后尚无会话时，撤回按账号及任务查未决操作，使用原登记许可和原申请号只读复核归还结果。恢复前保留 `desktop-writers`、操作日志及管理请求记录。缺少停止确认时保持隔离，不能靠经过一段时间、重复撤回或删除摘要认定已停止。
