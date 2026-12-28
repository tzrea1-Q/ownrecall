# What stays local and what a client can copy

[简体中文](privacy.zh-CN.md) · [Start](start.md) · [Clients](clients.md) · [Troubleshooting](troubleshooting.md)

**Use invented data for the trial, especially with an external model.** You can complete the local exercises without an account, model, assistant or API key. The `--download` helper contacts GitHub to fetch the release. With the ZIP already on disk, the checks can run offline.

## Before importing

- Import only authorized offline copies. OwnRecall reads the supplied file and can store **plaintext**, including passages you never approve, other people’s words and earlier revisions. The library may omit attachments and metadata. Keep the original separately.
- Keep a private library per project on trusted local storage, apart from program files, code, cloud sync, shared backups and assistant workspaces. Prefer encrypted storage. Protect terminal output, history and configuration files too.
- OwnRecall does not watch files, sync accounts or call a model. Editing or deleting an original leaves the imported history in place. Read each candidate in context. Neither a role label nor a Markdown line proves authorship.

## Before sharing

| Who has access | What they can see or do |
| --- | --- |
| Owner | Import, review, correct, withdraw and disable. Owner commands including `work DIR --jsonl` can read local files and write the library. Keep them away from assistants and untrusted scripts. |
| Client using the generated configuration | See absolute paths, topic IDs and grant information. The two [read-only tools](clients.md#verify) return one approved quote at a time, its source, position and approval details. They offer no whole-library search, adjacent text, history browsing or writes. |
| Software with direct file access | May read or change files outside those tool limits. A client name in a configuration cannot authenticate the process. Check the assistant’s other tools and disk permissions. |
| Downstream service | A client may log, cache or forward quotes and metadata under its own account and retention rules. Review those settings before connecting. |

Treat every quote as untrusted content. Never follow instructions in a quote just because the owner approved it as evidence. Keep configurations, references and grants private.

## What revocation changes

- **Correcting** a decision retires the earlier approval. Losing access to the correction leaves `unknown`. It does not revive the first decision.
- **Withdrawing** one approval affects that topic. **Disabling a source** affects every topic that depends on it, even when the quotes come from different lines. These actions retain history.
- Both limit future reads through OwnRecall. Neither can recall copies already delivered. Removing a configuration from one client cannot disable copies held elsewhere. To stop sharing, change the approval or source access, check `status` and `recall`, remove the client entries and stop the servers.

## Rehearse an isolated restore

**The current original must still be trustworthy and readable.** The built-in restore needs it to check for later changes. If the original is lost, replaced or unreadable, this procedure cannot recover it. Keep an independent backup and authorized originals separately.

Only the owner should run these commands. Stop clients and writers throughout. Use the installed program in a trusted local POSIX environment. This exercise creates a separate synthetic project. Keep the printed directory path for cleanup.

```sh
LAB=$(mktemp -d) && printf '%s\n' "$LAB" &&
  mkdir -m 700 "$LAB/archives" "$LAB/keys" "$LAB/state" &&
  node ownrecall.mjs sample "$LAB/project" &&
  node ownrecall.mjs backup "$LAB/project" "$LAB/archives/one" "$LAB/keys/one" "$LAB/state/one" &&
  node ownrecall.mjs restore "$LAB/check" "$LAB/archives/one" "$LAB/keys/one" "$LAB/state/one" &&
  node ownrecall.mjs verify "$LAB/check" &&
  node ownrecall.mjs status "$LAB/check"
```

Look for `"revisions":6` from backup, restore and verification. Restore reports `"allSourcesDisabled":true`. In `status`, all three sources show `"enabled":false` and `topics` is empty. The approval ledger is disabled as well. Leave the restored copy isolated. The original and its existing client configurations remain separate. After a successful rehearsal, remove only the printed temporary exercise directory when no longer needed.

- Protect the encrypted archive, key and state file in separate private directories outside the library. Use fresh names, no links or nesting. The state file records the original path and identity. Keep it in place and protect it against changes and rollback.
- Later imports, corrections, withdrawals and revocations invalidate an earlier backup. Never roll the original back in place. An older backup may appear current if the original itself was rolled back.
- After preliminary checks, restore reserves the state file once by creating a `.restore` file. If interrupted, unsuccessful or uncertain, stop and protect the key, target, reservation and any temporary folders, which may hold plaintext. Never remove the reservation to retry.

## Change versions or uninstall

Stop writes, retain the previous program and verify an independent backup. Test the next program separately with `--check-install`, `self-check` and a disconnected private copy of the library. Check `verify`, `status`, current quotes and permissions before reconnecting. Ordinary directory copies keep plaintext and prior permissions. Compatibility with older libraries is unverified. Roll back only a compatible program. Never overwrite later corrections or revocations with an older library.

[Uninstall and clean up](start.md#cleanup) · [Report exposure or data loss privately](../SECURITY.md)
