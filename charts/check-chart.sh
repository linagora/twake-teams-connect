#!/usr/bin/env bash
# Lints the chart, validates what it renders against the Kubernetes schemas, and checks what a
# deployment relies on. Needs helm, kubeconform and promtool, which comes with Prometheus; CI runs
# it, and so can a developer.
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
# It goes by its tenant registry, and serves homeservers outside the cluster.
notification_registry=(--set notificationService.config.microsoftAppTenantId=00000000-0000-4000-8000-000000000000)
notification_public_gateway=("${notification_public[@]}" --set notificationService.ingress.pushGateway=true)
# The platform turned on, alone, with the values it needs and its public address, and with the
# Secret its secret manager fills, or with its own.
platform=(--set bridge.enabled=false --set platform.enabled=true
	--set platform.config.controlPlaneUrl=https://control-plane.example.org/api/v1/deployments
	--set platform.config.controlPlaneActor=platform@example.org
	--set platform.config.bridgeMicrosoftClientId=00000000-0000-4000-8000-000000000000
	--set platform.ingress.enabled=true --set platform.ingress.host=platform.example.org)
platform_secret=(--set platform.existingSecret=platform-secrets)
platform_own_secret=(--set platform.secretEnv.DATABASE_URL=postgres://x)
# Its public address named without an Ingress.
platform_private=(--set platform.ingress.enabled=false
	--set platform.config.platformPublicUrl=https://teams.example.org)
# Prometheus' targets and alerts turned on, with the label its operator selects them by.
monitoring=(--set monitoring.targets=true --set monitoring.alerts=true
	--set monitoring.labels.release=obs-stack)
# The console turned on: Twake's SSO, and the platform admins.
platform_console=(--set platform.config.ssoIssuer=https://sso.example.org
	--set 'platform.config.platformAdmins={ada@example.org,bob@example.org}')

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

render() {
	helm template bridge "$chart" --namespace chat "$@"
}

# Validates the manifests it reads against the Kubernetes schemas. kubeconform downloads these, and a
# download fails now and then on a CI runner, at times for several seconds in a row: a call that
# lacks a schema is made again after a longer and longer wait, with the schemas it got, which the
# next calls find too.
schemas=$work/schemas
mkdir "$schemas"
# The Prometheus operator's kinds, which Kubernetes' own schemas do not hold.
operator_schemas='https://raw.githubusercontent.com/datreeio/CRDs-catalog/b2fda0af6c83ddb67f0f3190d0170c5daac622e6/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'
validate() {
	local manifests delay answer
	manifests=$(cat)
	for delay in 0 2 5 15 30 60; do
		sleep "$delay"
		if answer=$(kubeconform -strict -summary -kubernetes-version 1.31.0 -cache "$schemas" \
			-schema-location default -schema-location "$operator_schemas" \
			<<<"$manifests" 2>&1); then
			echo "$answer"
			return
		fi
		echo "$answer"
		grep -q 'failed downloading schema' <<<"$answer" || return 1
	done
	return 1
}

# The bridge's Deployment alone.
render_bridge_deployment() {
	render "${secret[@]}" "$@" --show-only templates/deployment.yaml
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

# The values a field takes in the notification service's Ingress, in their order, on one line.
notification_ingress_values() {
	local field=$1
	shift
	render "${secret[@]}" "${notification_secret[@]}" "$@" \
		--show-only templates/notification-service/ingress.yaml |
		sed -n "s/^ *\(- \)\{0,1\}$field: //p" | tr '\n' ' '
}

# The values a field takes in the rendered manifests, sorted, on one line.
field_values() {
	local field=$1
	shift
	render "$@" | sed -n "s/^ *$field: //p" | sort | tr '\n' ' '
}

# The platform's Deployment alone.
render_platform_deployment() {
	render "${platform[@]}" "${platform_secret[@]}" "$@" --show-only templates/platform/deployment.yaml
}

# The value an environment variable gets in the platform's Deployment.
platform_env_value() {
	local name=$1
	shift
	render_platform_deployment "$@" | grep -A1 "^ *- name: $name\$" | sed -n 's/^ *value: //p'
}

# Prometheus' targets and alerts alone, for the platform or the notification service.
render_monitoring() {
	render "$@" --show-only templates/monitoring/servicemonitors.yaml \
		--show-only templates/monitoring/alerts.yaml
}

# The alert rules as Prometheus' own file, the one its operator writes from them.
render_rules() {
	render "$@" --show-only templates/monitoring/alerts.yaml |
		sed -n '/^spec:/,$p' | sed '1d; s/^  //'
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

# The chart refuses to render with these values, and says why with this message.
expect_refusal() {
	local description=$1 message=$2 output
	shift 2
	if output=$(render "$@" 2>&1); then
		echo "chart check failed: $description: the chart rendered" >&2
		exit 1
	fi
	if ! grep -qF -- "$message" <<<"$output"; then
		echo "chart check failed: $description: expected [$message], got [$output]" >&2
		exit 1
	fi
}

helm lint "$chart" "${secret[@]}"
render "${public[@]}" --set ingress.tlsSecretName=bridge-tls "${own_secret[@]}" \
	"${notification_own_secret[@]}" "${notification_public[@]}" \
	--set notificationService.ingress.tlsSecretName=notifications-tls |
	validate
# The notification service alone, as a sponsor without the bridge runs it.
helm lint "$chart" --set bridge.enabled=false "${notification_secret[@]}"
render --set bridge.enabled=false "${notification_own_secret[@]}" "${notification_registry[@]}" \
	"${notification_public_gateway[@]}" |
	validate
# The platform alone, as LINAGORA runs it for the sponsors.
helm lint "$chart" "${platform[@]}" "${platform_secret[@]}"
render "${platform[@]}" "${platform_own_secret[@]}" --set platform.ingress.tlsSecretName=platform-tls |
	validate

# A published chart runs the image of its own commit: CI sets its appVersion to the image's tag.
package=$work/package
helm package "$chart" --version 0.1.0-sha-0123456 --app-version sha-0123456 \
	--destination "$package" >/dev/null
expect 'published image' \
	"$(helm template bridge "$package"/*.tgz "${secret[@]}" | sed -n 's/^ *image: //p')" \
	'ghcr.io/linagora/twake-teams-connect:sha-0123456'
expect 'notification service published image' \
	"$(helm template bridge "$package"/*.tgz "${secret[@]}" "${notification_secret[@]}" \
		--show-only templates/notification-service/deployment.yaml | sed -n 's/^ *image: //p')" \
	'ghcr.io/linagora/twake-teams-connect:sha-0123456'
expect 'platform published image' \
	"$(helm template bridge "$package"/*.tgz "${platform[@]}" "${platform_secret[@]}" \
		--show-only templates/platform/deployment.yaml | sed -n 's/^ *image: //p')" \
	'ghcr.io/linagora/twake-teams-connect:sha-0123456'

# With a digest, each service runs the image that was checked, whatever its tag names since.
digest=sha256:$(printf '0123456789abcdef%.0s' 1 2 3 4)
by_digest=(--set image.tag=sha-0123456 --set "image.digest=$digest")
for rendered in render_bridge_deployment render_notification_deployment render_platform_deployment; do
	expect "image by its digest, $rendered" \
		"$("$rendered" "${by_digest[@]}" | sed -n 's/^ *image: //p')" \
		"ghcr.io/linagora/twake-teams-connect:sha-0123456@$digest"
done
expect 'version beside a digest' \
	"$(render_bridge_deployment "${by_digest[@]}" | sed -n 's/^ *app.kubernetes.io\/version: //p' | sort -u)" \
	'"sha-0123456"'
for wrong in sha-0123456 "${digest%?}" "$digest@"; do
	expect_refusal "digest $wrong" 'image.digest is sha256: and 64 hexadecimal digits' \
		"${secret[@]}" --set "image.digest=$wrong"
done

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
expect 'unset bridge language' "$(env_value BRIDGE_LANGUAGE)" ''
expect 'bridge language' "$(env_value BRIDGE_LANGUAGE --set config.bridgeLanguage=de)" '"de"'
expect 'unset people languages' "$(env_value PERSON_LANGUAGES_FROM_TWAKE_CHAT)" ''
expect 'people languages' "$(env_value PERSON_LANGUAGES_FROM_TWAKE_CHAT --set config.personLanguagesFromTwakeChat=true)" '"true"'
expect 'unset people language pause' "$(env_value PERSON_LANGUAGE_PAUSE_SECONDS)" ''
expect 'people language pause' "$(env_value PERSON_LANGUAGE_PAUSE_SECONDS --set config.personLanguagePauseSeconds=60)" '"60"'
expect 'unset photo reread' "$(env_value PHOTO_REREAD_SECONDS)" ''
expect 'photo reread' "$(env_value PHOTO_REREAD_SECONDS --set config.photoRereadSeconds=3600)" '"3600"'
expect 'unset Matrix account lookup' "$(env_value MATRIX_ACCOUNT_LOOKUP_SECONDS)" ''
expect 'Matrix account lookup' "$(env_value MATRIX_ACCOUNT_LOOKUP_SECONDS --set config.matrixAccountLookupSeconds=1800)" '"1800"'
expect 'unset reaction listing' "$(env_value REACTION_LISTING_SECONDS)" ''
expect 'reaction listing' "$(env_value REACTION_LISTING_SECONDS --set config.reactionListingSeconds=60)" '"60"'
expect 'unset outbox retry' "$(env_value HOMESERVER_OUTBOX_RETRY_SECONDS)" ''
expect 'outbox retry' "$(env_value HOMESERVER_OUTBOX_RETRY_SECONDS --set config.homeserverOutboxRetrySeconds=172800)" '"172800"'
expect 'unset message id retention' "$(env_value MESSAGE_ID_RETENTION_SECONDS)" ''
expect 'message id retention' "$(env_value MESSAGE_ID_RETENTION_SECONDS --set config.messageIdRetentionSeconds=15768000)" '"15768000"'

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
expect 'end of its client secret by default' \
	"$(notification_env_value MICROSOFT_CLIENT_SECRET_ENDS_ON)" ''
expect 'end of its client secret' \
	"$(notification_env_value MICROSOFT_CLIENT_SECRET_ENDS_ON \
		--set-string notificationService.config.microsoftClientSecretEndsOn=2027-11-29)" '"2027-11-29"'

# It serves the home tenant that the values name with its homeserver, or those of its tenant registry:
# the chart refuses a mix of the two.
expect 'tenant registry off' "$(notification_env_value MICROSOFT_APP_TENANT_ID)" ''
expect 'tenant registry' \
	"$(notification_env_value MICROSOFT_APP_TENANT_ID "${notification_registry[@]}")" \
	'"00000000-0000-4000-8000-000000000000"'
for value in homeTenantId homeserverUrl homeserverName; do
	expect_refusal "tenant registry beside $value" \
		'leave homeTenantId, homeserverUrl and homeserverName empty' \
		"${secret[@]}" "${notification_secret[@]}" "${notification_registry[@]}" \
		--set "notificationService.config.$value=x"
done

# The homeserver reaches the push gateway through the notification service's own Service, which
# the pushers' URL names unless the values name another or make the push gateway public, and which
# selects none of the bridge's pods.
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
expect 'push gateway URL beside the public routes' \
	"$(notification_env_value PUSH_GATEWAY_URL "${notification_public[@]}")" \
	'"http://bridge-notification-service.chat.svc:8080/_matrix/push/v1/notify"'
expect 'public push gateway URL' \
	"$(notification_env_value PUSH_GATEWAY_URL "${notification_public_gateway[@]}")" \
	'"https://notifications.example.org/_matrix/push/v1/notify"'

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
expect 'pairing max idle default' "$(notification_env_value PAIRING_MAX_IDLE_SECONDS)" ''
expect 'pairing max idle set' \
	"$(notification_env_value PAIRING_MAX_IDLE_SECONDS \
		--set notificationService.config.pairingMaxIdleSeconds=86400)" '"86400"'

# The notification service's public address takes the tab's requests: to pair or to end a pairing, and,
# with a tenant registry, to learn its homeserver. It takes the homeservers' pushes only where the
# values ask for it, and the probes and the metrics always stay inside the cluster. Each path is an
# exact one, which leaves the others to the Twake Chat web client on the same host.
expect 'notification service private' \
	"$(render "${secret[@]}" "${notification_secret[@]}" | grep -c '^kind: Ingress$' || true)" '0'
expect 'notification service public paths' \
	"$(notification_ingress_values path "${notification_public[@]}")" '/pairings '
expect 'notification service public paths with a tenant registry' \
	"$(notification_ingress_values path "${notification_public[@]}" "${notification_registry[@]}")" \
	'/pairings /homeserver '
expect 'notification service public push gateway' \
	"$(notification_ingress_values path "${notification_public_gateway[@]}")" \
	'/pairings /_matrix/push/v1/notify '
notification_every_route=("${notification_public_gateway[@]}" "${notification_registry[@]}")
expect 'notification service every public path' \
	"$(notification_ingress_values path "${notification_every_route[@]}")" \
	'/pairings /homeserver /_matrix/push/v1/notify '
expect 'notification service public path types' \
	"$(notification_ingress_values pathType "${notification_every_route[@]}")" 'Exact Exact Exact '
expect 'notification service public backends' \
	"$(render "${secret[@]}" "${notification_secret[@]}" "${notification_every_route[@]}" \
		--show-only templates/notification-service/ingress.yaml |
		grep -A1 'service:' | sed -n 's/^ *name: //p' | sort -u)" \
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

# The platform runs only when its values turn it on, and then alone: it runs the bridges itself, and
# its values must turn the bridge and the notification service off, so that no release keeps theirs
# by mistake. It renders only with its secret settings and the values it cannot start, or start a
# bridge, without.
expect 'platform off' "$(render "${secret[@]}" | grep -c 'twake-teams-connect-platform' || true)" '0'
beside='set bridge.enabled and notificationService.enabled to false'
expect_refusal 'platform beside the bridge' "$beside" \
	"${platform[@]}" "${platform_secret[@]}" --set bridge.enabled=true
expect_refusal 'platform beside the notification service' "$beside" \
	"${platform[@]}" "${platform_secret[@]}" "${notification_secret[@]}"
expect_refusal 'platform without its secret settings' 'platform.existingSecret or platform.secretEnv' \
	"${platform[@]}"
for value in controlPlaneUrl controlPlaneActor bridgeMicrosoftClientId shutdownDeadlineMs; do
	expect_refusal "platform without $value" "platform.config.$value" \
		"${platform[@]}" "${platform_secret[@]}" --set "platform.config.$value="
done
expect_refusal 'platform without its public address' \
	'platform.config.platformPublicUrl or platform.ingress.host' \
	"${platform[@]}" "${platform_secret[@]}" --set platform.ingress.enabled=false
expect 'platform alone' \
	"$(render "${platform[@]}" "${platform_secret[@]}" | sed -n 's/^kind: //p' | sort | tr '\n' ' ')" \
	'Deployment Ingress Service ServiceAccount '

# One platform at a time, replaced rather than doubled at an upgrade, by its own command, which
# runs as the bridge does: as non-root, on a read-only root filesystem, without privileges, with
# its probes on its internal listener. It has no token for Kubernetes' API, and stops its bridges
# within its pod's grace period.
expect 'platform Deployment' "$(render_platform_deployment | sed -n 's/^  name: //p')" 'bridge-platform'
expect 'platform command' "$(render_platform_deployment | sed -n 's/^ *command: //p')" \
	'[node, --import, ./dist/platform/instrument.js, dist/platform/main.js]'
expect 'platform replicas' "$(render_platform_deployment | sed -n 's/^ *replicas: //p')" '1'
expect 'platform strategy' \
	"$(render_platform_deployment | grep -A1 '^  strategy:' | sed -n 's/^ *type: //p')" 'Recreate'
expect 'platform privileges' \
	"$(render_platform_deployment | sed -n 's/^ *allowPrivilegeEscalation: //p')" 'false'
expect 'platform capabilities' "$(render_platform_deployment | sed -n 's/^ *drop: //p')" '[ALL]'
expect 'platform non-root' "$(render_platform_deployment | sed -n 's/^ *runAsNonRoot: //p')" 'true'
expect 'platform read-only root' \
	"$(render_platform_deployment | sed -n 's/^ *readOnlyRootFilesystem: //p')" 'true'
expect 'platform probes' "$(render_platform_deployment | sed -n 's/^ *path: //p' | tr '\n' ' ')" \
	'/health/live /health/live /health/ready '
expect 'platform probes port' \
	"$(render_platform_deployment | sed -n 's/^ *port: //p' | sort -u | tr '\n' ' ')" 'internal '
expect 'platform ServiceAccount token' \
	"$(render_platform_deployment | sed -n 's/^ *automountServiceAccountToken: //p')" 'false'
expect 'platform grace period' \
	"$(render_platform_deployment | sed -n 's/^ *terminationGracePeriodSeconds: //p')" '40'
expect 'platform grace period after its deadline' \
	"$(render_platform_deployment --set platform.config.shutdownDeadlineMs=60000 |
		sed -n 's/^ *terminationGracePeriodSeconds: //p')" '70'

# Asked for, a NetworkPolicy leaves the public listener to anyone and the internal one to the peers
# that the values list. Without any, it would leave it to anyone too: the chart refuses.
platform_peers=(--set platform.networkPolicy.enabled=true --set-json
	'platform.networkPolicy.internalFrom=[{"namespaceSelector":{"matchLabels":{"team":"chat"}}},{"podSelector":{"matchLabels":{"app":"prometheus"}}}]')
render_network_policy() {
	render "${platform[@]}" "${platform_secret[@]}" "$@" --show-only templates/platform/networkpolicy.yaml
}
expect 'no network policy by default' \
	"$(render "${platform[@]}" "${platform_secret[@]}" | grep -c '^kind: NetworkPolicy$' || true)" '0'
expect_refusal 'network policy without peers' 'platform.networkPolicy.internalFrom' \
	"${platform[@]}" "${platform_secret[@]}" --set platform.networkPolicy.enabled=true
render_network_policy "${platform_peers[@]}" | validate
expect 'network policy ports and peers' \
	"$(render_network_policy "${platform_peers[@]}" |
		sed -n '/^  ingress:/,$p' | sed -n 's/^ *- port: //p; s/^ *from:$/from/p; s/^ *team: //p; s/^ *app: //p' | tr '\n' ' ')" \
	'public internal from chat prometheus '
expect 'network policy pods' \
	"$(render_network_policy "${platform_peers[@]}" |
		sed -n '/^  podSelector:/,/^  policyTypes:/s/^ *app.kubernetes.io\/name: //p')" \
	'twake-teams-connect-platform'

