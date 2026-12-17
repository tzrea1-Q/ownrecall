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
