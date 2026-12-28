# What the Local Alpha checks prove

[简体中文](validation.zh-CN.md) · [Guides](README.md) · [Source](../verify.py)

Which thumbnail width is approved? The answer may differ from what the code implements. The [example records](../app/preview/alpha-demo.ts) are invented. The owner approvals in the self-check are scripted.

| Action | Expected evidence |
| --- | --- |
| Approve the Codex quote | The approved `width` is 800 px. |
| Correct it with the Claude Code quote | The value is 640 px. The client must use a fresh configuration and reference. |
| Disable the correction source, reindex and restart | `width` is `unknown`. The old 800 px decision stays retired. Ask the owner before acting. |
| Check the independent Markdown note | `build` still confirms that 640 px was implemented. Deployment remains unknown. |
| Withdraw approval for the note | `build` is now `unknown` too. |

## Which test should I run?

- The [interactive example](https://tzrea1-q.github.io/ownrecall/) illustrates the states. It does not start a server or read your files.
- [Check the pinned release](start.md#check) to exercise a real local program, its temporary library and its read-only tools with two client configurations. No assistant, model or personal data participates.
- [Rebuild and verify](build.md) to test this checkout against the reviewed program inventory. The verifier starts fresh processes, checks citations and tests the behavior after revocation. `sample` starts after correction. Use `self-check` to exercise the earlier transition too.
- [Check your client](clients.md#verify) separately. Test a new read and the refusal of an outdated reference with invented text. A local self-check cannot prove how an assistant will use evidence.

The published trial has been exercised on macOS arm64 and a Debian arm64 container on the same host. CI runs its own Linux checks. These are engineering tests. They do not measure adoption, model quality or performance relative to other memory systems.

## Historical research

The [frozen research checkout](../research/p32/README.md) is a separate work area. Run its commands from `research/p32/`. Its parser inventory, pilot instructions and measurements apply to that snapshot. For today's supported inputs, see [client compatibility](clients.md#inputs).
