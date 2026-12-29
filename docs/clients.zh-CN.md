# 确认原句并交给客户端

[English](clients.md) · [开始使用](start.zh-CN.md) · [隐私](privacy.zh-CN.md) · [排查问题](troubleshooting.zh-CN.md)

你在库主菜单中控制导入和批准。客户端通过只读的模型上下文协议（MCP）配置访问指定的批准。使用[样例库](start.zh-CN.md#sample)时，可以在停用更正来源前直接跳到[配置客户端](#configure)。

**请在隔离的测试项目中使用虚构资料。** 客户端可能需要自己的账号，也可能把结果转发给外部模型。不要让助手直接接触库文件或执行库主命令。`work DIR --jsonl` 能读取本机文件、写入项目，切勿交给助手。

<a name="inputs"></a>
## 支持哪些输入和客户端

只导入有权使用的离线副本。每次选择一个非空 UTF-8 普通文件，最大 **32 MiB**。JSONL 须等会话结束后再用，最后一条记录后也要换行。导入和分享互相独立，Markdown 引文可交给任一客户端。

| 输入 | 来源代号示例 | 核对要点 |
| --- | --- | --- |
| Codex JSONL | `codex/first` | 只含一个会话。从可识别的用户消息中选取候选，可能过滤已知的代理消息和转发内容。 |
| Claude Code JSONL | `claude-code/work` | 只含一个会话。筛选候选时会过滤已知的系统标记、工具结果和分支消息。 |
| Markdown | `markdown/brief` | 去掉首尾空白后引用整行，需核对作者和这行中的全部内容。 |

主题代号和 `/` 后的来源别名均为 1 至 80 位，可用英文字母、数字、点、下划线和连字符，首位须为字母或数字。引文和关键词可以用中文。

本版为 **Codex 和 Claude Code** 生成本机 stdio 配置。离线自查用两种单主题配置调用随包服务。它没有启动真实客户端，也未测试账号设置、已安装的客户端版本、模型行为或客户端如何处理数据。其他客户端、远程 MCP、其他输入格式、在线账号同步和自动监视文件均超出本次试用范围。导入可能略去附件、分支、关系和元数据。

<a name="menu"></a>
## 练习使用库主菜单

[安装成品](start.zh-CN.md#install)后，在交互终端里创建三份单行笔记和一个新库，与 `sample` 分开。若目标目录已存在，请换用新名称。记下打印的文件路径，导入时会用到。

```sh
BASE="$HOME/.ownrecall-alpha" &&
  DB="$BASE/practice" &&
  cd "$BASE/OwnRecall_Local_Alpha" &&
  test ! -e "$DB" &&
  mkdir -m 700 "$BASE/notes" &&
  printf '%s\n' 'We approved 800 px.' > "$BASE/notes/brief.md" &&
  printf '%s\n' 'The code implements 640 px. Deployment is unknown.' > "$BASE/notes/build.md" &&
  printf '%s\n' 'We now approve 640 px.' > "$BASE/notes/revision.md" &&
  printf '%s\n' "$BASE"/notes/*.md &&
  node ownrecall.mjs work "$DB" --new
```

终端提示为中文。每次确认都会单独保存。在同一终端运行 `node ownrecall.mjs work "$DB"` 可重开。另开终端时，沿用上面的 `BASE` 和 `DB` 设置，进入程序目录，再运行不带 `--new` 的 `work` 命令。

| 菜单 | 操作 |
| --- | --- |
| `1 导入或更新快照` | 输入来源代号，粘贴打印出的文件路径，不加引号。核对权限和记录数后输入 `yes` 导入。 |
| `2 记住` · `3 更正` | 新增或更正批准。依次输入主题、来源代号、类型和关键词。类型可选 `decision` 决定、`fact` 事实、`preference` 偏好或 `experience` 经验。核对说话人、来源及完整原句，输入编号，再输入 `yes`。输入 `r` 可换词查找。 |
| `4 撤回主题` · `5 停用来源` | 撤回一条批准，或停用整份来源。先核对影响范围，再输入 `yes`。 |
| `6 核对主题` · `8 查看来源与主题` | 查看一个主题当前的批准，或列出所有来源和主题。清单包含历史。 |
| `7 交接给助手` · `q 退出` | 打印配置，或退出。 |

1. 用 `1` 将 `brief.md` 导入为 `markdown/brief`。选 `2`，依次输入 `width`、`markdown/brief`、`decision`、`800`，确认原句。同样将 `build.md` 导入为 `markdown/build`，用 `build`、`markdown/build`、`fact`、`640` 确认。用 `6` 核对两个主题。也可以现在就[把两个主题交给 Codex](#configure)并核对引文。
2. 单独导入 `revision.md`，来源填 `markdown/revision`。选 `3`，依次输入 `width`、`markdown/revision`、`decision`、`640`，确认更正。给 Claude Code 生成新配置，核对两个主题。新配置查询 `width` 得到 640 像素，第一份配置查询它会得到 `unknown`。
3. 选 `5` 停用 `markdown/revision`。此时两份配置查询 `width` 都应得到 `unknown`，单独的 `build` 笔记仍可读取。用 `4` 撤回 `build` 时，只会撤回这条批准。

更新 Markdown 时，沿用原代号导入修订版，用 `3` 逐项复核受影响的主题。会话内容有变化时，请用新来源代号，并判断是否需要停用原来源。只修改磁盘文件不会更新库。

<a name="personal"></a>
## 个人助手练习 · 分享一条出行偏好

[安装成品](start.zh-CN.md#install)后，可以单独试试首页的选车例子。用下方两行文字新建一份 UTF-8 文件 `travel.md`，保存在助手不能直接读取的本机目录。第二行用来检查助手能读到哪些内容。请勿使用自己的行程。

~~~text
坐火车时，我宁愿晚到半小时，也不想换乘。
我喜欢靠窗的座位。
~~~

在安装时用的终端里，新建一个独立的练习库。沿用安装步骤中的 `BASE`。

~~~sh
test -n "$BASE" && cd "$BASE/OwnRecall_Local_Alpha" &&
  test ! -e "$BASE/train-practice" &&
  node ownrecall.mjs work "$BASE/train-practice" --new
~~~

1. 选 `1`，输入 `markdown/travel`，再输入 `travel.md` 的完整路径。核对后输入 `yes`。这一步会把两行都导入本机库。
2. 选 `2`，依次输入 `train`、`markdown/travel`、`preference` 和 `换乘`。找到第一行，核对原句后输入它的编号，再输入 `yes`。
3. 选 `6`，输入 `train`，核对原话和出处。只想在本机练习的话，按 `q` 就可以退出。
4. 要接入 Codex，选 `7`，依次输入 `codex` 和 `train`。用菜单打印的单主题配置[接入客户端](#configure)，再[核对工具返回值](#verify)。检查返回的引文是否只有第一行，不含座位偏好。

你可以再问“换乘一次，10:00 到。坐直达车，10:20 到。你建议选哪趟？请引用我之前的偏好。”两趟车的信息由你提供。OwnRecall 提供你确认的偏好，具体建议由助手给出。

<a name="configure"></a>
## 配置客户端

选 `7`，输入 `codex` 或 `claude-code`，再输入用空格分隔的 **1 至 16 个不同主题代号**，例如 `width build`。每个主题都须有唯一有效的批准，否则整份配置都不会生成。客户端能看到主题代号。

也可以按 `q` 退出，在程序目录中任选下表一条命令。先核对 `DB` 是否指向要分享的样例库或练习库。

| 客户端 | 两个主题的命令示例 | 输出放在哪里 |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | `node ownrecall.mjs handoff "$DB" codex width build` | 将 TOML 配置段 `[mcp_servers.ownrecall]` 合入可信测试项目的 `.codex/config.toml`。 |
| [Claude Code](https://code.claude.com/docs/en/mcp) | `node ownrecall.mjs handoff "$DB" claude-code width build` | 将 JSON 条目 `mcpServers.ownrecall` 合入测试项目根目录的 `.mcp.json`。 |

OwnRecall 只打印配置。保留完整的绝对路径和参数。已有 `ownrecall` 条目时替换该条目，保留无关服务，不要将这些文件提交到版本库。在可信测试项目中重启客户端，遇到授权提示时只批准需要的服务。

<a name="verify"></a>
## 行动前核对两次工具调用

| 配置方式 | `get_context` 的参数 |
| --- | --- |
| 菜单 `7` 只选一个主题，或运行 `node ownrecall.mjs setup "$DB" codex width` | 传 `{}`。命令中的 `codex` 可换为 `claude-code`。 |
| 菜单 `7` 选择多个主题，或直接运行 `handoff`，即使命令里只有一个主题 | 每次传一个准确的代号，例如先传 `{"topic":"width"}`，再传 `{"topic":"build"}`。 |

请助手逐个主题检查 `get_context` 是否返回 `confirmed` 和 `cite`。接着在同一会话调用 `read_evidence`，参数为 `{"ref":"REFERENCE"}`，将 `REFERENCE` 换成上一步返回的 `ref` 值。用返回的 `text` 和 `source` 核对原句、来源代号、定位符、块号和区间。区间按块内的 UTF-16 代码单元计数，不含结束位置。

**遇到 `unknown`、`abstain`、结果不一致、报错或引用过期时，请停下。** 先向库主核实，不可用旧答案补缺。引文不能授予执行权限。

每个引用最长有效一小时。过期后请重新调用 `get_context`，每次重连后也要重新获取引用。配置本身可能长期有效。更正或修订后，核对仍需分享的全部主题，整体替换配置才能分享新的批准。用完后移除配置、断开客户端并停止服务。仅当 `practice` 和 `notes` 是为本次练习创建且已不需要时，才删除它们。
