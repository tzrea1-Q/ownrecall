# Reproducing the research snapshot

Run the first two experiments offline with Python 3.12 and SQLite FTS5. For the optional adapter tests, work from a separate directory with the pinned upstream revisions. The shell script executes upstream code. Use a disposable environment with no personal files or credentials.

## Reproducing P1 storage measurements

With root npm dependencies installed, run `npm run --silent bench:vault` in the repository root. Compare [storage.tsv](evidence/storage.tsv) with a fresh run. The [methodology](../docs/storage.zh-CN.md) separates payload, database, WAL, shared memory and encrypted backup sizes. Timings vary. All four profiles must pass identical read and recovery checks. Use `-- --quick` for CI-sized workloads.

## Comparing the P0 projection

After installing the root npm dependencies, run the command below from the repository root. Use the pinned checkout described below. The comparison reads 58 expected JSON outputs as data, verifies each blob and compares the resulting receipt with [projection.tsv](evidence/projection.tsv). It also writes each case to a temporary P1 vault, reopens it and checks every projected field and receipt. Run the original adapter suite separately to verify how these outputs were produced.

~~~sh
npm run compare:upstream -- /path/to/hstry
~~~

The projection preserves role, text, native conversation ID and available message times. Message IDs are fixture positions. It does not certify branch fidelity, attachments, tool details or incremental import. See [input v1](../docs/input-v1.md) and [the channel inventory](../fixtures/v1/channels.tsv).

## 复现范围

本目录保存完整的本轮复现脚本和固定版本日志。它只处理合成夹具。未运行任何个人账号同步、浏览器登录、Rust 守护进程、完整记忆框架或真实模型评测。两个上游项目及其他开源项目的源码不随仓库分发。

## 先阅读

- [技术设计](../docs/design.zh-CN.md) 为主方案，09 节解释实验与局限。
- [sources.csv](../docs/sources.csv) 含 36 行数据，使用 UTF-8 BOM。各列将文件、idid 与网页入口分开，最后四列是固定提交链接。
- evidence/files.tsv 收录累计核验的 272 份 hstry 和 idid 文件。摘要为 Git blob SHA-1，带对象头。
- evidence/references.tsv 是另外 7 个参考项目的 13 份定点阅读文件。行数按本轮读取的版本记录。
- evidence 下的两份 MIT 文本按本轮固定提交保留。上游权利和许可证以对应版本为准。

## 直接运行本方案的两个实验

在本说明文件所在的 research 目录执行。建议使用 Linux、Python 3.12 和包含 FTS5 的 SQLite。两个脚本只依赖 Python 标准库，均不需要账号、模型、外网或上游源码。

~~~bash
python3 repro/memory_contract.py
python3 repro/evidence_probe.py
~~~

第一个脚本输出 18 个检查，最后为 TOTAL 18。第二个生成十万条定长分组的合成记录，执行三类查询及拒绝读取测试表的变体。核对 evidence/contract.log 和 evidence/probe.log。参考执行用 Python 3.12.16、SQLite 3.55.0。结果中的毫秒值每次都会波动，Python 所带的 SQLite 版本也可能影响排序和查询计划。脚本只验证结构化条件的作用，未测自然语言抽取或回答。内存库随进程退出释放。

## 复现上游夹具

在隔离的临时开发环境使用 Git、Bash 和 Node 24.24.0。在 research 目录下启动下面的命令。上游源码检出至独立临时目录，复现结果保存在该目录的 results 下。建议在无个人文件和凭据的环境运行，下载完成后可断网。只执行已审阅的固定版本。首次下载源代码需要网络。

~~~bash
scripts="$(pwd)/repro"
scratch="$(mktemp -d)"
cd "$scratch"
git clone --no-checkout https://github.com/byteowlz/hstry.git hstry
git -C hstry checkout --detach 0a780c01ee8b93741ee220a65a5c15c7ebd12da0
git clone --no-checkout https://github.com/useidid/idid.git idid
git -C idid checkout --detach 2e5fe44f14030b69bf03f8f4c6abe2828aff44d8
python3 "$scripts/check_sources.py"
bash "$scripts/run.sh"
~~~

