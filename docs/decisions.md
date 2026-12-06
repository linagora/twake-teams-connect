# Decisions

Decisions taken on twake-teams-connect, oldest first. Append only: a decision that changes gets a new entry that replaces the old one and cites it. Entry format: the `twake-decisions` skill of [linagora/twake-guidelines](https://github.com/linagora/twake-guidelines/blob/main/skills/twake-decisions/SKILL.md).

Categories: UX, UI, Product, Architecture, Infra, Tech.

## 2026-12-06, [Infra] A release names the image main built

- Decision: a tag `v<version>` that matches `package.json` gives the image main built and ran for the tagged commit the tag `<version>`, a copy with the same digest, without building it again; the release is that image tag, with no GitHub Release.
- Decided by: agent (session, [PR #61](https://github.com/linagora/twake-teams-connect/pull/61)), to be confirmed by the maintainer
- Why: a release then runs the very image the development stack ran, as ADR 068 asks of every image CI pushes.
- Scope: the image and release workflows.