# The organizations' homeservers reach the internal listener through the platform's Service, and
# browsers and Graph the public one, under the Ingress's host unless the values name another.
expect 'platform internal URL' "$(platform_env_value PLATFORM_INTERNAL_URL)" \
	'"http://bridge-platform.chat.svc:8081"'
expect 'platform public URL' "$(platform_env_value PLATFORM_PUBLIC_URL)" '"https://platform.example.org"'
expect 'platform public URL set' \
	"$(platform_env_value PLATFORM_PUBLIC_URL "${platform_private[@]}")" '"https://teams.example.org"'
expect 'platform unset ready timeout' "$(platform_env_value PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS)" ''
expect 'platform ready timeout' \
	"$(platform_env_value PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS \
		--set platform.config.platformBridgeReadyTimeoutSeconds=300)" '"300"'
expect 'platform unset copy interval' "$(platform_env_value PLATFORM_LINK_PERIODS_COPY_SECONDS)" ''
expect 'platform copy interval' \
	"$(platform_env_value PLATFORM_LINK_PERIODS_COPY_SECONDS \
		--set platform.config.platformLinkPeriodsCopySeconds=1800)" '"1800"'
expect 'platform unset bridge ports' "$(platform_env_value PLATFORM_BRIDGE_PORTS_FROM)" ''
expect 'platform bridge ports' \
	"$(platform_env_value PLATFORM_BRIDGE_PORTS_TO \
		--set platform.config.platformBridgePortsTo=31999)" '"31999"'
