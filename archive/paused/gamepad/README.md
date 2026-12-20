# 双手柄实验，已暂停

这是历史工作区的独立副本，不进入当前 Windows 0.5.6 候选。早期设计最多两只 Xbox 360 虚拟手柄，不扩展振动和热插拔。恢复工作需负责人另行提出。

- [规格](server/docs/spec/desktop-gamepad.md) · [Server 增量](server.patch)，原基线 4e31f8ab56a5204bf406677bcf6dc76fefe3118f。
- [设备增量](device.patch)与[新增源码及用例](device/packages/desktop-runner/)，原基线 b207aeef38c225abc45b9301b2e4be44719c61c8。
- 增量只包含原本已跟踪文件的变化。新增文件按各自原相对路径单列。未随附设备驱动、ViGEm DLL 或系统配置，来源和摘要见设备补丁里的 THIRD-PARTY.md。不要覆盖当前候选。
