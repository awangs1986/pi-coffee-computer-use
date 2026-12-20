# Desktop Runner 153 · 验收材料

打开 report.html 即可离线查看报告与全部入选截图。report.md 为纯文字版。

| 文件 | 内容 |
|---|---|
| records.csv | A、B 两组各 22 题和 4 条额外尝试。按“是否计入最终工作流结果”筛选“是”，得到 B 组 14 道工作流。 |
| calls.csv | 95 次请求的测量值。序号对应截图和工具回执摘录。PREP-one 为清理重复样本，observer 为只读取证。 |
| screens.csv、screens | 入选的 16 张原始测试窗口截图及其 SHA-256。 |
| evidence/native-availability.json | 原生组插件入口、工具清单和 Terra 真实回复。 |
| evidence/models.json | 两个测试会话的模型和推理强度。B 的首轮是额外只读限制预演。 |
| evidence/environment.json | Windows 版本、设备端版本、执行范围和收尾状态。 |
| evidence/notepad.json | 仅限本轮合成文件的原文、校验与编辑区回读。 |
| evidence/form-and-actions.json | 153 场景页的事件与回显，按页面计时排序。保持同一 Edge 窗口，由模型按题切换页签。 |
| evidence/tool-extracts.json | 关键操作与控件读数的节选，省略设备、授权、窗口 ID 和无关字段。 |
| evidence/control.json | 授权、拒绝、停止确认、回读和清理证据。 |
| SHA256SUMS.txt | 包内各文件的校验值。 |

设备与服务器的墙上时钟不同。跨设备事件靠操作顺序及回执关联，不能直接相减。所有截图只来自合成测试窗口。调用记录由独立 Host 的只读观测点采集。应用内页面的日志只用于评分，没有提供给做题的模型。
