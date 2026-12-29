# Computer Use R16 · Windows 独立开发候选

版本 0.16.0-rc.1，协议 1，集成分支 `r16/integration`。原三套制品的源码为 `772c767e8e01d26d0a68a59a0a8c7dc4c0aae19b`。[153 原套件 97/97](../../progress/153/r16/README.md)，[原 full 现场验证](../../progress/153/r16/field.md)已取得双窗、后台保存、自绘点击及显示接回和归还证据。**修复版 full 另列于下。V2 联合验收未完成，不能替换生产。**

## 当前完整包 · 288282a

使用 `R16-full-288282a.zip` 内的 `full-288282a/`。沿用 0.16.0-rc.1 和已有 Rust 调度器。必须按 buildId 和摘要成对锁定。[跨机验证与 136 项自动化](../../progress/153/r16/p0-p3.md)覆盖安装、复用、单次命令和受控应用效果。真实 GUI 与 V2 联合验收未签收。

| 项目 | 值 |
|---|---|
| 源码 | `288282a31e8b622db23200941151314abef07694` |
| buildId | `b0760d5d33877562877e82f420a484fb35ebbb72e988150bbcd04f972841f538` |
| Provider SHA-256 | `39eeb65872e957be7061733eb2357174cc701137f2930aac4ffa0ce9b8eaf711` |
| Windows SHA-256 | `46775e43229a529abdfc99f5bcfc7e5452e7059cbe6e038df4c81ea4bf1813b7` |
| release.json SHA-256 | `e56abdae8d530e797cc2eed22153aeeaa712673434e6ef5b0160c50398b04692` |
| 外层 ZIP SHA-256 | `e29b80d7ef5086220ee06af809145dc7ccdcb0479c2bcc120a98433477c4664b` |

## 历史修复版 full · f440cbd

153 使用原有 Rust 二进制与固定运行时构建。中继在启动前拒绝时显式证明没有启动 worker。Provider 不会把同一错误码、EOF 或旧实例未确认当作该证明。退役回归 6/6 通过，另在断开状态实测修复源码的只读拒绝及正常退役。check-pair 和取回摘要已核对。此次未重跑原 full 的真实输入。

**与原三套包版本号相同，构建号不同。** 从 `R16-full-f440cbd.zip` 的 `full-f440cbd/` 同时取得 Provider、设备包和元数据。必须按下表锁定，不能单换中继或复用原 full 的 Provider。read 和 business 仍是原构建。

| 项目 | 值 |
|---|---|
| 源码 | `f440cbd789f1926a6e33555f84f1bb025a5d450a` |
| buildId | `5a8360d08c8e38d670bfa7d71aa6dd7c1ee97089e9dbe35510b96151e4fbca02` |
| Provider SHA-256 | `b0e344f20b749760a2c026017e7f5c1ea641c2638b9fffef98953c64007936e3` |
| Windows SHA-256 | `cac2f798160c8ae5917f2609eee7ab51b8ea438db58a2fad3266fdc4d8d4b884` |
| release.json SHA-256 | `0de23eec99ae29cff988aff3e25f79b3171783aee86aaef071a8523d99b8ebb5` |
| 外层 ZIP SHA-256 | `78507dc345888faab6c617bea0bbf45b32cf0e024ca67414f06305dfa5394554` |

## 交给接入方

按 [V2 合并建议书](V2-MERGE.md)只接入当前 288282a full。先以 `mode: "view"` 核对真实握手和观察，再在同一构建上按授权开通业务会话。下表保留原三批分工，read 和 business 未重建。若只为阅读接口或独立实现接入，参考 [差异和接入约定](COMPATIBILITY.md)、[声明](provider/index.d.mts) 和 [带类型的独立调用示例](examples/consumer.mts)。V2 自行映射原工具、权限、回调和版本锁，其他项目不需要 PI Coffee。首次合规观察前不启动助手。模型不能控制目标连接或指定操作号。

