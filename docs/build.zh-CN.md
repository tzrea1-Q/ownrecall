# 从源码构建本机程序

[English](build.md) · [指南目录](README.zh-CN.md) · [直接安装成品](start.zh-CN.md#install)

产品位于仓库根目录。现行开发使用 **main**。复现旧版时，选定相应标签并按当时的说明构建。

| 拿到的内容 | 从哪里开始 |
| --- | --- |
| 当前克隆或 GitHub 的 **Code → Download ZIP** | 进入同时有 `build.py` 和 `SOURCE.sha256` 的目录，按下方步骤运行。 |
| 从本次检出生成的精简源码 ZIP | 进入 `OwnRecall_Alpha_Source`。[BUILD.md](../BUILD.md) 提供相同的构建步骤。 |
| [v0.1.0-alpha.1 发布时的源码](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/README.zh-CN.md#从源码构建) | 使用当时保留的构建说明。原包使用 `SHA256SUMS`，尚无 `npm run check`。新改动统一提交给 `main`。 |
| `OwnRecall_Local_Alpha.zip` | [安装并运行成品](start.zh-CN.md#install)，无需构建。 |

## 从 main 复建

使用可信源码，在 macOS 或 Linux 上准备内置 TypeScript 和 SQLite 已启用的 Node.js 24.12 至 24.x、npm、Python 3.12、POSIX shell、`shasum` 和 `unzip`。如果本机没有缓存，安装时会下载锁定的 Zod 3.25.76。后续步骤无需联网或私人资料。

~~~sh
shasum -a 256 -c SOURCE.sha256 &&
  npm ci --ignore-scripts --no-audit --no-fund &&
  npm run check
~~~

经核验的源码应通过所有检查。测试用合成记录运行实际程序。若要保留程序，请选择新路径。构建器会拒绝覆盖已有文件。

~~~sh
LAB=$(mktemp -d) && printf '%s\n' "$LAB" &&
  python3 -I -B build.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  python3 -I -B verify.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  unzip -q "$LAB/OwnRecall_Local_Alpha.zip" -d "$LAB" &&
  cd "$LAB/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs self-check
~~~

成功时先看到 `PASS verify`，再看到含 `"ok":true` 的结果。请打开成品目录里的 `START_HERE.md`。启动器 `ownrecall.mjs` 在构建时生成。终端提示和示例引文使用中文。继续[试用样例项目](start.zh-CN.md#sample)时，改用 `BASE="$LAB"`，重开时也沿用此处打印的路径。

## 修改代码后验证行为

安装锁定依赖后，对可信的本地改动运行 `npm run check:changes`。它会根据当前构建输入复测命令行、引文与撤权行为，两个清单均保持不动。程序文件仍取自 `PRODUCT.sha256` 中列出的路径。新文件需先纳入经审查的构建输入。行为测试不能核准成品，请另运行 `npm run check` 做完整检查。

## 各项检查的范围

- [app/](../app/) 包含 TypeScript 命令行程序、本机资料库与接口契约。[support/](../support/) 提供打包指南和模块转发文件。启动器加载 [Alpha 入口](../app/preview/alpha.ts)。共享模块中的其他解析器和服务器不在本版支持范围。[P3.2 归档](research.zh-CN.md)保留了拟合意图系数的脚本和 152 个合成样例。
- `SOURCE.sha256` 列出经审查的构建输入。在根目录运行 `python3 -I -B scripts/source.py NEW.zip` 可单独导出这些文件与清单，再到空目录复建。GitHub 自动生成的源码归档仍包含整个标签对应的文件树。
- `PRODUCT.sha256` 核对成品全部文件，包括 Zod 的 MIT 许可证。验证程序核对清单后会运行程序，只能使用可信源码。压缩方式可能影响 ZIP 摘要。`release.json` 单独固定[一次性自查](start.zh-CN.md#check)使用的已发布附件。
- 修改经审查的文件应触发相应检查。请在 PR 中说明预期变化，保留原版下载。参阅[贡献指南](../CONTRIBUTING.md#中文)和[验证范围](validation.zh-CN.md)。
