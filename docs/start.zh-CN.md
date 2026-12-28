# 开始使用 OwnRecall Local Alpha

[English](start.md) · [首页](../README.zh-CN.md) · [发行版 v0.1.0-alpha.1](https://github.com/tzrea1-Q/ownrecall/releases/tag/v0.1.0-alpha.1)

先用安装包里的虚构对话试一试。网店改过一次商品图尺寸，下一批图该做多宽？整个练习无需连接编程助手。

| 想做什么 | 从哪里开始 |
| --- | --- |
| 不装 Node.js 看示例 | 保存 [try.html](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/try.html)，用浏览器离线打开图解。 |
| 从本机的 `main` 分支试跑一次发布版 | [运行一次性自查](#check)，结束后自动清理临时程序和项目。 |
| 保留程序，之后重开项目 | 下载 [OwnRecall_Local_Alpha.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Local_Alpha.zip)，按下文[在本机安装](#install)。 |
| 阅读源码或自行构建 | 使用本仓库或 [OwnRecall_Alpha_Source.zip](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/OwnRecall_Alpha_Source.zip)。所有源码包，包括 GitHub 自动生成的压缩包，都要先按[源码构建指南](build.zh-CN.md)操作。 |

仅对上方三份**发行附件**（成品 ZIP、精简源码 ZIP 和离线图解）分别运行 `shasum -a 256 文件名`，与[发行版 SHA256SUMS](https://github.com/tzrea1-Q/ownrecall/releases/download/v0.1.0-alpha.1/SHA256SUMS) 中对应的摘要比对。校验可以发现文件与清单不一致，无法认证发布者身份。运行代码前，请通过独立的可信渠道核对摘要。

GitHub 自动生成的源码归档有各自的检查方法。可信的 `main` 下载解压后，用 `SOURCE.sha256` 核对构建输入。原始发行标签的源码用其目录内的 `SHA256SUMS`。构建前请先[辨认源码版本](build.zh-CN.md)。

请在 macOS 或 Linux 上使用 POSIX shell、启用内置 TypeScript 和 SQLite 的 **Node.js 24.12 至 24.x** 及 `unzip`。用 `node -v` 查看版本。成品已含运行依赖。**终端提示和示例引文使用中文。** 本机练习无需账号、助手、模型、API 密钥或个人文件，也无需用 npm 安装依赖。

<a name="check"></a>
## 运行一次性自查

在可信的 `main` 分支仓库根目录，任选下列一条命令。第一条会从 GitHub 下载指定版本的成品 ZIP。

```sh
node scripts/try-alpha.mjs --download
```

已有成品 ZIP 时，将下方路径改成文件的实际位置，即可全程离线自查。

```sh
node scripts/try-alpha.mjs "$HOME/Downloads/OwnRecall_Local_Alpha.zip"
```

两种方式都会核对 ZIP 的大小和 SHA-256，在临时目录中检查安装并用虚构对话演练交接，随后清理。已有 ZIP 和客户端设置保持不变。看到 **`PASS`** 且 `width` 一行显示 `800 → 640 → unknown`，自查就完成了。

最后的 `unknown` 符合预期。原来的 800 像素已经作废，写着新尺寸的对话也不再分享。要给下一批商品做图，助手应该先问你。[查看具体过程](validation.zh-CN.md)

<a name="install"></a>
## 在本机安装并保留程序

进入存放**成品** ZIP 的目录。下列命令会用 `shasum` 校验，并创建私有目录 `$HOME/.ownrecall-alpha`。请避开云同步和助手工作区。如果该目录已存在，请在后续所有步骤改用一个新路径。任何一步出错都请停下。

```sh
echo 'b6fbe4419dd7ef2e7af5f35ea35c7147151f92dd5abf5895e6eff0f8ebc16751  OwnRecall_Local_Alpha.zip' |
  shasum -a 256 -c - &&
  BASE="$HOME/.ownrecall-alpha" &&
  mkdir -m 700 "$BASE" &&
  unzip -q OwnRecall_Local_Alpha.zip -d "$BASE" &&
  cd "$BASE/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs --check-install &&
  node ownrecall.mjs self-check
```

两条 Node 命令都应返回 `"ok":true`。第一条检查 Node 和随包文件。第二条导入三份虚构快照，由脚本模拟确认，分别用 Codex 和 Claude Code 的配置启动本机 stdio 服务。它会调用 `get_context` 和 `read_evidence`，核对原句和位置，最后清理临时库。整个过程不会启动助手或改动客户端设置。

| 第二条命令的输出字段 | 预期结果 |
| --- | --- |
| `before`、`corrected`、`staleRefRejected` | 800 改为 640，旧引用失效（`true`）。 |
| `afterRevocationAndRestart` | 停用更正来源、重建索引并重启服务后为 `unknown`。 |
| `independent`、`afterWithdrawal` | 代码已实现 640 像素，部署未知。单独撤回这条批准后为 `unknown`。 |

<a name="sample"></a>
## 建立样例库并回读原句

留在同一终端，在程序目录旁边**新建**一个独立资料库。样例已包含更正。

```sh
DB="$BASE/sample" &&
  node ownrecall.mjs sample "$DB" &&
  node ownrecall.mjs recall "$DB" width &&
  node ownrecall.mjs recall "$DB" build
```

核对 `width` 的状态 `confirmed`、原句 `我们决定改用 640 像素。`，以及 `anchor.format` 为 `claude-code`、`anchor.source` 为 `revision`、`locator` 为 `byte:0`。另一个主题 `build` 的 Markdown 笔记只能证实实现情况。

想通过[只读客户端](clients.zh-CN.md#configure)核对两个主题，请在**下一步之前**连接。这一步可选，请只用虚构资料。

<a name="reopen"></a>
## 重开项目，停用来源后再次核对

另开终端，用原路径重开项目，省略 `--new`。选 `8` 查看来源和主题，再选 `6` 并输入 `width` 核对决定，最后按 `q` 退出。

```sh
BASE="$HOME/.ownrecall-alpha" &&
  DB="$BASE/sample" &&
  cd "$BASE/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs work "$DB"
```

**以下命令仅用于样例库。** `revoke` 会立即停用整份来源，执行前没有确认提示。所有依赖它的主题都会失去这份依据。

```sh
test -n "$BASE" && test "$DB" = "$BASE/sample" &&
  node ownrecall.mjs revoke "$DB" claude-code/revision &&
  node ownrecall.mjs reindex "$DB" &&
  node ownrecall.mjs recall "$DB" width &&
  node ownrecall.mjs recall "$DB" build
```

每条命令都启动新进程。库主查询 `width` 会得到 `unknown`，原因为 `source_disabled`。旧的 800 像素决定不会重新生效。`build` 仍为 `confirmed`。如已连接客户端，重启后沿用同一份配置[再查两个主题](clients.zh-CN.md#verify)。客户端应停止引用 `width`，仍可读到独立笔记。

若只想撤回这条笔记的批准，请在交互终端运行 `node ownrecall.mjs withdraw "$DB" build`，核对引文后输入 `yes`。再运行 `node ownrecall.mjs recall "$DB" build`，应看到 `unknown`，原因为 `withdrawn`。

<a name="cleanup"></a>
## 继续练习或清理

- 在另一个资料库里[练习亲自确认和更正虚构引文](clients.zh-CN.md#menu)。导入其他资料前先读[隐私指南](privacy.zh-CN.md)。
- 清理时移除自己添加的 `ownrecall` 配置，断开客户端，停止服务。运行 `cd "$HOME"` 离开安装目录。只删除 `.ownrecall-alpha` 下用于练习的 `sample` 目录。如需卸载，再单独移除 `OwnRecall_Local_Alpha` 程序目录。其他资料库、快照、下载文件和备份请逐项核对后处理。

[排查失败步骤](troubleshooting.zh-CN.md) · [获取帮助](../SUPPORT.md#中文)
