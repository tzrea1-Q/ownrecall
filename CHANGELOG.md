# OwnRecall changelog

[简体中文](#中文)

## Unreleased

- `main` now contains the Local Alpha source and build tools at the repository root. The original research tree and its checks are available separately through the [P3.2 archive](docs/research.md).
- Added bilingual [guides](./docs/start.md), [support](./SUPPORT.md) and a [single contribution process](./CONTRIBUTING.md) for code and documentation.
- The read-only MCP server now also accepts clients that use the 2026-07-28 protocol, which has no handshake. Existing configurations keep working. Each reference now expires after an hour on its own instead of ending the whole server session.
- The published tag, downloads and bundled guides remain unchanged.

## [v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1) · Local Alpha

- Import authorized offline copies of Markdown or a completed Codex or Claude Code session. Review a full quote, approve it for a topic and share selected topics through read-only MCP.
- Correct a decision, withdraw an approval or disable a source. The synthetic self-check demonstrates that a superseded decision stays retired after revocation, reindexing and restart.

## 中文

### 尚未发布

- `main` 根目录现已包含 Local Alpha 源码和构建工具。如需原始研究代码和独立验证流程，请查阅 [P3.2 归档](docs/research.zh-CN.md)。
- 新增双语[指南](./docs/start.zh-CN.md)和[帮助入口](./SUPPORT.md#中文)。代码和文档采用同一套[贡献流程](./CONTRIBUTING.md#中文)。
- 只读 MCP 服务现在也支持 2026-07-28 版协议的客户端，这一版取消了握手。原有配置无需改动。每个引用各自在一小时后过期，不再让整个服务会话一起失效。
- 已发布的标签、下载附件和随包指南保持不变。

### [v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1) · 本机试用版

- 可导入获准使用的 Markdown 离线副本，或已结束的 Codex、Claude Code 单次会话记录。逐条核对原句并确认所属主题后，可通过只读 MCP 分享选定主题。
- 支持更正决定、撤回批准和停用来源。内置合成自查展示了撤权、重建索引并重启后，已被更正的旧决定仍不会恢复。
