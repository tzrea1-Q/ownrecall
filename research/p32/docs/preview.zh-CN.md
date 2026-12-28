# OwnRecall P2 离线预览

[接口和命令详解](preview.md) · [逐项支持表](../fixtures/preview/channels.tsv) · [测试](../tests/preview.test.ts) · [导入与空间明细](../research/evidence/preview.tsv)

当前可用本机文件做两件事。一是把不同来源的正文、角色、时间和可识别的关系写入自己的 SQLite 库，二是让获准的 Agent 读取证据和人工决定。所有读取范围由库主在本机配置。程序不扫描账号目录、不读取浏览器凭据，也不自动联网。

## 先运行一次交接

使用 Node.js 24.12 以上的 24.x 版本，在项目根目录运行。

~~~sh
npm ci --ignore-scripts
npm run demo:handoff
~~~

| 场景 | 可读证据齐全时 | 收回邮件权限并重建索引后 |
|---|---|---|
| 工程 | 800 px 是已被替代的提议，邮件批准 640 px，Git 有实现记录。部署未确认 | 仅保留 Git 能支持的实现记录和部署待核实项。批准状态不可用 |
| 日历 | 原计划周二，邮件改为周四。是否出席未知 | 改期依据已不可读，最新安排不能确认。不会把周二重新作为已确认安排 |

演示中由库主明确写入每条决定、状态和所需依据。程序每次读取时核验引用对应的当前修订和授权。它不自动理解邮件、不判断决定的真假，也不会执行对话里出现的命令。历史原文仍可能出现在获准的关键词搜索中，不能把一次搜索命中视为当前事实。

## 先评估文件，再决定是否入库

工作库、WAL、临时文件和个人配置都可能含明文。先在可信本地机器、受保护的私有目录中使用合成资料。不要将个人文件放入仓库。即使仅审计一个文件，也会在系统临时目录短暂创建明文库。

~~~sh
work="$(mktemp -d)"
printf '# 项目日志\n\n已实现 640 px。\n' > "$work/note.md"
npm run --silent preview -- audit markdown "$work/note.md"
npm run --silent preview -- init "$work/db" demo
npm run --silent preview -- preview "$work/db" demo markdown note "$work/note.md"
~~~

`audit` 单独建临时库，核验导入、冷启动读取、重新导入和数据库完整性，正常退出时清理。只输出数量和空间统计。`preview` 预览目标库的新增、修订、未变、缺时、跳过和省略数量。检查后将最后一次预览的 `token` 替换下面的 TOKEN。

~~~sh
npm run --silent preview -- apply "$work/db" demo markdown note "$work/note.md" TOKEN
npm run --silent preview -- verify "$work/db" demo
npm run --silent preview -- refs "$work/db" demo markdown note 640
npm run --silent preview -- stats "$work/db" demo
~~~

同一文件再次导入不会新增版本或回执。追加内容需要重新选择完整文件并预览。已知旧快照不能覆盖新快照。首次出现的文件仍需库主确认新旧顺序。源端缺失不会自动删除旧消息。每个账号和独立文件使用不同且固定的来源别名，例中为 `note`。对采用位置标识的格式，排序或重新导出可能影响身份。字节定位发生变化也会产生新修订。

## 首批渠道与限制

| 格式参数 | 接受的输入 |
|---|---|
| `chatgpt`、`claude-web`、`gemini` | ChatGPT mapping 树、Claude chat_messages、Gemini 会话数组或 AI Studio chunkedPrompt |
| `dsh`、`codex`、`claude-code` | DSH JSONL 或 Zstd JSONL、Codex rollout、Claude Code 项目会话 |
| `opencode`、`cursor`、`openwebui` | OpenCode 两种 SQLite 布局、Cursor Composer 或旧工作区、单账号 Open WebUI chat 数据库 |
| `gemini-cli`、`antigravity`、`pi` | Gemini CLI 会话日志、Antigravity CLI transcript、Pi message 事件 |
| `github-copilot`、`kimi`、`qwen` | Copilot CLI 事件、Kimi Code wire、Qwen Code 新 JSONL 与旧 JSON |
| `markdown`、`csv`、`git` | 单个 Markdown 文档、按单元格定位的 CSV、[指定格式的 Git 提交日志](preview.md) |
| `eml`、`ics` | 单一纯文本邮件、独立 UTC 日历事件 |

