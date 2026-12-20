# Windows SSH 桌面候选运行与回退

本页为操作说明。未完成正式验证前保留现有线上配置。保护范围和协议见[桌面直连规格](../spec/desktop-ssh.md)。

## 准备制品

1. 在已核对的 pi-coffee 提交内进入 packages/desktop-runner，按锁文件安装依赖，运行 npm run check。使用 python3 pack-windows.py coffee-052.zip 和 python3 pack-windows.py hcu-052.zip。脚本输出每个引导包内 files.json 的 SHA-256。
2. 两个包随 Server 的 packages/desktop-runner 目录分发。将包摘要及脚本输出同 src/host/desktop/ssh-packages.ts 校对。Server 的 ssh-wire.mjs 取自同版设备包，两份内容应完全一致。新版本使用新名称，保留 032、041、050 和 051 制品。
3. 将独立组件目录交给发布流程，按 src/host/desktop/components.ts 的文件名、长度和摘要核对。主入口用 node-22.23.2.exe、bun.tgz、omp.tgz 和 ompwin.tgz。备用增加专用的 computer-use-windows-provider.exe。按原许可证保留第三方声明。任何组件都不能从用户工作区解析。
4. 运行 Windows 设备端检查。COFFEE_ACCEPTANCE_OFFLINE_ROOT 仅供隔离测试，指向该次组件目录以执行真实模块加载和缓存检查。运行 Server 的 desktop-ssh、desktop-ssh-windows、desktop-offline-assets、desktop-delivery、desktop-components、desktop-runner-ui 等回归。检查完整链路仍须覆盖原有 Host 平台要求，不能跳过内核文件锁或将测试结果改判。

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
