{{- /* The image's tag, the chart's appVersion unless the values name another */}}
{{- define "twake-teams-connect.imageTag" -}}
{{ .Values.image.tag | default .Chart.AppVersion }}
{{- end }}

{{- define "twake-teams-connect.labels" -}}
app.kubernetes.io/name: twake-teams-connect
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ include "twake-teams-connect.imageTag" . | quote }}
{{- end }}

{{- define "twake-teams-connect.selectorLabels" -}}
app.kubernetes.io/name: twake-teams-connect
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- /* Its digest follows its tag once the values name it: Kubernetes then pulls by the digest alone */}}
{{- define "twake-teams-connect.image" -}}
{{- $digest := .Values.image.digest -}}
{{- if and $digest (not (regexMatch "^sha256:[0-9a-f]{64}$" $digest)) -}}
{{- fail "image.digest is sha256: and 64 hexadecimal digits" -}}
{{- end -}}
{{ .Values.image.repository }}:{{ include "twake-teams-connect.imageTag" . }}{{ with $digest }}@{{ . }}{{ end }}
{{- end }}

{{- /* One hardening for every Deployment of the chart, so that no service drifts from it */}}
{{- define "twake-teams-connect.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 10000
runAsGroup: 10000
seccompProfile:
  type: RuntimeDefault
{{- end }}

{{- define "twake-teams-connect.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: [ALL]
{{- end }}

{{- define "twake-teams-connect.secretName" -}}
{{ .Values.existingSecret | default (printf "%s-env" .Release.Name) }}
{{- end }}

{{- /* Where each Deployment mounts the authority of a Postgres that has one of its own, which the
values name by a Secret or by a ConfigMap */}}
{{- define "twake-teams-connect.postgresCa.directory" -}}
/etc/postgres-ca
{{- end }}

{{- /* The authority's file, which Node is told to trust: empty while the values name no authority */}}
{{- define "twake-teams-connect.postgresCa.file" -}}
{{- $ca := .Values.postgresCa -}}
{{- if and $ca.secretName $ca.configMapName -}}
{{- fail "postgresCa.secretName or postgresCa.configMapName names the authority's certificate, not both" -}}
{{- end -}}
{{- if or $ca.secretName $ca.configMapName -}}
{{ include "twake-teams-connect.postgresCa.directory" . }}/ca.crt
{{- end -}}
{{- end }}

{{- define "twake-teams-connect.postgresCa.volumeMounts" -}}
- name: postgres-ca
  mountPath: {{ include "twake-teams-connect.postgresCa.directory" . }}
  readOnly: true
{{- end }}

{{- /* The file is always ca.crt in the pod, whatever key holds it in the Secret or the ConfigMap */}}
{{- define "twake-teams-connect.postgresCa.volumes" -}}
{{- $ca := .Values.postgresCa -}}
{{- $key := required "postgresCa.key names the key that holds the authority's certificate" $ca.key -}}
- name: postgres-ca
  {{- if $ca.secretName }}
  secret:
    secretName: {{ $ca.secretName | quote }}
    items:
      - key: {{ $key | quote }}
        path: ca.crt
  {{- else }}
  configMap:
    name: {{ $ca.configMapName | quote }}
    items:
      - key: {{ $key | quote }}
        path: ca.crt
  {{- end }}
{{- end }}

{{- /* The bridge's settings that are not secret, by variable name; an empty one is left out, but
for the allowlist, which may be empty, while the tenants need a home tenant. The adapter is always
Graph: the simulator's control surface, which hands out tokens, would answer any pod of the cluster */}}
{{- define "twake-teams-connect.env" -}}
{{- $config := .Values.config -}}
{{- $appserviceUrl := printf "http://%s.%s.svc:%v" .Release.Name .Release.Namespace .Values.service.port -}}
{{- $publicUrl := "" -}}
{{- if .Values.ingress.enabled }}{{ $publicUrl = printf "https://%s" .Values.ingress.host }}{{ end -}}
{{- $settings := dict
  "HOMESERVER_URL" $config.homeserverUrl
  "HOMESERVER_NAME" $config.homeserverName
  "APPSERVICE_ID" $config.appserviceId
  "APPSERVICE_URL" ($config.appserviceUrl | default $appserviceUrl)
  "BOT_LOCALPART" $config.botLocalpart
  "GHOST_LOCALPART_PREFIX" $config.ghostLocalpartPrefix
  "PUBLIC_URL" ($config.publicUrl | default $publicUrl)
  "TWAKE_CHAT_URL" $config.twakeChatUrl
  "TEAMS_ADAPTER" "graph"
  "MICROSOFT_CLIENT_ID" $config.microsoftClientId
  "TENANTS" (ternary (toJson $config.tenants) "" (not (empty $config.tenants)))
  "ALLOWLIST" (toJson $config.allowlist)
  "LOG_LEVEL" $config.logLevel
  "SIGN_IN_TIMEOUT_SECONDS" $config.signInTimeoutSeconds
  "FILE_URL_LIFETIME_SECONDS" $config.fileUrlLifetimeSeconds
  "FILE_URLS_ENABLED" $config.fileUrlsEnabled
  "BRIDGE_LANGUAGE" $config.bridgeLanguage
  "PERSON_LANGUAGES_FROM_TWAKE_CHAT" $config.personLanguagesFromTwakeChat
  "PERSON_LANGUAGE_PAUSE_SECONDS" $config.personLanguagePauseSeconds
  "SUBSCRIPTION_LIFETIME_SECONDS" $config.subscriptionLifetimeSeconds
  "SUBSCRIPTION_RENEWAL_SECONDS" $config.subscriptionRenewalSeconds
  "RECONCILIATION_SECONDS" $config.reconciliationSeconds
  "PHOTO_REREAD_SECONDS" $config.photoRereadSeconds
  "MATRIX_ACCOUNT_LOOKUP_SECONDS" $config.matrixAccountLookupSeconds
  "WORKER_STUCK_SECONDS" $config.workerStuckSeconds
  "TEAMS_RETRY_ATTEMPTS" $config.teamsRetryAttempts
  "TEAMS_RETRY_SECONDS" $config.teamsRetrySeconds
  "REACTION_LISTING_SECONDS" $config.reactionListingSeconds
  "HOMESERVER_OUTBOX_RETRY_SECONDS" $config.homeserverOutboxRetrySeconds
  "MESSAGE_ID_RETENTION_SECONDS" $config.messageIdRetentionSeconds
  "SHUTDOWN_DEADLINE_MS" $config.shutdownDeadlineMs
  "NODE_EXTRA_CA_CERTS" (include "twake-teams-connect.postgresCa.file" .)
  "SENTRY_ENVIRONMENT" $config.sentryEnvironment
  "SENTRY_RELEASE" (include "twake-teams-connect.imageTag" .)
-}}
{{- include "twake-teams-connect.envList" $settings }}
{{- end }}

{{- /* Settings by variable name as a container's environment; an empty one is left out */}}
{{- define "twake-teams-connect.envList" -}}
{{- range $name, $value := . }}
{{- if ne (toString $value) "" }}
- name: {{ $name }}
  value: {{ toString $value | quote }}
{{- end }}
{{- end }}
{{- end }}

{{- define "twake-teams-connect.notificationService.name" -}}
{{ .Release.Name }}-notification-service
{{- end }}

{{- /* A name of its own, so that neither the bridge's Deployment nor its Service selects the
notification service's pods: a Deployment's selector cannot change once it is installed */}}
{{- define "twake-teams-connect.notificationService.selectorLabels" -}}
app.kubernetes.io/name: twake-teams-connect-notification-service
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "twake-teams-connect.notificationService.labels" -}}
{{ include "twake-teams-connect.notificationService.selectorLabels" . }}
app.kubernetes.io/version: {{ include "twake-teams-connect.imageTag" . | quote }}
{{- end }}

{{- define "twake-teams-connect.notificationService.secretName" -}}
{{ .Values.notificationService.existingSecret | default (printf "%s-env" (include "twake-teams-connect.notificationService.name" .)) }}
{{- end }}

{{- define "twake-teams-connect.platform.name" -}}
{{ .Release.Name }}-platform
{{- end }}

{{- /* A name of its own, as the notification service's, so that no other Deployment or Service of
the chart selects the platform's pod */}}
{{- define "twake-teams-connect.platform.selectorLabels" -}}
app.kubernetes.io/name: twake-teams-connect-platform
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "twake-teams-connect.platform.labels" -}}
{{ include "twake-teams-connect.platform.selectorLabels" . }}
app.kubernetes.io/version: {{ include "twake-teams-connect.imageTag" . | quote }}
{{- end }}

