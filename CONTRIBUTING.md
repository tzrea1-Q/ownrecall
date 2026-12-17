# Contributing to OwnRecall

The most useful early contribution is a small, reproducible example of a memory error or an export format the project could lose information from. English and Chinese reports are welcome.

## Propose a change

1. Describe the source, version, channel, expected behavior and observed gap. Check [the inventory](docs/sources.csv) before adding a new group.
2. Build a **synthetic** fixture from scratch. Use fictitious identities, paths, timestamps and content. Include the case that should fail or stay unknown.
3. Explain which fields can be preserved and which are unavailable. Address duplicate imports, partial input, corrections and loss of access.
4. Document the original license and pinned revision of any reused material. Keep upstream snapshots separate from product support claims.
5. Run the local checks and include the commands and outcome in the pull request.

## Check a change

Use Node.js 24.12+ (24.x), npm and Python 3.12 with SQLite FTS5. Run these commands from the repository root.

~~~sh
npm ci --ignore-scripts
npm run check
npm run bench:vault -- --quick
npm run bench:preview -- --quick
npm run demo:handoff
python3 -m unittest discover -s tests -v
python3 research/repro/evidence_probe.py
git diff --check
~~~

[Input v1](docs/input-v1.md) explains schema updates and replay invariants. Add a negative test for any new loss or cursor behavior. The Python suite checks the source inventory, evidence records, local Markdown links and memory rules. The larger synthetic experiment reports timings that vary by machine. See [research](research/README.md) for optional upstream replays.

## Protect contributors and users

Keep raw data, exports, credentials, private repository names, screenshots and production logs out of issues, tests and commits. Inspect the staged diff before pushing. Treat imported content as untrusted data. See [SECURITY.md](SECURITY.md) for sensitive findings.

For storage and memory changes run `npm run bench:scale -- --quick` and `npm run bench:memory`. Check the [fixed questions](fixtures/preview/memory-questions.jsonl) and document any changed failure counts. Use `node research/repro/review-smoke.mjs` on a Chrome host. The browser test accepts a trusted `CHROME_BIN` executable and uses synthetic local data only. See [reproduction instructions](research/README.md).
