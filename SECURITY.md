# Security and private reporting

[简体中文](#中文)

**[Report a vulnerability privately on GitHub](https://github.com/tzrea1-Q/ownrecall/security/advisories/new)**

Use this route for suspected unauthorized access, unintended disclosure, data loss or a withdrawn approval becoming readable again. Keep the issue and any proposed fix out of public issues, discussions and pull requests.

1. Stop sharing, disconnect clients and pause writes. Keep the latest original library private. Never overwrite it with an older copy.
2. Include the release tag or commit, OS and runtime versions, and impact. If safe, describe the smallest reproduction using entirely invented data.
3. Even in private, omit files, logs, command output, screenshots, paths, credentials, keys, client configurations and personal records.

If the form is unavailable, ask a maintainer only for a private contact method. Keep all details private. There is no guaranteed response time.

## Local Alpha boundaries

- Use invented data on a trusted local machine. A library may contain plaintext, unapproved passages and revision history. Store the program, library, backups, keys and state files separately, outside cloud sync and shared folders.
- Give assistants only a read-only configuration for the topics you choose. Keep owner commands and direct file access out of their reach. A client name cannot authenticate a process. Treat imported text as untrusted.
- Clients may retain or forward results. Revocation restricts future reads through OwnRecall and cannot retrieve past copies. See the [privacy guide](./docs/privacy.md).

The same private reporting route covers development code and [archived research](./research/p32/README.md). Follow the [research precautions](./research/p32/SECURITY.md) for isolated experiments with synthetic fixtures.

## 中文

**[通过 GitHub 私密报告安全问题](https://github.com/tzrea1-Q/ownrecall/security/advisories/new)**

怀疑存在越权访问、意外泄露、资料丢失，或撤回的批准再次可读时，请走私密渠道。请勿在公开 Issue、讨论或拉取请求中披露问题或修复方案。

1. 暂停交接和写入，断开客户端，私下保留最新原库。切勿用旧副本覆盖原库。
2. 说明发行标签或提交、操作系统和运行时版本及影响。如能安全复现，可用完全虚构的资料描述最少步骤。
3. 即使私下报告，也请勿附文件、日志、命令输出、截图、路径、凭据、密钥、客户端配置或私人记录。

如果表单不可用，只向维护者询问私下联系方式，暂不披露任何细节。回复时间没有保证。

### Local Alpha 的访问边界

- 在可信本机上使用虚构资料。库中可能包含明文、未经确认的段落和修订历史。程序、资料库、备份、密钥及状态文件要分开保管，避开云同步和共享目录。
- 只向助手提供所选主题的只读配置。不要授予库主权限或让助手直接读盘。客户端名称无法验证进程身份。请将导入的文字视为不可信内容。
- 客户端可能保留或转发结果。撤权只限制此后经 OwnRecall 的读取，已交付的副本无法收回。详见[隐私指南](./docs/privacy.zh-CN.md)。

开发中的代码和[归档研究](./research/p32/README.md)也使用上述私密报告入口。请按[研究安全说明](./research/p32/SECURITY.md)在隔离环境中用合成样例实验。
