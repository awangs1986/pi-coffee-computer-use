# [Spec] Desktop Runner · 实时感知、可验证输入与自研游戏测试

[GitHub #195](https://github.com/awangs1986/pi-coffee-server/issues/195) · 详细合同见 SPEC.md，测试结果见 ACCEPTANCE.md。

| 开发票 | 范围 | 前置 |
|---|---|---|
| [#196](https://github.com/awangs1986/pi-coffee-server/issues/196) | 标记观察帧来源、采集时刻与变化区域 | 无 |
| [#197](https://github.com/awangs1986/pi-coffee-server/issues/197) | 校验客户区和点击局部，允许无关动画 | #196 |
| [#198](https://github.com/awangs1986/pi-coffee-server/issues/198) | 增加 WGC 单窗口和单独授权的 DXGI 捕获 | #196 |
| [#199](https://github.com/awangs1986/pi-coffee-server/issues/199) | 为游戏测试窗口提供限时移动与停止释放 | 无 |
| [#200](https://github.com/awangs1986/pi-coffee-server/issues/200) | 区分游戏输入送达、状态变化和最终结果 | #199 |
| [#201](https://github.com/awangs1986/pi-coffee-server/issues/201) | 按观察、传输、推理、派发、反应与反馈拆分计时 | 无 |
| [#202](https://github.com/awangs1986/pi-coffee-server/issues/202) | 在本次授权内复用已验证的语义操作 | 无 |

## Problem Statement

PI Coffee 的 Codex 远程桌面目前使用整幅 JPEG 的摘要判定点击。自建 DX11 Flip / DX12 菜单静态和暂停均 4/4 命中，只有角落动画时 0/4，黑色客户区加亮标题栏还可能获得输入凭据。单纯观察到一幅不同的图不能证明输入生效。#182 继续负责通用桌面，本规格独立处理实时感知与自研游戏测试。

## Solution

只使用现有 Codex 规划和设备端确定性规则。保留 inspect / run、用户选择的单窗口、设备本机授权、Host 的对话绑定和停止规则。把“有无变化”“可否输入”“业务结果是否成立”分别判定。目标机执行短流程并核查真实反馈，向模型回传有界差异和必要关键帧。

## User Stories

1. 作为用户，我希望角落动画不影响稳定按钮，并在按钮被遮挡或替换时停止。
2. 作为用户，我希望黑帧、旧帧或未知窗口不给点击权。
3. 作为用户，我希望窗口抓图与屏幕输出分别授权，丢失条件时禁止扩大范围。
4. 作为开发者，我希望知道观察来源、帧龄和变化区域，避免无效重读。
5. 作为开发者，我希望动作前的帧不能算作动作后的结果。
6. 作为游戏开发者，我希望在测试构建里短时移动或转向，并用游戏状态验证。
7. 作为操作者，我希望失焦、断线、停止或超时后不会发生后续输入或残留按键。
8. 作为开发者，我希望分别看到输入送达、位置改变与最终完成的证据。
9. 作为维护者，我希望计时能区分设备与远程耗时，并标明无法观测的区间。
10. 作为用户，我希望当前授权内可以复用经验证的语义操作，拒绝旧坐标和原始输入。
11. 作为旧设备用户，我希望标准操作兼容，未支持的动作整体拒绝。
12. 作为用户，我希望撤权清空短期记忆，不额外记录屏幕和正文。

## Implementation Decisions

- 设备客户端缓存有界，帧及模板均随授权失效。重新检查窗口、客户区、缩放、遮挡和局部锚点。视觉判断只放行无关的小区域变化，遇到不确定状态使用保守拒绝。
- 默认保持单窗口。Windows Graphics Capture 限选定窗口，DXGI Desktop Duplication 需要单独主动授权并核对目标覆盖单一显示器，前后几何、前台和遮挡不符均丢弃。保留普通 PrintWindow 和只读 v4。
- 只为本机明确许可且声明测试接口的自有程序开放有限动作，要求目标侧自动到期及独立状态回读。真实窗口消息和测试接口分别报告。不存在通用全局按键、任意脚本或未经验证的重放。
- 设备时间优先。链路、推理等不可测值标记为不可用。动作确认采用同一代次下的新证据。保留防重，拒绝派发与效果未知分开。所有允许范围及执行时限在输入前核对。
- 记录上游代码版本、许可证、改编范围。Freefall 和 Cua 的平台实测不能代替本项目证据。

## Testing Decisions

用原有 Web/Host、Codex MCP、设备接口和独立 Windows 测试窗口验证。覆盖普通控件、静态/动画/暂停、遮挡、过期与黑帧、停止、重复请求、错误方向和无反馈。状态计数及最终坐标独立断言。未在目标硬件或真实游戏核验的能力单列。测试仅在获准的目标机串行执行，不在生产 Host 运行。

## Out of Scope

不引入小模型、新推理服务、常驻图像上传、自动录屏、反作弊绕过、自动全屏控制或生产部署。保留 #182 既有票面，不将桌面通用路线的所有平台等同于此次 Windows 交付。

## Further Notes

对照 [Freefall](https://github.com/walidboulanouar/freefall/tree/49a36d7b450b8f146618f6f240d7ba27dfef876b)、[Cua](https://github.com/trycua/cua/tree/65c84a97cd518173aab66e9f4b4189cd1a353f92) 与 [Cua 移动基准](https://github.com/trycua/cua-driver-fps-bench)。采用跨仓版本并在本单记录交付与验证状态。
