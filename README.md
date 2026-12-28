# OwnRecall

[简体中文](README.zh-CN.md) · [Local Alpha v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1)

**Hand a project decision to your next coding assistant with the exact quote you approved.** OwnRecall keeps the records on your machine. You choose which topics to share, and the assistant can check the source and location of each quote.

| Try the Local Alpha | What to do |
| --- | --- |
| **[Download OwnRecall_Local_Alpha.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)** | The program includes its dependency and both guides. Follow the [English guide](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/README.md) or [中文指南](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/README.zh-CN.md) to verify and run it with Node.js. |
| [Download the interactive demo](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html) | Open `try.html` offline in a browser. Click through three illustrated steps. No installation needed. |
| [Run a one-time check from main](#run-a-one-time-check-from-main) | Test the released program with synthetic data. The script cleans up afterward. |

**Which thumbnail width is approved now?** In the demo, you approve 800 px from a Codex conversation, correct it to 640 px using Claude Code, then disable access to the correction.

After reindexing and restarting, `width` returns **`unknown`**. The old 800 px decision stays retired. A separate Markdown note (`build`) still confirms that the code implements 640 px. Deployment remains unverified.

## Run a one-time check from main

On macOS or Linux, open a POSIX shell at the root of a `main` checkout. You need **Node.js 24.12–24.x** with built-in TypeScript and SQLite, plus `unzip`. No `npm ci`, account, assistant, model, API key or personal files are needed.

Download the program ZIP from GitHub and run the check in one command.

```sh
node scripts/try-alpha.mjs --download
```

If you already have the program ZIP, substitute its path to run entirely offline.

```sh
node scripts/try-alpha.mjs /path/to/OwnRecall_Local_Alpha.zip
```

Both commands verify the ZIP against a pinned SHA-256 digest, unpack it in a temporary directory, run `--check-install` and `self-check`, then remove the temporary files. The check simulates your approvals and uses local read-only tools. It leaves client settings untouched.

Look for **`PASS`** and `800 → 640 → unknown` on the `width` line. The check also verifies that the old reference expires and that withdrawing approval of the Markdown note makes `build` unknown too.

## What you can share

The Alpha accepts three kinds of authorized offline copies, up to 32 MiB each. Use UTF-8 Markdown or a single finished Codex or Claude Code session in JSONL. There is no account sync. Review the speaker and full quote before sharing selected topics through read-only MCP.

**Use invented data for this trial.** The library may store unapproved passages in plaintext. Keep the library outside directories the assistant can read. Clients can copy or forward results. Revocation limits future reads through OwnRecall and cannot recover earlier copies.

## Try a handoff of your own

In an interactive terminal in the unpacked, verified program folder, create a disposable project for invented records. `--new` needs a path that does not exist yet. Use the same terminal to reopen the project with `node ownrecall.mjs work "$DB"`.

~~~sh
LAB=$(mktemp -d) && DB="$LAB/project" && node ownrecall.mjs work "$DB" --new
~~~

Prepare three invented Markdown files, one line each. The menu prompts are in Chinese. See `START_HERE.md` in the ZIP for client setup. Load each new read-only configuration and restart the intended client before checking it.

1. Import “We approved 800 px.” under `markdown/brief` with menu `1`. Use `2` to confirm the line as a `decision` for `width`. Import “The code implements 640 px. Deployment is unknown.” separately under `markdown/build`. Confirm it as a `fact` for `build`. Use `7` to share `width build` with Codex. Check both topics.
2. Import “We changed the approval to 640 px.” under `markdown/revision`. Use `3` to correct `width`, then `7` to share `width build` with Claude Code. Check that the new configuration gives 640 px and the old one returns `unknown` for `width`.
3. Disable `markdown/revision` using `5`. Check both configurations again. Now `width` is `unknown` on both and `build` still has evidence. **Disabling a source affects every topic relying on it**, even quotes on different lines of the same file.

Before acting, ask each assistant to call `get_context` separately for each `topic`, then `read_evidence` on each fresh reference. If a topic returns `unknown`, stop work on it and ask the owner. Do not reuse a previous answer.

[Report a trial problem](CONTRIBUTING.md#local-alpha) · [Report sensitive issues privately](SECURITY.md)

## Research baseline on main

For the released program's source, use [OwnRecall_Alpha_Source.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Alpha_Source.zip) and the [build instructions](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/README.md#build-from-source). The prototype on `main` explores [20 offline formats](fixtures/preview/channels.tsv) using synthetic fixtures. The Alpha supports only the three inputs above.

- **Handoff and review** · [Run the prototype](docs/preview.md) · [中文上手](docs/preview.zh-CN.md) · [Handoff demo](packages/preview/src/demo.ts) · [Review quotes](docs/memory.md) · [First local check](docs/first-run.zh-CN.md) · [Per-format results](research/evidence/preview.tsv)
- **Memory** · [P3.2](docs/p32.zh-CN.md) detected 48/50 target intents with six false suggestions in 40 distractors. [P3.1](docs/p31.zh-CN.md) passed 376/400 checks with simulated review and 400/400 after targeted fixes on those cases. [100 development questions](fixtures/preview/memory-questions.jsonl) · [Results](docs/results.zh-CN.md) · [Design review](docs/memory-review.zh-CN.md)
- **Replay** · [Input contract](docs/input-v1.md) · [Channels](fixtures/v1/channels.tsv) · [Fixtures](packages/replay/src/fixtures.ts) · [24 questions](fixtures/v1/questions.jsonl) · [P0 report](docs/p0.zh-CN.md)
- **Storage** · With the same indexes, deduplication and compression reduced the database by 81.3% for mixed synthetic conversations and 89.4% for repetitive logs. Unique short messages saved nothing. [SQLite storage and upgrade](docs/storage.md) · [Measurements](research/evidence/storage.tsv) · [Methodology](docs/storage.zh-CN.md)
- **Reproduction** · [18 memory checks](research/repro/memory_contract.py) · [100,000-record retrieval probe](research/repro/evidence_probe.py) · [Recorded run](research/evidence/probe.log) · [Reproduction notes](research/README.md) · [Contributor checks](CONTRIBUTING.md)

[Roadmap](ROADMAP.md) · [Technical design (中文)](docs/design.zh-CN.md) · [Source inventory](docs/sources.csv)

[MIT](LICENSE). The inventory draws on [hstry](https://github.com/byteowlz/hstry) and [idid](https://github.com/useidid/idid). See the [notices and reference revisions](research/README.md).
