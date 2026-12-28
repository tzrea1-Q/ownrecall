# P3.2 research archive

[简体中文](research.zh-CN.md) · [Current installation guide](start.md) · [Supported inputs](clients.md#inputs)

The [`research-p3.2` tag](https://github.com/tzrea1-Q/ownrecall/tree/research-p3.2) preserves the original public repository at [567e289](https://github.com/tzrea1-Q/ownrecall/commit/567e28907ede9c5e9988bd0ddd107883ef09c1b4). Its README, parser list and commands describe that historical experiment. Use the current guides above to install Local Alpha.

- [Experiment instructions](https://github.com/tzrea1-Q/ownrecall/blob/567e28907ede9c5e9988bd0ddd107883ef09c1b4/research/README.md) and [recorded results](https://github.com/tzrea1-Q/ownrecall/tree/567e28907ede9c5e9988bd0ddd107883ef09c1b4/research/evidence) cover synthetic tests and comparisons with public inputs. The published questions and answers are for regression testing. They cannot establish blind performance.
- [Original guides and source inventory](https://github.com/tzrea1-Q/ownrecall/tree/567e28907ede9c5e9988bd0ddd107883ef09c1b4/docs) include the early design, storage studies and parser coverage.
- The [intent fitting script](https://github.com/tzrea1-Q/ownrecall/blob/567e28907ede9c5e9988bd0ddd107883ef09c1b4/research/repro/fit-intent.mjs) reads 152 synthetic examples. The last command below compares its output with the archived weights.

## Reproduce the baseline

Use an isolated temporary environment with Node.js 24.12–24.x, Python 3.12, SQLite FTS5 and no private files or credentials. Review the [experiment precautions](https://github.com/tzrea1-Q/ownrecall/blob/567e28907ede9c5e9988bd0ddd107883ef09c1b4/SECURITY.md) first. Run the commands from a new directory outside your current checkout.

~~~sh
git clone --depth 1 --branch research-p3.2 https://github.com/tzrea1-Q/ownrecall.git p32 &&
  cd p32 &&
  test "$(git rev-parse HEAD)" = 567e28907ede9c5e9988bd0ddd107883ef09c1b4 &&
  python3 -B -m unittest discover -s tests -v &&
  npm ci --ignore-scripts --no-audit --no-fund &&
  npm run check &&
  node research/repro/fit-intent.mjs | diff -u packages/preview/src/intent-weights.ts -
~~~

Maintainers can run [the archive workflow](../.github/workflows/research-archive.yml) from GitHub Actions on `main`. It also runs on pull requests that change that workflow. It checks the tag, commit and file tree before replaying the experiments. Report concerns through the [current private channel](../SECURITY.md).