{{- define "twake-teams-connect.platform.secretName" -}}
{{ .Values.platform.existingSecret | default (printf "%s-env" (include "twake-teams-connect.platform.name" .)) }}
{{- end }}

{{- /* The platform's settings that are not secret, by variable name, with the settings it gives every
bridge after BRIDGE_: their adapter is always Graph, as the bridge's own, and they report to Sentry
as the platform does. The chart refuses to render without a value the platform needs to start or
to start a bridge, which the platform would only find out later */}}
{{- define "twake-teams-connect.platform.env" -}}
{{- $config := .Values.platform.config -}}
{{- $ingressUrl := "" -}}
{{- if .Values.platform.ingress.enabled }}{{ $ingressUrl = printf "https://%s" .Values.platform.ingress.host }}{{ end -}}
{{- $internalUrl := printf "http://%s.%s.svc:%v" (include "twake-teams-connect.platform.name" .) .Release.Namespace .Values.platform.service.internalPort -}}
{{- $imageTag := include "twake-teams-connect.imageTag" . -}}
{{- $settings := dict
  "PLATFORM_PUBLIC_URL" (required "platform.config.platformPublicUrl or platform.ingress.host names the platform's public address" ($config.platformPublicUrl | default $ingressUrl))
  "PLATFORM_INTERNAL_URL" ($config.platformInternalUrl | default $internalUrl)
  "PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS" $config.platformBridgeReadyTimeoutSeconds
  "PLATFORM_LINK_PERIODS_COPY_SECONDS" $config.platformLinkPeriodsCopySeconds
  "PLATFORM_BRIDGE_PORTS_FROM" $config.platformBridgePortsFrom
  "PLATFORM_BRIDGE_PORTS_TO" $config.platformBridgePortsTo
  "PLATFORM_CONTROL_PLANE_UPDATE_TIMEOUT_SECONDS" $config.platformControlPlaneUpdateTimeoutSeconds
  "PLATFORM_CONNECTION_URL_LIFETIME_SECONDS" $config.platformConnectionUrlLifetimeSeconds
  "CONTROL_PLANE_URL" (required "platform.config.controlPlaneUrl names the control plane's deployments API" $config.controlPlaneUrl)
  "CONTROL_PLANE_ACTOR" (required "platform.config.controlPlaneActor names who acts in the control plane's audit" $config.controlPlaneActor)
  "SSO_ISSUER" $config.ssoIssuer
  "SSO_CONSOLE_CLIENT_ID" $config.ssoConsoleClientId
  "SSO_PLATFORM_CLIENT_ID" $config.ssoPlatformClientId
  "PLATFORM_ADMINS" (join "," $config.platformAdmins)
  "ORGANIZATIONS_HOMESERVER_URL_PATTERN" $config.organizationsHomeserverUrlPattern
  "ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN" $config.organizationsTwakeChatUrlPattern
  "LDAP_REST_URL" $config.ldapRestUrl
  "LDAP_REST_SERVICE_ID" $config.ldapRestServiceId
  "LDAP_REST_CACHE_SECONDS" $config.ldapRestCacheSeconds
  "LOG_LEVEL" $config.logLevel
  "SHUTDOWN_DEADLINE_MS" $config.shutdownDeadlineMs
  "NODE_EXTRA_CA_CERTS" (include "twake-teams-connect.postgresCa.file" .)
  "SENTRY_ENVIRONMENT" $config.sentryEnvironment
  "SENTRY_RELEASE" $imageTag
  "BRIDGE_NODE_EXTRA_CA_CERTS" (include "twake-teams-connect.postgresCa.file" .)
  "BRIDGE_TEAMS_ADAPTER" "graph"
  "BRIDGE_MICROSOFT_CLIENT_ID" (required "platform.config.bridgeMicrosoftClientId names the platform's app registration, without which no bridge starts" $config.bridgeMicrosoftClientId)
  "BRIDGE_LOG_LEVEL" $config.bridgeLogLevel
  "BRIDGE_MESSAGE_ID_RETENTION_SECONDS" $config.bridgeMessageIdRetentionSeconds
  "BRIDGE_SENTRY_ENVIRONMENT" $config.sentryEnvironment
  "BRIDGE_SENTRY_RELEASE" $imageTag
-}}
{{- include "twake-teams-connect.envList" $settings }}
{{- end }}

