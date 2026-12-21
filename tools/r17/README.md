# Windows 153 · 受管显示诊断的复核方法

本页仅对应首轮诊断。新接手请用[累计补丁和最新验证方法](managed/README.md)。

补丁基于 [Server a20f055](../../SOURCES.md) 的完整还原目录。在全新的副本应用 [server-a20f055-display.patch](server-a20f055-display.patch)，保留原候选快照。不要在交接仓根目录或生产目录应用。详见[本轮结果](../../progress/153/r17/README.md)。

## 环境和命令

仅限获准的 Windows 测试机，不在 Linux Host 或 WSL 执行。使用不含真实运行配置的隔离目录，Windows Node 22.23.5，按 Server 锁文件备齐 ws 8.21.3、typebox 1.3.36。将 [windows-diagnostic.mjs](windows-diagnostic.mjs) 复制到完整候选根目录并从该目录启动。诊断使用 Node 内置的 TypeScript 转换和本地模块解析，未启动生产入口。

```powershell
node.exe --experimental-transform-types --disable-warning=ExperimentalWarning windows-diagnostic.mjs
```

原版与补丁版分别使用全新目录。同一版脚本在原版上预期出现缺少诊断阶段的断言失败。读输出中的总数、失败数和每项记录。再从独立的补丁版目录核对修正。合成数据不能复制到真实服务或计分样本。

- 前 10 项用候选的工具注册中心和桥接层，使用测试专有的随机本机管道与模拟提供方。没有 Windows 登录或 GUI 写入实现。registered 场景通过故意报告助手不可用停在准备边界。
- 后两项使用新进程调用测试服务后退出，核对预约仍在、心跳超时或到期、归还。每次运行在 Windows 临时目录留下独立的合成 SQLite 日志和请求回执。
- `starts`、`ends` 为模拟客户端调用次数。`ssh` 是模拟助手连接的调用次数。`guiDispatch` 不能用于推断受管显示是否已启动。`lookup` 为新建代理对象按原号查询的状态。

## 相关回归

在同一平台独立目录按锁文件备齐 Vitest 及 jsdom 等依赖。下列十个文件对应[记录中的专项](../../progress/153/r17/results.json)。desktop-retained 包含一次本机只读 WTS 条件核对，使用临时助手包，不做 GUI 输入。单独的现场探测记录和本地模拟结果分别保存。

```powershell
$env:PI_COFFEE_MISHU = 'off'
$items = 'console','console-rdp','console-recovery','console-restart','console-service','job-display','retained','ssh','switch','runner-ui' |
    ForEach-Object { "test/desktop-$_.test.ts" }
node.exe node_modules/vitest/vitest.mjs run --maxWorkers=1 @items
```

本补丁不启动显示服务，不为作业登记，不修改许可策略。真实授权、独立退出事实及完整发布检查另行核实。