expect 'platform unset update timeout' \
	"$(platform_env_value PLATFORM_CONTROL_PLANE_UPDATE_TIMEOUT_SECONDS)" ''
expect 'platform update timeout' \
	"$(platform_env_value PLATFORM_CONTROL_PLANE_UPDATE_TIMEOUT_SECONDS \
		--set platform.config.platformControlPlaneUpdateTimeoutSeconds=1800)" '"1800"'
expect 'platform unset connection URL lifetime' \
	"$(platform_env_value PLATFORM_CONNECTION_URL_LIFETIME_SECONDS)" ''
expect 'platform connection URL lifetime' \
	"$(platform_env_value PLATFORM_CONNECTION_URL_LIFETIME_SECONDS \
		--set platform.config.platformConnectionUrlLifetimeSeconds=86400)" '"86400"'
platform_service_manifest=$(render "${platform[@]}" "${platform_secret[@]}" \
	--show-only templates/platform/service.yaml)
expect 'platform Service ports' \
	"$(sed -n 's/^ *port: //p' <<<"$platform_service_manifest" | tr '\n' ' ')" '8080 8081 '
expect 'platform Service selector' \
	"$(sed -n '/^  selector:/,/^  ports:/s/^ *app.kubernetes.io\/name: //p' <<<"$platform_service_manifest")" \
	'twake-teams-connect-platform'

