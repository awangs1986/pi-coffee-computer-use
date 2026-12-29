# Computer Use R16 · Windows 独立开发候选

版本 0.16.0-rc.1，协议 1，集成分支 `r16/integration`。三套制品的发行源码为 `772c767e8e01d26d0a68a59a0a8c7dc4c0aae19b`。最后的测试和证据索引工具见 `73859e2`，未更改包内代码。**[153 的 97 项自动化全部通过](../../progress/153/r16/README.md)。Windows 真实交互与 V2 联合验收未完成，不能替换生产。**

## 交给接入方

一套接口和三种同版本的候选包。每次只使用同目录的一套，切勿混装。先接 read，业务调试用 business，最后用 full 做统一签收。若只为阅读接口或独立实现接入，参考 [差异和接入约定](COMPATIBILITY.md)、[声明](provider/index.d.mts) 和 [带类型的独立调用示例](examples/consumer.mts)。V2 自行映射原工具、权限、回调和版本锁，其他项目不需要 PI Coffee。首次合规观察前不启动助手。模型不能控制目标连接或指定操作号。

| 交付 | 适用范围 | 现状 |
|---|---|---|
| read | 本地发现、握手、选窗和局部观察，禁止申请写入 | 已构建，真实握手、单窗和同名三份样本待采 |
| business | 后台操作、前台限制、局部点击、文档重开和控制归还 | 已构建，实际动作和独立回读待验 |
| full | 统一候选，含显示恢复、资源提醒、事件补报、退役与回退约束 | 已构建，C1–C9 未签，V1–V5、J1–J2 另候对方 |

business 和 full 复用同一执行代码，握手的 profile 和 buildId 不同。read 的 Provider 与设备两端均限制写入。V2 如只处理接口差异可先用合成样本，不能把合成样本用作真实联调回函。现有 Linux、macOS 接入维持原版。本次未发布远端工单、未推送、未改线上服务。

## 可信发布记录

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
- O1 仍缺线上 0.9.4 的设备实物与 R14.2 差异证据。只核实了 R14.1 原包的两份摘要。O2 已核实 153 绑定，仍缺真实交互握手和隔离个人协助现场。O3 是 V2 的适配及联合签收。均不得借用其他机器、用户资料或旧回执补齐。
- 执行记录与验收边界见 [EXECUTION.md](EXECUTION.md)。[测试审计](TEST-AUDIT.md)按断言逐条记录覆盖范围。需按每个真实现场补录结果，工具 [review-evidence.mjs](review-evidence.mjs) 只检查可信审查者提交的证据索引完整性，不授予发布资格。
