#!/usr/bin/env bash
# Lints the chart, validates what it renders against the Kubernetes schemas, and checks what a
# deployment relies on. Needs helm and kubeconform; CI runs it, and so can a developer.
set -euo pipefail

chart="$(dirname "$0")/twake-teams-connect"
secret=(--set existingSecret=bridge-secrets)
own_secret=(--set secretEnv.DATABASE_URL=postgres://x)
public=(--set ingress.enabled=true --set ingress.host=bridge.example.org)
# The notification service turned on, with the Secret the platform fills, or with its own.
notification_secret=(--set notificationService.enabled=true
	--set notificationService.existingSecret=notification-secrets)
notification_own_secret=(--set notificationService.enabled=true
	--set notificationService.secretEnv.DATABASE_URL=postgres://x)
notification_public=(--set notificationService.ingress.enabled=true
	--set notificationService.ingress.host=notifications.example.org)

render() {
	helm template bridge "$chart" --namespace chat "$@"
}

# The notification service's Deployment alone, next to the bridge.
render_notification_deployment() {
	render "${secret[@]}" "${notification_secret[@]}" "$@" \
		--show-only templates/notification-service/deployment.yaml
}

# The value an environment variable gets in the notification service's Deployment.
notification_env_value() {
	local name=$1
	shift
	render_notification_deployment "$@" | grep -A1 "^ *- name: $name\$" | sed -n 's/^ *value: //p'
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
render "${public[@]}" --set ingress.tlsSecretName=bridge-tls "${own_secret[@]}" \
	"${notification_own_secret[@]}" "${notification_public[@]}" \
	--set notificationService.ingress.tlsSecretName=notifications-tls |
	kubeconform -strict -summary -kubernetes-version 1.31.0
# The notification service alone, as a sponsor without the bridge runs it.
helm lint "$chart" --set bridge.enabled=false "${notification_secret[@]}"
render --set bridge.enabled=false "${notification_own_secret[@]}" "${notification_public[@]}" |
	kubeconform -strict -summary -kubernetes-version 1.31.0

# A published chart runs the image of its own commit: CI sets its appVersion to the image's tag.
package=$(mktemp -d)
trap 'rm -rf "$package"' EXIT
helm package "$chart" --version 0.1.0-sha-0123456 --app-version sha-0123456 \
	--destination "$package" >/dev/null
expect 'published image' \
	"$(helm template bridge "$package"/*.tgz "${secret[@]}" | sed -n 's/^ *image: //p')" \
	'ghcr.io/linagora/twake-teams-connect:sha-0123456'
expect 'notification service published image' \
	"$(helm template bridge "$package"/*.tgz "${secret[@]}" "${notification_secret[@]}" \
		--show-only templates/notification-service/deployment.yaml | sed -n 's/^ *image: //p')" \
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
	MICROSOFT_CLIENT_CERTIFICATE MICROSOFT_CLIENT_PRIVATE_KEY TOKEN_ENCRYPTION_KEY SENTRY_DSN)
for name in "${secrets[@]}"; do
	expect "$name outside the environment" \
		"$(render --set "secretEnv.$name=x" | grep -c "^ *- name: $name\$" || true)" '0'
done
if render >/dev/null 2>&1; then
	echo 'chart check failed: the chart renders without its secret settings' >&2
	exit 1
fi

# The notification service runs only when its values turn it on, by its own command, as one process
# that an upgrade replaces without a pause, and as the bridge runs: as non-root, on a read-only root
# filesystem, without privileges, with the Graph adapter only, and its probes.
expect 'notification service off' \
	"$(render "${secret[@]}" | grep -c 'notification-service' || true)" '0'
expect 'notification service Deployment' \
	"$(render_notification_deployment | sed -n 's/^  name: //p')" 'bridge-notification-service'
expect 'notification service command' \
	"$(render_notification_deployment | sed -n 's/^ *command: //p')" \
	'[node, --import, ./dist/notification-service/instrument.js, dist/notification-service/main.js]'
expect 'notification service replicas' \
	"$(render_notification_deployment | sed -n 's/^ *replicas: //p')" '1'
expect 'notification service strategy' \
	"$(render_notification_deployment | grep -A1 '^  strategy:' | sed -n 's/^ *type: //p')" 'RollingUpdate'
expect 'notification service privileges' \
	"$(render_notification_deployment | sed -n 's/^ *allowPrivilegeEscalation: //p')" 'false'
expect 'notification service capabilities' \
	"$(render_notification_deployment | sed -n 's/^ *drop: //p')" '[ALL]'
expect 'notification service non-root' \
	"$(render_notification_deployment | sed -n 's/^ *runAsNonRoot: //p')" 'true'
expect 'notification service read-only root' \
	"$(render_notification_deployment | sed -n 's/^ *readOnlyRootFilesystem: //p')" 'true'
expect 'notification service probes' \
	"$(render_notification_deployment | sed -n 's/^ *path: //p' | tr '\n' ' ')" \
	'/health/live /health/live /health/ready '
expect 'notification service Teams adapter' "$(notification_env_value TEAMS_ADAPTER)" '"graph"'

# The homeserver reaches the push gateway through the notification service's own Service, which
# the pushers' URL names unless the values name another, and which selects none of the bridge's pods.
notification_service_manifest=$(render "${secret[@]}" "${notification_secret[@]}" \
	--show-only templates/notification-service/service.yaml)
expect 'notification service Service' \
	"$(sed -n 's/^  name: //p' <<<"$notification_service_manifest")" 'bridge-notification-service'
expect 'notification service Service ports' \
	"$(sed -n 's/^ *port: //p' <<<"$notification_service_manifest" | tr '\n' ' ')" '8080 9464 '
expect 'notification service Service selector' \
	"$(sed -n '/^  selector:/,/^  ports:/s/^ *app.kubernetes.io\/name: //p' <<<"$notification_service_manifest")" \
	'twake-teams-connect-notification-service'
expect 'push gateway URL' "$(notification_env_value PUSH_GATEWAY_URL)" \
	'"http://bridge-notification-service.chat.svc:8080/_matrix/push/v1/notify"'
expect 'push gateway URL set' \
	"$(notification_env_value PUSH_GATEWAY_URL \
		--set notificationService.config.pushGatewayUrl=http://push.example.org/_matrix/push/v1/notify)" \
	'"http://push.example.org/_matrix/push/v1/notify"'

# A setting the values leave empty takes the service's default; one they set reaches the service.
expect 'activity notification retention default' \
	"$(notification_env_value ACTIVITY_NOTIFICATION_RETENTION_SECONDS)" ''
expect 'activity notification retention set' \
	"$(notification_env_value ACTIVITY_NOTIFICATION_RETENTION_SECONDS \
		--set notificationService.config.activityNotificationRetentionSeconds=86400)" '"86400"'
expect 'activity notification max age default' \
	"$(notification_env_value ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS)" ''
expect 'activity notification max age set' \
	"$(notification_env_value ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS \
		--set notificationService.config.activityNotificationMaxAgeSeconds=300)" '"300"'

# The notification service's public address takes the tab's requests to pair and nothing else: the
# push gateway, the probes and the metrics stay inside the cluster.
expect 'notification service private' \
	"$(render "${secret[@]}" "${notification_secret[@]}" | grep -c '^kind: Ingress$' || true)" '0'
notification_ingress_manifest=$(render "${secret[@]}" "${notification_secret[@]}" "${notification_public[@]}" \
	--show-only templates/notification-service/ingress.yaml)
expect 'notification service public paths' \
	"$(sed -n 's/^ *- path: //p' <<<"$notification_ingress_manifest" | tr '\n' ' ')" '/pairings '
expect 'notification service public path type' \
	"$(sed -n 's/^ *pathType: //p' <<<"$notification_ingress_manifest")" 'Exact'
expect 'notification service public backend' \
	"$(grep -A1 'service:' <<<"$notification_ingress_manifest" | sed -n 's/^ *name: //p')" \
	'bridge-notification-service'

# The notification service's secret settings come from a Secret of its own, the platform's, which
# wins, or the chart's, and never from its Deployment's environment; it renders nothing without
# either.
expect 'notification service existing secret wins' \
	"$(render "${secret[@]}" "${notification_secret[@]}" --set notificationService.secretEnv.DATABASE_URL=postgres://x |
		grep -c '^kind: Secret$' || true)" '0'
expect 'notification service existing secret reference' \
	"$(render_notification_deployment | grep -A1 'secretRef:' | sed -n 's/^ *name: //p')" 'notification-secrets'
expect 'notification service own secret' \
	"$(render "${secret[@]}" "${notification_own_secret[@]}" | grep -A2 '^kind: Secret$' | sed -n 's/^  name: //p')" \
	'bridge-notification-service-env'
expect 'notification service own secret reference' \
	"$(render "${secret[@]}" "${notification_own_secret[@]}" \
		--show-only templates/notification-service/deployment.yaml |
		grep -A1 'secretRef:' | sed -n 's/^ *name: //p')" \
	'bridge-notification-service-env'