# Every bridge of the platform plays Teams with Graph, as the platform's app registration, and
# reports to Sentry under the platform's release.
expect 'platform bridges Teams adapter' "$(platform_env_value BRIDGE_TEAMS_ADAPTER)" '"graph"'
expect 'platform bridges client id' "$(platform_env_value BRIDGE_MICROSOFT_CLIENT_ID)" \
	'"00000000-0000-4000-8000-000000000000"'
expect 'platform bridges unset message id retention' \
	"$(platform_env_value BRIDGE_MESSAGE_ID_RETENTION_SECONDS)" ''
expect 'platform bridges message id retention' \
	"$(platform_env_value BRIDGE_MESSAGE_ID_RETENTION_SECONDS \
		--set platform.config.bridgeMessageIdRetentionSeconds=15768000)" '"15768000"'
expect 'platform bridges release' "$(platform_env_value BRIDGE_SENTRY_RELEASE)" '"0.1.0"'

# The public address takes browsers and Graph to the bridges' public paths, which the public
# listener sorts out of the rest of /bridges, to the pages of a tenant's connection, and to the one
# sign-in callback, and nothing else.
expect 'platform private' \
	"$(render "${platform[@]}" "${platform_secret[@]}" "${platform_private[@]}" | grep -c '^kind: Ingress$' || true)" '0'
