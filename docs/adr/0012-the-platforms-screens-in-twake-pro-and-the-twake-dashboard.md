---
status: accepted
---

# The platform's screens live in Twake Pro and the Twake dashboard

This supersedes [ADR 0011](0011-the-platforms-own-console.md). LINAGORA runs the platform from the Twake dashboard, where it already runs Twake Workplace's organizations, and an organization admin runs their organization's bridge from a "Microsoft Teams" section of Twake Pro, beside its Twake Chat. The platform keeps its state, its rules and its public pages. The two applications call its API inside the cluster, each with a token of its own, and name the person who acts. The bridge's maintainers write these screens in the two applications' repositories and stay responsible for them; the Twake team reviews and merges them. ADR 0011 gave the platform a console of its own because the pilot of 2027-01-04 could not wait for sections that another team merges. That console now runs on the development platform, so the pilot no longer depends on those merges, and each role gets one application instead of two, with the people, the roles and the single sign-on it already has.

## Consequences

- The pilot keeps its date. It opens on Twake Pro and the Twake dashboard if their screens are merged and tried on the development platform by then, else on the console.
- The console gets fixes only. Its screens go once the two applications did the same work in a run on the development platform and no organization admin uses them any longer.
- The Twake team's reviews set the pace of the screens.
- Two applications in private repositories read the answers of an API that this public repository holds. A change of that API keeps what the merged screens read, and the tickets here describe behavior and the API, never the other repositories' code.
- The platform trusts each application to sign its people in, and the Twake dashboard to check their role. It checks itself, in the workplace directory, that a person Twake Pro names administers the organization, and Twake Pro's token can neither create nor delete a bridge.

## Considered Options

- The platform's own console, for good (ADR 0011): it depends on nobody else, but each role opens a second application, and LINAGORA keeps a front end, its languages and its two single sign-on clients for a few screens.
- The integration after the pilot, which the agent recommended: two teams review and merge, over the holidays. The maintainer starts it now, since the work goes on during the holidays and the console covers the pilot if the reviews are late.
- Screens that the Twake team writes, the later step of ADR 0011: no code of the bridge's maintainers in its repositories, but at its pace.

Sources: `docs/decisions.md`, 2026-12-21, the framing of the platform's screens in Twake Pro and the Twake dashboard.
