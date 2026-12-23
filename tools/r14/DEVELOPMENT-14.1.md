# PI Coffee R14.1 · Windows P0–P6 开发候选

设备助手 0.9.3，Provider 0.13.1，Cua Driver 0.84.1 Windows x64。基线为 R14 RC2。此包用于接入和验收，未发布到生产。P7 的正式 V2 集成、实机签收与旧制品拆分仍待进行。

## 接入文件

- `coffee-093.zip` 放入隔离 Host 的 `COFFEE_DESKTOP_ASSETS` 目录。设备按绑定的摘要校验、安装并握手，用户无需安装 Cua。
- `PI-Coffee-R14.1-V2-42d0e85.patch` 对应 PI-COFFEEV2 的 `42d0e85de84191234bd33a0530cdf170b34185a6`。内含 Provider、依赖锁和 V2 改动。仅在该基线上应用一次。已合并 R14 RC2 的环境应对照差异接入，不叠加完整补丁。
- `pi-coffee-desktop-provider-0.13.1.tgz` 为独立接入方提供同版依赖。保留当前显示服务、授权及回执目录。0.9.3 的设备文件无旧执行器，Host 的历史依赖仍用于旧显示探测。其他平台设备版本保持 0.12.0。

## 从 Work 交付文件

普通任务明确指定单个本机绝对文件路径时，V2 可从“打开”“编辑”“另存为”等请求中提取文件目标。路径中含空格时使用引号。多路径、歧义或非本机路径不自动绑定。此解析只提供核验对象，不能授予程序启动或编辑权限。

应用未打开时，首次观察会返回应用候选 ID。对 ID 申请控制后，使用单次 launchRef 启动，随后重新观察。系统解析安装信息、文件关联和已有实例。启动器移交给已有进程时，只登记能确认归属的进程。

任务控制器也可使用已有的 `coffee.desktopWork(scope,task)` 接口。以下操作仅供受信 Host 使用。

- `expectDocument({path})` 绑定目标，可额外提供 expectedText 或 sha256。仅确认磁盘字节变化时返回 file_changed，匹配预期时返回 disk_verified。另存为出现覆盖提示时，由 Agent 依据用户意图决定如何处理。
- `reopen(saveOperationId)` 在原文档关闭证据成立后按原路径重开。默认取系统文件关联，仍可由受信初始化器指定编辑器。重新观察后调用 `verifyReopenedText(saveOperationId,{openedPath,ref})`。同一进程、同一窗口复用也要核对新标签事件和文件内容。截断文本不能通过完整内容核验。
- `commandLaunched(eventId,{pid,sessionId,createdAt})` 交给可信命令启动器，createdAt 使用 Windows UTC .NET ticks 十进制字符串。没有可信身份时只记未知。普通 runner.exec 输出无法证明任意子进程归属。已有登记接口 register、retain 继续可用。
- 结束前由 `coffee.finish(scope,task)` 汇总仍在运行的进程并送达提醒，任务结束后保留未关闭原因。故障可用 `work.report` 补充说明。在测试服务器设置中的“桌面任务错误报告”输入事件号，查询当前账号已打开 Work 内的脱敏系统事实和 Agent 补报。

## 恢复与降级

断线或驱动退出后从只读观察开始。按原登录和桌面外壳核实身份，停止旧写入者，重新获取视图。受管显示仍依赖原先获准的 RDP 接续注册。不同登录、接管、撤权或停止结果无法核实时停止输入。没有新授权不能把新登录当成原会话。

Host 和设备分别保存操作记录。原任务重新观察时查询未决操作，先持久化可核验的证明，再确认双方一致。确认消息丢失可以重复对账，禁止补发操作。仅有新文件而无预先绑定的内容证据时，不能据此解除一笔未知写入。旧记录不清除。

默认只有 Cua。后台明确未派发时可按授权提示前台路径，必须重新观察并使用新引用。不打扰模式禁用前台。WGC 只读取图和特殊 UIA 接口未注册。后续由真实 REPORT 决定是否接入。

## 构建与交付范围

Windows 构建机执行 `node tools/r14/build.mjs <input> <new-output>`。同一输入目录中提供 R13.2 Provider（base.tgz）、R13.2 完整补丁（base.patch）和 R14 RC2 设备包（coffee-092.zip），摘要由脚本核对。只从旧设备包复用固定 Node、Cua 与许可文件。Windows 源码、动作策略和回执逻辑取自当前树。构建器输出的文本补丁需与 vendor 里的新版 npm 包一起用，交付包中的完整补丁另含 Git 二进制差异。

仅在隔离任务中进行 P7 验收。回退前停止新写入、查原操作号并核对桌面归还，整套切回原版本。当前候选不替换现网配置。