| 交付 | 适用范围 | 现状 |
|---|---|---|
| read | 本地发现、握手、选窗和局部观察，禁止申请写入 | 已构建，真实握手、单窗和同名三份样本待采 |
| business | 后台操作、前台限制、局部点击、文档重开和控制归还 | 已构建，实际动作和独立回读待验 |
| full | 统一候选，含显示恢复、资源提醒、事件补报、退役与回退约束 | 已构建，原 full 有独立实机记录。修复版按上表取用。V1–V5、J1–J2 另候对方 |

business 和 full 复用同一执行代码，握手的 profile 和 buildId 不同。read 的 Provider 与设备两端均限制写入。V2 如只处理接口差异可先用合成样本，不能把合成样本用作真实联调回函。现有 Linux、macOS 接入维持原版。交付分支 `r16/integration`，未合入 main、未改线上服务。

## 原三套候选 · 772c767

每个目录内有 Provider .tgz、Windows .zip、release.json、pins.json、files.json 和 SHA256SUMS。以下摘要为从 154 取回的制品计算所得，与构建输出逐份核对。供应方将本页与制品分开交付。用 [check-pair.mjs](check-pair.mjs) 读取可信的源提交、批次和三项摘要，随后按 [交付与回退](DELIVERY.md) 完成运行身份核对。安装和恢复步骤见 [BUILD.md](BUILD.md)。

### read

| 项目 | 值 |
|---|---|
| buildId | `6e3d665212fd8cf24a364ac2bf159e7296f5099eddb7891b241bcdf0e67dcd26` |
| Provider SHA-256 | `17f186f345094b4c7079366bf58b3177bc17cb926a179309e667cd18dfa4ff0f` |
| Windows SHA-256 | `08e0df0e82ec3490e51fe7b5b3bcabd547f363660d1dd8fd0103a388c598f27b` |
| release.json SHA-256 | `277a49358a9cbc288dfb89ffab4d01bc1ecb47a8ab282d2f9230683a6f1f2417` |

### business

| 项目 | 值 |
|---|---|
| buildId | `018e01529882310bfd3b3fa68adad1d027b05ce7e369444bf5de188181e7268c` |
| Provider SHA-256 | `bc4b251856da66c65f99845d683f54e3efd32e3c8b3d62c9d14f8b02326fca93` |
| Windows SHA-256 | `565e018acc56f43ef625d0c18cda7367adc12cea3363994a8077652f477a0999` |
| release.json SHA-256 | `b72c3ff7d47e838333fa0e848fcea1dcc66d32ba3d6bfa8377f77bf4e9c2aa58` |

### full

| 项目 | 值 |
|---|---|
| buildId | `19ed50ae660badd05fc10d9e0e86542699d71ac0973e529d7b99c3758cfa3946` |
| Provider SHA-256 | `11fafec32e5876eeb8e0f55dd7d26005f878fb9d1004d27bd8c2201299be7b59` |
| Windows SHA-256 | `41fb5e5eba76d187559bbc4e39886152e14b3daae22ae74289f58b48813b8ea1` |
| release.json SHA-256 | `5e298da2a274e546b7870b998162edc88b24005c2cbaefe4d904060ae80e4435` |

## 如何判断下一步

- 本轮经专机入口在 153 跑完套件和实际安装器准备、复用。当前网页桌面入口报告 desktop_ssh_failed，先核实所接收的制品和 SSH 传输，不重复跑旧对照。
- [共用验收表](ACCEPTANCE.csv)保留每一项的责任方。C2/C3 共用双窗。C4 和 J1 只做一次真实操作。C5 复用图形捕获，新增 [随机自绘窗](fixture/C5.md)。不重做旧版对照。
- O1 仍缺线上 0.9.4 的设备实物与 R14.2 差异证据。只核实了 R14.1 原包的两份摘要。O2 已核实 153 绑定与原 full 实际交互握手，仍缺隔离个人协助现场。O3 是 V2 的适配及联合签收。均不得借用其他机器、用户资料或旧回执补齐。
- 执行记录与验收边界见 [EXECUTION.md](EXECUTION.md)。[测试审计](TEST-AUDIT.md)按断言逐条记录覆盖范围。需按每个真实现场补录结果，工具 [review-evidence.mjs](review-evidence.mjs) 只检查可信审查者提交的证据索引完整性，不授予发布资格。
