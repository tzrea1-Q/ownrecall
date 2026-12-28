# Contributing to OwnRecall

[简体中文](#中文)

We welcome contributions in English or Chinese. **Start from `main` and target `main`** for both code and documentation. Follow this guide even if a guide bundled with a release names another branch.

## Local Alpha

For a routine problem, [choose a public form](./SUPPORT.md). Keep the preset title, use only the dropdowns and attach nothing. For unexpected access, disclosure or data loss, stop sharing and [report privately](./SECURITY.md).

### A small first contribution

Try the sample in the [English](./docs/start.md) and [Chinese](./docs/start.zh-CN.md) guides. Add a short question and answer after the revocation step. Why does `width` become `unknown` while `build` still says 640 px? Explain what each source can establish. The sample needs no personal files or assistant.

## Prepare a pull request

1. Keep the change focused. Update both language versions when guidance changes. Put current instructions in `docs/`. Keep published releases and the [research archive](docs/research.md) intact.
2. For a behavior change, add a small regression test with data invented from scratch. Include a case where a quote should be unavailable. If you reuse code, identify its source, revision and license.
3. Follow the [build guide](./docs/build.md). From the root of a trusted checkout, run the checks below. They build and run the local package and check the documentation.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
git diff --check
```

Keep the product, public guides, tests and release tools on `main`. Share reproducible research through the archive index after reviewing its sources and licenses. Keep internal plans, raw experiment output and held-out questions private.

The checkout check reads staged paths. For a new document, add its path to `PUBLIC_FILES` in sorted order and stage both files. The build inputs are listed separately in `SOURCE.sha256`. GitHub's automatic source archives include the entire tagged tree. Review every added file, including history and notices, even if the program won't ship it.

Test edits first with `npm run check:changes` against trusted working sources. This exercises behavior independently of release verification. A source or package change can fail verification against `SOURCE.sha256` or `PRODUCT.sha256`. Explain expected differences for review. Never refresh digests just to pass a check.

Review the staged diff before committing. Describe the change, checks run, outcomes and any checks skipped. Keep logs, output, screenshots, local paths, credentials, configurations, archives, libraries and personal records out of commits and pull requests.

## 中文

欢迎用中文或英文贡献。代码和文档都从 **`main`** 创建分支，拉取请求的目标也选 **`main`**。若旧版随包指南指定了其他分支，请以本页为准。

### 反馈试用问题

普通问题请[选择公开表单](./SUPPORT.md#中文)，保留预设标题，只选下拉项，不上传附件。遇到越权、泄露或资料丢失，请暂停交接并[私密报告](./SECURITY.md#中文)。

### 适合第一次贡献的小改动

对照[中文上手指南](./docs/start.zh-CN.md)和[英文版](./docs/start.md)中的样例，在停用来源的步骤后加一组简短问答。`width` 已变成 `unknown`，为什么 `build` 仍显示 640 像素？解释两份来源各能证明什么。内置样例无需个人文件，也无需连接助手。

### 准备拉取请求

1. 一次聚焦一个改动。使用说明有变化时，同步更新中英文版本。现行指南放在 `docs/`，保留已发布的附件和[研究归档](docs/research.zh-CN.md)。
2. 修改行为时，用完全虚构的资料补充最小回归测试，覆盖引文应该不可读的情况。复用代码时请注明来源、版本及许可证。
3. 按[构建指南](./docs/build.zh-CN.md)准备环境，在可信源码的根目录运行以下命令。检查会在本机构建并运行成品，也会检查文档。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
git diff --check
```

`main` 维护当前产品、公开指南、测试和发行工具。公开可复现的研究前，先核对来源和许可，再从归档索引提供入口。内部规划、实验原始输出和未公开的评测保留题应留在私有环境。

仓库检查核对暂存区的路径。新增文档时，按排序把路径加入 `PUBLIC_FILES`，将两份文件一起暂存。构建输入另列在 `SOURCE.sha256`。GitHub 自动生成的源码归档包含整个标签文件树。即使成品无需某份文件，也要检查新增文件、提交历史和许可声明。

可先对可信改动运行 `npm run check:changes`，单独验证行为。源码或成品内容变动可能导致 `SOURCE.sha256` 或 `PRODUCT.sha256` 校验失败。请说明预期差异，留待评审。切勿只为通过检查而刷新摘要。

提交前核对暂存的改动。拉取请求中简述改动、运行过的检查、结果和未检查的部分。请勿在提交或拉取请求中包含日志、输出、截图、本机路径、凭据、配置、压缩包、资料库或私人记录。
