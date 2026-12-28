# OwnRecall roadmap

[简体中文](#中文)

[Local Alpha v0.1.0-alpha.1](./CHANGELOG.md) focuses on handing a reviewed quote to the next coding assistant. Try it with invented Markdown or a finished, single-session Codex or Claude Code export. The [research baseline](./research/p32/README.md) explores additional formats outside the Alpha.

## What we want to learn next

| Question | What would help answer it |
| --- | --- |
| Where do first-time users get stuck? | Identify the first failed step in the [trial form](./SUPPORT.md), then check whether a clearer instruction helps in a fresh directory. |
| Does the next assistant verify the correction? | In an isolated sample, check whether the client obtains a fresh reference, reads the quote and stops when the answer becomes `unknown`. |
| Can users distinguish approval from implementation? | After disabling the correction, ask which width is approved, what the code implements and whether it shipped. The sample supports only the implementation claim. |

These are open questions with no release dates. Automated checks exercise the tools. Independent trials are needed to learn what people and assistants actually do. Use [private reporting](./SECURITY.md) for access, disclosure or data loss concerns.

## 中文

[Local Alpha v0.1.0-alpha.1](./CHANGELOG.md#中文)帮助你把亲自核对过的引文交给下一位编程助手。请用虚构资料试用。可以写一份 Markdown，或从 Codex、Claude Code 导出一次已结束的会话。其他格式仍属于[研究基线](./research/p32/README.md)的探索范围。

### 接下来想弄清的问题

| 问题 | 如何观察 |
| --- | --- |
| 初次试用最容易在哪一步遇阻？ | 在[试用表单](./SUPPORT.md#中文)中选择最先遇阻的步骤。说明改进后，可在新目录验证是否更容易完成。 |
| 下一位助手会重新核对更正吗？ | 在隔离样例中观察客户端是否取得新引用、读取原句，并在结果变成 `unknown` 时停下。 |
| 用户能否区分批准和实现？ | 停用更正来源后，分别询问批准的宽度、代码实现的宽度以及是否已部署。此时只有代码实现有依据。 |

这些探索没有设定发布日程。自动检查能验证工具行为，了解人和助手的实际操作还需独立试用。涉及越权、泄露或资料丢失时请[私密报告](./SECURITY.md#中文)。