- 脚本在当前目录寻找 hstry 和 idid，缺失会退出。会覆盖本地 results 目录的同名三份日志，保留 evidence 里的本轮原始记录。
- repro/compat.mjs 只替换离线协议用到的 Bun 子进程入口。repro/sqlite.mjs 对接 node:sqlite。repro/ext-test.mjs 替换一个测试脚本用到的 Bun 文件读取。兼容层未修改上游源码，也不提供安全沙箱。
- 预期 results/hstry.log 中有 58 条 ok，汇总 36 个适配器。results/idid.tap 中 31 条测试通过。results/web.log 有 19 条 PASS 输出，来源为 8 份脚本。脚本使用模拟数据，不验证网页可访问性。TAP 用时允许变化。

## P2 import costs and fidelity

Run `npm run --silent bench:preview` for the [20 small and two scaled synthetic workloads](evidence/preview.tsv). The command compares projections, validates disk state, repeats each import, checks 20 search calls and appends one row in the two larger cases. Application timings cover reparse, validation and commit after preview. Repeated-import timing excludes preview. Shown sizes are file lengths after compaction. The optional local `audit` command and reporting limits are in the [preview guide](../docs/preview.md).

To verify four raw Codex and Claude Code files from the pinned checkout, run `node research/repro/preview-raw.mjs /path/to/hstry`. CI checks Git blob IDs, counts, projection digests and a cold replay. This step reads data only.

For the optional [full raw-format comparison](evidence/preview-upstream.tsv), review the pinned hstry conformance generators first. From the repository root, execute `node research/repro/preview-adapters.mjs /path/to/hstry` in a disposable offline environment with private temporary storage. The harness checks generator and data Git blob IDs, stages copies and substitutes Node SQLite for the fixture builders' Bun SQLite calls. It executes the generators and parses their raw files with OwnRecall. No hstry adapter code runs. GitHub Copilot produces two files. Excluded forms are Gemini Takeout and OpenCode legacy directory layouts. The separate DSH tests use synthetic event shapes from the pinned idid review. Never run this optional generator step with personal files, network access or credentials.

## P2.5 storage and P3 memory

Run the commands below from the repository root after installing the locked dependencies. Use private scratch space and synthetic inputs only. See [results, methodology and limitations](../docs/results.zh-CN.md).

~~~sh
npm run --silent bench:scale -- --quick
node research/repro/append.mjs
npm run --silent bench:memory
node research/repro/memory-eval.mjs --questions
node research/repro/review-smoke.mjs
~~~

The last command needs Chrome. CI checks the [developer report](evidence/memory-dev.json), questions and a browser-generated proposal. The digest covers question order, labels, ranked identities and returned states, excluding floating-point scores. The benchmark logs empty, evidence and reviewed compacted sizes separately on stderr. MCP lengths count serialized result strings. Full annotations simulate an owner. None of the tests score an LLM.

Run `npm run --silent bench:scale` without flags for [100k and 1M](evidence/scale.tsv). Allow several minutes and ample temporary space for compaction. Pass `-- --medium` for 100k only. To compare with schema 2, prepare an isolated checkout at `4e02d3f32c19e38ce8a815ed8274f827b3864030`, install the dependencies there and copy only `research/repro/scale.mjs` and `research/repro/append.mjs` into its matching folder. Run both scripts from each root. The [paired 100k runs](evidence/scale-paired.tsv) followed schema order 3, 2, 2, 3. Scale tests the storage API with generated records. The [append experiment](evidence/append.tsv) times preview and confirmation including two full file reads after reopen and excludes subsequent verification. [Updated per-format timings](evidence/preview25.tsv) use the existing P2 benchmark, excluding file reads and preview.

### Optional component comparison

Prepare three local source trees named `hindsight`, `graphiti` and `mem0` under a separate directory. Use exactly the repository commits in [references.tsv](evidence/references.tsv). Never put private data or credentials there. Check the [comparison script](repro/compare-rankers.py) before running it in a disposable offline environment. It verifies four complete Git blob IDs before executing the selected pure definitions from each file. AST selection is not a sandbox. No upstream code is shipped in this repository.

~~~sh
tmp=$(mktemp -d)
node research/repro/memory-eval.mjs --inputs > "$tmp/inputs.jsonl"
python3 -I research/repro/compare-rankers.py /path/to/source-trees "$tmp/inputs.jsonl" > "$tmp/results.tsv"
diff -u research/evidence/rankers.tsv "$tmp/results.tsv"
~~~

