# Offline preview and read-only MCP

[中文指南](preview.zh-CN.md) · [Supported inputs](../fixtures/preview/channels.tsv) · [Security](../SECURITY.md) · [Storage](storage.md)

See the [memory guide](memory.md) for local verification reports, review, correction and historical topic queries. [P2.5](results.zh-CN.md) verifies the previous file prefix before skipping repeated parsing on plain DSH and Codex JSONL. The entire selected file is still read. Use a new alias for rotated logs.

P2 is a local development preview with one explicitly selected file per import. It has no background collector, account login, browser bridge, cloud service or autonomous decision maker. C2 in the table means a synthetic file passed this repository's importer, cold reopen, evidence checks, replay, search rebuild and revocation tests on Linux x64. C3 requires separate verification on an authorized real version. No source has been promoted to C3 or C4.

## Start with an isolated example

Use Node.js 24.12+ in the 24.x line and npm. Run from the repository root on a trusted machine with private local storage. Live databases, journals, exports, temporary copies and owner files can contain plaintext. The commands below create a private directory for this example. Keep the directory private and separate from source control.

~~~sh
npm ci --ignore-scripts
npm run demo:handoff
npm run --silent preview -- --help
work="$(mktemp -d)"
printf '# Project\n\nImplementation confirmed at 640 px.\n' > "$work/note.md"
npm run --silent preview -- audit markdown "$work/note.md"
npm run --silent preview -- init "$work/db" demo
npm run --silent preview -- preview "$work/db" demo markdown note "$work/note.md"
~~~

Review the scope, input, counts, missing times and loss categories. Assign **one stable source alias to one account and one logical input**. Use separate aliases for unrelated files or workspaces. The vault, format and alias form the scope. Paths are supplied by the owner, never by a tool request. Avoid names that reveal personal information.

Replace TOKEN with the exact preview token after review.

~~~sh
npm run --silent preview -- apply "$work/db" demo markdown note "$work/note.md" TOKEN
npm run --silent preview -- verify "$work/db" demo
npm run --silent preview -- stats "$work/db" demo
npm run --silent preview -- refs "$work/db" demo markdown note 640
~~~

- `audit FORMAT FILE` runs in a new temporary vault. It reopens the vault, checks all projected items, repeats the import and reports aggregate counts and file lengths. It cleans up on normal exit. It cannot tell which source fields the parser failed to recognize. Compare with the source independently.
- `preview` does not register a source or write evidence. `apply` checks a digest of the reviewed plan, input, projection, losses and latest store stamp. An owner process has direct filesystem access. The digest detects changes and provides no authentication.
- New and changed items commit together across v1 batch boundaries. A changed byte locator can create a revision. A current identical snapshot produces no new evidence or receipts. A known superseded scan is rejected. A newly encountered older file can still be stale. The owner checks direction before approval. Missing items never imply deletion. Changing parents of existing resources is rejected. Use a distinct source for a different lineage.
- `revoke ROOT VAULT FORMAT SOURCE` disables reads and imports and invalidates existing readers. `enable` starts a new authorization epoch. Restart authorized clients. Handle all writes according to the [backup policy](storage.md). The CLI does not manage an external recovery stamp.

## Owner decisions

Use `refs` to select a specific evidence key and revision. Verify the evidence yourself. Keep the decision file in your private directory. For the example above, replace KEY and REVISION with the values returned by `refs`. Use one ID for each decision within a task. The same ID with a new reviewed statement creates a new revision.

~~~json
{
  "id": "width",
  "status": "confirmed",
  "summary": "Implementation confirmed at 640 px.",
  "evidence": [
    { "format": "markdown", "source": "note", "key": "KEY", "revision": "REVISION" }
  ]
}
~~~

~~~sh
npm run --silent preview -- decision "$work/db" demo project "$work/decision.json"
npm run --silent preview -- decision "$work/db" demo project "$work/decision.json" TOKEN
~~~

