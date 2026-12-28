# Contributing to OwnRecall

The most useful early contribution is a small, reproducible example of a memory error or an export format the project could lose information from. English and Chinese reports are welcome.

## Local Alpha

Try the [one-time check](README.md#run-a-one-time-check-from-main) with invented data. A failure shows a short step name. For a routine problem with v0.1.0-alpha.1, [choose the step in the public form](https://github.com/tzrea1-Q/ownrecall/issues/new?template=local-alpha.yml). Keep the preset title. If possible, repeat once in a fresh temporary directory. Update the same issue when the outcome changes.

Only submit the choices. Never include output, files, screenshots, paths, configurations or personal records. For unexpected access, disclosure or data loss, stop sharing and [report privately](SECURITY.md). A successful self-check sends no report. CI and repeated downloads are not independent trials.

用虚构资料做[一次性自查](README.zh-CN.md#从-main-运行一次性自查)。遇到普通问题时，尽量在新临时目录复试一次，然后在[公开表单](https://github.com/tzrea1-Q/ownrecall/issues/new?template=local-alpha.yml)选择出错的步骤，保留预设标题。结果变化时更新原问题即可。请只提交选项，不附输出、文件、截图、路径、配置或私人记录。涉及越权、泄露、资料损失时请暂停交接并[私下报告](SECURITY.md)。自查不会自动提交反馈。

Target `main` for the entry script, documentation and research baseline. For changes to the released program, follow the [product contribution guide](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/CONTRIBUTING.md) and target `release/local-alpha`. 入口脚本、首页和研究基线的改动提交到 `main`，成品改动按[产品贡献说明](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/CONTRIBUTING.md#中文)提交到 `release/local-alpha`。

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

For entry changes, also run `node scripts/try-alpha.mjs /path/to/OwnRecall_Local_Alpha.zip` using the original release ZIP. The separate `alpha` CI job uses `--download` to exercise the same check at the minimum supported Node version.

[Input v1](docs/input-v1.md) explains schema updates and replay invariants. Add a negative test for any new loss or cursor behavior. The Python suite checks the source inventory, evidence records, local Markdown links and memory rules. The larger synthetic experiment reports timings that vary by machine. See [research](research/README.md) for optional upstream replays.

## Protect contributors and users

Keep raw data, exports, credentials, private repository names, screenshots and production logs out of issues, tests and commits. Inspect the staged diff before pushing. Treat imported content as untrusted data. See [SECURITY.md](SECURITY.md) for sensitive findings.

For storage and memory changes run `npm run bench:scale -- --quick` and `npm run bench:memory`. Check the [fixed questions](fixtures/preview/memory-questions.jsonl) and document any changed failure counts. Use `node research/repro/review-smoke.mjs` on a Chrome host. The browser test accepts a trusted `CHROME_BIN` executable and uses synthetic local data only. See [reproduction instructions](research/README.md).
