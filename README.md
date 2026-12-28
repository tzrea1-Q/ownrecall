# OwnRecall Local Alpha

[简体中文](README.zh-CN.md) · [v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1)

OwnRecall lets you hand a project decision to another coding assistant with the exact quote, source and location you approved. You keep the records on your machine and choose which topics to share.

Suppose you approved a thumbnail width of 800 px in Codex and corrected it to 640 px in Claude Code. Then you revoke access to the correction. **Which width is approved now?** OwnRecall reports `unknown`. The old 800 px decision stays retired. A separate Markdown note can still show that someone implemented 640 px.

| What you want to do | Download |
| --- | --- |
| See the three steps without installing anything | [try.html](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html) · Save and open locally for an offline illustration. |
| **Run the offline check** | **[OwnRecall_Local_Alpha.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)** · Includes the runtime dependency and both guides. Requires Node.js. |
| Inspect or rebuild the program | [OwnRecall_Alpha_Source.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Alpha_Source.zip) · [Build from source](#build-from-source) first. |

**This repository contains source code.** Run `node ownrecall.mjs` inside the extracted program. GitHub’s automatic source archives also require a build.

## Run the offline check

Use Node.js **24.12–24.x** with built-in TypeScript and SQLite enabled, a POSIX shell, `shasum` and `unzip`. Terminal prompts and sample quotes are in Chinese. The check needs no account, assistant, model, API key or personal files.

Use `shasum -a 256 FILENAME` to compare each download with its entry in the [release SHA256SUMS](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/SHA256SUMS). A matching checksum detects changes relative to that list. It cannot authenticate the publisher. Obtain a trusted digest independently before running code.

Start in the folder containing **OwnRecall_Local_Alpha.zip**. The commands check the ZIP, extract it into a fresh private folder and print its path for cleanup. Keep it outside cloud sync.

```sh
echo 'b6fbe4419dd7ef2e7af5f35ea35c7147151f92dd5abf5895e6eff0f8ebc16751  OwnRecall_Local_Alpha.zip' |
  shasum -a 256 -c - &&
  LAB=$(mktemp -d) && printf '%s\n' "$LAB" &&
  unzip -q OwnRecall_Local_Alpha.zip -d "$LAB" &&
  cd "$LAB/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs --check-install &&
  node ownrecall.mjs self-check
```

Look for `"ok":true` from both Node commands. The second imports three synthetic snapshots, scripts the approvals and calls the local read-only tools using Codex and Claude Code configurations. It leaves client settings untouched.

| Step | What to look for in the second result |
| --- | --- |
| Correct the decision | `before` contains 800, `corrected` contains 640 and `staleRefRejected` is `true`. |
| Revoke the correction, reindex and restart | `afterRevocationAndRestart` is `unknown`. |
| Check the independent note, then withdraw its approval | `independent` says 640 px was implemented. Deployment is unknown. `afterWithdrawal` is `unknown`. |

If a check fails, keep clients disconnected. Check the Node version and archive, then retry in a fresh directory. Local testing covered macOS arm64 and a Debian 12 arm64 container on the same host. This exercise checks the handoff tools. It cannot predict how an assistant will use a quote.

## Inspect the example yourself

In the same terminal, create a disposable sample. The `revoke` command immediately disables the entire correction source in that sample.

```sh
test -n "$LAB" && DB="$LAB/sample" &&
  node ownrecall.mjs sample "$DB" &&
  node ownrecall.mjs recall "$DB" width &&
  node ownrecall.mjs revoke "$DB" claude-code/revision &&
  node ownrecall.mjs reindex "$DB" &&
  node ownrecall.mjs recall "$DB" width &&
  node ownrecall.mjs recall "$DB" build
```

The first `width` query shows the 640 px quote and its source. The second returns `unknown`. The separate `build` topic stays `confirmed`.

## Decide what to share

Open `START_HERE.md` in the program folder for the guides. Run `node ownrecall.mjs work "$DB"` to explore the sample in the owner menu.

- Import only authorized offline copies. Use UTF-8 Markdown or a finished, single-session Codex or Claude Code JSONL file up to 32 MiB. OwnRecall does not sync accounts or watch files. Review the speaker and full quote yourself. Markdown quotes include the entire line.
- Share 1–16 selected topics through read-only MCP. The client calls `get_context` and uses the returned reference with `read_evidence`. After a correction, replace the configuration. If the answer is `unknown`, stop and check the source.
- **Keep the library private.** Imports can store plaintext from across a file, including unapproved material. Software with disk access may read it directly. Never give assistants owner access. Use only synthetic data with external models. Clients can copy or forward results. Revocation affects future reads and cannot retrieve copies already sent.

## Build from source

Verify the source download first. From the extracted source root, use the tools above plus Python 3.12 and npm. The `SHA256SUMS` **inside the source tree** covers source files. npm downloads one locked dependency. Add `--offline` to `npm ci` if it is cached.

```sh
shasum -a 256 -c SHA256SUMS &&
  npm ci --ignore-scripts --no-audit --no-fund &&
  LAB=$(mktemp -d) && printf '%s\n' "$LAB" &&
  python3 build.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  python3 verify.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  unzip -q "$LAB/OwnRecall_Local_Alpha.zip" -d "$LAB" &&
  cd "$LAB/OwnRecall_Local_Alpha"
```

For unchanged sources, look for `Matches the reviewed file list.` The builder regenerates the launcher and compares each program file against `PRODUCT.sha256`. `verify.py` checks the ZIP contents and runs both examples in a temporary folder. ZIP compression can change the archive digest.

Use the packaged launcher and its generated configuration. Shared source modules include other parsers, query tools and a generic server. Running those modules directly is outside this trial. Use the release tag to identify the build. The embedded MCP server reports its own version, `0.1.0`.

- `app/` contains the TypeScript contracts, local vault and CLI. `app/preview/intent-weights.ts` holds fixed coefficients fitted on 152 synthetic examples. The training pipeline and its data are not included. `support/` supplies the guides and local module forwarding files.
- [OwnRecall uses the MIT license](LICENSE). The only bundled third-party runtime dependency is Zod 3.25.76. Its MIT license is in `node_modules/zod/LICENSE` in the program ZIP.

## Finish the trial or roll back

Disconnect clients, remove any configuration you added and stop servers. Leave the trial folder and delete only the printed temporary directory. Manage other libraries, originals and backups separately.

Before switching versions, stop writes, keep the previous program and a verified independent backup, and test in a separate folder. Check the library and permissions before reconnecting. Roll back only the program if compatible. Never replace later corrections or revocations with an older database. An isolated restore requires the trusted, current original and leaves all sources disabled.

## Feedback

Follow [CONTRIBUTING.md](CONTRIBUTING.md) with an invented example, version, OS, Node version, failed step, expected result and behavior after restart. Keep logs, screenshots, paths, databases, configurations and personal data private. For sensitive reports, follow [SECURITY.md](SECURITY.md).
