# OwnRecall Local Alpha

[English](README.md) · [v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1)

换一个编程助手接手项目时，OwnRecall 可以把你确认过的决定连同原句、来源和位置一起交给它。记录保存在本机，分享哪些主题由你决定。

假设你在 Codex 里确认缩略图宽度为 800 像素，后来根据 Claude Code 的会话记录改成 640 像素。现在你停用了这份更正记录。**目前批准的宽度是多少？** OwnRecall 会返回 `unknown`，旧的 800 像素决定不会重新生效。另一份独立的 Markdown 笔记仍可说明代码已经实现了 640 像素。

| 想做什么 | 下载哪个文件 |
| --- | --- |
| 免安装看三步演示 | [try.html](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html) · 保存到本机，用浏览器离线打开图解。 |
| **运行离线自查** | **[OwnRecall_Local_Alpha.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)** · 成品含运行依赖和双语指南，需自备 Node.js。 |
| 阅读源码或自行构建 | [OwnRecall_Alpha_Source.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Alpha_Source.zip) · 请先[从源码构建](#从源码构建)。 |

**当前仓库是源码。** 请在解压后的成品目录里运行 `node ownrecall.mjs`。GitHub 自动生成的源码压缩包同样需要先构建。

## 运行离线自查

需要启用内置 TypeScript 和 SQLite 的 **Node.js 24.12 至 24.x**，以及 POSIX shell、`shasum` 和 `unzip`。终端提示和示例引文使用中文。自查无需账号、助手、模型、API 密钥或个人文件。

运行 `shasum -a 256 文件名`，逐个比对下载文件与[发布页的 SHA256SUMS](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/SHA256SUMS)。校验可以发现文件与清单不一致，无法认证发布者身份。运行代码前，请从独立的可信渠道核对摘要。

在存放 **OwnRecall_Local_Alpha.zip** 的目录运行以下命令。校验通过后，程序会解压到新建的私有临时目录。请避开云同步，记下打印的路径，方便清理。

```sh
echo 'b6fbe4419dd7ef2e7af5f35ea35c7147151f92dd5abf5895e6eff0f8ebc16751  OwnRecall_Local_Alpha.zip' |
  shasum -a 256 -c - &&
  LAB=$(mktemp -d) && printf '%s\n' "$LAB" &&
  unzip -q OwnRecall_Local_Alpha.zip -d "$LAB" &&
  cd "$LAB/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs --check-install &&
  node ownrecall.mjs self-check
```

两条 Node 命令都应输出 `"ok":true`。第二条会导入三份合成快照，由脚本模拟逐条确认，分别用 Codex 和 Claude Code 的配置调用本机只读工具。自查不会修改客户端设置。

| 操作 | 如何核对第二条命令的结果 |
| --- | --- |
| 更正决定 | `before` 含 800，`corrected` 含 640，`staleRefRejected` 为 `true`，表示旧引用已失效。 |
| 停用更正来源，重建索引并重启 | `afterRevocationAndRestart` 为 `unknown`。 |
| 核对独立笔记，再撤回对它的确认 | `independent` 显示代码已实现 640 像素，部署未知。撤回后 `afterWithdrawal` 为 `unknown`。 |

任何一步失败，请保持客户端断开。核对 Node 版本和压缩包后，在新目录重试。本地测试覆盖 macOS arm64 和同机的 Debian 12 arm64 容器。自查能验证交接工具的行为，无法预测助手会如何使用引文。

## 亲自核对示例

在同一终端中创建一个临时样例库。以下 `revoke` 命令会立即停用样例库中提供更正的整份来源。

```sh
test -n "$LAB" && DB="$LAB/sample" &&
  node ownrecall.mjs sample "$DB" &&
  node ownrecall.mjs recall "$DB" width &&
  node ownrecall.mjs revoke "$DB" claude-code/revision &&
  node ownrecall.mjs reindex "$DB" &&
  node ownrecall.mjs recall "$DB" width &&
  node ownrecall.mjs recall "$DB" build
```

第一次查询 `width` 可看到 640 像素的原句和出处。第二次返回 `unknown`，独立的 `build` 主题仍是 `confirmed`。

## 选择要分享的内容

从成品目录的 `START_HERE.md` 打开使用指南。运行 `node ownrecall.mjs work "$DB"` 可以在库主菜单里继续练习。

- 只导入获准使用的离线副本。支持 UTF-8 Markdown，以及 Codex 或 Claude Code 已结束的单会话 JSONL，单个文件最多 32 MiB。程序不会同步账号或监视文件变化。请亲自核对说话人和完整引文，Markdown 会引用整行。
- 通过只读 MCP 分享选定的 1 至 16 个主题。客户端先调用 `get_context`，再把返回的引用交给 `read_evidence` 核对原文。更正后请替换配置。收到 `unknown` 时，先停下核对来源。
- **保护好本机资料库。** 导入时会处理整份文件，库里可能存有未经确认的明文。有读盘权限的程序可以直接读取。不要给助手库主权限。连接外部模型时只用合成数据。客户端可能复制或转发结果，撤权只能限制此后的读取，无法收回已交付的副本。

## 从源码构建

先校验下载的源码包。进入解压后的源码根目录，除上面的工具外还需 Python 3.12 和 npm。**源码目录内的 `SHA256SUMS`** 用于校验源码文件。npm 只下载一个锁定版本的依赖，已有缓存时可给 `npm ci` 加 `--offline`。

```sh
shasum -a 256 -c SHA256SUMS &&
  npm ci --ignore-scripts --no-audit --no-fund &&
  LAB=$(mktemp -d) && printf '%s\n' "$LAB" &&
  python3 build.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  python3 verify.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  unzip -q "$LAB/OwnRecall_Local_Alpha.zip" -d "$LAB" &&
  cd "$LAB/OwnRecall_Local_Alpha"
```

源码未经修改时，应看到 `Matches the reviewed file list.`。构建脚本会重新生成启动器，并根据 `PRODUCT.sha256` 逐项核对成品文件。`verify.py` 会校验压缩包内容并在临时目录运行上面两个示例。压缩方式不同可能导致整个 ZIP 的摘要不同。

试用请使用成品启动器和它生成的配置。共享源码包含其他解析器、查询工具和通用服务，直接运行这些模块超出本次试用范围。发行版本以标签为准，内置 MCP 服务单独报告自身版本 `0.1.0`。

- `app/` 包含 TypeScript 接口约定、本机资料库和命令行程序。`app/preview/intent-weights.ts` 中的固定系数由 152 个合成样例拟合得到。此包不含训练工具或样例集。`support/` 提供使用指南和本地模块转发文件。
- [OwnRecall 采用 MIT 许可证](LICENSE)。成品内唯一的第三方运行依赖为 Zod 3.25.76，其 MIT 许可证位于成品包内的 `node_modules/zod/LICENSE`。

## 结束试用或回退版本

断开客户端，移除自己添加的配置并停止服务。离开试用目录后，只删除此前打印的临时目录。其他资料库、原件和备份请另行管理。

切换版本前先停止写入，保留旧程序和已验证的独立备份，在另一目录测试新版本。重新连接前核对资料库和权限。确认兼容后只能回退程序，切勿用旧库覆盖后来的更正或撤权。隔离恢复需要可信且状态最新的原库，恢复后的来源全部停用。

## 反馈

请按[贡献指南](CONTRIBUTING.md)用虚构资料复现，说明版本、操作系统、Node 版本、失败步骤、预期结果和重启后的表现。请勿上传日志、截图、路径、数据库、配置或个人资料。敏感问题请按[安全说明](SECURITY.md)处理。
