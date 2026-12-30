# A second person to run the platform

The service opens beyond the pilot only once someone else than the maintainer can run it ([review](production-readiness.md), §5). This page takes them there in about a day: two hours to read, then the exercises on the development platform, where nothing reaches a sponsor. The maintainer sits beside them for the exercises, and lets them do.

## The access to ask for

| Access | For what |
| --- | --- |
| The platform's namespace in each environment, with `kubectl`: logs, port-forward, exec, restart | The state of the bridges, the command line |
| The platform's Secret, to read and to change | A renewal, a new key |
| The Postgres server and its provider's console | A restore |
| The repository that deploys the platform, and the right to apply it | A new version, or the one before |
| Application Administrator or Cloud Application Administrator in LINAGORA's tenant | The certificates of LINAGORA's apps |
| Their address among the console's platform admins | Everything that needs no command |
| The place where the alerts arrive | To see them at the same time as the maintainer |

## What to read, in this order

1. The [review](production-readiness.md), one page: what the service covers and what it accepts.
2. The [admin guide](admin-guide/en/README.md): what the organization admin and the tenant admins do and see.
3. [The platform](deploy.md#the-platform), [the metrics and the alerts](deploy.md#the-metrics-and-the-alerts), then [the sponsor's bridge on the pilot's first day](deploy.md#the-sponsors-bridge-on-the-pilots-first-day).
4. The titles alone of [a restore from a backup](deploy.md#a-restore-from-a-backup), [renewing a certificate](setup-m365.md#renewing-a-certificate-or-a-client-secret) and [the end of a contract](deploy.md#the-end-of-a-contract), to know that they exist.

## What to do once, on the development platform

| Exercise | Done when they can say |
| --- | --- |
| Run `bridges list`, then `bridges show` for one | Which bridges run, for whom, with how many links |
| Have a message cross, and find it in the bridge's log | When it crossed and how it ended, by its ids: the log never holds its text |
| Restart the platform while a message waits | How long the bridges stopped, and that the message arrived |
| Create a bridge for a test organization, then delete it | What `trace list` keeps of both, and why the deletion cannot be undone |
| Run `scripts/setup-linagora-app.ps1 -WhatIf` | When each certificate ends, and what the script would change |
| Move to the build before, then back | Which two versions change together, the image's and the chart's |
| Follow the five steps of a restore on the page, without running them | What a restore loses, and what they would do again afterwards |

## What they answer alone at the end

1. An alert says that a bridge does not run: where do they look first, and what do they tell the organization admin?
2. Microsoft refuses LINAGORA's app: which messages wait, which fail, and who calls Microsoft?
3. A certificate leaked: in what order do they renew it, and when do they remove the old one?
4. A sponsor leaves and asks for its messages: what do they run, and what do they delete last?
5. An internal user says that nobody answers them any more: how do they tell a broken link from a partner who is away?

The maintainer then leaves them the platform for a week and answers only if they ask. What they could not do goes back into these pages.
