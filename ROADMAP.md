# OwnRecall roadmap

## Current release

[Local Alpha v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1) covers authorized offline Codex and Claude Code sessions plus Markdown. [Try the released program](README.md#run-a-one-time-check-from-main) and [report a reproducible problem](CONTRIBUTING.md#local-alpha). The next product questions are where a first handoff fails and whether the next assistant rechecks a quote after a correction or revocation. Count independent trials separately from automated checks. Research coverage below does not imply Alpha support.

## Research baseline on main

The [P0 protocol](docs/input-v1.md) and [P1 local evidence prototype](docs/storage.md) are available for synthetic testing. [P2 offline preview](docs/preview.md) adds explicit file imports, owner decisions and read-only MCP. The [P3 baseline](docs/results.zh-CN.md) and [P3.1 regression results](docs/p31.zh-CN.md) are available. [P3.2](docs/p32.zh-CN.md) adds an optional offline classifier, a separate bilingual test, an external preference diagnostic and a [first-run kit](docs/first-run.zh-CN.md). Real-version verification and independent human evaluation remain open. Milestones below describe acceptance criteria. The [design review](docs/design.zh-CN.md) records the rationale and alternatives.

## First handoff

A project chat proposes an 800 px thumbnail. An email approves 640 px. A CSV records the experiment and a Git commit implements it. A second agent asks what shipped.

1. Return the approved value and link to the email, test cell and commit.
2. Label the earlier proposal as superseded. Leave deployment unknown until a release record is available.
3. Revoke the email. Invalidate the approval claim immediately. Keep independently supported implementation evidence. Never revert to 800 px by default.
4. Import the same inputs again, rebuild the indexes, then switch agents. Preserve corrections and access restrictions after the rebuild.

## Milestones

| Stage | Scope | Exit test |
| --- | --- | --- |
| P0 · Inputs | [Input v1](docs/input-v1.md) and [47 registered channels](fixtures/v1/channels.tsv) | [Nine synthetic cases](packages/replay/src/fixtures.ts) declare source identity and loss expectations. [24 questions](fixtures/v1/questions.jsonl) include required and excluded references. |
| P1 · Evidence | [SQLite evidence, revisions, branches, receipts and scoped readers](packages/vault/src/index.ts). | [Recovery and revocation tests](tests/vault.test.ts) and [four disk profiles](research/evidence/storage.tsv) verify fidelity and citation lookup. |
| P2 · Preview | [C2 file inputs](fixtures/preview/channels.tsv) for 15 groups plus Markdown, CSV, Git, EML and ICS. Read-only stdio MCP. | [Two handoffs](packages/preview/src/demo.ts), [per-format costs](research/evidence/preview.tsv) and [known gaps](docs/preview.zh-CN.md). C3 verification is pending. |
| P2.5 · Retention | Compact revision storage and verified JSONL suffix parsing. | [100k and 1M rows](research/evidence/scale.tsv), [10k append](research/evidence/append.tsv) and [migration tests](tests/retention.test.ts). [Schema 4](docs/storage.md) narrows revision lookups. Continue measuring first load on real storage. |
| P3 · Memory | [Evidence review and correction](docs/memory.md), [source review](docs/memory-review.zh-CN.md) and time-aware reads. | [100 synthetic questions](research/evidence/memory-dev.json) and [ranking comparison](research/evidence/rankers.tsv). [400 additional synthetic checks](research/evidence/transfer.json) cover 40 scenarios. Pending independent human labels, full-system evaluation, generation quality and disk budget validation. |
| P4 · Coverage | Evaluate 14 more source groups. Add document anchors and directory updates. | Report per-channel failures, coverage and known gaps. Verify incremental updates against a new import. |
| P5 · Media | Assess the last 7 groups, photo metadata, optional OCR and transcripts. | Cite a region or time range. Distinguish planned, simulated and verified channels. |
| P6 · Beta | Obtain independent labels for a blind evaluation, test isolation and exercise recovery. | Publish results, failure cases, migration tests and an accurate compatibility report. |

## How we count support

Track each channel, format, operating system and version separately. An offline export can be useful at C3 without offering live sync.

| Level | Required evidence |
| --- | --- |
| C0 | Documented format or planned channel |
| C1 | Synthetic fixture replay |
| C2 | OwnRecall import, replay and integrity checks |
| C3 | Offline verification with an authorized real-world version |
| C4 | Authorized incremental synchronization and revocation tests |

The [inventory](docs/sources.csv) maps upstream capabilities. Upstream fixtures alone do not qualify a connector for C2. Mock network responses cannot establish C4.
