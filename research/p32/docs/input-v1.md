# OwnRecall input protocol v1

**Status — P0 baseline for offline replay.** Protocol name `ownrecall.input/1`. The TypeScript [runtime schemas](../packages/contract/src/schema.ts) generate the [plan](../packages/contract/v1/plan.schema.json) and [batch](../packages/contract/v1/batch.schema.json) JSON Schemas. [Semantic checks](../packages/contract/src/index.ts) apply in addition to the wire schemas.

## The boundary

Only the host selects a source, a vault and a policy. A connector receives a scoped reader. It can report source observations. It cannot issue a receipt, choose a different account, mark a memory verified, or authorize an action. The P0 harness supplies trusted synthetic inputs. Production isolation of untrusted connectors remains a separate requirement.

| Step | Responsibility |
| --- | --- |
| Probe | Return match, ambiguous or unknown from the approved input. Ambiguous candidates must stay separate. P0 binds the test case explicitly. Automatic discovery comes later. |
| Plan | Bind a source to one scan and policy epoch. Declare format, checkpoint unit, deletion semantics, fidelity and unsupported fields. Reject a mismatched unit or duplicate declarations. |
| Read | Produce a batch from a verified boundary. Include the scan, binding and policy epoch. No direct access to the main database. |
| Validate | Reject unknown fields, invalid identities, broken edges, unaccounted items, stale authority and impossible transitions. |
| Commit and acknowledge | P0 models this step in memory. P1 must atomically store evidence, losses, receipt, checkpoint and pending work, recheck authority and only then acknowledge. |
| Reconcile | Compare visible records, explicit skips and unresolved tails. Missing rows or inaccessible pages never imply deletion. |

## Identity and revisions

The source key is the SHA-256 of the JSON array of vault, provider, account, device, profile, channel, stream and native ID, in that order. Each string is an opaque, nonempty identifier. Use pseudonymous binding IDs. Avoid names, email addresses, filenames and secrets. A matching title, prompt or email address cannot merge identities.

A revision distinguishes successive observations of an object. Preserve the native revision when available. The synthetic feeds are single revisions. The hstry comparison uses a pinned snapshot hash and position IDs scoped to one fixture, which cannot identify a live message across exports. A real importer must supply stable identity or flag its limitation before it can progress beyond C1.

Time is an integer UTC millisecond value or `null`. Unknown time stays unknown. A message may reference a parent in the same stream and binding, earlier in the current scan or anywhere in the same batch. Roots retain empty branches. A previously accepted parent edge is immutable within a scan. Disconnected and cyclic input fails the whole batch. An explicit delete has no content payload and is valid only on a source declaring explicit deletion. The replay engine records the event without modifying an archive.

## Accounting and retries

- `seen` equals emitted items plus explicit skips. Each consumed locator occurs once per scan. An omitted field points to an emitted item. A retry consumes no input.
- `from` is inclusive and `next` is the first unconsumed position. Rows advance by `seen`. Plain logs count bytes through the last complete newline. Compressed logs count complete line-aligned frames in **compressed** bytes. Pages count successfully read pages.
- `more` requires progress. `complete` allows an empty terminal batch. `incomplete` requires a retry reason. A partial line, truncated frame, 403 or 429 stops advancement at the verified prefix. A malformed complete line can be explicitly skipped. A corrupt frame is retried separately from a truncated tail.
- Replaying an accepted batch at the same position returns the same receipt. A changed digest fails. A rejected batch cannot advance the cursor or reserve its IDs. A changed policy epoch blocks even a duplicate read. A closed scan accepts only identical replays.
- For a new scan, independently verify the resource identity and consumed prefix before reusing an offset. Changed or rotated logs require reconciliation. A snapshot page is scan-local. The P0 in-memory session has no previous-scan parent index. Replay parents first where required.

Receipt keys hash the parsed plan and start position. Payload digests hash the parsed batch. Both use SHA-256 over UTF-8 JSON in the field order of the v1 TypeScript schemas, with array order preserved. They are comparison values, not signatures or access tokens. Other runtimes should compare against the checked-in [test vectors](../fixtures/v1/expected.json).

## Known limits

The wire shape caps a batch at 1,000 items and 1,000 losses. The replay code assumes bounded local fixtures. A real transport must cap total bytes before parsing, constrain decompression and process resources, and avoid exposing raw errors. The host needs an independent authority source and durable transactions. No production connector, credential reader, model call or network transport is in this package.

## Updating the contract

Run `npm run schema` to check drift. To propose a deliberate change, run `npm run schema -- --write`, review the schema diff, add negative tests and document migration. Unknown fields are rejected in v1. Incompatible wire changes require a new protocol identifier and parallel fixtures. Never regenerate receipts solely to fix a failing test.