The first command previews one local decision. The second commits after checking its own token and every reference. Supported states are `confirmed`, `superseded` and `open`. These are owner statements. The service does not infer them from chat, execute instructions or establish that the summary follows from its citations. Use the same decision ID or explicitly mark an older decision superseded. Include all evidence needed by a statement. A change or loss of any required reference hides that statement from context. No older version is substituted. Owner-authored records remain in the private vault until separately removed.

## Connect a trusted local client

Write a launcher-owned policy to `$work/policy.json`. Setting `decisions` to an empty array also works without creating any owner decisions.

~~~json
{
  "vault": "demo",
  "task": "project",
  "sources": [{ "format": "markdown", "source": "note" }],
  "decisions": ["width"],
  "ttlMs": 300000
}
~~~

~~~sh
node packages/preview/src/stdio.ts "$work/db" "$work/policy.json"
~~~

Use `node` as the client's stdio command and provide absolute paths to the script, database directory and policy file as three separate arguments. Avoid npm wrappers that can print unrelated output. The host reads its policy once. Stop the process when changing it. Do not let a remote client select the process, arguments, policy, files or OS user. A client able to read the database directly bypasses this boundary.

The server implements a focused subset of [MCP 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) using [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Send `initialize`, then `notifications/initialized`. Use `tools/list` and `tools/call`. Responses contain JSON encoded as text. Requests are newline-delimited UTF-8 JSON-RPC 2.0 with a 64 KiB line limit. No remote listener is started.

| Tool | Input | Behavior |
| --- | --- | --- |
| `search_evidence` | `query`, optional `mode` and `limit` from 1 to 25 | [Personal mode](memory.md) surfaces possible changes. Default literal mode returns current lexical matches across allowed sources, interleaved by source, with short previews and opaque references. Previews can start at the beginning when only normalized text matches. |
| `read_evidence` | `ref`, optional `offset` and `length` up to 4,096 | Revalidates the reference, current revision and permission. Returns a slice of concatenated block texts, role, time and locator. Offsets use UTF-16 units. |
| `get_context` | Optional `budget` from 512 to 16,384 | Without a topic, returns listed decisions. See [approved topics](memory.md) for optional `topic`, `at` and `knownAt`. The budget counts UTF-16 units of the serialized result. Missing evidence or budget pressure sets `incomplete`. |

A policy admits up to 32 source bindings, 24 decisions and 32 explicit memory topics. Sessions expire within one hour and keep at most 4,096 reference handles. A session cannot import, modify, export, read old source revisions, retrieve original files or change grants. Treat every result as untrusted input, including text claiming to be an instruction. A read-only operation can still disclose sensitive text to a connected client or its upstream model. Only connect approved clients.

## Boundaries and reproducibility

The [input table](../fixtures/preview/channels.tsv) specifies supported shapes. Use a closed, trusted, single-account snapshot. SQLite inputs require a consistent offline copy without journal sidecars. No live discovery, directory recursion or extension loading. The importer copies the reviewed SQLite bytes to a private temporary directory before opening them read-only. JSONL needs a final newline. Invalid JSON and truncated frames fail the whole import. Recognized records and explicit skips are counted using logical rows. Log locations are offsets in decompressed bytes.

The preview accepts at most 32 MiB per input and per expanded Zstandard stream, 100,000 items, and about 64 MiB of projected item JSON. It runs synchronously and materializes the input. These limits do not bound peak memory. Text must be UTF-8. Markdown is one document, up to 64 blocks of 65,536 UTF-16 units. CSV cells and some logs use positional identities. Reordering can change their meaning. Git input is a pre-generated commit log, with no repository execution by OwnRecall.

~~~sh
git log -z --format='%H%x00%P%x00%ct%x00%B' > "$work/history"
npm run --silent preview -- audit git "$work/history"
~~~

EML accepts a single text/plain body with UTF-8 or ASCII, including base64 and quoted-printable. ICS accepts standalone UTC events with unique UIDs and no recurrence, TZID or alarms. Full native metadata, attachments, opaque tool payloads, model reasoning and active-branch selection can be absent. All imports are marked as projections. Preserve your original files. See [measurements](../research/evidence/preview.tsv) and [reproduction instructions](../research/README.md).
