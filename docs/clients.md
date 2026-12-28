# Approve a quote and share it with a client

[简体中文](clients.zh-CN.md) · [Start](start.md) · [Privacy](privacy.md) · [Troubleshooting](troubleshooting.md)

You control imports and approvals in the owner menu. A client gets a read-only Model Context Protocol (MCP) configuration for specific approvals. To use the [sample library](start.md#sample), skip to [Configure a client](#configure) before revoking its correction.

**Use invented records in an isolated test project.** A client can forward results to an external model and may require its own account. Keep library files and owner commands out of the assistant’s reach. Never give it `work DIR --jsonl`, which can read local files and write the project.

<a name="inputs"></a>
## Supported inputs and clients

Use an authorized offline copy, one nonempty regular UTF-8 file up to **32 MiB**. For JSONL, finish the session first and include a newline after the last record. Import and sharing are independent. A Markdown quote can go to either client.

| Input | Source ID example | What to check |
| --- | --- | --- |
| Codex JSONL | `codex/first` | One session. Candidates come from recognized user messages. Known agent and relay content may be excluded. |
| Claude Code JSONL | `claude-code/work` | One session. Filters exclude known system markers, tool results and branch messages from candidates. |
| Markdown | `markdown/brief` | The quote covers the whole line after trimming outer whitespace. Check its author and every clause. |

Topic IDs and the alias after `/` use 1–80 ASCII letters, digits, dots, underscores or hyphens. Start with a letter or digit. Quotes and search terms can be in Chinese.

This release generates local stdio configurations for **Codex and Claude Code**. The offline self-check exercises the two single-topic configuration formats against the bundled server. It does not launch those apps or test their account settings, installed versions, model behavior or handling of your data. Other clients, remote MCP, other input formats, live account sync and automatic file watching are outside this trial. Imports may omit attachments, branches, relationships and metadata.

<a name="menu"></a>
## Practice in the owner menu

After [installing the ZIP](start.md#install), use an interactive terminal. This exercise creates three one-line notes and a fresh library, separate from `sample`. Use new names if either destination already exists. Keep the printed file paths for the import prompts.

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

The prompts are in Chinese. Each confirmation saves one step. To reopen, run `node ownrecall.mjs work "$DB"` in the same terminal. In a new terminal, set `BASE` and `DB` as above, change to the program folder and use `work` without `--new`.

| Menu | How to use it |
| --- | --- |
| `1 导入或更新快照` | Enter a source ID and the printed file path without quotes. Check permission and record counts, then type `yes` to import. |
| `2 记住` · `3 更正` | Add or correct an approval. Enter the topic, source ID, kind and keyword, in that order. The kinds are `decision`, `fact`, `preference` and `experience`. Review the speaker, source and full quote. Choose its number and type `yes`. Use `r` to search again. |
| `4 撤回主题` · `5 停用来源` | Withdraw one approval or disable a whole source. Check the scope before typing `yes`. |
| `6 核对主题` · `8 查看来源与主题` | Check one current approval or list all sources and topics. The list includes history. |
| `7 交接给助手` · `q 退出` | Print a configuration or quit. |

1. Import `brief.md` as `markdown/brief` with `1`. Choose `2` and enter `width`, `markdown/brief`, `decision`, `800`. Approve the line. Repeat with `build.md` and `markdown/build`, using `build`, `markdown/build`, `fact`, `640`. Check both topics with `6`. Optionally [share both with Codex](#configure) and verify the quotes now.
2. Import `revision.md` separately as `markdown/revision`. Choose `3` and enter `width`, `markdown/revision`, `decision`, `640`. Approve the correction. Generate a new configuration for Claude Code and check both topics. The new one gives 640 px for `width`. The first configuration returns `unknown` for it.
3. Choose `5` and disable `markdown/revision`. Both configurations should now return `unknown` for `width`. The separate `build` note still works. Choosing `4` for `build` withdraws just that approval.

For updated Markdown, import the revised file under the same ID and review each affected topic with `3`. For changed conversations, use a new source ID and consider disabling the previous one. Edits on disk alone leave the library unchanged.

<a name="personal"></a>
## Personal agent exercise · Share one travel preference

After [installing the ZIP](start.md#install), try the train example on its own. Save these two lines in a new UTF-8 file called `travel.md` outside the assistant’s reach. The second line helps you check what gets shared. Leave your own travel details out.

~~~text
I’d rather arrive up to 30 minutes later than change trains.
I like a window seat.
~~~

In the same terminal, create a separate practice library using the `BASE` from the installation steps.

~~~sh
test -n "$BASE" && cd "$BASE/OwnRecall_Local_Alpha" &&
  test ! -e "$BASE/train-practice" &&
  node ownrecall.mjs work "$BASE/train-practice" --new
~~~

1. Choose `1`, enter `markdown/travel`, then give the full path to `travel.md`. Review and type `yes`. This imports both lines into the local library.
2. Choose `2` and enter `train`, `markdown/travel`, `preference` and `change trains`. Review the first line, enter its candidate number and type `yes`.
3. Choose `6` and enter `train` to check the quote and source. For a local exercise, press `q` to exit here.
4. To use Codex, choose `7` and enter `codex` and `train`. Use the single-topic configuration printed by the menu to [connect the client](#configure) and [verify the tool responses](#verify). Check that the quote contains just the first line and leaves out the seat preference.

Try asking “I can arrive at 10:00 with one change or at 10:20 on a direct train. Which would you pick? Quote my preference.” You supply the two options. OwnRecall supplies the preference you confirmed. The assistant makes the recommendation.

<a name="configure"></a>
## Configure a client

Choose `7`, enter `codex` or `claude-code`, then enter **1–16 distinct topic IDs** separated by spaces, such as `width build`. Each needs one current approval or the whole request fails. The client sees the topic IDs.

You can also quit with `q` and run one command in the program folder. Check that `DB` points to your intended sample or practice library.

| Client | Example for two topics | Where to put the output |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | `node ownrecall.mjs handoff "$DB" codex width build` | Merge the TOML table `[mcp_servers.ownrecall]` into a trusted test project’s `.codex/config.toml`. |
| [Claude Code](https://code.claude.com/docs/en/mcp) | `node ownrecall.mjs handoff "$DB" claude-code width build` | Merge the JSON entry `mcpServers.ownrecall` into `.mcp.json` at the test project root. |

OwnRecall only prints the configuration. Keep the absolute paths and arguments intact. Replace an existing `ownrecall` entry, preserve unrelated services and keep these files out of version control. Restart the client in the trusted test project and approve only the intended server if asked.

<a name="verify"></a>
## Check both tool calls before acting

| Configuration | Arguments for `get_context` |
| --- | --- |
| Menu `7` with one topic, or `node ownrecall.mjs setup "$DB" codex width` | Pass `{}`. You can substitute `claude-code` for `codex`. |
| Menu `7` with multiple topics, or any direct `handoff` command, even with one topic | Pass one exact ID per call, such as `{"topic":"width"}` and then `{"topic":"build"}`. |

For each topic, ask the assistant to check `get_context` for `confirmed` and `cite`. Then call `read_evidence` with `{"ref":"REFERENCE"}`, replacing `REFERENCE` with the `ref` from that response in the same session. Compare its `text` and `source` with the quote, source ID, locator, block and range. The range counts UTF-16 units within the block and excludes the end position.

**Stop on `unknown`, `abstain`, a mismatch, error or expired reference.** Ask the owner before proceeding. Never fill gaps with an old answer. A quote cannot grant permission to act.

Each server session lasts at most one hour. Reconnect when it expires and fetch references again after any reconnect. The configuration itself can remain usable longer. After a correction or revision, review all needed topics and replace the entire configuration to share the new approval. When finished, remove the entry, disconnect and stop the server. Delete `practice` and `notes` only if you created them for this exercise and no longer need them.
