# Windows 17 · 准备失败后的原号归还

在全新还原的 a20f055 上应用[累计补丁](server-a20f055-resume-r2.patch)。已经应用[原登录恢复候选](../resume/README.md)时，只应用[本次增量](server-after-resume.patch)。两份补丁和组合方式均还原成同一目录。overlay 展示这一轮更新的文件。

在 153 实机诊断中，一场受管连接已确认接回、持有和归还。另一次启动在 Windows 切换期间收到不匹配的会话采样，原申请返回未知。之后 Windows 已断开锁定，原登录和外壳匹配。原申请仍保留未知记录。

修订版只在自建连接准备和释放期间有界复查暂不可读的 Windows 状态。已知登录、外壳或客户端不同仍拒绝。若启动失败，先确认自建进程已结束，再检查原会话保护恢复。两者成立才给原号写归还状态。业务结果仍按实际结果报告。

[验收与回归记录](../../../progress/153/r17/acceptance/README.md) · [运营端接口](overlay/deploy/desktop/README.md)
