---
status: accepted
---

# Close each process of the platform's container to the others

The platform runs every sponsor's bridge as a process of its own container, as one user ([ADR 0009](0009-run-each-sponsors-bridge-as-a-process-of-the-platform.md)). A bridge that ran an attacker's code could therefore read the platform's settings, and through them every bridge's secrets: checked on the development platform on 2026-12-29 ([#554](https://github.com/linagora/twake-teams-connect/issues/554)).

The image's user may run its programs, and read none of them. Linux clears the "dumpable" attribute of a process whose program its user cannot read ([`would_dump`, fs/exec.c](https://github.com/torvalds/linux/blob/v6.12/fs/exec.c#L1405), Linux 6.12), and then refuses the environment, the memory and the open files of that process to every other one without `CAP_SYS_PTRACE`, those of the same user included ([ptrace(2), "Ptrace access mode checking"](https://man7.org/linux/man-pages/man2/ptrace.2.html); [proc_pid_environ(5)](https://man7.org/linux/man-pages/man5/proc_pid_environ.5.html)). Node opens its debugger when any process of its user sends it `SIGUSR1`, which would give the same away: the platform and its bridges run with [`--disable-sigusr1`](https://nodejs.org/docs/latest-v24.x/api/cli.html#--disable-sigusr1). Pages read 2026-12-30.

`.github/check-processes-apart.sh` proves it on each image before it is published: beside a platform and its bridges, as that image runs them, a process of their user tries to read each one's settings, memory and files, then to open its debugger.

## Consequences

- No right on the cluster, no capability and no other process: the container stays non-root, with every capability dropped.
- The image grows by 163 MB, before compression, since its layer holds Node's program and Debian's a second time.
- A command that an operator runs in the pod, as the platform's command line, gets the container's environment, and is closed to the bridges in the same way.
- A deployment that sets `NODE_OPTIONS` for the platform keeps `--disable-sigusr1` in it. The bridges get it from the platform, whatever that setting says.
- A bridge that runs an attacker's code keeps what it needs itself: its sponsor's tokens, its database, and the certificate of LINAGORA's app, which every bridge signs in with ([ADR 0010](0010-one-verified-linagora-entra-app-for-every-sponsor.md)). The certificate opens no chat by itself: the app has no application permission, and a person's refresh token stays in the database of their own bridge, sealed.
- It may still stop the other processes, since Linux lets a process signal those of its user. The platform starts a stopped bridge again. In the instant before the platform sees the end, the attacker's process may take the port of that bridge, and receive what the platform forwards there: at worst a transaction of the homeserver, with its messages and its token.
- It shares the memory and the CPU of the pod with the others.

## Considered Options

- A system user for each bridge in the same container: also closes the signals. The platform would need the capabilities to change user, `SETUID` and `SETGID`, which Kubernetes' ["restricted" profile](https://kubernetes.io/docs/concepts/security/pod-security-standards/#restricted) refuses, and which would let whoever reaches the platform become any user of the container, root included.
- A pod for each bridge: the strongest, with limits of memory for each. The platform would need to create Deployments and Secrets in the cluster, rights it gave up on 2026-12-23, or a person would merge a request for each sponsor (ADR 0009). It stays the way to go for a sponsor that asks for a bridge of its own: the chart already runs one alone.
- The platform's secrets in a second container that makes the calls needing them: the bridges would lose the platform's settings, and still read one another's.

Sources: [#554](https://github.com/linagora/twake-teams-connect/issues/554); `docs/decisions.md`, 2026-12-19 and 2026-12-30.
