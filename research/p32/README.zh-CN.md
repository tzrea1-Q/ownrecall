# OwnRecall

**让个人资料和长期记忆留在自己手中，换一个 AI 助手也能接着做。**

[English](README.md) · [技术设计](docs/design.zh-CN.md) · [来源清单](docs/sources.csv) · [路线图](ROADMAP.md) · [实验复现](research/README.md)

上次讨论时，聊天里有人建议缩略图宽度用 800 像素。之后邮件批准了 640 像素，Git 中也有实现提交，但没有部署记录。换一个助手接手，它应该怎样回答？

OwnRecall 希望让获准的助手说清楚 **“已批准并实现 640 像素，部署状态尚未确认。”** 你可以点开证据，纠正错误，决定哪些资料可以给哪个助手。

> **P3.2 已支持可选的本机意图识别。** 首批 15 个 AI 来源组和 5 种个人资料可按[指定格式](fixtures/preview/channels.tsv)导入。内置 SQLite 证据库、人工决定和只读 MCP 服务。当前为合成文件验证 C2，真实账号同步和 C3 版本认证尚未完成。

[本机审核、纠错与读取](docs/memory.md) · [长期记忆技术评审](docs/memory-review.zh-CN.md) · [百万条压测和 100 题结果](docs/results.zh-CN.md)

[P3.2 评测](docs/p32.zh-CN.md)中，偏好、更正和撤回识别从 7/50 提升到 48/50，干扰句误报从 5/40 增至 6/40。语义模式需主动开启，候选由库主确认。[首轮本机验证](docs/first-run.zh-CN.md)只需一份授权快照。源码环境可先用 `npm run --silent pilot -- --demo` 演练。

[P3.1 实验](docs/p31.zh-CN.md)记录了 40 个新场景在 10 个时点的表现。候选经过模拟人工审核后，首轮通过 376/400，针对漏检修复后通过 400/400。独立盲测仍待进行。使用 `npm run --silent preview -- doctor` 可在安装依赖后自检五种输入，无需提供个人记录。升级旧库前请先[备份](docs/storage.md)。

## 体验跨 Agent 交接

在仓库根目录使用 Node.js 24.12 及以上的 24.x 版本。两个演示只用本地临时合成数据，无需模型或 API 密钥。

~~~sh
npm ci --ignore-scripts
npm run demo:handoff
~~~

[中文上手与实测](docs/preview.zh-CN.md) · [导入和 MCP 配置示例](docs/preview.md) · [逐格式空间数据](research/evidence/preview.tsv)

演示会撤回邮件权限，重新核对哪些结论还成立。库主明确标记决定，Agent 可以检索、展开证据并读取交接信息。工作库、临时文件和导出可能含明文。

## 验证输入回放与本地存储

在项目根目录使用 Node.js 24.12 及以上的 24.x 版本和 npm。

~~~sh
npm ci --ignore-scripts
npm run check
npm run bench:vault -- --quick
~~~

这组检查会验证类型、JSON Schema、读取边界和重复回放，再处理六种格式的九组虚构输入。预期六组完整，另三组分别在日志半行、压缩残帧、网页拒绝访问时停下，保留可以安全继续读取的位置。

[P0 验收说明](docs/p0.zh-CN.md) · [输入协议](docs/input-v1.md) · [47 个入口](fixtures/v1/channels.tsv) · [24 道问题](fixtures/v1/questions.jsonl)

## 记忆库需要多大

[存储评审与实测](docs/storage.zh-CN.md) · [调用示例](docs/storage.md) · [空间明细](research/evidence/storage.tsv)

默认模式对完全相同的内容块去重，按实际收益选择无损压缩，保留可重建的中文与代码检索索引。不同来源、修订和分支仍有独立引用。合成混合会话和高重复日志的库文件分别缩小 81.3% 和 89.4%。独立短消息和伪随机原件没有节省。对照基线是保留同样索引、关闭压缩与去重的库。

完整对照运行 `npm run bench:vault`。每组写入后逐条比对，再从加密备份恢复并复查。工作库与导出是明文，恢复还依赖外部保存的最新状态凭据，详见[安全边界](SECURITY.md)。请先使用合成数据。

## 运行记忆实验

在仓库根目录使用带 SQLite FTS5 的 Python 3.12。两个实验只需要标准库，使用合成记录，可离线运行。

~~~sh
python3 research/repro/memory_contract.py
python3 research/repro/evidence_probe.py
~~~

| 实验 | 看什么 |
| --- | --- |
| [记忆读取规则](research/repro/memory_contract.py) | 18 项检查。日历原定周二，后来邮件改为周四。对比当时所知、后来更正和撤回邮件读取权后的答案。 |
| [证据找齐实验](research/repro/evidence_probe.py) | 在 10 万条记录中，检查前五条能否同时找到特定版本的审批邮件与试验表，再撤销对试验表的访问。 |

检索实验使用预先给定的准确标签，检验重复内容干扰下的证据选择。真实资料的标签识别与最终回答质量需要另外验证。详见[运行记录](research/evidence/probe.log)和[复现说明](research/README.md)。

## 要解决的四个问题

- **证据在哪里？** 保留消息分支、文档版本、表格单元格或媒体时间段。
- **结论还成立吗？** 区分事情生效的时间与系统获知的时间，记录更正和分歧。
- **谁能看到？** 每次读取核验当前权限，撤权时同时处理相关摘要、索引与缓存。
- **能带走吗？** 资料和人工决定可迁出，更换模型或检索引擎后可以重建索引。

首个计划场景会串联聊天、审批邮件、试验表和 Git 提交。后续逐步接入日历、个人文档、照片与音视频。参见[技术设计](docs/design.zh-CN.md)与[路线图](ROADMAP.md)。

## 参与和许可

欢迎用合成样例描述遗漏格式、错误归属和过期结论。**不要上传真实聊天、账号导出或密钥。** 请先阅读[贡献指南](CONTRIBUTING.md)与[安全说明](SECURITY.md)。

项目采用 [MIT 许可](LICENSE)。来源调研参考 [hstry](https://github.com/byteowlz/hstry) 和 [idid](https://github.com/useidid/idid)，固定版本和许可文本见[实验目录](research/README.md)。
