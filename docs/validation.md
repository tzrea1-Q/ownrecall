# What the Local Alpha checks prove

[简体中文](validation.zh-CN.md) · [Guides](README.md) · [Source](../verify.py)

## Sharing preview and two use cases

The [sharing preview](https://tzrea1-q.github.io/ownrecall/#preview) uses two sample lines. Check the first line to share only the transfer preference. Uncheck it to share neither. The preview never changes a configuration or contacts an assistant. In the program you [approve a quote](clients.md#menu) and [configure a client](clients.md#configure).

We ran the packaged read-only tools locally with English and Chinese sample data. With the Claude Code configuration, the checkout query returned the chosen Codex sentence and its source. With the Codex configuration, the [travel query](clients.md#personal) returned the transfer preference and left out the seat preference on the next line. Disabling each source made its old reference unusable.

These checks ran without an assistant client or model. We wrote the example replies to illustrate how an assistant might use the quoted words.

## How wide should the next batch of thumbnails be?

In the [online example](https://tzrea1-q.github.io/ownrecall/#changes) you’re redesigning your store and haven’t picked a new image width. Before the redesign you shared two records. Then you disabled the conversation containing the size requirement and kept sharing the developer’s note.

- **Size requirement** (`width`) answers “How wide should this batch be?” After you stop sharing the requirement, the tool returns `unknown`. The assistant should ask you first.
- **Developer’s note** (`build`) answers “What width did the code use last time?” It still confirms that the code used 640 px. Deployment remains unknown.

The self-check also tests an earlier decision. You first requested 800 px, then changed it to 640 px. Stopping access to the 640 px requirement leaves the earlier 800 px rule retired.

![Self-check. You change the width from 800 to 640 px, then stop sharing the new instruction. The assistant should ask before making more thumbnails.](assets/handoff.svg)

The [example records](../app/preview/alpha-demo.ts) are invented. The self-check scripts the owner’s actions.

| Action | Expected evidence |
| --- | --- |
| Approve the Codex quote | The requested `width` is 800 px. |
| Correct it with the Claude Code quote | The value is 640 px. The client must use a fresh configuration and reference. |
| Disable the correction source, reindex and restart | `width` is `unknown`. The old 800 px decision stays retired. Ask the owner before acting. |
| Check the independent Markdown note | `build` still confirms that 640 px was implemented. Deployment remains unknown. |
| Withdraw approval for the note | `build` is now `unknown` too. |

## Which test should I run?

- The [online walkthrough](https://tzrea1-q.github.io/ownrecall/#changes) opens with the source disabled. Switch between the old and new layouts to compare replies. Expand the history for all three steps in the self-check. The page reads no local files.
- [Check the pinned release](start.md#check) to exercise a real local program, its temporary library and its read-only tools with two client configurations. No assistant, model or personal data participates.
- [Rebuild and verify](build.md) to test this checkout against the reviewed program inventory. The verifier starts fresh processes, checks citations and tests the behavior after revocation. `sample` starts after correction. Use `self-check` to exercise the earlier transition too.
- [Check your client](clients.md#verify) separately. Test a new read and the refusal of an outdated reference with invented text. A local self-check cannot prove how an assistant will use evidence.

The published trial has been exercised on macOS arm64 and a Debian arm64 container on the same host. CI runs its own Linux checks. These are engineering tests. They do not measure adoption, model quality or performance relative to other memory systems.

## Historical research

The [frozen research checkout](../research/p32/README.md) is a separate work area. Run its commands from `research/p32/`. Its parser inventory, pilot instructions and measurements apply to that snapshot. For today's supported inputs, see [client compatibility](clients.md#inputs).
