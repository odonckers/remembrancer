# Maintaining

How the project is run in the open.

## Labels

| Label | Meaning |
| --- | --- |
| `needs-triage` | New. Nobody has looked yet. |
| `triaged` | Looked at, labeled and placed on the board. |
| `needs-info` | Waiting on the reporter. Closes after 21 days without a reply. |
| `confirmed` | Reproduced. |
| `bug`, `enhancement`, `docs`, `security` | Type. |
| `area:recall`, `area:auth`, `area:api`, `area:mcp`, `area:docker`, `area:hosted`, `area:dashboard` | Part of the system. |
| `priority:p0` … `priority:p2` | p0 means memory leaks across people, data loss or a down hosted service. |
| `good first issue`, `help wanted` | Open to new contributors. |

## Triage

1. The `triage` workflow adds `needs-triage` to new issues.
2. A daily agent routine reads every `needs-triage` issue. For each, it checks whether it duplicates another, tries to reproduce bugs against `main`, then comments with what it found, suggests labels, and moves it to `triaged` or `needs-info`. It never closes issues or merges code. Anything that might be a leak across people is flagged `priority:p0` and the maintainer is told at once.
3. The maintainer reviews the routine's notes, sets priority and places the issue on the project board.

## Releases

1. Update `CHANGELOG.md` from the commits since the last tag.
2. Tag `vX.Y.Z` on `main`. The `release` workflow publishes `ghcr.io/odonckers/remembrancer` for amd64 and arm64 and creates the GitHub release.

Only the maintainer tags releases.
