# Troubleshoot Local Alpha

[简体中文](troubleshooting.zh-CN.md) · [Start](start.md) · [Clients](clients.md) · [Privacy](privacy.md)

Keep clients disconnected until the failed step is clear. If a withdrawn approval reappears, private material is exposed or data may be lost, stop writes, protect the current library and follow [Security](../SECURITY.md) privately.

## Find the first failed step

The [one-time check](start.md#check) prints a step on failure. For the installed program, run commands in the extracted `OwnRecall_Local_Alpha` folder.

| Step or symptom | What to do |
| --- | --- |
| `usage` or launcher missing | From a `main` checkout, run `node scripts/try-alpha.mjs --help`. Inside the extracted program, run `node ownrecall.mjs help`. [Source archives need a build](build.md). |
| `runtime` | Check `node -v`. Use 24.12–24.x with built-in TypeScript and SQLite enabled. The helper accepts macOS and Linux. Local checks covered macOS arm64 and a Debian 12 arm64 container on the same host. Native Windows and other environments remain unverified. |
| `download` or `archive` | Download the [program ZIP](start.md#install) manually. Use a readable regular file and quote its path. The helper rejects symbolic links. |
| `digest` | Stop. Check the file name, release and SHA-256. The helper accepts only the published ZIP. Use `verify.py` for [local builds](build.md). |
| `temporary`, `unpack` or `cleanup` | Check free space, temporary directory permissions and `command -v unzip`. After a cleanup failure, inspect only the temporary folder created for that run. |
| `install` or `handoff` | Extract a verified ZIP into a fresh private directory. Avoid mixing files or installing packages there. Run `node ownrecall.mjs --check-install`, then `node ownrecall.mjs self-check`. Check that Node can start local child processes. |
| `demo` | Save the release’s `try.html` and open that local file in a browser. Use the ZIP to run the actual tools. |

## Check the project and quote

- **Cannot create or reopen.** `sample` and `work DIR --new` need a path that does not exist. [Reopen with `work`](start.md#reopen) in an interactive terminal. Check that the directory and library file are accessible only to you. After interruption, use menu `8` then `6` to see what was saved.
- **Import fails or counts look wrong.** Check the [input limits](clients.md#inputs), source ID and final JSONL newline. Use a new alias for changed conversations. Examine `records`, `skipped`, `omitted` and `missingTimes` before confirming. Skip unchanged snapshots.
- **No matching quote.** Search checks at most 25 hits and offers up to 10 candidates. Keywords and quotes each have a 512 UTF-16 unit limit. Try a more specific keyword. Check the original for authorship, missing context or a long line. Cancel when unsure.
- **No change after confirming.** `applied: false` indicates no write. If the preview expired or the file or library changed, inspect the current state and preview again. Each topic in a new library has room for 256 events. The final slot is reserved for withdrawal.

## Understand an unavailable decision

Run `node ownrecall.mjs status "$DB"` and `node ownrecall.mjs recall "$DB" width` as the owner. Substitute your topic for `width`. The client may receive only `unknown` and `abstain`.

| Owner’s reason | Next step |
| --- | --- |
| `not_recorded` | Check the library and topic spelling. Use menu `2` for a new approval. |
| `withdrawn` | The owner withdrew the approval. Stop using the quote. |
| `source_disabled` | Check `enabled` for the source. If revocation failed or remains uncertain, assume it may still be readable and keep clients disconnected. |
| `source_changed` | Review each affected topic against the current revision with menu `3`. |
| `needs_review` or conflicting evidence | Review the originals. Do not infer a winner from the history. |

**Owner sees a quote but the client cannot read it.** Check all requested topics with `6`. Replace the one `ownrecall` entry with a [fresh configuration](clients.md#configure) for the complete list of approved topics. Restart the client and [check the argument shape and reference](clients.md#verify). Moved paths, a changed approval or a previous session’s reference can invalidate a request.

**Suspected damage.** Stop writes and keep a private independent backup before investigating. Point `DB` at a protected copy and run `node ownrecall.mjs verify "$DB"`. If corruption is possible, preserve the original and [review the recovery limits](privacy.md). Reindexing rewrites the index and cannot restore revoked access.

For an ordinary trial issue, [follow Support](../SUPPORT.md). Reproduce with invented data in a fresh directory when safe. Keep the preset public title and use only the choices on the form. Never attach logs, screenshots, paths, credentials, configurations, libraries or personal records.