platform_ingress_manifest=$(render "${platform[@]}" "${platform_secret[@]}" \
	--show-only templates/platform/ingress.yaml)
expect 'platform public paths' \
	"$(sed -n 's/^ *- path: //p' <<<"$platform_ingress_manifest" | tr '\n' ' ')" \
	'/bridges /connect /signin/callback '
expect 'platform public path types' \
	"$(sed -n 's/^ *pathType: //p' <<<"$platform_ingress_manifest" | tr '\n' ' ')" 'Prefix Prefix Exact '
expect 'platform public backend' \
	"$(grep -A3 'service:' <<<"$platform_ingress_manifest" | sed -n 's/^ *name: //p' | sort -u | tr '\n' ' ')" \
	'bridge-platform public '

# The console, once its SSO is set, has its own path on the same public listener, and the settings
# it needs reach the platform: the SSO's issuer, the two clients' ids when the values name them, and
# the platform admins as a list of addresses. Left empty, each is not set, so that the platform's
# defaults apply, and the console stays off.
platform_console_ingress_manifest=$(render "${platform[@]}" "${platform_secret[@]}" "${platform_console[@]}" \
	--show-only templates/platform/ingress.yaml)
expect 'platform public paths with the console' \
	"$(sed -n 's/^ *- path: //p' <<<"$platform_console_ingress_manifest" | tr '\n' ' ')" \
	'/bridges /connect /console /signin/callback '
