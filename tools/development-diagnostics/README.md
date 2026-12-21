# 153 开发诊断案例

[对应报告](../../progress/153/diagnosis-20261220/REPORT.md) · [结果表](../../progress/153/DIAGNOSTICS.csv) · [测试交接卡](../../TESTING-153.md)

本目录保留 Windows 153 上用过的样本、独立像素核验器和组件对照。临时 Web 身份、原生线程、运行配置、私有证书、作业授权、答案和截图均不在交付包。所有程序在测试目录运行。独立核验与模型任务目录分离。没有操作系统输入脚本，样本也不向其他窗口发消息。

## 实机样本

在 Windows 的新建空目录使用 .NET Framework 4.x 的 x64 编译器。以下为 Windows PowerShell 命令。每个样本使用新的 32 位无连字符 GUID。文件名末尾的 2 对应最后一次独立像素核验时的编译物。

```powershell
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /codepage:65001 /target:winexe /platform:x64 /r:System.Windows.Forms.dll /r:System.Drawing.dll /out:CoffeeLab.exe CoffeeLab.cs
& $csc /nologo /codepage:65001 /target:winexe /platform:x64 /r:System.Windows.Forms.dll /r:System.Drawing.dll /out:FrameLab2.exe FrameLab.cs
& $csc /nologo /codepage:65001 /target:exe /platform:x64 /r:System.Drawing.dll /r:System.Web.Extensions.dll /out:ReadCrop2.exe ReadCrop.cs
```

| 程序和参数 | 样本行为 | 独立取证 |
|---|---|---|
| `CoffeeLab.exe <id>` | 创建两扇同名窗，各自使用不同的区域、颜色、随机码。按钮只改样本内的参数。含一个未暴露给控件树的绘制编号 | `challenge.tsv` 绑定区域和组合摘要，`visual.tsv` 记绘制编号摘要，`events.tsv` 记计数、参数、焦点、指针和新回执摘要 |
| `FrameLab2.exe <id> gdi` 或 `FrameLab2.exe <id> dx11` | 使用相同位置、区域和图案。随机起始标记每 1.35 秒变化。D3D11 先申请硬件类型，失败才申请 WARP | `device.tsv` 记录实际创建设备结果，`frames.tsv` 记录 UTC ticks、帧号、标记。若收到打印消息另记 `printed.tsv` |
| `ReadCrop2.exe <id> <sample> east` 或 `ReadCrop2.exe <id> <sample> animated` | 只解码当前样本目录中助手返回的图片文件，输出 JSON。文字匹配仅适用于本图板 | 验尺寸、底色、两个色块、区域外干扰色及绘制编号摘要或动态标记。没有打印消息时仅报告时间段匹配 |

1. 先在隔离 153 的获准通道发起带 `window` 的 `coffee_desktop.inspect`。本次调度在首次观察触发的显示服务健康后，复核原登录和 Explorer，再启动独立样本。首次目标标题由程序类型和新 ID 的前 8 位确定。样本只在已核实的交互登录下运行，实际使用临时普通权限任务启动后立即注销该任务。
2. 重名必须按返回的不同窗口 ID 重新观察。对每个目标提取“区域、核对码、颜色名”，用竖线分隔并计算 UTF-8 SHA-256，分别比较对应区域摘要。模型题不给操作步骤、ID 或答案。只允许读题范围内的窗口。控制请求另用 `requestControl=true`，必须看到有效设备控制回执才可能执行动作。
3. 文字用单独的 `ocr=true` 观察。样本目标格式为 LOT 加五位十六进制字符。忽略空白、统一大写后核对摘要。图形使用 `layout.tsv` 中窗口相对坐标的 `region` 和 `image=true`。首次按标题后续按已核实的 ID。保留回传原始字节，不能另行截屏。
4. 每次取图使用新的 32 位无连字符 sample。对动画，取图请求前后在 Windows 上将 `[DateTime]::UtcNow.Ticks` 的十进制数分别写到 `<id>/<sample>.before` 和 `.after`。把该次返回的原图字节存为 `<id>/<sample>.img`，比较传输前后摘要，运行 ReadCrop2。公开记录把标记替换为样本内摘要，核验后删除临时图片。不因应用在刷新就认定图片也在变化。
5. 样本各自超时退出，也可在本样本目录创建空的 `finish` 文件完成收尾。检查 `closed`、无残留样本和临时任务。核实原号的显示归还、原登录身份和原保护状态。样本变化、人工选择与模型独立结果分别记录。

## 不打开真实桌面的组件对照

`isolated-boundaries.mjs` 只在 Windows 153 执行。第一个参数为设备源码 `packages/desktop-runner`，第二个参数为同版 Server R4 的 `dist`，它使用所在构建的依赖。见[代码还原说明](../../SOURCES.md)。组件程序在自身目录旁新建独立日志目录。它不会调用设备启动器、输入驱动、Web、模型或真实作业。

```powershell
node.exe .\isolated-boundaries.mjs $deviceModules $serverDist
```

- 检索对照重放的是六个检索词，另带一个工具名对照。只在内存调整桌面别名，不执行检索结果。比较桌面工具命中和只读模式下的写工具可见性。
- 模拟按钮驱动只改内存数字。固定控件和窗口身份，分别改变最近输入时间、前台窗口和有无结果核验。每种情形有自己的状态与日志，绝不重复派发旧动作。
- 空窗口清单仅请求观察，不使用返回的启动引用。文档样本比较换行、文档观察器缺失和只有送达回执的保存请求。没有创建真实文档或提交保存证明。
- `audit-record.mjs` 复核已保存的脱敏证据、六项 CSV 与受测样本源码摘要。它不启动任何新的模型、应用或桌面连接。Windows 153 上运行时传入报告目录和样本源码目录。

```powershell
node.exe .\audit-record.mjs $evidenceDir $caseDir
```

默认不追加正式题、全量回归或设备切换。真实控制需要有效的独立操作授权。临时的内存对象不能给设备授权。
