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
