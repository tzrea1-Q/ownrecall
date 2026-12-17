# OwnRecall roadmap

The [P0 protocol and replay suite](docs/input-v1.md) are available. The next milestone is durable evidence storage. Milestones below describe acceptance criteria. The [design review](docs/design.zh-CN.md) records the rationale and alternatives.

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
| P1 · Evidence | Build a local store for revisions, references, branches, source receipts and grants. | Replay after interruption, recover from a backup and verify all citations. Revoked material stays hidden. |
| P2 · Preview | Target 15 source groups plus Markdown, CSV, Git, EML and ICS. Add a read-only agent interface. | Run the first handoff and a calendar rescheduling case. Publish exact supported formats, versions and channels. |
| P3 · Memory | Compare lexical, hybrid and time-aware retrieval. Add correction and review. | Reproduce the first 100 questions with fixed budgets. Separate retrieval errors from answer errors. |
| P4 · Coverage | Evaluate 14 more source groups. Add document anchors and directory updates. | Report per-channel failures, coverage and known gaps. Verify incremental updates against a new import. |
| P5 · Media | Assess the last 7 groups, photo metadata, optional OCR and transcripts. | Cite a region or time range. Distinguish planned, simulated and verified channels. |
| P6 · Beta | Expand to 400 questions, test isolation and exercise recovery. | Publish results, failure cases, migration tests and an accurate compatibility report. |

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
