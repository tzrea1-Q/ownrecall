# P3.2 研究归档

[English](research.md) · [当前安装指南](start.zh-CN.md) · [支持的输入](clients.zh-CN.md#inputs)

[`research-p3.2` 标签](https://github.com/tzrea1-Q/ownrecall/tree/research-p3.2)保留了原公开仓库在 [567e289](https://github.com/tzrea1-Q/ownrecall/commit/567e28907ede9c5e9988bd0ddd107883ef09c1b4) 时的完整内容。归档里的 README、格式清单和命令只适用于当时的实验。安装 Local Alpha 请使用上方的当前指南。

- [实验复现说明](https://github.com/tzrea1-Q/ownrecall/blob/567e28907ede9c5e9988bd0ddd107883ef09c1b4/research/README.md)与[实验记录](https://github.com/tzrea1-Q/ownrecall/tree/567e28907ede9c5e9988bd0ddd107883ef09c1b4/research/evidence)涵盖合成测试和公开样例对照。已公开的问题和答案用于回归测试，不能作为独立盲评依据。
- [旧版文档和来源清单](https://github.com/tzrea1-Q/ownrecall/tree/567e28907ede9c5e9988bd0ddd107883ef09c1b4/docs)包括早期架构设计、存储实验和解析器覆盖范围。
- [意图系数拟合脚本](https://github.com/tzrea1-Q/ownrecall/blob/567e28907ede9c5e9988bd0ddd107883ef09c1b4/research/repro/fit-intent.mjs)读取 152 个合成样例。下方最后一条命令会将输出与归档中的系数逐字节对照。

## 复现实验

请先阅读[实验注意事项](https://github.com/tzrea1-Q/ownrecall/blob/567e28907ede9c5e9988bd0ddd107883ef09c1b4/SECURITY.md)。在没有私人文件和凭据的隔离环境中准备 Node.js 24.12 至 24.x、Python 3.12 和支持 FTS5 的 SQLite。在当前仓库外的新目录中运行以下命令。

~~~sh
git clone --depth 1 --branch research-p3.2 https://github.com/tzrea1-Q/ownrecall.git p32 &&
  cd p32 &&
  test "$(git rev-parse HEAD)" = 567e28907ede9c5e9988bd0ddd107883ef09c1b4 &&
  python3 -B -m unittest discover -s tests -v &&
  npm ci --ignore-scripts --no-audit --no-fund &&
  npm run check &&
  node research/repro/fit-intent.mjs | diff -u packages/preview/src/intent-weights.ts -
~~~

维护者可在 GitHub Actions 选择 `main` 手动运行[归档验证](../.github/workflows/research-archive.yml)。修改该工作流的拉取请求也会触发验证。运行实验前会核验标签、提交和文件树。发现安全问题请使用[当前私密报告渠道](../SECURITY.md#中文)。
