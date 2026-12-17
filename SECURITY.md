# Security and privacy

OwnRecall is in the research phase. The experiments use synthetic data. No production service or supported release exists yet.

## Reporting

Keep private information out of public issues, discussions and pull requests. If GitHub offers **Report a vulnerability** in the Security tab, use that private channel. Otherwise, open a minimal request for a private contact method without describing the vulnerability or sharing evidence publicly.

A private report should include the affected commit, environment, impact and a minimal synthetic reproduction. Never include credentials or real personal records.

## Running experiments

- Node replay is limited to repository fixtures. Its in-memory session cannot authenticate a caller or persist a revocation. Never point the fixture readers at a live archive.
- The two Python demonstrations construct their data in memory. Their access checks illustrate proposed rules. They do not secure a real archive.
- Optional compatibility tests execute upstream programs. Review the pinned code and run in an isolated, disposable environment without personal files, credentials or network access after setup.
- The compatibility wrapper and Git ignore patterns do not provide process isolation.

## P1 local evidence prototype

- Use synthetic data. This is a synchronous library for a trusted local host. It provides no user authentication, process isolation or secure environment for untrusted plugins. Do not give a connector or remote agent the Vault object, filesystem access, a recovery key or a write plan. The host must own source registration, generations, revision ordering, prefix checks and grant issuance.
- Use a private local parent directory on an encrypted volume. Live SQLite files, WAL, temporary copies, plaintext JSONL exports and search terms can reveal evidence. POSIX directory and file permissions are checked on open. Owners must manage ACLs separately on Windows. Avoid shared directories, network drives and sync services. Clean up staging files after interrupted operations.
- Grants are source-scoped and checked on each call. Revocation affects future operations. It cannot retract a prior result or stop an already running snapshot. Checksums detect accidental corruption. A party with arbitrary database write access can rewrite them.
- Forgetting suppresses known origin IDs. It cannot erase independent copies, different origins, prior exports or backups, or guarantee physical erasure from storage devices. Retire obsolete copies and keys separately.
- Keep backup keys and a trusted latest-state stamp outside the store. A rolled-back stamp can admit a rolled-back backup. Missing or stale stamps should block recovery. See [recovery obligations](docs/storage.md) before testing backup and restore.
