# PI Coffee 1.36 · Computer Use 工单

[父单 #182](https://github.com/awangs1986/pi-coffee-server/issues/182) · 2026-12-16 评审稿。五张工单的开发项已实现，工单保持开放。真实交互窗口验收保留在 #207。源码分支为 `codex/desktop-router`。

## [#203](https://github.com/awangs1986/pi-coffee-server/issues/203) · 无需独立桌面命令即可在当前对话使用 Computer Use

### 父单与范围

#182 · Server 1.36 / Windows 0.3.0，接续 #195、#17、#15。仅 Codex 与 Pi。本期不引入小模型。优先复用现有开源接口和实现。

### 验收

- [x] 移除专用命令、补全与 SSHME 额外共享开关，保留设备管理和停止。
- [x] 首次有 GUI 需求时在当前对话提示。确认后继续该次观察，取消、超时或切换时保留草稿，无自动重复投递。
- [x] 普通聊天、上传和命令测试不请求桌面。

按公开入口红绿循环，证据只记录版本、结果和限制。生产启用独立记录。

### 评审分支验收 · 2026-12-16

[Server 1.36 · d475e1f](https://github.com/awangs1986/pi-coffee-server/tree/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d) · [Windows 0.3.0 · 780590c](https://github.com/awangs1986/pi-coffee/tree/780590c9eec531fb8e7785a2c91518c282db1765/packages/desktop-runner) · [当前规格](https://github.com/awangs1986/pi-coffee-server/blob/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d/docs/spec/computer-use-core.md)

移除独立桌面命令与 SSHME 共享复选框。Host 首次收到观察请求才推送内联选窗提示。确认继续同一次观察，默认仅查看。跳过、切换账号、切换页面或过期会停止等待。桌面设备管理和停止入口保留。

- Chromium 实测独立 Chat、Work 测试机、SSHME。单次确认只发一次原消息，取消或清理不重放，原生会话没有为授权重启。选窗期间草稿仍可编辑。
- 中文 390 × 844 视口最初会把两个按钮分行。现在按钮保持在同一组。用户切到后台又快速返回时，迟到的授权会被停止，不能重新续约。
- 浏览器探针一次退出时遇到临时目录仍非空。最终版本仅对测试目录回收作有界重试。三种场景重新通过。

仅在评审分支完成本项实现，尚未合并或部署。

---

## [#204](https://github.com/awangs1986/pi-coffee-server/issues/204) · Codex 与 Pi 新旧会话按需发现和使用桌面工具

### 父单与范围

#182 · Server 1.36 / Windows 0.3.0，接续 #195、#17、#15。仅 Codex 与 Pi。本期不引入小模型。优先复用现有开源接口和实现。

### 验收

- [x] 两端复用统一工具合同，验证真实清单，不依赖重建旧对话。
- [x] 启动、恢复和压缩后工具继续可发现。普通 Chat 保持零系统提示。
- [x] 失效、仅查看、暂停、未启用均有明确结果。准备进程不获得授权。

按公开入口红绿循环，证据只记录版本、结果和限制。生产启用独立记录。

### 评审分支验收 · 2026-12-16

[Server 1.36 · d475e1f](https://github.com/awangs1986/pi-coffee-server/tree/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d) · [Windows 0.3.0 · 780590c](https://github.com/awangs1986/pi-coffee/tree/780590c9eec531fb8e7785a2c91518c282db1765/packages/desktop-runner) · [当前规格](https://github.com/awangs1986/pi-coffee-server/blob/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d/docs/spec/computer-use-core.md)

Codex 使用现有 App Server 工具清单和 MCP，Pi 使用原生扩展。两端共用状态、观察和批量执行合同。只有有效授权才能读写。Pi 在未启用时只报告状态。准备任务不会取得桌面权限。

- Codex CLI 0.177.3 使用真实进程和回环模拟提供方，验证新线程、恢复、原生压缩和动态状态回调。当前 CLI 通过命名空间调用 MCP。限制性只读配置可能拒绝调用，测试沿用项目交互默认配置，不改生产策略。
- Pi 1.6.0 验证 Work、零系统提示 Chat、禁用状态和旧工具表。实测先调用桌面工具再手动 Handoff 曾触发压缩取消，现通过插件已有的工作结束事件解决。摘要请求不携带桌面工具，压缩和恢复后仍可发现。
- Windows 安装包与两种 CLI 共六组调用链均通过。提供方按脚本选择工具，没有调用收费模型。

仅在评审分支完成本项实现，尚未合并或部署。

---

## [#205](https://github.com/awangs1986/pi-coffee-server/issues/205) · Host 按请求选择 SSHME、测试机或当前已共享窗口

### 父单与范围

#182 · Server 1.36 / Windows 0.3.0，接续 #195、#17、#15。仅 Codex 与 Pi。本期不引入小模型。优先复用现有开源接口和实现。

### 验收

- [x] 显式 SSHME 目标优先。Work 使用本账号测试机，Chat 不收到测试指引。
- [x] 确认同机、当前任务、账号及设备代次，失败时停止。授权后不重复询问。
- [x] 无需中断原生运行，撤销或切换后不复用过期授权。

按公开入口红绿循环，证据只记录版本、结果和限制。生产启用独立记录。

### 评审分支验收 · 2026-12-16

[Server 1.36 · d475e1f](https://github.com/awangs1986/pi-coffee-server/tree/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d) · [Windows 0.3.0 · 780590c](https://github.com/awangs1986/pi-coffee/tree/780590c9eec531fb8e7785a2c91518c282db1765/packages/desktop-runner) · [当前规格](https://github.com/awangs1986/pi-coffee-server/blob/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d/docs/spec/computer-use-core.md)

SSHME 的单次编号、正文摘要、任务和配置代次由 Host 确认。Work 默认使用当前账号的测试机，Chat 不注入测试机信息。GUI 首次授权时在目标 Windows 账号下核对连接标记。

- 真实 Chromium 回归覆盖保存相同配置后复用授权、两轮从 SSHME 切回 Work、仅复制文字不会切换电脑、错误匹配和原生渠道销毁。切换时原窗口没有再次被读取。
- 验证原授权仍有效才允许升级。窗口停止或断开时旧升级请求随即取消。错误的旧授权编号不会中断新窗口。
- 测试机 Windows 进程实际执行同机标记检查。SSH 传输由固定的测试程序代替，未使用生产 SSH 账号做桌面操作。

仅在评审分支完成本项实现，尚未合并或部署。

---

## [#206](https://github.com/awangs1986/pi-coffee-server/issues/206) · 失联后按原操作核对结果，避免重复提交

### 父单与范围

#182 · Server 1.36 / Windows 0.3.0，接续 #195、#17、#15。仅 Codex 与 Pi。本期不引入小模型。优先复用现有开源接口和实现。

### 验收

- [x] Host 在输入前记录有界的操作索引，设备仅保留摘要和进度。
- [x] 丢回包或 Host 重启后只读核对原设备结果，不自动重放或恢复控制。
- [x] 覆盖旧端、查不到记录、冲突、重复编号、跨任务和清理。

按公开入口红绿循环，证据只记录版本、结果和限制。生产启用独立记录。

### 评审分支验收 · 2026-12-16

[Server 1.36 · d475e1f](https://github.com/awangs1986/pi-coffee-server/tree/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d) · [Windows 0.3.0 · 780590c](https://github.com/awangs1986/pi-coffee/tree/780590c9eec531fb8e7785a2c91518c282db1765/packages/desktop-runner) · [当前规格](https://github.com/awangs1986/pi-coffee-server/blob/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d/docs/spec/computer-use-core.md)

Host 先保存操作编号和摘要再发送，通过任务代次和观察版本约束重复请求。设备回执只返回进度及状态，不恢复控制权。每个任务代次在 Host 只保留最近一批。两端各限制 4096 条，查询有效期 24 小时，写入时回收过期项。

- mTLS/WSS 探针在设备已执行后丢弃结果，随后重启两端，原设备上线后只读查回已核验结果。实际执行次数保持为一，旧输入无法重放。
- 已覆盖重复计划、操作冲突、跨任务、失效观察、原记录缺失和 24 小时到期。兼容性复核接入旧版 0.2.1 时保持结果未知，不恢复操作。重新接入 0.3.0 后核对成功。

仅在评审分支完成本项实现，尚未合并或部署。

---

## [#207](https://github.com/awangs1986/pi-coffee-server/issues/207) · 可替换的观察模块与实际运行验收

### 父单与范围

#182 · Server 1.36 / Windows 0.3.0，接续 #195、#17、#15。仅 Codex 与 Pi。本期不引入小模型。优先复用现有开源接口和实现。

### 验收

- [x] 保留现有开源适配和许可。用共同接口替换采集实现，不改 Web 或 Agent。
- [x] 对比两种采集路径，验证过期引用、停止和资源释放。
- [x] 按最终提交分别记录 Codex、Pi、Windows、浏览器和安装包证据，区分模拟与真机、源码与启用。

按公开入口红绿循环，证据只记录版本、结果和限制。生产启用独立记录。

### 评审分支验收 · 2026-12-16

[Server 1.36 · d475e1f](https://github.com/awangs1986/pi-coffee-server/tree/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d) · [Windows 0.3.0 · 780590c](https://github.com/awangs1986/pi-coffee/tree/780590c9eec531fb8e7785a2c91518c282db1765/packages/desktop-runner) · [当前规格](https://github.com/awangs1986/pi-coffee-server/blob/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d/docs/spec/computer-use-core.md)

新增版本化只读采集接口。替换采集源时清除旧视图、差异基线和坐标，外部读取器按需启动、撤权即释放。保留既有开源改编声明。当前不引入小模型。

- 设备包 29 个桌面用例通过，包含两种采集路径、过期引用、禁用旧坐标及释放。插件仓 6 个打包与跨版本安装检查通过。复检最初有 LSP 临时路径和时序问题，恢复短目录并限制该检查可用的 CPU 后全套通过，未放宽测试条件。
- Windows 以空目录和独立缓存离线安装，16 个文件校验成功。真实 Chromium、Host、Windows Node 助手和原生 Codex、Pi 跑完两种引擎 × 三种目标，模拟提供方和窗口，每组核验四步，未请求截图。
- **尚未通过真实窗口验收。** Windows SSH 位于非交互 Session 0。可见性检查返回 `The selected window is not visible`，未绕过该检查。真实 WinForms、真实产品游戏、DXGI 直取及模型自主决策均不列为已通过。

- [ ] 在已登录、未锁定的 Windows 交互桌面完成真实窗口终验，保留可见性与窗口身份核对。

仅在评审分支完成本项实现，尚未合并或部署。