Both arms contain up to 12 authorized, time-filtered candidates. The sparse arm uses binary term frequency, inverse document frequency, cosine and a small bilingual dictionary. The literal arm preserves per-source result order. Hindsight and Graphiti use their default RRF constants. Mem0 sees the same union, zero for missing sparse scores, binary literal hits in the keyword slot, threshold zero and no entity boost. The separate user-only diagnostic excludes the assistant distractor before computing sparse features. The scripted queries and dictionary overlap. Do not infer backend, embedding, unseen-language or end-to-end quality from these numbers.

## P3.1 checks

[Methods, results and limitations](../docs/p31.zh-CN.md) · [Storage runs](evidence/scale-p31.tsv) · [History costs](evidence/history-p31.tsv)

~~~sh
npm run --silent bench:transfer
node research/repro/phrasing.mjs
npm run --silent bench:history
npm run --silent bench:scale -- --medium
npm run --silent preview -- doctor
~~~

Run from the project root. The transfer replay checks digests of the separate [examples](../fixtures/preview/transfer.tsv) and [time labels](../fixtures/preview/transfer-states.json). The [current results](evidence/transfer.json) are checked by the Node suite. Each state is scored using a simulated owner and a typed, scoped MCP session. The [post-fix wording probe](evidence/phrasing.json) scores candidate detection only. The doctor uses no account files.

To replay the [original transfer failures](evidence/transfer-p3.json), copy the two transfer fixtures and `research/repro/transfer.mjs` to the same relative paths in a separate checkout at `d4e8a94fb115d12113e74d2995028eae7cbf1eb9` and run `node research/repro/transfer.mjs --legacy` there. This flag omits personal search, which that revision lacks. It does not select old rules in a new checkout. [First-pass evidence](evidence/transfer-first.json) corresponds to [the intermediate commit](https://github.com/tzrea1-Q/ownrecall/commit/c7f6fa5b010e5c50b5549f567f811eb89d15bfab). Preserve access to that branch commit when comparing intermediate variants.

Use the same locked dependencies on both revisions. For history comparison copy only `research/repro/history.mjs` to the older checkout. It appends batches of 100 to one resource, retries the last receipt, compacts and reopens at 1,000, 2,500 and 5,000 revisions, checks current access and reads 100 exact historical versions. `--quick` uses 100 and 300 revisions. These are vault histories, distinct from the 256-event owner ledger bound. The [additional 100k runs](evidence/paired-p31.tsv) use the unmodified scale harness with `--medium` in schema order 3, 4, 4, 3.

## P3.2 candidate evaluation and private pilot

After installing the locked dependencies, run from the repository root with Node 24.12+ on 24.x and Python 3.12. The [report](../docs/p32.zh-CN.md) distinguishes development data, held-out diagnostic counts, simulated approval and external input. The first command reads only the training table. The independent test checks normalized overlap and the frozen fixture hash. Costs vary by machine.

~~~sh
node research/repro/fit-intent.mjs | diff -u packages/preview/src/intent-weights.ts -
node research/repro/phrasing.mjs --semantic | diff -u research/evidence/intent-dev.json -
node research/repro/intent-eval.mjs | diff -u research/evidence/intent-eval.json -
node research/repro/transfer.mjs --semantic | diff -u research/evidence/intent-transfer.json -
node research/repro/intent-cost.mjs
node research/repro/review-smoke.mjs
~~~

For an optional noncommercial diagnostic, obtain [PrefEval](https://github.com/amazon-science/PrefEval/tree/50795054b5ff5f418d2b768a331d71e480f93331) outside the checkout at that revision, under its [CC BY-NC 4.0 license](https://github.com/amazon-science/PrefEval/blob/50795054b5ff5f418d2b768a331d71e480f93331/LICENSE). Use unmodified blob bytes with no line-ending conversion. The evaluator reads only the 20 [listed files](evidence/prefeval-files.tsv), validates blob IDs and row counts and emits aggregate counts. It does not run upstream code. No external dataset is needed for CI.

~~~sh
node research/repro/intent-eval.mjs --prefeval ../PrefEval/benchmark_dataset/explicit_preference | diff -u research/evidence/intent-prefeval.json -
python3 research/repro/pack-pilot.py ../OwnRecall_P32_Pilot.zip
~~~

The [pilot kit](../docs/first-run.zh-CN.md) includes selected source modules, the generated weights, the Zod runtime from the lockfile and both licenses. Build into a new filename. Test with synthetic data only in CI. Keep private reports, temporary databases and all original conversations outside the repository.
