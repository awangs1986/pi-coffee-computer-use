# PI Coffee · DXGI 直取验收

2026-12-16 UTC · 用户授权的 Windows 电脑 164 · NVIDIA GeForce RTX 5070 Ti Laptop GPU · 2560 × 1600，60 Hz · PowerShell 7.6.4

**结论**　显示器保持点亮时，DX11 Flip 与 DX12 均可通过 DXGI 取得画面。本次六组共校验 48 个不同的正确帧，未使用 WGC、PrintWindow 或截图文件。未要求亮屏，也未修改电源计划。

## 结果

| 采集接口 | 渲染路径 | 验证通过 | 首帧 | 第 8 帧 |
| --- | --- | ---: | ---: | ---: |
| DuplicateOutput | DX11 Flip | 8/8 | 23 ms | 351 ms |
| DuplicateOutput | DX12 | 8/8 | 15 ms | 346 ms |
| DuplicateOutput1 | DX11 Flip | 8/8 | 20 ms | 349 ms |
| DuplicateOutput1 | DX12 | 8/8 | 22 ms | 334 ms |
| 助手 0.3.0 原版图形库 | DX11 Flip | 8/8 | 71 ms | 429 ms |
| 助手 0.3.0 原版图形库 | DX12 | 8/8 | 56 ms | 405 ms |

时间为每组单次实测。前四组从复制对象创建后开始计时，最后两组从调用原版库之前开始，每帧都调用一次原版库。因此不能直接用两者的差值评价性能。第 8 帧时间为累计时间，不是单帧延迟。

独立 Demo 在全屏测试窗绘制随机标识和帧序号，每位都配有反色校验。只接受正确标识、递增帧号和递增的实际呈现时间。DXGI 仅有鼠标更新时会跳过。原版库测试使用同一图案校验，库内部过滤无实际呈现的帧，外层使用本地读取时间和图案序号核验。只在内存中校验，不写图片。

反例将测试窗缩到 2320 × 1390，窗口覆盖核验在采集前拒绝，零帧通过。日志中的 FAIL 和退出码 2 在这个反例中是预期结果。

## 适用范围

限当前硬件和自有无边框全屏测试程序。未测试独占全屏、真实产品游戏、HDR 或多屏组合。原版库只调用 OutputCapture.Capture，未启用整个桌面服务或通过网络传送画面。

另一台 RTX 2060 SUPER 测试机的对照显示，输出关闭时反复等待新帧超时。让测试窗在各次采集前确认显示器点亮后，原版助手四次都报告 dxgi。两台机器的结果分别计数，没有对 164 强制熄屏。

## 判读依据

- [微软显示器电源状态定义](https://learn.microsoft.com/en-us/windows/win32/power/power-setting-guids)
- [微软帧信息说明](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/ns-dxgi1_2-dxgi_outdupl_frame_info)
- [原版助手源码](https://github.com/awangs1986/pi-coffee/tree/780590c9eec531fb8e7785a2c91518c282db1765/packages/desktop-runner)

原版 CoffeeGraphics.dll SHA-256 为 9A7324F7244AAD7996139D3716BADA2AA55B3444F6AE8C58F4FE3CB1961AFC59。