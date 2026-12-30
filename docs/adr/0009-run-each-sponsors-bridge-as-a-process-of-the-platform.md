---
status: accepted
---

# Each sponsor's bridge runs as a process of the platform

From the pilot on, LINAGORA runs the bridge of each sponsor on a platform that creates it, keeps its allowlist and tenants, and counts the internal users it bills the sponsor for (Lot 7). One installation of the platform runs each sponsor's bridge in a process of its own, with a database of its own on the shared Postgres, or a schema of its own where the managed Postgres does not let the platform create databases, and its own two registrations on the Synapse of the sponsor's Twake Workplace organization. Creating a bridge then needs no merge request, no deployment and no rights on the cluster, and the bridge's code changes little, since each process still serves one sponsor; the separate processes, databases and tokens keep the sponsors apart, where a single process serving them all would carry the sponsor in every table, query, secret and log. It can be ready for the pilot that starts on 2027-01-04.

## Consequences

- One installation holds every sponsor's bridge: when its pod stops, every bridge stops until it starts again. The platform starts again a bridge whose process exits. Past what one pod holds, a second installation takes its own sponsors.
- The platform holds every bridge's secrets, the certificate of the Entra app (ADR 0010) and its token of Twake Workplace's chat control plane, through which it registers a bridge on an organization's Synapse: reaching the platform reaches every sponsor. The threat model of `docs/production-readiness.md` covers it, and [ADR 0015](0015-close-each-process-of-the-platforms-container-to-the-others.md) closes the processes to one another.
- The platform's public address serves every bridge's sign-in callback, Graph's notifications and file URLs.
- A bridge outside the platform, deployed with the chart, stays possible: the bridge itself does not change.

## Considered Options

- One Kubernetes deployment per bridge, which the platform creates through Kubernetes' API: more isolation, but rights on the cluster and more infrastructure to write before the pilot.
- One merge request to cozy-apps per bridge, as for the bridge of the development platform: simple, but a person merges it, and the creation is no longer the platform's.
- One process for every sponsor: fewer resources per sponsor, but every table, query, secret and log carries the sponsor, and a fault there leaks one sponsor's chats to another.

Sources: `docs/decisions.md`, 2026-12-17, the grill of Lot 5.
