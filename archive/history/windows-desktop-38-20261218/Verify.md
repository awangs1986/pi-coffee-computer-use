# 可重复核验记录

## 输入与隔离

两仓独立构建，生产 Linux 主机只处理源码、Git、制品及报告。测试在已配置 151 的隔离工作目录完成。Windows 侧只做语法、类型和编译检查。浏览器运行在 WSL 内的无头 Chromium，连接回环模拟服务。没有用模拟数据控制 151 的 Windows 桌面，没有向 153 提交操作。合成样例均在临时身份下运行，不从真实项目或其他用户获取素材。

项目没有单独的 `docs/agents/feedback-loops.md` 及关联 `test-cases.md`。本次用包脚本、[执行方案](docs/development/desktop-session-visual-plan-20261218.md)和 [153 手册](docs/testing/tool-registry-153.md)作为执行依据。以后可用 `/setup-feedback-loops` 固化现有入口。

## 已走通的公开路径

| 实测 | 观察与反例 | 证据 |
|---|---|---|
| 目录与调用 | 受控查找返回 200，无效会话返回 403，越权或跨轮句柄被拒绝。空查询、超长和超上限均拒绝。冷启、复用、回收及再次启动分开计数 | [HTTP](evidence/http.json) |
| 备用与留存 | 三个独立接收端，拒绝时不切换。513 条只留 512，其他账号和会话读到零条，过期为零，清除后未知回执仍在 | [路由与诊断](evidence/routes.jsonl) |
| 实际 Codex CLI | 0、10、100 项及恢复后的固定工具定义均为 336 字节，摘要相同，未用模块加载数为 0。读取、运行各 3 次。两轮语义操作四个检查点为零图，压缩后累计 1、2 个标准输入图块。三种非 GUI 空负载边界样本没有执行标记 | [CLI](evidence/codex.txt) |
| 实际 Pi 扩展 | 新建、继续、Handoff 后和重开共 4 轮，分别改一次模拟开关并读回。3 次旧视图拒绝，图片及采集数均为零。另测两种入口和两种模型能力，共 4 组图片用例 | [Pi](evidence/pi.json) · [单文件](evidence/single-runs.txt) |
| Web 与 Host | 真实无头浏览器经 Web、Host 连接合成设备。兼容入口走测试机、SSHME、独立分享，工具箱入口走测试机、SSHME。没有向真实窗口发送输入 | [5 条浏览器链路](evidence/browser.txt) |
| 设备公开调用 | 两个同名窗，显式选中一个，补页后只改一次。识字限长，图片数零。重复图省略，视图失效后写入为零。模拟一次点击丢回执后不重发，锁屏后不再读窗 | [调用方](evidence/device-observation.mjs) · [实测](evidence/device-observation.json) |
| 帧和缓存 | 实际等候超过 15 秒再点击，得到 stale_frame，点击零次。超过 60 秒的 since 基线被淘汰，换来源后重新取图 | [计时结果](evidence/expiry.json) |
| Windows 静态核验 | 8 个 PowerShell 文件解析成功，编译 VisualGuard、CoffeeSession 和 StopPanel，解析出 Windows OCR 类型。未打开真实窗口，未运行实机 OCR | [静态核验](evidence/windows-static.txt) |
| 设备打包 | Node 设备测试 54 项通过。两个 0.4.1 包按锁文件在测试机生成，回传后核对摘要，Server 内置包一致 | [设备结果及摘要](evidence/device.txt) |
| 预检和总判分 | 4 项评分夹具检查通过。缺 32 项资格记录及 7 项适用性评审。A 组缺原生同机资格。正式 42 对没有开始 | [校准](evidence/operator.txt) · [候选](evidence/candidate.json) · [总判定](evidence/verdict.json) |

## 材料布局

`evidence` 存脱敏回执、计数、独立样例及本轮变异清单。脚本只有在隔离环境、按对应版本和依赖准备好后才可运行。资料不包含实际登录、模型服务配置和私有屏幕。原始测试日志包含临时标识，交付仅保留能证明结论的部分。

- 独立调用脚本按同级 `server/`（已构建的 Server）和 `device/`（已安装依赖的设备包根）读取。浏览器的 registry-web.mjs 位于评测目录的 scripts 下，旁边关联当前 Server 的 dist 和 node_modules。保持该外部评测脚本与仓库自己的 lint 输入分离。
- 单项评分先由 `node scripts/desktop-score.mjs score` 处理独立记录。总评不从自述或本次合成记录生成真实通过项。候选与总判定分别执行 candidate、verdict。原生 A 缺实际 153 入口时，不能以浏览器、Pi、其他测试机或 Coffee 代操替代。
- 对照时保持两组相同的服务器端 Codex CLI、gpt-6.1-terra、medium、standard、显示及应用初态，153 不装模型。获批后先做资格检查，保留真实首试。付费上限、并发和停止条件独立审批。当前没有启动该批次。

### 浏览器稳定性与单文件复测

最终 Server 同时运行两组浏览器探针时，旧入口的测试机、个人协助各有一次等待失败，另一个通用语音通知用例也超时。改为独立串行执行原脚本后，桌面 5 条链路与通用浏览器 18 项全部通过。未更改断言和产品时限。单独通过提示并发负载值得跟踪，不能由此确定每次失败的根因。

整仓的另两项失败也保留原结果。Pi 用例在 15 秒的轮次结束检查中未满足预期，Fork 准备返回 running。最终提交分别以原测试文件复测，合计 20 项全部通过。详见 [原检查与复测记录](evidence/full-and-repeat.txt)。
