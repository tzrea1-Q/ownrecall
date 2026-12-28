# Local Alpha 验证了什么

[English](validation.md) · [指南目录](README.zh-CN.md) · [验证程序](../verify.py)

当前批准的缩略图宽度是多少？这个问题与代码实现了多少可以有不同答案。[样例原文](../app/preview/alpha-demo.ts)全部虚构。自查由脚本模拟库主确认。

| 操作 | 应观察到的结果 |
| --- | --- |
| 确认 Codex 引文 | `width` 批准值为 800 像素。 |
| 用 Claude Code 引文更正 | 批准值变成 640。客户端需使用新配置与新引用。 |
| 停用更正来源，重建索引并重启 | `width` 返回 `unknown`。原来的 800 不会重新生效，行动前要向库主确认。 |
| 单独核对 Markdown 笔记 | `build` 仍能确认已实现 640，是否部署仍未知。 |
| 撤回笔记的确认 | `build` 也变成 `unknown`。 |

## 根据目的选择检查

- [交互图解](https://tzrea1-q.github.io/ownrecall/#zh)只展示状态变化，不启动服务器，也不读取你的文件。
- [自查指定发行版](start.zh-CN.md#check)实际运行本机程序，使用临时资料库和两种客户端配置调用只读工具。没有助手、模型或私人资料参与。
- [从源码构建和验证](build.zh-CN.md)会对照经审查的成品清单，启动独立进程，核对引文和撤权后的行为。`sample` 初始状态已做过更正。要验证更正前后的变化，请用 `self-check`。
- [接入实装客户端](clients.zh-CN.md#verify)需单独核对。用虚构内容确认新读取成功、旧引用被拒绝。本机自查不能预测助手如何使用依据。

已发布试用版在 macOS arm64 和同机 Debian arm64 容器运行过。CI 另有 Linux 检查。这些工程检查无法衡量用户采用情况、模型回答质量或其他记忆系统的相对水平。

## 历史研究

[冻结的研究快照](../research/p32/README.zh-CN.md)有独立工作目录。请在 `research/p32/` 下运行其命令。历史解析器清单、试点指南和实验数据只适用于该快照。当前支持范围见[客户端兼容性](clients.zh-CN.md#inputs)。