expect 'platform public path types with the console' \
	"$(sed -n 's/^ *pathType: //p' <<<"$platform_console_ingress_manifest" | tr '\n' ' ')" \
	'Prefix Prefix Prefix Exact '
expect 'platform unset SSO issuer' "$(platform_env_value SSO_ISSUER)" ''
expect 'platform SSO issuer' "$(platform_env_value SSO_ISSUER "${platform_console[@]}")" '"https://sso.example.org"'
expect 'platform unset console clients' \
	"$(platform_env_value SSO_CONSOLE_CLIENT_ID "${platform_console[@]}")$(platform_env_value SSO_PLATFORM_CLIENT_ID "${platform_console[@]}")" ''
expect 'platform console client' \
	"$(platform_env_value SSO_CONSOLE_CLIENT_ID "${platform_console[@]}" --set platform.config.ssoConsoleClientId=console-x)" '"console-x"'
expect 'platform confidential client' \
	"$(platform_env_value SSO_PLATFORM_CLIENT_ID "${platform_console[@]}" --set platform.config.ssoPlatformClientId=platform-x)" '"platform-x"'
expect 'platform unset admins' "$(platform_env_value PLATFORM_ADMINS)" ''
expect 'platform admins' "$(platform_env_value PLATFORM_ADMINS "${platform_console[@]}")" '"ada@example.org,bob@example.org"'

# The console proposes an organization's homeserver and Twake Chat addresses from patterns that name
# the organization and its domain, as each environment does: left empty, none is set, and it
# proposes nothing for it.
expect 'platform unset organization patterns' \
	"$(platform_env_value ORGANIZATIONS_HOMESERVER_URL_PATTERN)$(platform_env_value ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN)" ''
