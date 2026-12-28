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

The approval token binds the store stamp, task and proposal. It does not authenticate the operator. A write between preview and commit requires a fresh preview. Never auto-approve a token from imported content. Delete disposable files and browser downloads when finished. The default flow uses local rules. There is no automated deletion or remote service.

The default page selects explicit phrases and possible corrections in user text blocks. Review a flagged change with the original and the previous approved ID from `recall`. The page leaves its type blank. Enter the ID to retire, or explicitly choose to keep both records independently. The latter can produce a conflict. Only the owner-approved `replaces` array changes the ledger. This UI check does not infer or enforce a relationship for hand-written JSON.

Questions, conditional wording and fenced code are suppressed by heuristics. A missing suggestion can leave an old fact in use. Use a fresh output filename and append `--manual` to the review command to include unclassified user passages. Pick the type yourself. The page inspects up to 25 matching user-text records and 16 candidates per record, showing up to 50 quotes. It splits on newlines and selected punctuation and skips passages over 512 UTF-16 units. A match can yield other passages in the same record. The programmatic `pin` helper can select a shorter contiguous range. Imported roles can be wrong. A missing suggestion must not be treated as evidence that nothing changed.

### Optional intent classification

Append `--semantic` to `review` to add the offline classifier. Use only one mode per page. Model-only candidates require an explicit type for assertions. For a possible withdrawal, inspect the old ID with `recall`, select the effective time and explicitly confirm the retirement target. The exported withdrawal carries the exact evidence anchor. Both preview and commit validate it. Discard a mistaken action suggestion and re-open with `--manual` to record a different interpretation. Owner-written withdrawals without an anchor remain valid. See the [measured limitations](p32.zh-CN.md).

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

### Personal evidence search

For an unconfirmed clue use `search_evidence` with `{"query":"theme","mode":"personal","limit":3}`. The default mode remains `literal`. Personal search matches the term or an exact bilingual alias from the [small dictionary](../packages/preview/src/ranking.ts). It filters to user text before the per-source cap of 25 records per term. It retains one matching quote per record, prioritizes possible corrections and interleaves sources within a tier. The `candidate` label is either `correction` or `statement`. Use `read_evidence` with the returned offset to inspect the quote in context.

This opt-in ranking is for finding statements, including ones that may be obsolete. A scope authorizing the whole source still permits other literal searches and reads. A candidate is not an approved answer, nor is a missing hit proof that nothing changed. Use `get_context` on an approved topic to evaluate conflicts, effective time and current permission. Use the default search for documents, code, tool output and messages from other roles.

Use `"mode":"semantic"` to apply the same experimental intent filter to those lexical results. This can also return `candidate: "withdrawal"`. All three candidate labels are untrusted leads. The classifier cannot expand source grants, search unseen paraphrases or affect approved state.

## Verify an authorized export locally

For the [interactive pilot](first-run.zh-CN.md), use `node packages/preview/src/pilot-cli.ts --doctor` and then `--demo` in a checkout with dependencies installed. Run without arguments in a private terminal for one authorized snapshot. Enable `--save` only from a private directory to create an exclusive summary. The packaged equivalent is `node pilot.mjs`. The original non-interactive tools remain available below.

~~~sh
npm run --silent preview -- report chatgpt unknown /private/path/conversations.json
~~~

Choose `chatgpt`, `codex`, `dsh`, `claude-code` or `opencode` with a supported [offline shape](../fixtures/preview/channels.tsv). Supply a numeric release such as `1.2.3` or `unknown`. The report uses a disposable plaintext vault, compact, reopen, reconstruction, repeat and integrity checks. It returns counts, sizes, platform and version labels only. No upload, paths, source IDs, free-form metadata, raw timestamps or sample text. Even aggregate counts may be identifying. Inspect them locally before any optional sharing. Never attach exports, screenshots or database files to an issue.

Check the source independently for missing first and last entries, branches, roles, time zones, Unicode, repeated messages, edits, tool results and unrepresented fields. A parser can reproduce its own omissions. Document version and export method locally. A green report alone does not establish C3.

### Check five adapters without account files

Use Node 24.12 or later in the 24.x line. After installing the locked dependencies, run the offline self-check first.

~~~sh
npm run --silent preview -- doctor
~~~

Look for `synthetic: true`, `ok: true`, five successful entries, equal record and verification counts and zero repeat growth. This command uses only bundled examples. It opens no account or discovered path. For authorized private snapshots, prefer invoking Node directly so the paths need not appear in npm logs. Command-line arguments can still appear in shell history and process listings.

~~~sh
node packages/preview/src/cli.ts report-batch dsh unknown /private/path/events.jsonl codex unknown /private/path/rollout.jsonl
~~~

Pass one to five distinct format, release and file triples. The format names are the same as for `report`. Invalid arguments stop the batch before any input is opened. A failed file produces only its format and the failing step (`snapshot` or `replay`). Other files continue. Any failure gives a nonzero exit status. Check the output locally. Each trial uses disposable plaintext storage in the OS temporary directory. Use a private temporary directory on an encrypted volume.

Batch counts describe **projected** records. Branches count parent records with more than one retained child. Missing content and attachments count omission reports, not original files. Tool messages and tool blocks may overlap. Counts do not prove that roles or timestamps were interpreted correctly. Keep the original and any manual comparisons private. No command uploads the result or changes the compatibility level.
