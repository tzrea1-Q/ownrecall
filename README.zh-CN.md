# OwnRecall

[English](README.md) · [Local Alpha v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1)

**换一个编程助手接手项目时，把你确认过的决定和原话一起交给它。** OwnRecall 将记录保存在本机。你选择分享哪些主题，助手可以按出处和位置核对原文。

| 试用 Local Alpha | 如何开始 |
| --- | --- |
| **[下载成品 OwnRecall_Local_Alpha.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)** | 已含运行依赖和双语指南。按[中文指南](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/README.zh-CN.md)或[英文指南](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/README.md)校验后，用 Node.js 运行。 |
| [免安装看交互演示](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html) | 将 `try.html` 保存到本机，用浏览器离线打开，点选三步图解。 |
| [从 main 运行一次性自查](#从-main-运行一次性自查) | 用合成资料实际运行发布版，结束后自动清理临时文件。 |

**现在批准的缩略图宽度是多少？** 在演示中，你先根据 Codex 的记录确认 800 像素，再依据 Claude Code 的记录更正为 640 像素，随后停用提供更正的来源。

重建索引并重启后，`width` 返回 **`unknown`**。旧决定 800 像素不会重新生效。独立的 Markdown 笔记仍能证明代码已实现 640 像素（`build`），部署情况尚未核实。

## 从 main 运行一次性自查

在 macOS 或 Linux 上，用 POSIX shell 进入 `main` 分支的仓库根目录。需要启用内置 TypeScript 和 SQLite 的 **Node.js 24.12 至 24.x** 以及 `unzip`。无需 `npm ci`、账号、助手、模型、API 密钥或个人文件。

用一条命令从 GitHub 下载成品 ZIP 并自查。

```sh
node scripts/try-alpha.mjs --download
```

已有成品 ZIP 时，将下方路径替换为文件的实际位置，即可全程离线运行。

```sh
node scripts/try-alpha.mjs /path/to/OwnRecall_Local_Alpha.zip
```

两种方式都会按预先固定的 SHA-256 摘要校验成品，解压到临时目录，依次运行 `--check-install` 和 `self-check`，结束后清理临时文件。自查用脚本模拟你的确认，调用本机只读工具，不会改动客户端设置。

成功时会看到 **`PASS`**，`width` 一行显示 `800 → 640 → unknown`。自查还会核对更正后旧引用是否失效，以及单独撤回对笔记的确认后，`build` 是否也变为 `unknown`。

## 可以分享哪些内容

Alpha 支持三种获准使用的离线副本，每个文件最多 32 MiB。可导入 UTF-8 Markdown，或 Codex、Claude Code 已结束的单会话 JSONL。程序不会同步账号。请亲自核对说话人和完整引文，再通过只读 MCP 分享选定的主题。

**试用时请使用虚构资料。** 资料库可能以明文保存未经你确认的段落。请勿让助手直接读取库文件。客户端可能复制或转发结果。撤权只能限制此后经 OwnRecall 的读取，无法收回已交付的副本。

## 自己试一次跨助手交接

进入已校验、解压的成品目录，在交互终端里为虚构资料建一个临时库。`--new` 要求目标路径尚不存在。退出菜单后，在同一终端运行 `node ownrecall.mjs work "$DB"` 可重新打开。

~~~sh
LAB=$(mktemp -d) && DB="$LAB/project" && node ownrecall.mjs work "$DB" --new
~~~

准备三份虚构的 Markdown 文件，每份只写一行。客户端配置步骤见压缩包内的 `START_HERE.md`。每次载入新的只读配置后，重启对应客户端再核对。

1. 用菜单 `1` 导入“我们批准了 800 像素。”，来源代号填 `markdown/brief`。用 `2` 确认原句，主题为 `width`、类型为 `decision`。单独用 `markdown/build` 导入“代码已实现 640 像素，部署未知。”，确认为 `build` 主题的 `fact`。用 `7` 给 Codex 分享 `width build`，核对两个主题。
2. 用 `markdown/revision` 导入“我们改为批准 640 像素。”。用 `3` 更正 `width`，再用 `7` 给 Claude Code 分享 `width build`。核对新配置读到 640 像素，旧配置查询 `width` 返回 `unknown`。
3. 用 `5` 停用 `markdown/revision`。再次核对两份配置，`width` 都应为 `unknown`，`build` 仍有依据。**停用来源会影响所有依赖它的主题**，同一份文件里的引文即使分处不同行，也会一起失效。

请每个助手在行动前逐个传入 `topic` 调用 `get_context`，再用各自的新引用调用 `read_evidence` 核对原文。遇到 `unknown` 就暂停该主题的工作，向库主确认，不沿用上次回答。

[反馈试用问题](CONTRIBUTING.md#local-alpha) · [私下报告敏感问题](SECURITY.md)

## main 上的研究基线

需要发布版源码时，请下载 [OwnRecall_Alpha_Source.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Alpha_Source.zip) 并按[构建说明](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/README.zh-CN.md#从源码构建)操作。`main` 上的原型用合成样例验证了 [20 种离线格式](fixtures/preview/channels.tsv)。Alpha 仅支持上面列出的三种输入。

- **交接与审核**　[中文上手](docs/preview.zh-CN.md) · [原型操作示例](docs/preview.md) · [交接演示](packages/preview/src/demo.ts) · [审核原句](docs/memory.md) · [首轮本机验证](docs/first-run.zh-CN.md) · [逐格式结果](research/evidence/preview.tsv)
- **长期记忆**　[P3.2](docs/p32.zh-CN.md) 检出 50 条目标意图中的 48 条，40 条干扰句中误报 6 条。[P3.1](docs/p31.zh-CN.md) 在模拟人工审核下首轮通过 376/400，针对这些样例修复后回归通过 400/400。[100 道开发题](fixtures/preview/memory-questions.jsonl) · [实验结果](docs/results.zh-CN.md) · [技术评审](docs/memory-review.zh-CN.md)
- **输入回放**　[输入协议](docs/input-v1.md) · [入口清单](fixtures/v1/channels.tsv) · [合成输入](packages/replay/src/fixtures.ts) · [24 道问题](fixtures/v1/questions.jsonl) · [P0 验收](docs/p0.zh-CN.md)
- **本地存储**　保留相同索引时，去重和压缩让合成混合会话、高重复日志的库文件分别缩小 81.3% 和 89.4%，独立短消息没有节省。[SQLite 存储和升级](docs/storage.md) · [空间明细](research/evidence/storage.tsv) · [实测方法](docs/storage.zh-CN.md)
- **实验复现**　[18 项记忆检查](research/repro/memory_contract.py) · [10 万条记录检索实验](research/repro/evidence_probe.py) · [运行记录](research/evidence/probe.log) · [复现说明](research/README.md) · [贡献指南](CONTRIBUTING.md)

[路线图](ROADMAP.md) · [技术设计](docs/design.zh-CN.md) · [来源清单](docs/sources.csv)

项目采用 [MIT 许可](LICENSE)。来源调研参考 [hstry](https://github.com/byteowlz/hstry) 和 [idid](https://github.com/useidid/idid)，固定版本和许可文本见[实验目录](research/README.md)。
