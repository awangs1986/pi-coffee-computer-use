# PI Coffee R14 · Windows 0.9.2 RC2

**适合单个测试 Work 灰度，暂缓全量切换。** Provider 0.13.0，设备助手 0.9.2，Cua Driver 0.84.1 Windows x64。原有 Linux 和 macOS 助手保留 0.12.0 握手。R14 设备 ZIP 内置 Cua、UIA、Node 和许可，用户无需另装驱动。上游 Cua 版本为预发布版。

## V2 接入

1. 使用 PI-COFFEEV2 的独立检出，基线为 `42d0e85de84191234bd33a0530cdf170b34185a6`。先在测试环境执行下列命令。完整补丁包含新版 npm 包和锁文件，不要叠加 R12/R13 补丁。已在 R13.2 上开发的同事可对照两个完整补丁合入增量，保留各自的业务改动。

   ```sh
   git apply --check /path/to/PI-Coffee-R14-V2-42d0e85.patch
   git apply /path/to/PI-Coffee-R14-V2-42d0e85.patch
   npm ci --ignore-scripts --no-audit --no-fund
   npm run lint
   npm run build
   ```

2. 把 `coffee-092.zip` 原样放到已有 Host 的 `COFFEE_DESKTOP_ASSETS` 目录，保留既有显示服务和其他平台依赖。Host 需能用 OpenSSH、已核实的主机指纹和既有 Runner 配置建立连接，密码认证沿用 sshpass。保持设备授权和原有模式。只给 `PI_COFFEE_DESKTOP_TASKS` 中指定的测试任务启用新版。检查 `PI_COFFEE_DESKTOP_SSH` 是否已在该隔离环境启用。
3. 用户端普通消息和状态查询不启动 GUI。首次 inspect 通过目标绑定的 SSH 核对版本及 SHA-256，缺失或损坏时在设备暂存、校验并切换。运行时再次握手。保留原登录，交互工作进程通过私有管道交换请求。线上已有 RDP 接续注册继续使用 `prepareDisplay`。
4. 保存前，由可信任务控制器通过 `coffee.desktopWork(scope,task).expectDocument({path,expectedText})` 提供绝对路径和预期内容，或传 sha256。没有可信目标时 Ctrl+S 返回 `file_target_required`，不会发送按键。按路径重开还需 Host 的 `initializeTurn` 提供 `documentExecutable`，指定受信的编辑器绝对路径，程序须接受单个文件参数。启动器将工作交给其他进程时无法确认新实例。不要向模型提供设置路径、启动进程或填写证据的工具。
5. 同一轮读取保存的 operationId，等磁盘核实通过后重新观察。多标签窗口检查 `documents`，只在可证明选中目标时关闭文档。整窗关闭会被拦截。文档关闭与进程退出分别核对。由 Host 调用 `work.reopen(operationId)`，Agent 重新观察后再由 Host 调用 `work.verifyReopenedText(operationId,{openedPath,ref})`。只有路径、摘要、新进程、新窗口和完整控件内容一致才认定重开。未知输入停在原操作号，禁止换驱动补发。
6. 最后确认 Agent 收到必要的资源提醒、同任务能查到错误事件、助手停止和显示归还。切换前只需补一条真实网页任务，覆盖新包同轮保存、保留其他标签、重开验证与停止。无需再跑原执行器 A/B。缺少证明的场景详见随包 151 报告。

## 回滚

停止该测试任务接收新写入，核对未决记录并确认设备控制与显示已归还。将测试环境的 V2 代码、Provider、依赖锁和制品目录一起恢复到原版本，保留设备原有授权和操作记录。不得删除未决标记或在旧版重放。同版损坏副本在设备目录中独立保留，供核实后处理。

## 构建定位

本仓 `tools/r14/build.mjs` 在 Windows 上核对固定的 R13.2 npm、完整补丁、官方 Cua ZIP 和签名 Node 26.14.0 文件，另需 Node 许可。输入名分别为 base.tgz、base.patch、cua.zip、node.exe、LICENSE.node。执行 `node tools/r14/build.mjs <input> <new-output>`，生成设备 ZIP、Provider、pins.json 和文本补丁。完整交付补丁还包含 vendor 下新版 npm 文件的 Git 二进制差异。外部输入摘要及路径以构建脚本为准。

本包的 R14 说明优先于 V2 补丁内保留的 R12 历史说明。Host 复用既有的 Work、报告、显示及 POSIX 代码。原 Windows 依赖包仍含历史资源，R14 的桌面操作不启动旧驱动。
