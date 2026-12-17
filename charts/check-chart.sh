#!/usr/bin/env bash
# Lints the chart, validates what it renders against the Kubernetes schemas, and checks what a
# deployment relies on. Needs helm and kubeconform; CI runs it, and so can a developer.
set -euo pipefail

chart="$(dirname "$0")/twake-teams-connect"
secret=(--set existingSecret=bridge-secrets)
own_secret=(--set secretEnv.DATABASE_URL=postgres://x)
public=(--set ingress.enabled=true --set ingress.host=bridge.example.org)

render() {
	helm template bridge "$chart" --namespace chat "$@"
}

# The values a field takes in the rendered manifests, sorted, on one line.
field_values() {
	local field=$1
	shift
	render "$@" | sed -n "s/^ *$field: //p" | sort | tr '\n' ' '
}

# The value an environment variable gets in the rendered Deployment, or nothing when it is absent.
env_value() {
	local name=$1
	shift
	render "${secret[@]}" "$@" | grep -A1 "^ *- name: $name\$" | sed -n 's/^ *value: //p'
}

expect() {
	local description=$1 actual=$2 expected=$3
	if [ "$actual" != "$expected" ]; then
		echo "chart check failed: $description: expected [$expected], got [$actual]" >&2
		exit 1
	fi
}

helm lint "$chart" "${secret[@]}"
render "${public[@]}" --set ingress.tlsSecretName=bridge-tls "${own_secret[@]}" |
	kubeconform -strict -summary -kubernetes-version 1.31.0

# A published chart runs the image of its own commit: CI sets its appVersion to the image's tag.
package=$(mktemp -d)
trap 'rm -rf "$package"' EXIT
helm package "$chart" --version 0.1.0-sha-0123456 --app-version sha-0123456 \
	--destination "$package" >/dev/null
expect 'published image' \
	"$(helm template bridge "$package"/*.tgz "${secret[@]}" | sed -n 's/^ *image: //p')" \
	'ghcr.io/linagora/twake-teams-connect:sha-0123456'

# One process at a time, upgrades included, as non-root on a read-only root filesystem, with the
# probes the bridge serves.
expect 'replicas' "$(field_values replicas "${secret[@]}")" '1 '
expect 'strategy' "$(render "${secret[@]}" | grep -A1 '^  strategy:' | sed -n 's/^ *type: //p')" 'Recreate'
expect 'non-root' "$(field_values runAsNonRoot "${secret[@]}")" 'true '
expect 'read-only root' "$(field_values readOnlyRootFilesystem "${secret[@]}")" 'true '
expect 'probes' "$(field_values path "${secret[@]}")" '/health/live /health/live /health/ready '

# The public address takes browsers to the sign-in pages and the file URLs, and Graph to its
# notification URLs, and nothing else: the homeserver's transactions, the probes and the metrics
# stay inside the cluster.
expect 'public paths' \
	"$(render "${secret[@]}" "${public[@]}" | sed -n 's/^ *- path: //p' | sort | tr '\n' ' ')" \
	'/files /graph /signin '

# A setting left empty is not set, so that the bridge's default applies.
expect 'unset sign-in timeout' "$(env_value SIGN_IN_TIMEOUT_SECONDS)" ''
expect 'sign-in timeout' "$(env_value SIGN_IN_TIMEOUT_SECONDS --set config.signInTimeoutSeconds=900)" '"900"'
expect 'unset file URL lifetime' "$(env_value FILE_URL_LIFETIME_SECONDS)" ''
expect 'file URL lifetime' "$(env_value FILE_URL_LIFETIME_SECONDS --set config.fileUrlLifetimeSeconds=86400)" '"86400"'
expect 'unset file URLs' "$(env_value FILE_URLS_ENABLED)" ''
expect 'file URLs off' "$(env_value FILE_URLS_ENABLED --set config.fileUrlsEnabled=false)" '"false"'
expect 'unset photo reread' "$(env_value PHOTO_REREAD_SECONDS)" ''
expect 'photo reread' "$(env_value PHOTO_REREAD_SECONDS --set config.photoRereadSeconds=3600)" '"3600"'
expect 'unset outbox retry' "$(env_value HOMESERVER_OUTBOX_RETRY_SECONDS)" ''
expect 'outbox retry' "$(env_value HOMESERVER_OUTBOX_RETRY_SECONDS --set config.homeserverOutboxRetrySeconds=172800)" '"172800"'

# The simulator never runs in a cluster: its control surface hands out tokens.
expect 'Teams adapter' "$(env_value TEAMS_ADAPTER)" '"graph"'

# The homeserver reaches the bridge through its Service, and Microsoft through the public address.
expect 'appservice URL' "$(env_value APPSERVICE_URL)" '"http://bridge.chat.svc:8080"'
expect 'public URL' "$(env_value PUBLIC_URL "${public[@]}")" '"https://bridge.example.org"'

# The tenants and the allowlist are written as YAML and reach the bridge as JSON; an empty
# allowlist, where nobody may link yet, is one too.
expect 'tenants' \
	"$(env_value TENANTS --set-json 'config.tenants={"home":{"id":"t","name":"Contoso","emailDomains":["contoso.com"]},"partners":[]}')" \
	'"{\"home\":{\"emailDomains\":[\"contoso.com\"],\"id\":\"t\",\"name\":\"Contoso\"},\"partners\":[]}"'
expect 'allowlist' \
	"$(env_value ALLOWLIST --set-json 'config.allowlist=[{"matrixUserId":"@alice:example.org","email":"alice@contoso.com","tenants":["Contoso"]}]')" \
	'"[{\"email\":\"alice@contoso.com\",\"matrixUserId\":\"@alice:example.org\",\"tenants\":[\"Contoso\"]}]"'
expect 'empty allowlist' "$(env_value ALLOWLIST)" '"[]"'

# The secret settings come from the Secret the platform fills, which wins over secretEnv, or from
# the Secret the chart makes, and never from the Deployment's environment; the chart renders
# nothing without either Secret.
expect 'existing secret wins' \
	"$(render "${secret[@]}" "${own_secret[@]}" | grep -c '^kind: Secret$' || true)" '0'
expect 'existing secret reference' \
	"$(render "${secret[@]}" "${own_secret[@]}" | grep -A1 'secretRef:' | sed -n 's/^ *name: //p')" \
	'bridge-secrets'
expect 'own secret' "$(render "${own_secret[@]}" | grep -A2 '^kind: Secret$' | sed -n 's/^  name: //p')" 'bridge-env'
expect 'own secret reference' \
	"$(render "${own_secret[@]}" | grep -A1 'secretRef:' | sed -n 's/^ *name: //p')" 'bridge-env'
secrets=(APPSERVICE_AS_TOKEN APPSERVICE_HS_TOKEN DOUBLE_PUPPET_AS_TOKEN DATABASE_URL MICROSOFT_CLIENT_SECRET
	TOKEN_ENCRYPTION_KEY SENTRY_DSN)
for name in "${secrets[@]}"; do
	expect "$name outside the environment" \
		"$(render --set "secretEnv.$name=x" | grep -c "^ *- name: $name\$" || true)" '0'
done
if render >/dev/null 2>&1; then
	echo 'chart check failed: the chart renders without its secret settings' >&2
	exit 1
fi

echo 'chart check passed'
