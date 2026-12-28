# OwnRecall

**Local-first personal data and long-term memory for AI agents.**

[中文](README.zh-CN.md) · [Roadmap](ROADMAP.md) · [Technical design (中文)](docs/design.zh-CN.md) · [Source inventory](docs/sources.csv) · [Experiments](research/README.md)

What should a new assistant know when you ask it to pick up an old project? A chat suggested an 800 px thumbnail. An email approved 640 px. A commit changed the renderer. There is no deployment record.

OwnRecall aims to let any authorized agent answer **“640 px was approved and implemented. Deployment is unconfirmed.”** You should be able to open the evidence, correct a mistake and decide which agent can see it.

> **P3.2 adds optional on-device intent classification.** Try [20 offline formats](fixtures/preview/channels.tsv), a SQLite evidence store and a scoped read-only MCP server. The preview covers one or more file shapes for each of the first 15 AI groups plus five personal formats. C2 uses synthetic data. No real account sync or C3 sign-off is claimed.

[Review a quote and correct it](docs/memory.md) · [100 development questions](fixtures/preview/memory-questions.jsonl) · [Results and tradeoffs (中文)](docs/results.zh-CN.md)

The [P3.2 evaluation](docs/p32.zh-CN.md) found 48/50 target intents compared with 7/50 under the default rules, with 6/40 false suggestions compared with 5/40. The mode remains opt-in. Owner review is required. Run `npm run --silent pilot -- --demo` after setup to rehearse a [private local check](docs/first-run.zh-CN.md) with synthetic data.

The [P3.1 transfer suite](docs/p31.zh-CN.md) covers 40 new scenarios at ten points each. With simulated owner review, the candidate workflow passed 376/400 on its first run and 400/400 after targeted fixes. Independent blind evaluation remains open. Use `npm run --silent preview -- doctor` after installation for a five-format synthetic self-check. Back up older vaults before the [schema 4 upgrade](docs/storage.md).

## Try the handoff

Use Node.js 24.12+ in the 24.x line. This example uses temporary synthetic data and no model or network service.

~~~sh
npm ci --ignore-scripts
npm run demo:handoff
~~~

[Import a file, record a decision and connect a client](docs/preview.md) · [Storage and precision results in Chinese](docs/preview.zh-CN.md) · [Per-format measurements](research/evidence/preview.tsv)

The handoff keeps implementation evidence when approval email access is withdrawn. The calendar case withholds an outdated plan after access to a rescheduling message changes. Decisions come from the owner. Live data, temporary files and exports can contain plaintext.

## Replay a source without sharing any data

The [P0 input contract](docs/input-v1.md) is ready to test. Use Node.js 24.12 or later in the 24.x line and npm from the repository root.

~~~sh
npm ci --ignore-scripts
npm run check
npm run bench:vault -- --quick
~~~

This checks the types, JSON Schemas and replay rules, then processes nine synthetic cases across six input formats. A truncated log should stop at the last complete record. A denied page should stay unread. Look for three intentionally incomplete cases and six complete ones.

The [P1 store](docs/storage.md) persists evidence and precise source references in SQLite. It includes revision checks, scoped readers, revocation, forgetting, rebuildable search and encrypted snapshots. Live data and exports are plaintext. Review the [security boundaries](SECURITY.md) before running experiments.

For a full comparison, run `npm run bench:vault`. With the same indexing policy, exact deduplication and adaptive lossless compression reduced the compacted database by 81.3% on mixed synthetic conversations and 89.4% on highly repetitive logs. Unique short messages and pseudorandom attachments saved nothing. See the [measurements](research/evidence/storage.tsv) and [methodology in Chinese](docs/storage.zh-CN.md).

[Channel registry](fixtures/v1/channels.tsv) · [Fixture inputs](packages/replay/src/fixtures.ts) · [24 cross-source questions](fixtures/v1/questions.jsonl) · [P0 report (中文)](docs/p0.zh-CN.md)

## Try the evidence checks

From the repository root, use Python 3.12 with SQLite FTS5. Both scripts use synthetic records, run offline and require only the standard library.

~~~sh
python3 research/repro/memory_contract.py
python3 research/repro/evidence_probe.py
~~~

| Experiment | What to look for |
| --- | --- |
| [Memory rules](research/repro/memory_contract.py) | 18 checks. A meeting moves from Tuesday to Thursday. Ask what the calendar showed at the time, what a later correction changed and what remains visible after revocation. |
| [Evidence retrieval](research/repro/evidence_probe.py) | 100,000 synthetic records. Count how often the first five results contain **both** approval and test evidence for the requested version. Then remove access to the test source. |

The retrieval experiment supplies correct labels by construction. It measures selection under repeated distractors. Real-world extraction and answer quality remain open questions. See the [recorded run](research/evidence/probe.log) and [reproduction notes](research/README.md).

## What the project will preserve

- **Original evidence.** Keep the message branch, document revision, spreadsheet cell or media timestamp behind a claim.
- **Changes over time.** Record when a fact applied and when the system learned it. Keep corrections and disagreements visible.
- **Control over access.** Check the current grant before each read. Revoking a source must also invalidate dependent summaries and cached answers.
- **Portability.** Preserve records and human decisions in an exportable format. Rebuild search indexes when a model or backend changes.

The [handoff demo](packages/preview/src/demo.ts) combines a conversation, an approval email, a test table and a Git commit. The [roadmap](ROADMAP.md) defines how to check it.

## Contribute

Start with a synthetic example that breaks a proposed rule, or describe a missing export format. **Never post a real conversation, account export or credential.** See [contribution guidelines](CONTRIBUTING.md) and the [security policy](SECURITY.md).

## License and prior work

[MIT](LICENSE). The source inventory draws on [hstry](https://github.com/byteowlz/hstry) and [idid](https://github.com/useidid/idid). Their [notices and reference revisions](research/README.md) accompany the research. Upstream source trees are fetched separately for optional compatibility tests.
