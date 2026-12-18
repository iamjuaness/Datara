# Release policy

## Rule

Create a release only when a group of commits adds real value for users.
Do not create a release for each merge or for each commit.

## When to release

Release when one of these conditions is true:

- A feature is complete and a user can use it.
- A fix removes a bug that affects users.
- A milestone from the specification is complete (for example, one Stage).

## When not to release

Do not release for these changes:

- Documentation, CI, refactor, or test changes only.
- Work in progress that a user cannot use.

## Procedure

1. Merge the work to `develop` with PRs. One PR for each topic.
2. Put the version bump in the last PR of the group. Use the commit `chore(release): vX.Y.Z`.
3. Merge that PR.
4. Create the tag on the merge commit in `develop`. Do this after the merge.
5. Push the tag. The Release workflow creates the release.
6. For stable: open a PR from `develop` to `master`. Tag `vX.Y.Z` on `master` after the merge.

## Versions and channels

Use SemVer. The tag sets the channel.

| Tag | Channel |
| --- | --- |
| `vX.Y.Z` | stable |
| `vX.Y.Z-beta.N` | beta (prerelease) |
| `vX.Y.Z-alpha.N` | alpha (prerelease) |