{{- /* The platform stops its bridges within its shutdown deadline, then itself */}}
{{- define "twake-teams-connect.platform.gracePeriodSeconds" -}}
{{ add (div (int (required "platform.config.shutdownDeadlineMs sets how long the platform takes to stop" .Values.platform.config.shutdownDeadlineMs)) 1000) 10 }}
{{- end }}

{{- /* The one path at which a homeserver calls a push gateway */}}
{{- define "twake-teams-connect.notificationService.pushGatewayPath" -}}
/_matrix/push/v1/notify
{{- end }}

{{- /* The notification service's settings that are not secret, by variable name. The adapter is
always Graph, as the bridge's */}}
{{- define "twake-teams-connect.notificationService.env" -}}
{{- $config := .Values.notificationService.config -}}
{{- $ingress := .Values.notificationService.ingress -}}
{{- $address := printf "http://%s.%s.svc:%v" (include "twake-teams-connect.notificationService.name" .) .Release.Namespace .Values.notificationService.service.port -}}
{{- if and $ingress.enabled $ingress.pushGateway -}}
{{- $address = printf "https://%s" $ingress.host -}}
{{- end -}}
{{- $pushGatewayUrl := printf "%s%s" $address (include "twake-teams-connect.notificationService.pushGatewayPath" .) -}}
{{- $settings := dict
  "HOME_TENANT_ID" $config.homeTenantId
  "MICROSOFT_APP_TENANT_ID" $config.microsoftAppTenantId
  "MICROSOFT_CLIENT_ID" $config.microsoftClientId
  "MICROSOFT_CLIENT_SECRET_ENDS_ON" $config.microsoftClientSecretEndsOn
  "HOMESERVER_URL" $config.homeserverUrl
  "HOMESERVER_NAME" $config.homeserverName
  "TWAKE_CHAT_URL" $config.twakeChatUrl
  "PUSH_GATEWAY_URL" ($config.pushGatewayUrl | default $pushGatewayUrl)
  "ACTIVITY_NOTIFICATION_RETENTION_SECONDS" $config.activityNotificationRetentionSeconds
  "ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS" $config.activityNotificationMaxAgeSeconds
  "PAIRING_MAX_IDLE_SECONDS" $config.pairingMaxIdleSeconds
  "TEAMS_APP_CATALOG_ID" $config.teamsAppCatalogId
  "TEAMS_TAB_ENTITY_ID" $config.teamsTabEntityId
  "TEAMS_ADAPTER" "graph"
  "LOG_LEVEL" $config.logLevel
  "WORKER_STUCK_SECONDS" $config.workerStuckSeconds
  "SHUTDOWN_DEADLINE_MS" $config.shutdownDeadlineMs
  "NODE_EXTRA_CA_CERTS" (include "twake-teams-connect.postgresCa.file" .)
  "SENTRY_ENVIRONMENT" $config.sentryEnvironment
  "SENTRY_RELEASE" (include "twake-teams-connect.imageTag" .)
-}}
{{- include "twake-teams-connect.envList" $settings }}
{{- end }}
