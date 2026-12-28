# Reproduce a handoff · 复现一次交接

**Try the synthetic self-check in the [quickstart](README.md).** A useful report can be as small as one incorrect quote or one answer that should have stayed unknown. Reproduce it from a fresh directory using invented content only.

[Open an issue](https://github.com/tzrea1-Q/ownrecall/issues/new) titled `[Local Alpha]` followed by the symptom. English and Chinese are welcome. Tell us the release tag, OS, Node version, whether you used the prebuilt ZIP or a source build, the step that failed, and the expected and observed state after restart. Do not paste command output, logs, screenshots, paths, configuration or files. Use [private reporting](SECURITY.md) for access, disclosure or data loss concerns.

## Contribute a change

Use `release/local-alpha` as your base and pull request target. Install the pinned dependency and build a new program as in the quickstart. Run `python3 verify.py /path/to/OwnRecall_Local_Alpha.zip` on your own build. The verifier compares every file with `PRODUCT.sha256`, checks the installed CLI and exercises correction and revocation on synthetic data. It runs the program, so use only trusted builds. Keep the archive and sample project outside the source tree.

A change to the program should initially fail the frozen file check. Include a minimal synthetic test and explain any expected differences. The maintainer reviews source, packaging and dependency notices before accepting new digests. Never refresh the manifests merely to make a failing check green. Maintainers reproduce reports against the specified tag, record affected versions and publish corrections under a new tag.

## 中文

按[中文指南](README.zh-CN.md)从新目录复现一次合成交接。普通问题可在 [Issues](https://github.com/tzrea1-Q/ownrecall/issues/new) 中以 `[Local Alpha]` 开头，写明版本、系统、Node 版本、安装方式、失败步骤、预期结果及重启后实际状态。只写虚构案例。不要上传输出、日志、截图、文件、路径或配置。涉及访问权限、泄露或资料损失时请[私下报告](SECURITY.md)。

贡献代码以 `release/local-alpha` 为起点和合入目标。按指南构建后，运行 `python3 verify.py /path/to/OwnRecall_Local_Alpha.zip` 检查你信任的本地构建。校验会运行程序。产品内容变动会触发清单检查失败，请附合成回归用例及预期差异。维护者核对来源、依赖与打包结果后才能更新清单。修正随新版本发布。
