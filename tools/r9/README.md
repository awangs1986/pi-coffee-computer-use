# PI Coffee Windows R9 · 0.7.0 研发候选

[用户原话](../../goal.md) · [图形验证](../../progress/153/r9/README.md) · [独立 2D 样本](fixture/README.md)

本版聚焦开发期冒烟测试。Agent 从目标窗口收到图片，指定窗口内部区域取图，按这张图的坐标单击，再观察新状态。没有按应用名或渲染后端预置操作。控制权、用户对前台的限制、失焦检查与未决操作规则继续生效。

## 使用与边界

- 先 inspect 目标窗口，有歧义按返回的 ID 复核。图形内容使用 image=true。需要修改时再按选定 ID 请求 requestControl，取得 control 后核对焦点与可用动作。需要激活时单独 activate，重新观察。
- 初始自动路径为 PrintWindow。取不到可用窗口内容时尝试窗口级 Windows Graphics Capture（WGC）。默认图仍旧或不完整时，可在同一窗口再次 inspect 并指定 imageSource="wgc"。这个选项不开放显示器捕获。不能据此重放效果未知的输入。
- region 的 x、y 是相对窗口左上角的物理像素，另给 width、height。整窗图的有效范围见 visual.captureBounds。若按返回图片挑选局部区域，先按有效范围和返回图片尺寸换算窗口像素。**点击直接使用最新返回图片里面的坐标**，不要再加裁剪起点。无法准确映射的画面不给点击权。
- 稳定回读仍要求新鲜、同窗口、同布局和同取图来源。对每边至少 64 像素、面积不超过 320000 像素的可观察局部图，原生单击配合 waitChange 时按点击点附近的像素格核对。近边缘仍采用严格的整区预检。稳定变化只说明画面有变化。Agent 还需核对预期页面，必要时重新观察。按键、双击和拖拽沿用原整区比较。
- 如果看不到画面，区分程序未呈现、取帧失败、裁剪超界和传输失败。WGC 取图失败只给出阶段。可重新观察，没有直接改用全屏或脚本输入的路径。

## 还原

基线为交接仓 R8 源码提交 `6d3c4da`，本轮开始时文档提交 `8845caa`。按 [R8 说明](../r8/README.md)在两个新目录还原 Server 和设备树，分别记为 S 和 D。在交接仓或本交付包根目录执行以下命令。

```sh
git -C "$S" apply --binary "$PWD/tools/r9/server-after-r8.patch"
git -C "$D" apply --binary "$PWD/tools/r9/device-after-r8.patch"
```

[Server 补丁](server-after-r8.patch)包含主包、固定摘要、MCP 参数及测试。[设备补丁](device-after-r8.patch)包含取图、点击回读和打包源码。[逐文件 SHA-256](files.json)覆盖 15 个 Server 文件和 14 个设备文件。测试样本独立放在本目录的 fixture 子目录。

主包 `coffee-070.zip` 的 SHA-256 为 `a3e07e83ad2b67d06713d05110837d564d2f3190467358560ba98f6d6fff7935`。包内 files.json 的 SHA-256 为 `03010cf5d1fdac862c079295c1850d7b739be2c0bb0e20a120a61c3e9a7b40c2`。HCU 仍为 0.5.6。

## 重建与回退

直接使用已核验的主包无需在目标机安装 Windows SDK。若重建，先在 x64 Windows 上编译设备端 packages/desktop-runner/Graphics.cs。在该目录运行 build-graphics.ps1，或以 -MetadataDirectory 指定 Microsoft.Windows.SDK.Contracts 10.0.22621.2428 解压后的 ref/netstandard2.0 目录。使用锁定的 ws 依赖和 pack-windows.py 生成主包。编译产物可能随工具链不同而变化，需要重新生成 ZIP 和内部清单的固定摘要，将两者同步写入 Server 的 src/host/desktop/ssh-packages.ts 后再构建。

普通 Work 需要配套 Server、Web、SSH 桌面通道及离线运行组件。只换 ZIP 无法更新 Host。独立显示作业另见 Server 的 deploy/desktop/README.md。回退须等待在途任务结束，整套退回 R8，保留原设备授权、操作记录和未决状态。对干净的还原副本可用 git apply -R --binary 反向应用。
