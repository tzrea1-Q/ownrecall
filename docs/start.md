# Start with OwnRecall Local Alpha

[简体中文](start.zh-CN.md) · [Home](../README.md) · [Release v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1)

Try the bundled example without connecting an assistant. Your store changed its thumbnail size. How wide should the next batch be? The program uses invented records.

| Goal | Start here |
| --- | --- |
| See the example without Node.js | Save [try.html](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html) and open it offline in a browser. This is an illustration. |
| Test the release once from a `main` checkout | [Run the one-time check](#check). It removes the temporary installation and project. |
| Keep the program and reopen a project | Download [OwnRecall_Local_Alpha.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip) and [install it locally](#install). |
| Inspect or rebuild the program | Use this repository or [OwnRecall_Alpha_Source.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Alpha_Source.zip). Follow [Build from source](build.md) for source archives, including GitHub’s automatic downloads. |

For the three **release attachments** above (program ZIP, standalone source ZIP and offline illustration), run `shasum -a 256 FILENAME` and compare it with the [release SHA256SUMS](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/SHA256SUMS). A match detects changes relative to that list. It cannot authenticate the publisher. Check the digest through an independent trusted channel before running code.

GitHub’s automatic source archives have separate checks. For a trusted `main` download, verify the extracted build inputs with `SOURCE.sha256`. For the original release tag, use the `SHA256SUMS` inside its source directory. [Identify your source tree](build.md) before building.

Use a POSIX shell on macOS or Linux, **Node.js 24.12–24.x** with built-in TypeScript and SQLite enabled, and `unzip`. Check your version with `node -v`. The ZIP includes the runtime dependency. **Terminal prompts and sample quotes are in Chinese.** The local exercises need no account, assistant, model, API key, personal files or npm install.

<a name="check"></a>
## Run the one-time check

From the root of a trusted `main` checkout, choose **one** command. The first downloads the pinned program ZIP from GitHub.

```sh
node scripts/try-alpha.mjs --download
```

For a fully offline run, point the script at a ZIP you already downloaded. Adjust the path as needed.

```sh
node scripts/try-alpha.mjs "$HOME/Downloads/OwnRecall_Local_Alpha.zip"
```

Both paths verify the ZIP’s size and SHA-256, run the installation check and synthetic handoff in a temporary folder, then clean up. Your original ZIP and client settings stay untouched. Look for **`PASS`** and `800 → 640 → unknown` on the `width` line. You can stop here.

The final `unknown` is expected. You replaced the 800 px instruction, then stopped sharing the conversation with the new size. Before creating the next batch, the assistant should ask you. [See each step](validation.md).

<a name="install"></a>
## Keep the program for reuse

Start in the directory containing the downloaded **program** ZIP. The commands use `shasum` and create a private folder at `$HOME/.ownrecall-alpha`. Keep it outside cloud sync and assistant workspaces. Use a fresh path throughout if that name is already taken. Stop on any error.

```sh
echo 'b6fbe4419dd7ef2e7af5f35ea35c7147151f92dd5abf5895e6eff0f8ebc16751  OwnRecall_Local_Alpha.zip' |
  shasum -a 256 -c - &&
  BASE="$HOME/.ownrecall-alpha" &&
  mkdir -m 700 "$BASE" &&
  unzip -q OwnRecall_Local_Alpha.zip -d "$BASE" &&
  cd "$BASE/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs --check-install &&
  node ownrecall.mjs self-check
```

Both Node commands should report `"ok":true`. The first checks Node and the bundled files. The second imports three invented snapshots, scripts the approvals and uses local stdio servers with Codex and Claude Code configurations. It calls `get_context` and `read_evidence`, checks the quote and its location, then removes its temporary library. It runs no assistant and changes no client settings.

| Field in the second result | Expected result |
| --- | --- |
| `before`, `corrected`, `staleRefRejected` | 800 changes to 640. The old reference fails (`true`). |
| `afterRevocationAndRestart` | `unknown` after disabling the correction, reindexing and restarting the server. |
| `independent`, `afterWithdrawal` | The code implements 640 px. Deployment is unknown. Withdrawing this separate approval leaves `unknown`. |

<a name="sample"></a>
## Read the quote in a sample library

In the same terminal, create a **new** library alongside the program. The sample already includes the correction.

```sh
DB="$BASE/sample" &&
  node ownrecall.mjs sample "$DB" &&
  node ownrecall.mjs recall "$DB" width &&
  node ownrecall.mjs recall "$DB" build
```

For `width`, look for `confirmed`, the quote `我们决定改用 640 像素。` (“We decided to switch to 640 px”), `anchor.format` = `claude-code`, `anchor.source` = `revision` and `locator` = `byte:0`. For `build`, the Markdown note confirms implementation only.

To test a [read-only client](clients.md#configure) with both topics, connect **before** the next step. This is optional. Use only invented data.

<a name="reopen"></a>
## Reopen, disable the source and check again

In any new terminal, reopen the same project without `--new`. Choose `8` to list sources and topics, `6` then `width` to inspect the decision, and `q` to quit.

```sh
BASE="$HOME/.ownrecall-alpha" &&
  DB="$BASE/sample" &&
  cd "$BASE/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs work "$DB"
```

**Run this only on the sample.** `revoke` immediately disables the entire source without a prompt. Every topic relying on it loses that evidence.

```sh
test -n "$BASE" && test "$DB" = "$BASE/sample" &&
  node ownrecall.mjs revoke "$DB" claude-code/revision &&
  node ownrecall.mjs reindex "$DB" &&
  node ownrecall.mjs recall "$DB" width &&
  node ownrecall.mjs recall "$DB" build
```

Each command starts a new process. The owner sees `unknown` with `source_disabled` for `width`. The old 800 px approval stays retired. `build` remains `confirmed`. If you connected a client, restart it and [repeat both reads](clients.md#verify) with the same configuration. It should abstain on `width` and still return the independent note.

To withdraw just the note, run `node ownrecall.mjs withdraw "$DB" build` interactively, review the quote and enter `yes`. Now `node ownrecall.mjs recall "$DB" build` should return `unknown` with `withdrawn`.

<a name="cleanup"></a>
## Finish or keep practicing

- [Practice approving and correcting your own invented quotes](clients.md#menu) in a separate library. Read the [privacy guide](privacy.md) before importing anything else.
- To clean up, remove the `ownrecall` entries you added, disconnect clients and stop servers. Run `cd "$HOME"`. Delete only the disposable `sample` directory under `.ownrecall-alpha`. To uninstall, remove the separate `OwnRecall_Local_Alpha` directory too. Check other libraries, snapshots, downloads and backups individually.

[Resolve a failed step](troubleshooting.md) · [Get help](../SUPPORT.md)