expect 'platform homeserver pattern' \
	"$(platform_env_value ORGANIZATIONS_HOMESERVER_URL_PATTERN \
		--set-string 'platform.config.organizationsHomeserverUrlPattern=http://chat-org-{organization}-twake-synapse.saas-a.svc:8008')" \
	'"http://chat-org-{organization}-twake-synapse.saas-a.svc:8008"'
expect 'platform Twake Chat pattern' \
	"$(platform_env_value ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN \
		--set-string 'platform.config.organizationsTwakeChatUrlPattern=https://chat-{organization}.example.org')" \
	'"https://chat-{organization}.example.org"'
# The directory that tells the console who administers an organization: ldap-rest's address, the
# platform's id on it and how long the platform keeps what it says reach the platform when the
# values name them, and are not set otherwise, so that the platform's defaults apply. The HMAC
# secret is a secret setting, below.
expect 'platform unset directory' \
	"$(platform_env_value LDAP_REST_URL)$(platform_env_value LDAP_REST_SERVICE_ID)$(platform_env_value LDAP_REST_CACHE_SECONDS)" ''
expect 'platform directory address' \
	"$(platform_env_value LDAP_REST_URL "${platform_console[@]}" --set platform.config.ldapRestUrl=http://ldap-rest.chat.svc:8081)" \
	'"http://ldap-rest.chat.svc:8081"'
expect 'platform directory service id' \
	"$(platform_env_value LDAP_REST_SERVICE_ID "${platform_console[@]}" --set platform.config.ldapRestServiceId=service-x)" '"service-x"'
expect 'platform directory cache' \
	"$(platform_env_value LDAP_REST_CACHE_SECONDS "${platform_console[@]}" --set platform.config.ldapRestCacheSeconds=120)" '"120"'

# The platform's secret settings come from the Secret its secret manager fills, which wins, or from
# the chart's, and never from its Deployment's environment.
expect 'platform existing secret wins' \
	"$(render "${platform[@]}" "${platform_secret[@]}" "${platform_own_secret[@]}" | grep -c '^kind: Secret$' || true)" '0'
expect 'platform existing secret reference' \
	"$(render_platform_deployment | grep -A1 'secretRef:' | sed -n 's/^ *name: //p')" 'platform-secrets'
expect 'platform own secret' \
	"$(render "${platform[@]}" "${platform_own_secret[@]}" | grep -A2 '^kind: Secret$' | sed -n 's/^  name: //p')" \
	'bridge-platform-env'
expect 'platform own secret reference' \
	"$(render "${platform[@]}" "${platform_own_secret[@]}" --show-only templates/platform/deployment.yaml |
		grep -A1 'secretRef:' | sed -n 's/^ *name: //p')" 'bridge-platform-env'
platform_secrets=(DATABASE_URL PLATFORM_ADMIN_TOKEN PLATFORM_DASHBOARD_TOKEN PLATFORM_TWAKE_PRO_TOKEN
	PLATFORM_SECRET_KEY PLATFORM_DATABASE_ADMIN_URL CONTROL_PLANE_TOKEN
	BRIDGE_MICROSOFT_CLIENT_CERTIFICATE BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY
	BRIDGE_MICROSOFT_CLIENT_SECRET SSO_PLATFORM_CLIENT_SECRET LDAP_REST_HMAC_SECRET SENTRY_DSN
	BRIDGE_SENTRY_DSN)
for name in "${platform_secrets[@]}"; do
	expect "platform $name outside the environment" \
		"$(render "${platform[@]}" --set "platform.secretEnv.$name=x" | grep -c "^ *- name: $name\$" || true)" '0'
done

