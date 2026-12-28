# OwnRecall

**让助手记住什么，由你决定。** OwnRecall 是给 Codex 和 Claude Code 用的本地记忆工具。你从对话或笔记里选出原话，决定分享哪些主题。换了助手，它能查到当时的决定和出处。改了主意，你也能更正或停止分享。

[English](README.md) · [项目主页](https://tzrea1-q.github.io/ownrecall/#zh) · [使用指南](docs/README.zh-CN.md) · [Local Alpha v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1) · [MIT 许可](LICENSE) · [构建检查](https://github.com/tzrea1-Q/ownrecall/actions/workflows/checks.yml)

**[下载本机试用版 ZIP](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)** · [校验与安装](docs/start.zh-CN.md#install) · [试试分享一行笔记](https://tzrea1-q.github.io/ownrecall/#zh-preview)

![在本机导入资料，亲自确认要分享的原句，再让助手按主题只读核对。你可以更正或撤回。](docs/assets/memory.zh-CN.svg)

## 你能控制什么？

| 能力 | 如何使用 |
| --- | --- |
| 本地资料库 | 导入一份已结束的 Codex 或 Claude Code 会话（JSONL），或一份 Markdown 笔记。程序不会监视目录或同步账号。 |
| 自己选原话 | 核对说话人和完整引文，把它记为决定、事实、偏好或经验。单纯导入不会分享。 |
| 跨助手交接 | 在 Codex 里定下的项目规则，换用 Claude Code 时可以接着查，反过来也可以。 |
| 按主题分享 | 为客户端生成只读 MCP 配置。每份配置选 1 至 16 个主题，工具不提供整库搜索。 |
| 查证出处 | 助手可以[核对原句和位置](docs/clients.zh-CN.md#verify)，你能分辨哪些话来自原文，哪些是助手的建议。 |
| 更正与撤回 | 旧要求被更正后就失效。你可以撤回一个主题，也可以停用整份来源。 |

## 先在本机试一次

在 macOS 或 Linux 上使用 **Node.js 24.12 至 24.x**（启用内置 TypeScript 和 SQLite）、POSIX shell 和 `unzip`。成品包含运行依赖，终端提示和样例原句使用中文。**自查无需账号、模型、API 密钥或个人资料。**

在可信的 `main` 分支仓库根目录运行以下命令。它会从 GitHub 下载指定版本、校验 SHA-256，再用样例资料运行实际程序。结束后会清理临时安装，保留原有客户端设置。

~~~sh
node scripts/try-alpha.mjs --download
~~~

看到 `PASS` 和 `width   800 → 640 → unknown` 就表示自查成功。停用新要求的来源后，旧要求也没有恢复。[查看商品图演示](https://tzrea1-q.github.io/ownrecall/#zh-changes) · [已有 ZIP 时离线自查](docs/start.zh-CN.md#check) · [排查问题](docs/troubleshooting.zh-CN.md)

想保留程序，请[校验并安装成品](docs/start.zh-CN.md#install)。可以[创建内置样例库](docs/start.zh-CN.md#sample)，也可以另建练习库，[亲自确认引文](docs/clients.zh-CN.md#menu)并[接入客户端](docs/clients.zh-CN.md#configure)。绿色 Code 按钮下载的是[需构建的源码](docs/build.zh-CN.md)。

## 两种用法

### 开发者 · 换个助手，接着写购物车

你导入昨天的 Codex 对话，确认一条结账规则，只把这个主题分享给 Claude Code。

> 游客可以直接下单，不用先登录。

**你问**　没登录的顾客点“去结账”，要跳到登录页吗？

**Claude Code 的示例回答**　不用。按你在 Codex 里定的规则，游客可以直接进结账页。

Claude Code 可以通过 OwnRecall 核对这句话在原对话中的位置，其他消息不会随查询结果发过去。

### 个人助手 · 一份笔记，只分享一行

你把两行出行笔记导入本机库，只确认并分享第一行。

| 笔记原文 | Codex 通过这份配置能读到吗？ |
| --- | --- |
| 坐火车时，我宁愿晚到半小时，也不想换乘。 | 可以 |
| 我喜欢靠窗的座位。 | 不可以 |

**你问**　换乘一次，10:00 到。坐直达车，10:20 到。你建议选哪趟？

**Codex 的示例回答**　建议坐 10:20 到的直达车。晚到 20 分钟，在你能接受的半小时内，还省了一次换乘。

车次由你提供，OwnRecall 提供偏好，助手给出建议。[用这两行笔记核对分享范围](docs/clients.zh-CN.md#personal)

## 改过的要求，会自动改回去吗？

网店商品图原定宽 800 像素，后来改成 640 像素。你在 OwnRecall 更正要求，换用新配置分享。现在设计方案要重审，你停用了记录新要求的那段对话。

| 这时再问 | 仍然可以核对的内容 |
| --- | --- |
| 上次代码用了多宽？ | **640 像素。** 一份单独分享的开发笔记记录了实现情况，是否上线仍未知。 |
| 下一批图该做多宽？ | **需要你确认。** 800 已作废，640 的要求也无法再引用。工具返回 `unknown`，助手应先问你。 |

[逐步核对自查结果](docs/validation.zh-CN.md) · [下载离线图解](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html)

## 试用范围与隐私

只导入有权使用的 UTF-8 离线副本，每份最多 32 MiB。JSONL 限单会话，Markdown 按整行引用。[支持的输入和客户端](docs/clients.zh-CN.md#inputs)

**请先用示例资料，别导入私人记录。** 本机库可能明文保存未确认的内容。把库放在助手不能直接读取的位置。撤权只能限制今后通过 OwnRecall 的读取，无法收回客户端已保存或转发的副本。自查验证的是工具行为，实际助手如何使用引文需另行检查。[隐私与撤权](docs/privacy.zh-CN.md)

## 参与开发

`main` 包含[产品源码](app/preview/alpha.ts)、[构建器](build.py)和[验证程序](verify.py)。可以[从源码独立构建](docs/build.zh-CN.md)，无需下载成品。欢迎[第一次贡献](CONTRIBUTING.md#中文)。

[获取帮助](SUPPORT.md#中文) · [私密报告](SECURITY.md#中文) · [版本变更](CHANGELOG.md#中文) · [路线图](ROADMAP.md#中文) · [历史研究](research/p32/README.zh-CN.md)
