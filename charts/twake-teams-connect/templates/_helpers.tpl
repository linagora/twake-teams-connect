{{- define "twake-teams-connect.labels" -}}
app.kubernetes.io/name: twake-teams-connect
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
{{- end }}

{{- define "twake-teams-connect.selectorLabels" -}}
app.kubernetes.io/name: twake-teams-connect
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "twake-teams-connect.image" -}}
{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}
{{- end }}

{{- define "twake-teams-connect.secretName" -}}
{{ .Values.existingSecret | default (printf "%s-env" .Release.Name) }}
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
  "SUBSCRIPTION_LIFETIME_SECONDS" $config.subscriptionLifetimeSeconds
  "SUBSCRIPTION_RENEWAL_SECONDS" $config.subscriptionRenewalSeconds
  "RECONCILIATION_SECONDS" $config.reconciliationSeconds
  "PHOTO_REREAD_SECONDS" $config.photoRereadSeconds
  "WORKER_STUCK_SECONDS" $config.workerStuckSeconds
  "TEAMS_RETRY_ATTEMPTS" $config.teamsRetryAttempts
  "TEAMS_RETRY_SECONDS" $config.teamsRetrySeconds
  "HOMESERVER_OUTBOX_RETRY_SECONDS" $config.homeserverOutboxRetrySeconds
  "SHUTDOWN_DEADLINE_MS" $config.shutdownDeadlineMs
  "SENTRY_ENVIRONMENT" $config.sentryEnvironment
  "SENTRY_RELEASE" (.Values.image.tag | default .Chart.AppVersion)
-}}
{{- range $name, $value := $settings }}
{{- if ne (toString $value) "" }}
- name: {{ $name }}
  value: {{ toString $value | quote }}
{{- end }}
{{- end }}
{{- end }}