for name in DATABASE_URL MICROSOFT_CLIENT_SECRET SENTRY_DSN; do
	expect "notification service $name outside the environment" \
		"$(render "${secret[@]}" "${notification_own_secret[@]}" --set "notificationService.secretEnv.$name=x" |
			grep -c "^ *- name: $name\$" || true)" '0'
done
if render "${secret[@]}" --set notificationService.enabled=true >/dev/null 2>&1; then
	echo 'chart check failed: the notification service renders without its secret settings' >&2
	exit 1
fi

# A sponsor runs the notification service without the bridge: the release then renders nothing of
# the bridge's, whatever values it keeps for it, and needs no secret settings for it.
without_bridge_manifests=$(render --set bridge.enabled=false "${notification_secret[@]}" "${public[@]}" "${own_secret[@]}")
expect 'notification service alone' \
	"$(sed -n 's/^kind: //p' <<<"$without_bridge_manifests" | sort | tr '\n' ' ')" 'Deployment Service ServiceAccount '
expect 'notification service alone, names' \
	"$(sed -n 's/^  name: //p' <<<"$without_bridge_manifests" | sort | tr '\n' ' ')" \
	'bridge bridge-notification-service bridge-notification-service '
expect 'notification service alone, no bridge secret' \
	"$(render --set bridge.enabled=false "${notification_secret[@]}" | sed -n 's/^kind: //p' | sort | tr '\n' ' ')" \
	'Deployment Service ServiceAccount '

echo 'chart check passed'
