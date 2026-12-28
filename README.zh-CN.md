# OwnRecall

**换一个编程助手接手项目时，把你确认过的决定和原话一起交给它。** 记录留在本机。你可以选择分享哪些主题，随时更正决定，或停用不再适用的来源。

[English](README.md) · [Local Alpha v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1) · [MIT 许可](LICENSE) · [构建检查](https://github.com/tzrea1-Q/ownrecall/actions/workflows/checks.yml)

**[下载本机试用版](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)** · [校验与安装](docs/start.zh-CN.md#install) · [在线体验三步交接](https://tzrea1-q.github.io/ownrecall/#zh)

[![合成示例。先批准 800 像素，再更正为 640 像素，停用更正来源后，当前批准值为未知。](docs/assets/handoff.zh-CN.svg)](https://tzrea1-q.github.io/ownrecall/#zh)

如果代码已经用了 640 像素呢？独立笔记仍能证明**实现了多少**，却无法证明**目前批准了多少**。遇到 `unknown` 时，助手应暂停这项决定，向库主确认。

## 开始使用

在 macOS 或 Linux 上准备 **Node.js 24.12 至 24.x**，启用内置 TypeScript 和 SQLite，并安装 POSIX shell 和 `unzip`。成品已含运行依赖。终端提示和样例原句使用中文。自查无需账号、模型、密钥或个人文件。

- **保留程序。** [校验并解压成品 ZIP](docs/start.zh-CN.md#install)，再[创建和重开样例项目](docs/start.zh-CN.md#sample)。绿色 Code 按钮下载的是源码，使用前需[构建](docs/build.zh-CN.md)。
- **先看效果。** [在线点选三步示例](https://tzrea1-q.github.io/ownrecall/#zh)，也可以下载 [try.html](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html) 离线打开。两种图解都只用虚构资料。

## 从 main 运行一次性自查

在可信的主仓根目录运行下列命令。它会下载指定版本的成品，核对摘要后用脚本模拟确认，实际运行程序，结束后清理临时安装。自查不会修改客户端设置。

~~~sh
node scripts/try-alpha.mjs --download
~~~

成功时会看到 `PASS` 和 `width   800 → 640 → unknown`。已有成品时可以[全程离线自查](docs/start.zh-CN.md#check)。失败时按[出错步骤排查](docs/troubleshooting.zh-CN.md)。

## 可以分享哪些内容

| 来源 | 导入经授权的离线副本 | 读取选定主题 |
| --- | --- | --- |
| Codex | 已结束的单会话 JSONL | [只读 MCP](docs/clients.zh-CN.md#configure) |
| Claude Code | 已结束的单会话 JSONL | [只读 MCP](docs/clients.zh-CN.md#configure) |
| Markdown | UTF-8 文本，每条引文是一整行 | 两种客户端都可核对 |

每文件上限 32 MiB。程序不会监控目录或同步账号。请亲自核对说话人和完整引文，再通过每份配置分享 1 至 16 个主题。

**本次试用请用虚构资料。** 本机资料库可能明文保存未经确认的段落。客户端可能转发结果。撤权可限制后续经 OwnRecall 的读取，无法收回已交付的副本。接入客户端前请阅读[隐私说明](docs/privacy.zh-CN.md)。

## 自己试一次跨助手交接

[创建本地项目](docs/start.zh-CN.md#sample) → [确认和分享引文](docs/clients.zh-CN.md#menu) → [让下一个客户端核对](docs/clients.zh-CN.md#verify)。发生更正后，请更换配置并验证新引用。[查看实际验证范围](docs/validation.zh-CN.md)。

## 参与开发

`main` 包含[产品源码](app/preview/alpha.ts)、[构建器](build.py)和[验证程序](verify.py)。新克隆的主仓可以独立构建 Alpha，无需下载已发行成品。请从[源码构建](docs/build.zh-CN.md)或[第一次贡献](CONTRIBUTING.md#中文)开始。

[文档索引](docs/README.zh-CN.md) · [获取帮助](SUPPORT.md#中文) · [私密报告](SECURITY.md#中文) · [版本变更](CHANGELOG.md#中文) · [路线图](ROADMAP.md#中文) · [历史研究](research/p32/README.zh-CN.md)
