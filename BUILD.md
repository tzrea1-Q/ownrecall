# Build OwnRecall Local Alpha · 从源码构建

Use a trusted copy of the source, Node.js 24.12–24.x with TypeScript and SQLite enabled, npm, Python 3.12, a POSIX shell, shasum and unzip. The install fetches Zod 3.25.76 unless it is cached. The tests use synthetic data. Keep the program and any library outside this tree.

请使用可信源码、内置 TypeScript 和 SQLite 已启用的 Node.js 24.12 至 24.x、npm、Python 3.12、POSIX shell、shasum 和 unzip。依赖未缓存时会联网获取 Zod 3.25.76。测试只用虚构资料。程序与资料库均应存放在源码目录之外。

~~~sh
shasum -a 256 -c SOURCE.sha256 &&
  npm ci --ignore-scripts --no-audit --no-fund &&
  npm run check &&
  LAB=$(mktemp -d) && printf '%s\n' "$LAB" &&
  python3 -I -B build.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  python3 -I -B verify.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  unzip -q "$LAB/OwnRecall_Local_Alpha.zip" -d "$LAB" &&
  cd "$LAB/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs self-check
~~~

Expect `"ok":true`. Open `START_HERE.md` in that directory. Terminal prompts and example quotes are in Chinese. The manifest checks file integrity, not publisher identity. Review the source and its origin before running it.

看到 `"ok":true` 后，在成品目录阅读 `START_HERE.md`。终端提示与示例原句使用中文。清单只能核对文件是否一致，执行前请独立核实来源。

[Installation](https://github.com/tzrea1-Q/ownrecall/blob/main/docs/start.md) · [中文安装指南](https://github.com/tzrea1-Q/ownrecall/blob/main/docs/start.zh-CN.md) · [License](LICENSE)
