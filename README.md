# OwnRecall

**Choose what your assistant remembers.** OwnRecall keeps conversations and notes on your machine. Share a project rule or a personal preference so your assistant can check the original words and their source.

[简体中文](README.zh-CN.md) · [Local Alpha v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1) · [MIT](LICENSE) · [Build checks](https://github.com/tzrea1-Q/ownrecall/actions/workflows/checks.yml)

**[Download OwnRecall for local use](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)** · [Verify & install](docs/start.md#install) · [See both examples](https://tzrea1-q.github.io/ownrecall/)

## For developers · Switch assistants while building a cart

Yesterday you gave Codex a checkout rule.

> Guests can check out without signing in.

Today you switch to Claude Code to finish the cart. You import yesterday’s conversation into OwnRecall, confirm that sentence and share just the checkout rule with Claude Code.

> **You** Should the Checkout button send guests to the sign-in page?
>
> **Claude Code (example reply)** No. The rule you gave Codex lets guests go straight to checkout.

**How does Claude Code know?** It asks OwnRecall for the checkout rule and gets back the sentence you chose and its location in the original conversation. You don’t have to send the whole chat.

## For personal agents · Help me pick a train

You once wrote this in your travel notes.

> I’d rather arrive up to 30 minutes later than change trains.

You import the Markdown file into OwnRecall and share just that line. Before your next trip, you look up two trains and ask Codex to help you choose.

> **You** I can arrive at 10:00 with one change or at 10:20 on a direct train. Which would you pick?
>
> **Codex (example reply)** Take the direct train arriving at 10:20. You avoid a transfer and arrive just 20 minutes later, within your 30-minute limit.

**Why the later train?** You supplied the arrival times in your question. Codex got your preference for a direct train from the line you shared through OwnRecall. [Try it with a sample note](docs/clients.md#personal).

## Get started

Use **Node.js 24.12–24.x** with built-in TypeScript and SQLite enabled, a POSIX shell and `unzip` on macOS or Linux. The packaged program includes its runtime dependency. **Terminal prompts and sample quotes are in Chinese.** The self-check needs no account, model, API key or personal data.

- **Keep the program.** [Verify and extract the program ZIP](docs/start.md#install), then [create and reopen a sample project](docs/start.md#sample). The green Code button downloads source, which needs a [build](docs/build.md).
- **Just looking?** [Explore the two examples online](https://tzrea1-q.github.io/ownrecall/) or save [try.html](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html) and open it offline to explore the thumbnail example below.

## Run a one-time check from main

In a trusted checkout, run this from the repository root. It downloads the pinned ZIP, verifies its digest, runs the real program with scripted approvals and removes the temporary installation. It leaves your client settings alone.

~~~sh
node scripts/try-alpha.mjs --download
~~~

Look for `PASS`. The program uses a separate thumbnail example to test a change of plan. Expect `width   800 → 640 → unknown`.

<details>
<summary>Why does the result end in unknown?</summary>

You set the thumbnail width to 800 px, then change it to 640 px. Later you stop sharing the conversation with the new instruction. The old one was superseded, and the assistant can no longer look up the new one through OwnRecall.

A separate development note says the code used 640 px last time. Before generating the next batch, the assistant should ask, “Should I use 640 px again?”

[Follow the self-check step by step](docs/validation.md)

</details>

[Use a local ZIP](docs/start.md#check) for a fully offline check. [Troubleshoot a failed step](docs/troubleshooting.md).

## What you can share

| Source | Import from an authorized copy | Read selected topics |
| --- | --- | --- |
| Codex | One completed session in JSONL | [Read-only MCP](docs/clients.md#configure) |
| Claude Code | One completed session in JSONL | [Read-only MCP](docs/clients.md#configure) |
| Markdown | UTF-8 text, one full line per quote | Evidence for either client |

Files are limited to 32 MiB each. OwnRecall does not monitor directories or sync accounts. Review the speaker and quote before approval. Share 1–16 topics per configuration.

**Try it with sample data. Keep personal records out of the trial.** Imported files can leave unapproved text in plaintext on disk. Clients can forward results. Revocation limits future reads through OwnRecall and cannot recall copies already shared. [Read the privacy guide](docs/privacy.md) before connecting a client.

## Try a handoff of your own

[Create a local project](docs/start.md#sample) → [review and share a quote](docs/clients.md#menu) → [verify it from the next client](docs/clients.md#verify). After a correction, replace the configuration and check the new reference. [See what the tests cover](docs/validation.md).

## Work on OwnRecall

`main` contains the [application](app/preview/alpha.ts), [builder](build.py) and [verifier](verify.py). A fresh checkout can rebuild the Alpha without downloading a release. [Build from source](docs/build.md) or [make a first contribution](CONTRIBUTING.md).

[Documentation](docs/README.md) · [Get help](SUPPORT.md) · [Report privately](SECURITY.md) · [Changes](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Historical research](research/p32/README.md)