# A Postgres with an authority of its own, as a managed one has, is trusted where the values name
# the Secret or the ConfigMap that holds its certificate: each Deployment mounts the file and sets
# the variable that has Node trust it, so that a DATABASE_URL that ends with ?sslmode=verify-full
# connects. The platform runs each bridge with an environment of its own, to which the variables
# that start with BRIDGE_ go, so that it sets the variable there too. Without a name, none of it
# renders.
postgres_ca=(--set postgresCa.secretName=database-ca)
postgres_ca_file='"/etc/postgres-ca/ca.crt"'
for deployment in bridge notification platform; do
	renderer="render_${deployment}_deployment"
	expect "$deployment without an authority for Postgres" \
		"$("$renderer" | grep -c 'postgres-ca\|NODE_EXTRA_CA_CERTS' || true)" '0'
	expect "$deployment authority for Postgres from a Secret" \
		"$("$renderer" "${postgres_ca[@]}" |
			sed -n 's/^ *mountPath: //p; s/^ *readOnly: //p; s/^ *secretName: //p; s/^ *- key: //p; s/^ *path: ca.crt$/ca.crt/p' |
			tr -d '"' | tr '\n' ' ')" \
		'/etc/postgres-ca true database-ca ca.crt ca.crt '
	expect "$deployment authority for Postgres from a ConfigMap" \
		"$("$renderer" --set postgresCa.configMapName=database-ca --set postgresCa.key=root.pem |
			sed -n 's/^ *secretName: /Secret /p; s/^ *- key: //p; s/^ *path: ca.crt$/ca.crt/p; /^ *configMap:$/{n;s/^ *name: /ConfigMap /p;}' |
			tr -d '"' | tr '\n' ' ')" \
		'ConfigMap database-ca root.pem ca.crt '
	"$renderer" "${postgres_ca[@]}" | validate
done
expect 'bridge authority for Postgres trusted by Node' \
	"$(env_value NODE_EXTRA_CA_CERTS "${postgres_ca[@]}")" "$postgres_ca_file"
expect 'notification service authority for Postgres trusted by Node' \
	"$(notification_env_value NODE_EXTRA_CA_CERTS "${postgres_ca[@]}")" "$postgres_ca_file"
expect 'platform authority for Postgres trusted by Node' \
	"$(platform_env_value NODE_EXTRA_CA_CERTS "${postgres_ca[@]}")" "$postgres_ca_file"
expect 'platform bridges authority for Postgres trusted by Node' \
	"$(platform_env_value BRIDGE_NODE_EXTRA_CA_CERTS "${postgres_ca[@]}")" "$postgres_ca_file"
expect_refusal 'authority for Postgres from a Secret and a ConfigMap' \
	'postgresCa.secretName or postgresCa.configMapName' \
	"${secret[@]}" "${postgres_ca[@]}" --set postgresCa.configMapName=database-ca
expect_refusal 'authority for Postgres without a key' 'postgresCa.key names the key' \
	"${secret[@]}" "${postgres_ca[@]}" --set postgresCa.key=

# Prometheus gets no target and no alert unless the values ask for them, since a cluster without its
# operator refuses these kinds. Asked for, each carries the label its operator selects by, and the
# platform's target is the one address that gives every bridge's metrics.
monitoring_kinds='^kind: \(ServiceMonitor\|PrometheusRule\)$'
expect 'no monitoring by default' \
	"$(render "${platform[@]}" "${platform_secret[@]}" | grep -c "$monitoring_kinds" || true)" '0'
expect 'platform alerts alone' \
	"$(render "${platform[@]}" "${platform_secret[@]}" --set monitoring.alerts=true |
		grep "$monitoring_kinds" | tr '\n' ' ')" 'kind: PrometheusRule '
render_monitoring "${platform[@]}" "${platform_secret[@]}" "${monitoring[@]}" | validate
render_monitoring "${secret[@]}" "${notification_secret[@]}" "${monitoring[@]}" | validate
platform_monitoring=$(render_monitoring "${platform[@]}" "${platform_secret[@]}" "${monitoring[@]}")
expect 'platform target' \
	"$(sed -n 's/^ *- port: //p; s/^ *path: //p' <<<"$platform_monitoring" | tr '\n' ' ')" \
	'internal /metrics '
expect 'monitoring labels' "$(grep -c '^    release: obs-stack$' <<<"$platform_monitoring")" '2'
expect 'notification service target' \
	"$(render_monitoring "${secret[@]}" "${notification_secret[@]}" "${monitoring[@]}" |
		sed -n 's/^ *- port: //p; s/^ *path: //p' | tr '\n' ' ')" 'metrics /metrics '
render_rules "${platform[@]}" "${platform_secret[@]}" "${monitoring[@]}" >"$work/platform-rules.yaml"
render_rules "${secret[@]}" "${notification_secret[@]}" "${monitoring[@]}" \
	>"$work/notification-rules.yaml"
cp "$(dirname "$0")/alerts.test.yaml" "$work"
promtool check rules "$work/platform-rules.yaml" "$work/notification-rules.yaml"
promtool test rules "$work/alerts.test.yaml"

echo 'chart check passed'
