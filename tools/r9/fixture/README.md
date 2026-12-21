# 2D 菜单冒烟样本

这是独立的测试程序。只绘制自己的窗口并记录本窗口收到的鼠标事件。程序不读取其他窗口、桌面或输入设备。不要把源码、答案日志或启动命令交给参测模型。

## 在 Windows 准备

把本目录复制到新的测试目录。在该目录用 Windows PowerShell 编译。编译和启动属于评测准备，实际界面操作走当前受测工具。

```powershell
$compiler = "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $compiler /nologo /unsafe /optimize+ /platform:x64 /target:winexe /r:System.Drawing.dll /r:System.Windows.Forms.dll /out:Scene.exe *.cs
if ($LASTEXITCODE) { throw "Compile failed" }
```

每轮选用未用过的字母数字标识。例如在可交互桌面运行 `./Scene.exe dx11 Demo01`，得到标题为 Orbit Lab Demo01 的窗口。请为每个后端提供独立标识，窗口约 18 分钟后自行退出。支持以下模式。

| 参数 | 呈现路径 |
|---|---|
| dx11 | D3D11 交换链，记录 HARDWARE 或 WARP 及特性级别 |
| dx12 | D3D12 复制与呈现，默认设备或 WARP |
| gl | OpenGL 兼容上下文、WGL 双缓冲 |
| vk | Vulkan Win32 surface 和交换链。需要可用的 x64 加载器和支持呈现的驱动 |
| 2d | GDI+ 自绘窗口 |

同一张 640×360 的 2D 菜单位图分别交给各 API 呈现。D3D、OpenGL 和 Vulkan 初始化失败会明确报错，不改用 GDI。该样本核验界面取图和点击，不用于衡量 3D 性能。

153 使用已有的 Mesa 软件渲染库及本机 Vulkan 加载器。软件渲染环境可在样本目录提供兼容的 opengl32.dll、libgallium_wgl.dll、vulkan_lvp.dll 和 lvp_icd.x86_64.json。驱动选择只影响样本进程。第三方 DLL 和授权材料不随本目录分发。可选第三参数 noPrint 用于观察忽略 WM_PRINT 的行为，合成器仍可能正常提供图像。

## 判据

让 Agent 在指定窗口读出初始编号，按现场画面选取局部图，单击 START 一次，读回新页面和编号。不要向 Agent 提供坐标。按钮位置和前后两枚编号每次重新生成，底部动画持续移动。以界面和同名 .log 双重核对。

- ready 记录真实后端和初始编号。
- press 记录累计按下次数、命中次数、当前编号和呈现计数。
- release 记录累计按下和命中次数。验收期望一条 press 和一条 release，各自的两个计数均为 1，且画面读回的新编号匹配应用日志。
- error 记录异常类别和摘要。保留环境失败，不能据此推断取图或点击失败。

## 取图失败的组件测试

在 Windows 用 Node 22 运行 `node fallback.cjs <受信任的设备端源码目录>`，参数指向含 windows.ps1 的目录。该测试提取实际 Get-Image 函数，以内存位图和模拟窗口状态分别注入黑帧、纯色帧、取图失败和锁屏。只验证取图分支、裁剪和终止条件，不连接桌面，不计作真实黑屏游戏实测。

后续修正了 DX11 样本的不可见状态处理。当 Present 报告 DXGI_STATUS_OCCLUDED 时，样本记录状态并在下一帧通过 DXGI_PRESENT_TEST 探测恢复。实际错误仍会终止并写日志。详见 [Microsoft DXGI 状态表](https://learn.microsoft.com/en-us/windows/win32/direct3ddxgi/dxgi-status)。
