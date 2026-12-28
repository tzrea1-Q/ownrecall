# OwnRecall

**AI memory you control.** OwnRecall is a local memory tool for Codex and Claude Code. Pick the words an assistant can cite from your conversations and notes. Switch assistants without retelling the story, check the source and correct or withdraw a decision when plans change.

[简体中文](README.zh-CN.md) · [Website](https://tzrea1-q.github.io/ownrecall/) · [Guides](docs/README.md) · [Local Alpha v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1) · [MIT](LICENSE) · [Build checks](https://github.com/tzrea1-Q/ownrecall/actions/workflows/checks.yml)

**[Download the local ZIP](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)** · [Verify & install](docs/start.md#install) · [Preview sharing one line](https://tzrea1-q.github.io/ownrecall/#preview)

![Import a local copy, confirm a quote and give your assistant read-only access by topic. You can correct or withdraw it later.](docs/assets/memory.svg)

## What you control

| Capability | How it works |
| --- | --- |
| Local library | Import a finished Codex or Claude Code conversation (JSONL) or a Markdown note. OwnRecall never watches folders or syncs accounts. |
| Human approval | Check the speaker and full quote. Save a decision, fact, preference or experience. Importing alone shares nothing. |
| Cross-assistant handoff | Take a rule you agreed on in Codex into Claude Code, or go the other way. |
| Sharing by topic | Generate a read-only MCP configuration for 1–16 topics. The tools have no library-wide search. |
| Traceable answers | Your assistant can [check the exact words and their location](docs/clients.md#verify). Compare the original statement with the recommendation. |
| Corrections and revocation | A correction retires the old decision. Withdraw a single topic or disable a whole source. |

## Try it locally

Use **Node.js 24.12–24.x** with built-in TypeScript and SQLite enabled, a POSIX shell and `unzip` on macOS or Linux. The ZIP includes its runtime dependency. **Terminal prompts and sample quotes are in Chinese.** The check needs no account, model, API key or personal data.

From the root of a trusted checkout of `main`, run the following command. It downloads the pinned release from GitHub, verifies its SHA-256 digest and runs the actual program with sample data. It removes the temporary installation and leaves client settings alone.

~~~sh
node scripts/try-alpha.mjs --download
~~~

Look for `PASS` and `width   800 → 640 → unknown`. The final `unknown` means you stopped sharing the size requirement. The assistant should ask you before choosing a width. [Explore the thumbnail demo](https://tzrea1-q.github.io/ownrecall/#changes) · [Check a local ZIP offline](docs/start.md#check) · [Troubleshoot](docs/troubleshooting.md)

To keep the program, [verify and install the ZIP](docs/start.md#install). Try the [built-in sample](docs/start.md#sample) or [approve a quote](docs/clients.md#menu) in a separate practice library and [connect a client](docs/clients.md#configure). The green Code button downloads [source that needs a build](docs/build.md).

## Two ways to use OwnRecall

### For developers · Switch assistants while building a cart

Import yesterday’s Codex conversation, confirm one rule and share just the checkout topic with Claude Code.

> Guests can check out without signing in.

**You** Should the Checkout button send guests to the sign-in page?

**Claude Code (example reply)** No. The rule you gave Codex lets guests go straight to checkout.

Claude Code can check where that sentence came from in your Codex conversation. Other messages stay out of the tool response.

### For personal agents · Share one line from a travel note

Import both lines into your local library. Confirm and share only the first.

| Your note | Can Codex read it through this configuration? |
| --- | --- |
| I’d rather arrive up to 30 minutes later than change trains. | Yes |
| I like a window seat. | No |

**You** I can arrive at 10:00 with one change or at 10:20 on a direct train. Which would you pick?

**Codex (example reply)** Take the direct train arriving at 10:20. You avoid a transfer and arrive just 20 minutes later, within your 30-minute limit.

You supply the train times, OwnRecall supplies your preference and the assistant makes the recommendation. [Test both lines with a sample note](docs/clients.md#personal)

## Should the new layout still use 640 px images?

You haven’t picked an image width for the new layout yet. In OwnRecall, you stop sharing the old size requirement but keep sharing the developer’s note.

| What can the assistant check? | Example assistant reply |
| --- | --- |
| Before the redesign, the size requirement is available | “You specified **640 px wide** for product images.” |
| After the redesign, only the developer’s note is available | “Last time you used 640 px. **How wide should this batch be?**” |

The note records what was built. OwnRecall won’t automatically turn that history into a new instruction.

[Compare the two replies](https://tzrea1-q.github.io/ownrecall/#changes) · [Trace the original decisions](docs/validation.md) · [Download the offline self-check illustration](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html)

## Trial limits and privacy

Use authorized offline UTF-8 copies up to 32 MiB per file. JSONL imports cover one session at a time. Markdown quotes use whole lines. [Supported inputs and clients](docs/clients.md#inputs)

**Try sample data first. Keep personal records out of the trial.** The local library can store unapproved passages in plaintext. Keep it outside the assistant’s direct reach. Revoking access limits future reads through OwnRecall. It cannot recall copies that clients have saved or forwarded. Check a real assistant separately to see how it uses the quotes. [Privacy and revocation](docs/privacy.md)

## Contribute

`main` contains the [application](app/preview/alpha.ts), [builder](build.py) and [verifier](verify.py). [Build from source](docs/build.md) without downloading a release, or [make your first contribution](CONTRIBUTING.md).

[Get help](SUPPORT.md) · [Report privately](SECURITY.md) · [Changes](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Historical research](research/p32/README.md)
