# 排查 Local Alpha 问题

[English](troubleshooting.md) · [开始使用](start.zh-CN.md) · [客户端](clients.zh-CN.md) · [隐私](privacy.zh-CN.md)

查明失败步骤前，请保持客户端断开。若已撤回的批准重新出现、私人资料泄露或可能丢失数据，请立即停止写入，保护当前资料库，按[安全说明](../SECURITY.md#中文)私下报告。

## 定位首个失败步骤

[一次性自查](start.zh-CN.md#check)失败时会打印步骤名。已安装的成品命令需在解压出的 `OwnRecall_Local_Alpha` 目录内运行。

| 步骤或现象 | 如何处理 |
| --- | --- |
| `usage` 或找不到启动器 | 在 `main` 分支根目录运行 `node scripts/try-alpha.mjs --help`。在解压后的成品目录运行 `node ownrecall.mjs help`。[源码包需要先构建](build.zh-CN.md)。 |
| `runtime` | 用 `node -v` 查看版本。使用启用内置 TypeScript 和 SQLite 的 24.12 至 24.x。自查脚本接受 macOS 和 Linux。本机验证覆盖 macOS arm64 和同机的 Debian 12 arm64 容器。原生 Windows 和其他环境尚未验证。 |
| `download` 或 `archive` | 手动下载[成品 ZIP](start.zh-CN.md#install)。选择可读的普通文件，路径加引号。脚本会拒绝符号链接。 |
| `digest` | 停止运行，核对文件名、发行版本和 SHA-256。脚本只接受正式发布的 ZIP。[本机构建的成品](build.zh-CN.md)请用 `verify.py` 核验。 |
| `temporary`、`unpack` 或 `cleanup` | 检查可用空间、临时目录权限及 `command -v unzip` 的结果。清理失败时，只检查本次运行创建的临时目录。 |
| `install` 或 `handoff` | 将校验通过的 ZIP 解压到新建的私有目录，不要混装文件或在里面安装依赖。先运行 `node ownrecall.mjs --check-install`，再运行 `node ownrecall.mjs self-check`。检查 Node 能否启动本机子进程。 |
| `demo` | 将发行版的 `try.html` 保存到本机，用浏览器打开。要实际运行工具，请使用成品 ZIP。 |

## 核对项目和引文

- **无法新建或重开。** `sample` 和 `work DIR --new` 都要求目标路径尚不存在。请在交互终端[用 `work` 重开](start.zh-CN.md#reopen)。检查目录和库文件是否仅限本人访问。中断后先选菜单 `8`，再选 `6` 核实已保存的内容。
- **导入失败或数量异常。** 核对[输入限制](clients.zh-CN.md#inputs)、来源代号和 JSONL 末行换行符。会话有变化时用新别名。确认前检查 `records`、`skipped`、`omitted` 和 `missingTimes`。未变化的快照无需重复导入。
- **找不到引文。** 每次最多检查 25 条命中，列出 10 项候选。关键词和单条引文上限均为 512 个 UTF-16 代码单元。试试更具体的关键词。核对原件的作者、上下文和单行长度，拿不准时取消。
- **确认后没有变化。** `applied: false` 表示尚未写入。预览已过期或文件、库有变化时，先核实当前状态，再重新预览。新库每个主题可容纳 256 个事件，最后一格留给撤回。

## 查明决定不可用的原因

以库主身份运行 `node ownrecall.mjs status "$DB"` 和 `node ownrecall.mjs recall "$DB" width`，将 `width` 换成待核对的主题。客户端可能只能看到 `unknown` 和 `abstain`。

| 库主看到的原因 | 下一步 |
| --- | --- |
| `not_recorded` | 核对库和主题拼写。新增批准请选菜单 `2`。 |
| `withdrawn` | 库主已撤回批准。停止使用该引文。 |
| `source_disabled` | 核对来源的 `enabled`。若撤权失败或结果不明，请按仍可能读取处理，保持客户端断开。 |
| `source_changed` | 选菜单 `3`，按当前修订逐项复核受影响的主题。 |
| `needs_review` 或依据冲突 | 核对原件。不要凭历史记录自行选定一个值。 |

**库主能看到引文，客户端却读不到。** 用 `6` 逐项核对待分享的主题。按获准的完整清单[重新生成配置](clients.zh-CN.md#configure)，替换唯一的 `ownrecall` 条目。重启客户端，核对[参数格式和引用](clients.zh-CN.md#verify)。路径变化、批准变更或沿用旧会话的引用都可能导致请求失效。

**怀疑库损坏。** 先停写并保留独立的私有备份。将 `DB` 指向受保护的副本，再运行 `node ownrecall.mjs verify "$DB"`。可能损坏时保留原库，并[查看恢复限制](privacy.zh-CN.md)。重建索引会改写索引，无法恢复已撤销的权限。

普通试用问题请按[支持说明](../SUPPORT.md#中文)处理。条件安全时，用虚构资料在新目录复现。公开表单请保留预设标题，只提交选项。不要附日志、截图、路径、凭据、配置、资料库或个人记录。
