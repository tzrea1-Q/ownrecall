# Owner-reviewed memory

[中文说明和实验](results.zh-CN.md) · [Design review](memory-review.zh-CN.md) · [Input shapes](preview.md) · [Security](../SECURITY.md)

This local prototype separates source evidence, proposed interpretations and the owner's recorded decisions. The four kinds are `fact`, `preference`, `decision` and `experience`. A confirmed item means the owner approved an extract at a specified time. It is not an independent verification of truth or permission to act.

## Try one synthetic example

Run from the repository root with Node 24.12+ in the 24.x line and `npm ci --ignore-scripts`. Use an encrypted, private local parent. The live store, shell history, terminal output, review page and downloads may expose private information. Keep them outside the repository and sync folders.

~~~sh
umask 077
work=$(mktemp -d)
printf '%s\n' '{"seq":1,"type":"user/message","data":{"source":{"kind":"user"},"content":"I prefer a dark theme."}}' > "$work/events.jsonl"
npm run --silent preview -- init "$work/db" demo
npm run --silent preview -- preview "$work/db" demo dsh local "$work/events.jsonl"
~~~

Read the counts and losses. Replace `IMPORT_TOKEN` with that preview's token.

~~~sh
npm run --silent preview -- apply "$work/db" demo dsh local "$work/events.jsonl" IMPORT_TOKEN
npm run --silent preview -- review "$work/db" demo dsh local theme "$work/review.html"
~~~

Open the generated file locally. The Chinese controls let you enter a topic (`theme`), choose a kind (`偏好` for preference), set a valid-from time in local time and optionally list IDs to replace. Choose a past date for this example. Export the proposal using **导出候选 JSON** or skip a quote with **跳过此条**. Skipping only removes it from the current page. Place the downloaded `proposal.json` in the private working directory.

~~~sh
npm run --silent preview -- remember "$work/db" demo writing "$work/proposal.json"
~~~

Read the **exact quote, kind, topic, timestamps, source and replacements** in the local preview. Check the surrounding context in the original source. Only then use the new `MEMORY_TOKEN`.

~~~sh
npm run --silent preview -- remember "$work/db" demo writing "$work/proposal.json" MEMORY_TOKEN
npm run --silent preview -- recall "$work/db" demo writing theme
~~~

The approval token binds the store stamp, task and proposal. It does not authenticate the operator. A write between preview and commit requires a fresh preview. Never auto-approve a token from imported content. Delete disposable files and browser downloads when finished. No automated deletion, remote service or model is involved.

The default page selects explicit first-person or labelled phrases in user messages only. Use a fresh output filename and append `--manual` to the review command to include unclassified user passages. Pick the type yourself. The page inspects up to 25 matching records and 16 candidates per record, showing up to 50 quotes. It splits on newlines and selected punctuation and skips passages over 512 UTF-16 units. A match can yield other passages in the same record. The programmatic `pin` helper can select a shorter contiguous range. Imported roles can be wrong. A missing suggestion must not be treated as evidence that nothing changed.

## Correct, withdraw and read history

Use single-valued topics per task. The output `id` of `recall` identifies an assertion. For a correction, import the new evidence and include the old assertion ID in the new proposal's `replaces`. Use a different input alias for a separate source. Record both without replacements if the contradiction is unresolved. `until` is an optional exclusive expiry, expressed as a Unix millisecond value or `null`. For a withdrawal, preview and confirm a file of this shape with `remember`, substituting the real ID and effective time.

~~~json
{"action":"withdraw","topic":"theme","validFrom":1800000000000,"replaces":["0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"]}
~~~

`recall ROOT VAULT TASK TOPIC [VALID_MS [KNOWN_MS]]` defaults both clocks to now. The ledger filters by recorded time, then evaluates which events have taken effect. An explicit replacement permanently retires its target from that point. Expiry, withdrawal or inaccessible replacement evidence will not revive an old value. Distinct (kind, literal quote) pairs produce `conflict`. Equivalent wording can cause a conflict. Missing current evidence yields `unknown` for the topic, including on historical requests. Changes to original bytes that cause a new source revision require fresh approval. The owner clock must be nondecreasing per topic. Each topic accepts at most 256 events. Partition independent attributes and plan migration before reaching this experimental limit.

Withdrawal changes state and preserves history. Revocation denies future source reads. Forgetting evidence invalidates dependent reads but does not remove the ledger's aliases, topic, hashes or time fields. Separately remove related ledger resources and retire exports and backups when required. See [storage](storage.md).

## Read-only client

Add explicit topics to the launch policy from [the MCP guide](preview.md). Leave `allowTimeline` absent or false unless the client may ask about past or future effective times.

~~~json
{"vault":"demo","task":"writing","sources":[{"format":"dsh","source":"local"}],"decisions":[],"topics":["theme"],"allowTimeline":false,"ttlMs":60000}
~~~

Call `get_context` with `{"topic":"theme","budget":1024}`. The budget counts serialized UTF-16 units, excluding JSON-RPC framing. A partial conflict would be misleading. If a topic does not fit, it returns `unknown` with no entries and `incomplete` set. Use `read_evidence` on the session reference for surrounding text. All source grants also allow searching those sources beyond the topic. A topic allowlist **does not limit source text access**. Use separate sanitized sources for a narrowly scoped client. The server exposes no memory write tool.

## Verify an authorized export locally

~~~sh
npm run --silent preview -- report chatgpt unknown /private/path/conversations.json
~~~

Choose `chatgpt`, `codex`, `dsh`, `claude-code` or `opencode` with a supported [offline shape](../fixtures/preview/channels.tsv). Supply a numeric release such as `1.2.3` or `unknown`. The report uses a disposable plaintext vault, compact, reopen, reconstruction, repeat and integrity checks. It returns counts, sizes, platform and version labels only. No upload, paths, source IDs, free-form metadata, raw timestamps or sample text. Even aggregate counts may be identifying. Inspect them locally before any optional sharing. Never attach exports, screenshots or database files to an issue.

Check the source independently for missing first and last entries, branches, roles, time zones, Unicode, repeated messages, edits, tool results and unrepresented fields. A parser can reproduce its own omissions. Document version and export method locally. A green report alone does not establish C3.