- 每次选择一份静态快照。单文件和 Zstd 展开后各限 32 MiB，单次最多 10 万项。日志需要完整换行。数据库需要离线一致性副本，发现 WAL 等伴随文件时拒绝。不要删除平台正在使用的日志文件。
- 本轮保留可识别的父子边。当前选中分支、附件、工具参数、思考内容和完整平台元数据不保证保留。所有结果标为投影。需要完整复原时应保留源文件。
- 邮件仅支持纯文本单体，支持 UTF-8、ASCII 以及 base64、quoted-printable 传输编码。日历暂不接受循环、时区规则和提醒。大型导出、自动发现、OAuth 和实时同步尚未实现。
- 每个入口达到 C2，含义为合成输入通过 OwnRecall 自身的导入、重开、重放、检索重建和撤权验证。Linux x64 上已验证这些约定，真实版本 C3、授权持续同步 C4 均未宣称通过。P0 的 [47 个上游入口](../fixtures/v1/channels.tsv)是历史基线，P2 只认证本页列明的格式。

## Agent 可以读取什么

按[英文示例](preview.md)创建库主决定文件和启动策略。通过 `decision` 命令先预览后确认，声明 `confirmed`、`superseded` 或 `open`，并绑定一到十二条证据引用。启动时将脚本、库目录和策略文件的绝对路径交给可信的本地 MCP 客户端。

~~~sh
node packages/preview/src/stdio.ts "$work/db" "$work/policy.json"
~~~

MCP 只开放 `search_evidence`、`read_evidence` 和 `get_context`。会话最长一小时。引用仅在当前进程会话内有效，每次展开都重查修订。上下文只返回当前任务允许的决定，引用不可用或超出预算会标记 `incomplete`。需要停用某来源时运行 `npm run --silent preview -- revoke "$work/db" demo markdown note`。重新启用使用 `enable` 并重新建立会话。

客户端可能将可见正文继续转发给云端模型。只对可信客户端开放所需来源。只读接口不阻止同一系统账号直接读文件，启动配置也需要保护。变更数据或权限后按[备份要求](storage.md)刷新独立保存的最新状态凭据。P2 尚未提供自动凭据管理。

## 保真与空间实测

[24 份原始格式样本](../research/evidence/preview-upstream.tsv)来自固定版本 hstry 的合成数据生成器，覆盖 14 组。导入 99 项，跳过 49 个事件，另外记录 36 处字段省略。跳过项包括会话头、控制事件等，不能据此推算消息损失率。DSH 另外按 idid 的事件结构验证，覆盖嵌套助手消息、插件身份、Zstd 多帧与截断拒绝。P1 的 58 份预期输出对照另行保留。

`npm run --silent bench:preview` 在每个格式上建独立库，外加两组 2,000 条记录的合成日志。22 组重复导入后数据库、WAL、共享内存文件长度和状态凭据均未改变。对于小样例，空库已有 92 KiB，打开后还有 32 KiB 共享内存文件。下表数据库列含结构和检索索引，均在整理并截断 WAL 之后测量。

| 2,000 条合成记录 | 文件输入 | 逻辑载荷 | 唯一载荷 | 数据库 | 再次导入增长 | 追加一条后的主文件增长 |
|---|---:|---:|---:|---:|---:|---:|
| DSH，10 种重复文本 | 260,890 B | 52,000 B | 260 B | 828 KiB | 0 B | 0 B |
| Codex，不同短文本 | 276,890 B | 56,890 B | 56,890 B | 1,096 KiB | 0 B | 4 KiB |

**短记录的固定开销仍然高。** 同一正文可共享内容块，每次出现仍需保留独立来源、身份、定位和修订。追加后文件没有增长可能只是复用了空闲页。以上为 P2 的历史读数。新版仍重读完整文件，DSH 和 Codex 普通日志可校验前缀后只解析新增部分。详见 [P2.5 存储和 P3 记忆评测](results.zh-CN.md)。

压测查询让全部 2,000 条记录命中同一短语。原先 SQLite 为每条版本重复检查候选块，Codex 样本 20 次查询的 P95 达 757.37 ms。改为先遍历全文索引命中块，再按块引用过滤当前版本和来源。两次复测 P95 为 2.06 与 2.13 ms。机器负载会影响结果。这里测量本机热查询，不包含模型请求。其他对照见 [P1 报告](storage.zh-CN.md)。

## 下一步验证真实版本

优先选择 ChatGPT、DSH、Codex、Claude Code 和 OpenCode。先用本地 [report 命令](memory.md)生成脱敏统计，在本机另行记录导出方式和文件类型，再在本地抽查首尾消息、说话人、特殊字符、时间、分支和工具遗漏。独立核验完成前保持 C2。公开反馈仅使用脱敏汇总和重新构造的虚构例子，切勿贴原始记录、账号、路径、哈希、令牌或完整数据库。
