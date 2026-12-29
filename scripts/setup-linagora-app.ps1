#Requires -Version 7.4

<#
.SYNOPSIS
Creates the LINAGORA app every bridge of the platform acts through, LINAGORA's onboarding app and, with
-TabUrl, the Entra app of the Teams Store's app, or finds them, and gives an environment a credential
of its own for each.

.DESCRIPTION
Creates in LINAGORA's tenant the multi-tenant Microsoft Entra app the platform's bridges act through
(ADR 0010), with the six delegated permissions of the bridge's sign-in, or finds it. Then it adds the
environment's redirect URIs, the bridges' sign-in callback and the two callbacks of a tenant's
connection, and a certificate of the environment's own, whose private key goes to the environment's
OpenBao alone, before Entra receives the certificate, and never to a file, an argument or the output.

It does the same for LINAGORA's onboarding app (ADR 0013), a second multi-tenant app apart from the
first, which the platform signs a tenant admin in with to set their tenant up: it holds the eight
delegated permissions of that setup and no other, no application permission and no offline_access, it
takes the environment's session callback, /connect/signin/callback, as its redirect URI, and a
certificate of the environment's own, whose private key goes to the same secret under
ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE and ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY, which no bridge
receives. The script leaves the LINAGORA app's registration as it is when it makes the onboarding app.

With -TabUrl, it registers the Entra app of the Twake Chat tab in the Teams Store too (ADR 0014), a
third multi-tenant app, which signs people in to the tab and sends their activity notifications: the
Application ID URI of the tab's address, the one scope of Teams' sign-in, access_as_user, which Teams'
two clients hold in advance, v2.0 tokens, no permission and no redirect URI. It creates its service
principal, so that the notification service gets a token in LINAGORA's tenant, and a client secret,
valid eleven months, which goes to the same secret under NOTIFICATION_SERVICE_MICROSOFT_CLIENT_SECRET,
and is taken back from Entra if OpenBao refuses it. A run without -TabUrl leaves that app alone.

Sign in first, in a terminal of your own, to Azure's command line with a work account that is an
Application Administrator or a Cloud Application Administrator in LINAGORA's tenant,
az login --tenant <tenant id> --allow-no-subscriptions, and to OpenBao's, bao login -method=oidc, in
the environment's namespace. The script stops before any change when the account is a personal
Microsoft account, since Microsoft verifies the publisher of no app that one registers. Run it with
-WhatIf first: the dry run reads only, and lists every change. A run changes nothing that is already
done, unless -Renew asks for new credentials. The script prints each app's client id, and no secret.

.PARAMETER TenantId
LINAGORA's tenant, which Azure's command line is signed in to.

.PARAMETER Environment
The environment, such as dev, staging, production, or contract for the contract suite's runs, which
names its certificates and its client secret.

.PARAMETER PublicUrl
The environment's public address, the platform's PLATFORM_PUBLIC_URL in HTTPS, or http://localhost
for the contract suite's runs: its /signin/callback, and, for an address in HTTPS, its
/connect/consent/callback and /connect/signin/callback, become redirect URIs of the LINAGORA app, and
its /connect/signin/callback the onboarding app's.

.PARAMETER OpenBaoNamespace
The environment's OpenBao namespace.

.PARAMETER OpenBaoPath
The secret, in OpenBao's KV store, that the environment reads its secrets from.

.PARAMETER OpenBaoKeyPrefix
What precedes BRIDGE_MICROSOFT_CLIENT_CERTIFICATE and BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY,
ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE and ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY, and
NOTIFICATION_SERVICE_MICROSOFT_CLIENT_SECRET, in that secret's keys.

.PARAMETER OpenBaoAddress
OpenBao's address, BAO_ADDR's by default.

.PARAMETER OpenBaoMount
The KV store's mount.

.PARAMETER AppId
The LINAGORA app's client id, to find it by its id when the tenant has more than one app of its name.

.PARAMETER OnboardingAppId
The onboarding app's client id, to find it by its id when the tenant has more than one app of its
name. It is never the LINAGORA app's.

.PARAMETER TabUrl
The address of the Twake Chat tab in the Teams Store's app, which the notification service and the
command of the app's package take as TEAMS_TAB_CONTENT_URL. Entra lets an app serve one tab address.

.PARAMETER TabAppId
The tab's app's client id, to find it by its id when the tenant has more than one app of its name, or
when it has another name.

.PARAMETER Renew
Gives the environment a successor to each of its credentials now, as after a leak, and not only to one
that ends within thirty days. The old ones stay in Entra until you remove them there. Each run with it
makes others.

.EXAMPLE
./setup-linagora-app.ps1 -TenantId <tenant id> -Environment dev -PublicUrl https://teams-connect-platform.example.org -OpenBaoNamespace <namespace> -OpenBaoPath <path> -OpenBaoKeyPrefix <prefix> -WhatIf

.EXAMPLE
./setup-linagora-app.ps1 -TenantId <tenant id> -Environment production -PublicUrl https://teams-connect-platform.example.org -TabUrl https://chat.example.org/teams -OpenBaoNamespace <namespace> -OpenBaoPath <path> -OpenBaoKeyPrefix <prefix> -WhatIf
#>
[CmdletBinding(SupportsShouldProcess)]
param(
	[Parameter(Mandatory)] [guid] $TenantId,
	[Parameter(Mandatory)] [ValidatePattern('^[a-z][a-z0-9-]{0,29}$')] [string] $Environment,
	[Parameter(Mandatory)] [uri] $PublicUrl,
	[Parameter(Mandatory)] [string] $OpenBaoNamespace,
	[Parameter(Mandatory)] [string] $OpenBaoPath,
	[ValidatePattern('^([A-Z][A-Z0-9_]*_)?$')] [string] $OpenBaoKeyPrefix = '',
	[string] $OpenBaoAddress = $env:BAO_ADDR,
	[string] $OpenBaoMount = 'secret',
	[guid] $AppId,
	[guid] $OnboardingAppId,
	[uri] $TabUrl,
	[guid] $TabAppId,
	[switch] $Renew
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$DisplayName = 'Twake Teams Connect'
# The onboarding app's name begins with the LINAGORA app's. Azure's command line lists the apps whose
# name starts with the one given, so that the script matches names in full (list_applications), and it
# patches the app of exactly the name it is given, where there is one, instead of making another, so
# that the script creates an app only where it found none (create_application): azure-cli 2.94.1,
# role/custom.py, read on 2026-12-22, which docs/decisions.md cites in full.
$OnboardingDisplayName = "$DisplayName onboarding"
$GraphAppId = '00000003-0000-0000-c000-000000000000'
# The six delegated permissions of the bridge's sign-in (SIGN_IN_SCOPES in src/product/port.ts) and no
# other: a tenant admin's consent to the app grants what it declares, and a tenant admin consents to
# Files.Read.All and User.ReadBasic.All apart, by choice (docs/setup-m365.md).
$BridgeScopes = @('User.Read', 'offline_access', 'Chat.Read', 'ChatMessage.Send', 'Chat.Create', 'ChatMember.ReadWrite')
# The delegated permissions of the tenant setup, the least privileged ones of the calls it makes, and no
# other: no application permission and no offline_access, since the platform keeps no refresh token of
# the session. The registration declares all eight, and a session's sign-in asks only for those its
# changes need: the first five every time, DelegatedPermissionGrant.ReadWrite.All in a tenant's first
# session and when an optional consent is ticked later, User.Invite.All to invite a guest account and
# User.DeleteRestore.All to delete one (docs/decisions.md, 2026-12-24). Microsoft's pages for each call give the least privileged permission
# (docs/research/2026-12-22-onboarding-automation.md), but for the deletion of a guest account, where the
# page names User.ReadWrite.All and a run showed User.DeleteRestore.All enough (docs/test-report.md).
$OnboardingScopes = @(
	'User.Read', 'User.ReadBasic.All', 'Application.Read.All', 'Application.ReadWrite.All',
	'AppRoleAssignment.ReadWrite.All', 'DelegatedPermissionGrant.ReadWrite.All', 'User.Invite.All',
	'User.DeleteRestore.All'
)
$TabDisplayName = 'Twake Chat tab'
# The scope that the notification service asks of a Teams token (TEAMS_TOKEN_SCOPE in
# src/notification-service/product/teams-token.ts).
$TabScope = 'access_as_user'
# Teams for desktop and mobile, then Teams on the web (Configure your tab app in Microsoft Entra ID,
# updated 2026-11-03, read 2026-12-27).
$TeamsClientIds = @('1fec8e78-bce4-4aaf-ab1b-5451cc387264', '5e3ce6c0-2b1f-4285-8d4b-75ee78787346')
# "Microsoft recommends that you set an expiration value of less than 12 months." (Add and manage
# application credentials in Microsoft Entra ID, updated 2026-12-05, read 2026-12-27)
$ClientSecretMonths = 11
$MultiTenant = 'AzureADMultipleOrgs'
# A credential within this many days of its end gets a successor, which the environment's next
# deployment takes before the old one stops working.
$RenewalMarginDays = 30
# Entra may not find yet an app it has just made, as Graph did not find accounts it had just made for
# the partner tenant's script.
$RetryDelaysInSeconds = @(5, 10, 15, 30)
$OpenBaoSecret = "$OpenBaoMount/$OpenBaoPath in $OpenBaoNamespace"
$Invariant = [System.Globalization.CultureInfo]::InvariantCulture

# Entra takes http for localhost alone, whose port it ignores (docs/setup-m365.md): the contract
# suite's runs sign in there.
$isLocal = $PublicUrl.Scheme -eq 'http' -and $PublicUrl.Host -eq 'localhost'
if (($PublicUrl.Scheme -ne 'https' -and -not $isLocal) -or $PublicUrl.AbsolutePath -ne '/' -or $PublicUrl.Query) {
	throw 'PublicUrl is a public address alone, in HTTPS, such as https://teams-connect-platform.example.org, or http://localhost for the contract suite.'
}
$authority = if ($isLocal) { 'localhost' } else { $PublicUrl.Authority }
# The bridges' sign-in callback, which the platform serves for every bridge, and the two callbacks of a
# tenant's connection, which only the platform's public address serves: Microsoft's answer to the tenant
# admin's consent, then to their sign-in. The contract suite's runs need the first alone.
$RedirectPaths = @('/signin/callback') + @(if (-not $isLocal) { '/connect/consent/callback', '/connect/signin/callback' })
$WantedRedirectUris = @($RedirectPaths | ForEach-Object { "$($PublicUrl.Scheme)://$authority$_" })
# The onboarding app's redirect URI is the callback of the sign-in that a connection's session opens
# with it, whose token does the tenant setup, as the platform names it (makeSignInRedirectUri in
# src/platform/connections/microsoft.ts). The platform serves it at its public address alone, and the
# runs of the tenant setup catch it on localhost.
$SessionRedirectPath = '/connect/signin/callback'
$WantedOnboardingRedirectUris = @("$($PublicUrl.Scheme)://$authority$SessionRedirectPath")
if ([string]::IsNullOrWhiteSpace($OpenBaoAddress)) {
	throw "Give OpenBao's address with -OpenBaoAddress, or in BAO_ADDR."
}
if ($null -eq $TabUrl -and $null -ne $TabAppId) {
	throw "Give the tab's address with -TabUrl, beside its app's id."
}
# As the notification service asks of TEAMS_TAB_CONTENT_URL (src/notification-service/config.ts).
if ($null -ne $TabUrl -and ($TabUrl.Scheme -ne 'https' -or -not $TabUrl.IsDefaultPort)) {
	throw "TabUrl is the tab's address, in HTTPS and without a port, such as https://chat.example.org/teams."
}

# What tells the apps apart. The functions below take the definition of the app they work on.
# GivenAppId is the client id given on the command line, if any. ShortName, PermissionsDescription and
# RedirectUriNoun are what the lines of the change list call the app, its permissions and its redirect
# URIs. The OpenBao keys are the names of the secret's keys that hold the certificate and its private
# key.
$LinagoraDefinition = [pscustomobject]@{
	DisplayName            = $DisplayName
	GivenAppId             = $AppId
	AmbiguousHint          = "give the platform's with -AppId"
	ShortName              = 'app'
	PermissionsDescription = "the six delegated permissions of the bridge's sign-in"
	Scopes                 = $BridgeScopes
	RedirectUris           = $WantedRedirectUris
	RedirectUriNoun        = 'redirect URI'
	KeepsOtherAccess       = $true
	ClientIdLine           = "The app's client id: {0}, for bridgeMicrosoftClientId in the platform's values."
	CertificateName        = "$DisplayName $Environment"
	OpenBaoCertificateKey  = "${OpenBaoKeyPrefix}BRIDGE_MICROSOFT_CLIENT_CERTIFICATE"
	OpenBaoPrivateKeyKey   = "${OpenBaoKeyPrefix}BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY"
}
$OnboardingDefinition = [pscustomobject]@{
	DisplayName            = $OnboardingDisplayName
	GivenAppId             = $OnboardingAppId
	AmbiguousHint          = "give the platform's onboarding app with -OnboardingAppId"
	ShortName              = 'onboarding app'
	PermissionsDescription = 'the delegated permissions of the tenant setup'
	Scopes                 = $OnboardingScopes
	RedirectUris           = $WantedOnboardingRedirectUris
	RedirectUriNoun        = "onboarding app's redirect URI"
	# The onboarding app holds Microsoft Graph's delegated permissions of the setup and nothing else, so
	# that no hand-made access to another resource outlives a run.
	KeepsOtherAccess       = $false
	ClientIdLine           = "The onboarding app's client id: {0}, for ONBOARDING_MICROSOFT_CLIENT_ID in the platform's settings."
	CertificateName        = "$OnboardingDisplayName $Environment"
	# Not BRIDGE_: the platform hands every BRIDGE_ setting to every bridge, which must not hold the
	# onboarding app's key.
	OpenBaoCertificateKey  = "${OpenBaoKeyPrefix}ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE"
	OpenBaoPrivateKeyKey   = "${OpenBaoKeyPrefix}ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY"
}
# The app of the Twake Chat tab in the Teams Store, for a run that gives the tab's address. It asks for
# no permission and takes no redirect URI: "You don't need to enter Redirect URI for enabling SSO for a
# tab app." (Configure your tab app in Microsoft Entra ID, updated 2026-11-03, read 2026-12-27)
$TabDefinition = if ($null -ne $TabUrl) {
	[pscustomobject]@{
		DisplayName      = $TabDisplayName
		GivenAppId       = $TabAppId
		AmbiguousHint    = "give the tab's with -TabAppId"
		ShortName        = "tab's app"
		RedirectUris     = @()
		KeepsOtherAccess = $false
		# In lowercase, as Microsoft asks and as the package's command writes it.
		Domain           = $TabUrl.IdnHost
		ClientIdLine     = "The client id of the tab's app: {0}, for MICROSOFT_CLIENT_ID of the notification service and of the Teams app's package."
		SecretName       = "$TabDisplayName $Environment"
		# Not BRIDGE_ either: no bridge acts through this app.
		OpenBaoSecretKey = "${OpenBaoKeyPrefix}NOTIFICATION_SERVICE_MICROSOFT_CLIENT_SECRET"
	}
}

enum ChangeKind {
	CreateApplication
	MakeMultiTenant
	AddRedirectUri
	DeclarePermissions
	AddCertificate
	ExposeSignIn
	CreateServicePrincipal
	AddClientSecret
}

# A change to one app: its plan holds the app as it is, which each change updates for the next.
class Change {
	[ChangeKind] $Kind
	[string] $Line
	[object] $Plan

	Change([ChangeKind]$Kind, [string]$Line, [object]$Plan) {
		$this.Kind = $Kind
		$this.Line = $Line
		$this.Plan = $Plan
	}
}

function Write-Line([string]$Line) {
	Write-Information $Line -InformationAction Continue
}

# A property of an answer, or null where the answer leaves it out, which strict mode would refuse.
function Get-Field($Object, [string]$Name) {
	if ($null -eq $Object) { return $null }
	$property = $Object.PSObject.Properties[$Name]
	if ($null -eq $property) { return $null }
	return $property.Value
}

function Get-List($Object, [string]$Name) {
	return , @(Get-Field $Object $Name | Where-Object { $null -ne $_ })
}

# Azure's command line prints its own error, which the script's names the command of.
function Invoke-Az([string[]]$Arguments) {
	$answer = az @Arguments --only-show-errors --output json
	if ($LASTEXITCODE -ne 0) {
		$command = ($Arguments | Where-Object { -not $_.StartsWith('-') } | Select-Object -First 3) -join ' '
		throw "az $command failed, as it says above."
	}
	$text = $answer -join "`n"
	if ([string]::IsNullOrWhiteSpace($text)) { return $null }
	return $text | ConvertFrom-Json -Depth 20
}

# A request to Microsoft Graph with the signed-in account's token, for what Azure's command line has no
# command of its own. Its body goes through a file, since a shell may change the quotes of an argument.
function Invoke-Graph([string]$Method, [string]$Path, $Body) {
	$request = @('rest', '--method', $Method, '--url', "https://graph.microsoft.com/v1.0/$Path")
	if ($null -eq $Body) { return Invoke-Az $request }
	$file = Join-Path ([System.IO.Path]::GetTempPath()) "linagora-app-request-$([guid]::NewGuid()).json"
	try {
		Set-Content -Path $file -Value (ConvertTo-Json -InputObject $Body -Depth 10)
		return Invoke-Az ($request + @('--body', "@$file"))
	} finally {
		Remove-Item -Force -ErrorAction SilentlyContinue $file
	}
}

# OpenBao's command line, in the environment's namespace, prints its own error, unless the failure is
# expected, as for a key the secret does not hold yet.
function Invoke-Bao([string[]]$Command, [string[]]$Arguments, [string]$InputText = '', [switch]$Quiet) {
	$all = @($Command) + @("-address=$OpenBaoAddress", "-namespace=$OpenBaoNamespace") + $Arguments
	$answer = if ($InputText -eq '' -and $Quiet) {
		bao @all 2>$null
	} elseif ($InputText -eq '') {
		bao @all
	} else {
		$InputText | bao @all
	}
	if ($LASTEXITCODE -ne 0) { return $null }
	return $answer -join "`n"
}

# "Apps that are registered by using a Microsoft account can't be publisher verified." (Publisher
# verification, updated 2026-12-05, read 2026-12-27) Graph names such an account by the issuer of one of
# its identities, MicrosoftAccount, beside the identity that it has in the tenant (issue 1534 of
# microsoftgraph/msgraph-sdk-powershell, read 2026-12-27).
function Assert-WorkAccount {
	$issuers = @((Get-List (Invoke-Graph 'GET' 'me?$select=identities') 'identities') | ForEach-Object { Get-Field $_ 'issuer' })
	if ($issuers.Count -eq 0) {
		throw 'Microsoft Graph lists no identity of the signed-in account, which may be a personal Microsoft account: sign in with a work account.'
	}
	if ($issuers -contains 'MicrosoftAccount') {
		throw "Azure's command line is signed in with a personal Microsoft account, and Microsoft verifies the publisher of no app that one registers: sign in with a work account of LINAGORA's tenant, az login --tenant $TenantId --allow-no-subscriptions."
	}
}

# Writing the secret is not enough: a key OpenBao lets this shell write but not read would look
# missing, and every run would make another certificate. Without the patch right, bao kv patch reads the
# secret and writes it back whole, unless it changed meanwhile (openbao 2.7.4's
# internal/command/kv_patch.go, read and tried on 2026-12-29).
function Assert-OpenBaoAccess {
	$answer = Invoke-Bao @('token', 'capabilities') @("$OpenBaoMount/data/$OpenBaoPath")
	$allowed = @(if ($null -ne $answer) { $answer.Trim() -split ',\s*' })
	$writes = $allowed -contains 'patch' -or $allowed -contains 'update'
	if (-not ($allowed -contains 'root' -or ($allowed -contains 'read' -and $writes))) {
		throw "OpenBao does not let this shell read and write $OpenBaoSecret`: sign in to it, bao login -method=oidc."
	}
}

function Find-App($Definition) {
	if ($Definition.GivenAppId) {
		return Invoke-Az @('ad', 'app', 'show', '--id', $Definition.GivenAppId.ToString())
	}
	# Azure's command line lists the apps whose name starts with the one given (list_applications in
	# azure-cli 2.94.1's role/custom.py, read on 2026-12-22), and the onboarding app's name starts with
	# the LINAGORA app's: keeping the apps of exactly the name tells them apart.
	$found = @(Invoke-Az @('ad', 'app', 'list', '--display-name', $Definition.DisplayName) |
			Where-Object { (Get-Field $_ 'displayName') -eq $Definition.DisplayName })
	if ($found.Count -gt 1) {
		throw "The tenant has $($found.Count) apps named $($Definition.DisplayName): $($Definition.AmbiguousHint)."
	}
	return $found | Select-Object -First 1
}

# One app cannot be both: the tab's plan would take the permissions off the bridges' app or the
# onboarding app. Nor can one app serve two tabs: "Multiple domains per app aren't supported." (Enable
# SSO for tab app, updated 2026-07-22, read 2026-12-27)
function Assert-TabApp($App, $Definition, $OtherApps) {
	if (@($OtherApps | ForEach-Object { Get-Field $_ 'appId' }) -contains $App.appId) {
		throw "The app $($App.appId) is the LINAGORA app or the onboarding app: give the tab's own id with -TabAppId, or none, to make it."
	}
	$elsewhere = @((Get-List $App 'identifierUris') | Where-Object { $_ -match '^api://([^/]+\.[^/]+)/' -and $Matches[1] -ne $Definition.Domain })
	if ($elsewhere.Count -gt 0) {
		throw "The app $($App.appId) has the Application ID URI $($elsewhere -join ', '), and an Entra app serves one tab address: make an app of another name by hand for $($Definition.Domain), and give its id with -TabAppId."
	}
}

# The entries of the app's requiredResourceAccess for the resources other than Microsoft Graph.
function Get-OtherResourceAccess($App) {
	return @((Get-List $App 'requiredResourceAccess') | Where-Object { (Get-Field $_ 'resourceAppId') -ne $GraphAppId })
}

# The app's requiredResourceAccess, with Microsoft Graph's entry made of the app's permissions alone,
# as Graph's ids name them, and the other resources' entries as they are, where the app keeps them.
function Get-RequiredAccess($App, $GraphScopes, $Definition) {
	$scopeIds = foreach ($scope in $Definition.Scopes) {
		$found = $GraphScopes | Where-Object { (Get-Field $_ 'value') -eq $scope }
		if ($null -eq $found) { throw "Microsoft Graph declares no delegated permission $scope." }
		$found.id
	}
	$others = @(if ($Definition.KeepsOtherAccess) { Get-OtherResourceAccess $App })
	return $others + @([ordered]@{
			resourceAppId  = $GraphAppId
			resourceAccess = @($scopeIds | ForEach-Object { [ordered]@{ id = $_; type = 'Scope' } })
		})
}

# The Graph permissions the app declares, by name, an application permission or an unknown one by its
# type and id, and, for an app that holds Graph's alone, each other resource it asks access to.
function Get-DeclaredScopeList($App, $GraphScopes, $Definition) {
	$graph = (Get-List $App 'requiredResourceAccess') | Where-Object { (Get-Field $_ 'resourceAppId') -eq $GraphAppId } |
		Select-Object -First 1
	$names = foreach ($access in (Get-List $graph 'resourceAccess')) {
		$scope = $GraphScopes | Where-Object { (Get-Field $_ 'id') -eq (Get-Field $access 'id') }
		if ((Get-Field $access 'type') -eq 'Scope' -and $null -ne $scope) { $scope.value }
		else { "$(Get-Field $access 'type') $(Get-Field $access 'id')" }
	}
	$others = @(if (-not $Definition.KeepsOtherAccess) {
			Get-OtherResourceAccess $App | ForEach-Object { "access to resource $(Get-Field $_ 'resourceAppId')" }
		})
	return @(@($names) + $others | Where-Object { $null -ne $_ } | Sort-Object)
}

# The certificate and private key OpenBao holds for the environment, once they make a pair: the key
# goes no further than this check.
function Read-StoredCertificate($Definition) {
	$certificatePem = Invoke-Bao @('kv', 'get') @("-mount=$OpenBaoMount", "-field=$($Definition.OpenBaoCertificateKey)", $OpenBaoPath) -Quiet
	$privateKeyPem = Invoke-Bao @('kv', 'get') @("-mount=$OpenBaoMount", "-field=$($Definition.OpenBaoPrivateKeyKey)", $OpenBaoPath) -Quiet
	if ([string]::IsNullOrWhiteSpace($certificatePem) -or [string]::IsNullOrWhiteSpace($privateKeyPem)) { return $null }
	try {
		$pair = [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem($certificatePem, $privateKeyPem)
	} catch {
		return $null
	}
	try {
		return [pscustomobject]@{ Thumbprint = $pair.Thumbprint; NotAfter = [DateTimeOffset]$pair.NotAfter.ToUniversalTime() }
	} finally {
		$pair.Dispose()
	}
}

# Graph lists a key credential's identifier as the certificate's thumbprint in hexadecimal, unless
# whoever added it gave another: so it listed the first run's certificates on 2026-12-25, though its
# page gives the identifier as a binary value (keyCredential resource, updated 2026-04-20, read
# 2026-12-19), which Graph writes in base64 elsewhere.
function Test-CertificateInPlace($ListedCertificates, $Stored, $Definition) {
	if ($null -eq $Stored -or $Stored.NotAfter -le [DateTimeOffset]::UtcNow.AddDays($RenewalMarginDays)) { return $false }
	$listed = @($ListedCertificates | Where-Object {
			(Get-Field $_ 'displayName') -eq $Definition.CertificateName -and
			(Get-Field $_ 'customKeyIdentifier') -eq $Stored.Thumbprint
		})
	return $listed.Count -gt 0
}

# A key pair and its self-signed certificate, made in memory. The certificate starts five minutes
# back, so that a clock a little ahead of Entra's does not give it a start to come.
function Build-Certificate([string]$Name) {
	$rsa = [System.Security.Cryptography.RSA]::Create(2048)
	try {
		$request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
			"CN=$Name", $rsa,
			[System.Security.Cryptography.HashAlgorithmName]::SHA256,
			[System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
		$notBefore = [DateTimeOffset]::UtcNow.AddMinutes(-5)
		$certificate = $request.CreateSelfSigned($notBefore, $notBefore.AddYears(1))
		try {
			return [pscustomobject]@{
				CertificatePem = $certificate.ExportCertificatePem()
				PrivateKeyPem  = $rsa.ExportPkcs8PrivateKeyPem()
				Thumbprint     = $certificate.Thumbprint
				NotAfter       = [DateTimeOffset]$certificate.NotAfter.ToUniversalTime()
			}
		} finally {
			$certificate.Dispose()
		}
	} finally {
		$rsa.Dispose()
	}
}

function Invoke-WithRetry([scriptblock]$Action) {
	foreach ($delay in $RetryDelaysInSeconds) {
		try {
			return & $Action
		} catch {
			Write-Line "Entra may not find the app yet: trying again in $delay s."
			Start-Sleep -Seconds $delay
		}
	}
	return & $Action
}

# Writes the certificate and its private key to OpenBao, then gives Entra the certificate alone, so
# that Entra never lists a certificate whose key OpenBao lacks. The key reaches OpenBao's command line
# through its standard input, which no list of processes shows, and patch keeps the secret's other
# keys.
function Add-EnvironmentCertificate([string]$ClientId, $Definition) {
	$built = Build-Certificate $Definition.CertificateName
	$written = Invoke-Bao @('kv', 'patch') @("-mount=$OpenBaoMount", $OpenBaoPath, "$($Definition.OpenBaoPrivateKeyKey)=-", "$($Definition.OpenBaoCertificateKey)=$($built.CertificatePem)") $built.PrivateKeyPem
	if ($null -eq $written) { throw "OpenBao refused to write the certificate to $OpenBaoSecret, as it says above." }
	$directory = New-Item -ItemType Directory -Path (Join-Path ([System.IO.Path]::GetTempPath()) "linagora-app-$([guid]::NewGuid())")
	try {
		$file = Join-Path $directory 'certificate.pem'
		Set-Content -Path $file -Value $built.CertificatePem -NoNewline
		# Azure's command line ends a credential a year after its start by default, whatever its
		# certificate says.
		$reset = @(
			'ad', 'app', 'credential', 'reset', '--id', $ClientId, '--cert', "@$file", '--append',
			'--display-name', $Definition.CertificateName, '--end-date', $built.NotAfter.ToString('yyyy-MM-ddTHH:mm:ssK', $Invariant)
		)
		Invoke-WithRetry { Invoke-Az $reset | Out-Null }
	} finally {
		Remove-Item -Recurse -Force $directory
	}
	return [pscustomobject]@{ Thumbprint = $built.Thumbprint; NotAfter = $built.NotAfter }
}

# What Teams' single sign-on asks of the tab's app: the words for what the app lacks, and the bodies of
# the requests that give it, in order. The app keeps its other Application ID URIs and scopes, and no
# other client authorized in advance: "Preauthorize only trusted client applications, as app users won't
# have the opportunity to decline consent." (Configure your tab app in Microsoft Entra ID, updated
# 2026-11-03, read 2026-12-27)
function Get-TabSignIn($App, $Definition) {
	$uri = "api://$($Definition.Domain)/$((Get-Field $App 'appId') ?? '<its client id>')"
	$uris = Get-List $App 'identifierUris'
	$api = Get-Field $App 'api'
	$scopes = Get-List $api 'oauth2PermissionScopes'
	$scope = $scopes | Where-Object { (Get-Field $_ 'value') -ceq $TabScope } | Select-Object -First 1
	$scopeId = (Get-Field $scope 'id') ?? [guid]::NewGuid().ToString()
	$clients = Get-List $api 'preAuthorizedApplications'
	$authorized = @($clients | Where-Object { (Get-List $_ 'delegatedPermissionIds') -contains $scopeId } | ForEach-Object { Get-Field $_ 'appId' })
	$others = @($clients | ForEach-Object { Get-Field $_ 'appId' } | Where-Object { $TeamsClientIds -notcontains $_ })

	$lacking = @(
		if ($uris -notcontains $uri) { "the Application ID URI $uri" }
		if (-not (Get-Field $scope 'isEnabled')) { "the scope $TabScope" }
		if ((Get-Field $api 'requestedAccessTokenVersion') -ne 2) { 'v2.0 tokens' }
		if ($others.Count -gt 0 -or @($TeamsClientIds | Where-Object { $authorized -notcontains $_ }).Count -gt 0) {
			"Teams' two clients authorized in advance, $($TeamsClientIds -join ' and ')$(if ($others.Count -gt 0) { ", in place of: $($others -join ', ')" })"
		}
	)
	# For tenant admins alone to consent to, Microsoft's default: Teams' clients need no consent, and nobody
	# else then lets another client ask for a person's tokens, which the notification service would accept.
	$enabled = if ($null -ne $scope) {
		$scope | Select-Object -Property * -ExcludeProperty 'isEnabled' | Add-Member -NotePropertyName 'isEnabled' -NotePropertyValue $true -PassThru
	} else {
		[ordered]@{
			id                      = $scopeId
			value                   = $TabScope
			type                    = 'Admin'
			isEnabled               = $true
			adminConsentDisplayName = 'Sign in to the Twake Chat tab'
			adminConsentDescription = 'Lets Microsoft Teams sign a person in to the Twake Chat tab with their Teams account.'
		}
	}
	$exposed = [ordered]@{
		requestedAccessTokenVersion = 2
		oauth2PermissionScopes      = @($scopes | Where-Object { (Get-Field $_ 'value') -cne $TabScope }) + @($enabled)
	}
	$authorizing = [ordered]@{
		preAuthorizedApplications = @($TeamsClientIds | ForEach-Object { [ordered]@{ appId = $_; delegatedPermissionIds = @($scopeId) } })
	}
	return [pscustomobject]@{
		Lacking = $lacking
		# Entra authorizes a client in advance for a scope that the app holds already, and refuses one that the
		# same request adds: "Property api.preAuthorizedApplications.delegatedPermissionIds has a Permission Id
		# that cannot be found in the AppPermissions sets." (run of 2026-12-28)
		Bodies  = @(
			if ($null -eq $scope) { [ordered]@{ api = $exposed } }
			[ordered]@{ identifierUris = @($uris) + @(if ($uris -notcontains $uri) { $uri }); api = $exposed + $authorizing }
		)
	}
}

# Graph gives a client secret once, when it makes it, then its first three characters alone, hint
# (passwordCredential resource type, updated 2025-09-04, read 2026-12-27).
function Test-ClientSecretInPlace($App, $Definition) {
	$stored = Invoke-Bao @('kv', 'get') @("-mount=$OpenBaoMount", "-field=$($Definition.OpenBaoSecretKey)", $OpenBaoPath) -Quiet
	if ([string]::IsNullOrWhiteSpace($stored)) { return $false }
	$margin = [DateTimeOffset]::UtcNow.AddDays($RenewalMarginDays)
	$listed = @((Get-List $App 'passwordCredentials') | Where-Object {
			$hint = Get-Field $_ 'hint'
			(Get-Field $_ 'displayName') -eq $Definition.SecretName -and
			-not [string]::IsNullOrEmpty($hint) -and $stored.StartsWith($hint, [System.StringComparison]::Ordinal) -and
			[DateTimeOffset](Get-Field $_ 'endDateTime') -gt $margin
		})
	return $listed.Count -gt 0
}

# Has Entra make a client secret, then writes it to OpenBao. It reaches OpenBao's command line as JSON on
# its standard input: PowerShell ends what it pipes with an end of line, which OpenBao would keep in the
# value of a key given alone, KEY=-, as it does in a private key's, where it changes nothing.
function Add-ClientSecret($App, $Definition) {
	$notAfter = [DateTimeOffset]::UtcNow.AddMonths($ClientSecretMonths)
	$asked = @{ passwordCredential = [ordered]@{ displayName = $Definition.SecretName; endDateTime = $notAfter.ToString('yyyy-MM-ddTHH:mm:ssZ', $Invariant) } }
	$made = Invoke-WithRetry { Invoke-Graph 'POST' "applications/$($App.id)/addPassword" $asked }
	$written = Invoke-Bao @('kv', 'patch') @("-mount=$OpenBaoMount", $OpenBaoPath, '-') (ConvertTo-Json -Compress -InputObject @{ $Definition.OpenBaoSecretKey = $made.secretText })
	if ($null -eq $written) {
		# Nobody holds that secret: Entra gives it no second time.
		$left = try {
			Invoke-Graph 'POST' "applications/$($App.id)/removePassword" @{ keyId = $made.keyId } | Out-Null
			'Entra no longer has it.'
		} catch {
			"Entra still has it, with the id $($made.keyId): remove it there by hand."
		}
		throw "OpenBao refused to write it to $OpenBaoSecret, as it says above. $left"
	}
	return $notAfter
}

# Makes a change to its app, and keeps the app as it is then in the plan, for the changes after it.
function Invoke-Change([Change]$Change) {
	$plan = $Change.Plan
	$definition = $plan.Definition
	switch ($Change.Kind) {
		CreateApplication {
			$redirects = @(if ($definition.RedirectUris.Count -gt 0) { @('--web-redirect-uris') + $definition.RedirectUris })
			$plan.App = Invoke-Az (@(
					'ad', 'app', 'create', '--display-name', $definition.DisplayName, '--sign-in-audience', $MultiTenant
				) + $redirects + @('--required-resource-accesses', "@$($plan.AccessFile)"))
		}
		MakeMultiTenant {
			Invoke-Az @('ad', 'app', 'update', '--id', $plan.App.appId, '--sign-in-audience', $MultiTenant) | Out-Null
		}
		AddRedirectUri {
			$missing = @($definition.RedirectUris | Where-Object { $plan.RedirectUris -notcontains $_ })
			Invoke-Az (@('ad', 'app', 'update', '--id', $plan.App.appId, '--web-redirect-uris') + $plan.RedirectUris + $missing) | Out-Null
		}
		DeclarePermissions {
			Invoke-Az @('ad', 'app', 'update', '--id', $plan.App.appId, '--required-resource-accesses', "@$($plan.AccessFile)") | Out-Null
		}
		AddCertificate {
			$added = Add-EnvironmentCertificate $plan.App.appId $definition
			Write-Line "Certificate $($definition.CertificateName): thumbprint $($added.Thumbprint), valid until $($added.NotAfter.ToString('yyyy-MM-dd', $Invariant))."
		}
		ExposeSignIn {
			foreach ($body in (Get-TabSignIn $plan.App $definition).Bodies) {
				Invoke-WithRetry { Invoke-Graph 'PATCH' "applications/$($plan.App.id)" $body | Out-Null }
			}
		}
		CreateServicePrincipal {
			Invoke-WithRetry { Invoke-Az @('ad', 'sp', 'create', '--id', $plan.App.appId) | Out-Null }
		}
		AddClientSecret {
			$notAfter = Add-ClientSecret $plan.App $definition
			Write-Line "Client secret $($definition.SecretName): valid until $($notAfter.ToString('yyyy-MM-dd', $Invariant))."
		}
	}
}

function Format-RedirectUris([string[]]$Uris, [string]$Noun = 'redirect URI') {
	return "$Noun$(if ($Uris.Count -gt 1) { 's' }) $($Uris -join ', ')"
}

# What a run does to one app: the app as it is, found or not, and the changes that give it what its
# definition says. The changes read nothing more of the tenant: everything they need is here.
function Get-AppPlan($Definition, $App, $GraphScopes) {
	$plan = [pscustomobject]@{
		Definition     = $Definition
		App            = $App
		RedirectUris   = Get-List (Get-Field $App 'web') 'redirectUris'
		RequiredAccess = Get-RequiredAccess $App $GraphScopes $Definition
		AccessFile     = $null
		Changes        = [System.Collections.Generic.List[Change]]::new()
	}
	$listedCertificates = @(if ($null -ne $App) { Invoke-Az @('ad', 'app', 'credential', 'list', '--id', $App.appId, '--cert') })
	$stored = Read-StoredCertificate $Definition

	if ($null -eq $App) {
		$plan.Changes.Add([Change]::new('CreateApplication',
				"Create the multi-tenant $($Definition.ShortName) $($Definition.DisplayName), with $($Definition.PermissionsDescription) and the $(Format-RedirectUris $Definition.RedirectUris)", $plan))
	} else {
		if ((Get-Field $App 'signInAudience') -ne $MultiTenant) {
			$plan.Changes.Add([Change]::new('MakeMultiTenant', "Make the $($Definition.ShortName) multi-tenant", $plan))
		}
		$missingRedirectUris = @($Definition.RedirectUris | Where-Object { $plan.RedirectUris -notcontains $_ })
		if ($missingRedirectUris.Count -gt 0) {
			$plan.Changes.Add([Change]::new('AddRedirectUri', "Add the $(Format-RedirectUris $missingRedirectUris $Definition.RedirectUriNoun)", $plan))
		}
		$declared = @(Get-DeclaredScopeList $App $GraphScopes $Definition)
		if (($declared -join ' ') -ne (($Definition.Scopes | Sort-Object) -join ' ')) {
			$current = if ($declared.Count -gt 0) { $declared -join ', ' } else { 'none' }
			$plan.Changes.Add([Change]::new('DeclarePermissions',
					"Declare $($Definition.PermissionsDescription), $($Definition.Scopes -join ' '), in place of: $current", $plan))
		}
	}
	if ($Renew -or -not (Test-CertificateInPlace $listedCertificates $stored $Definition)) {
		$plan.Changes.Add([Change]::new('AddCertificate',
				"Add the certificate $($Definition.CertificateName), valid one year, whose private key goes to OpenBao, $OpenBaoSecret", $plan))
	}
	return $plan
}

# The same for the tab's app, which has Teams' sign-in to expose, a service principal and a client secret
# where the two others have permissions, redirect URIs and a certificate.
function Get-TabAppPlan($Definition, $App, $GraphScopes) {
	$plan = [pscustomobject]@{
		Definition     = $Definition
		App            = $App
		RequiredAccess = @()
		AccessFile     = $null
		Changes        = [System.Collections.Generic.List[Change]]::new()
	}
	if ($null -eq $App) {
		$plan.Changes.Add([Change]::new('CreateApplication',
				"Create the $($Definition.ShortName), $($Definition.DisplayName), multi-tenant, with no permission and no redirect URI", $plan))
	} else {
		if ((Get-Field $App 'signInAudience') -ne $MultiTenant) {
			$plan.Changes.Add([Change]::new('MakeMultiTenant', "Make the $($Definition.ShortName) multi-tenant", $plan))
		}
		$declared = @(Get-DeclaredScopeList $App $GraphScopes $Definition)
		if ($declared.Count -gt 0) {
			$plan.Changes.Add([Change]::new('DeclarePermissions',
					"Declare no permission for the $($Definition.ShortName), in place of: $($declared -join ', ')", $plan))
		}
	}
	$lacking = @((Get-TabSignIn $App $Definition).Lacking)
	if ($lacking.Count -gt 0) {
		$first = @($lacking | Select-Object -SkipLast 1) -join ', '
		$plan.Changes.Add([Change]::new('ExposeSignIn',
				"Give the $($Definition.ShortName) $(if ($first -ne '') { "$first and " })$($lacking[-1])", $plan))
	}
	# The notification service asks for a token in LINAGORA's tenant to tell that it is ready (ADR 0014).
	# az ad sp show would print an error for an app that has none.
	$principals = @(if ($null -ne $App) { Invoke-Az @('ad', 'sp', 'list', '--filter', "appId eq '$($App.appId)'") })
	if ($principals.Count -eq 0) {
		$plan.Changes.Add([Change]::new('CreateServicePrincipal', "Create the service principal of the $($Definition.ShortName) in the tenant", $plan))
	}
	if ($Renew -or -not (Test-ClientSecretInPlace $App $Definition)) {
		$plan.Changes.Add([Change]::new('AddClientSecret',
				"Add the client secret $($Definition.SecretName), valid eleven months, which goes to OpenBao, $OpenBaoSecret", $plan))
	}
	return $plan
}

$account = Invoke-Az @('account', 'show')
if ((Get-Field $account 'tenantId') -ne $TenantId.ToString()) {
	throw "Azure's command line is signed in to the tenant $(Get-Field $account 'tenantId'): sign in to LINAGORA's, az login --tenant $TenantId --allow-no-subscriptions."
}
Assert-WorkAccount
Assert-OpenBaoAccess

$linagoraApp = Find-App $LinagoraDefinition
$onboardingApp = Find-App $OnboardingDefinition
# One app cannot be both: the plan of the second would declare the setup's permissions in place of the
# bridge's, and the bridges would lose theirs.
if ($null -ne $linagoraApp -and $null -ne $onboardingApp -and $linagoraApp.appId -eq $onboardingApp.appId) {
	throw "The LINAGORA app and the onboarding app are one app, $($linagoraApp.appId): give the onboarding app's own id with -OnboardingAppId, or none, to make it."
}
$tabApp = if ($null -ne $TabDefinition) { Find-App $TabDefinition }
if ($null -ne $tabApp) { Assert-TabApp $tabApp $TabDefinition @($linagoraApp, $onboardingApp) }
$graphScopes = Get-List (Invoke-Az @('ad', 'sp', 'show', '--id', $GraphAppId)) 'oauth2PermissionScopes'
$plans = @(
	Get-AppPlan $LinagoraDefinition $linagoraApp $graphScopes
	Get-AppPlan $OnboardingDefinition $onboardingApp $graphScopes
	if ($null -ne $TabDefinition) { Get-TabAppPlan $TabDefinition $tabApp $graphScopes }
)
$changes = @($plans | ForEach-Object { $_.Changes })

if ($changes.Count -eq 0) {
	Write-Line 'Nothing to change.'
} else {
	Write-Line "Changes in the tenant ${TenantId}:"
	$changes | ForEach-Object { Write-Line $_.Line }
	$names = @($plans | ForEach-Object { $_.Definition.DisplayName }) -join ', '
	if ($PSCmdlet.ShouldProcess("$names in $TenantId", "Make the $($changes.Count) changes listed")) {
		$accessFiles = [System.Collections.Generic.List[string]]::new()
		try {
			foreach ($plan in ($plans | Where-Object { $_.Changes.Count -gt 0 })) {
				$plan.AccessFile = Join-Path ([System.IO.Path]::GetTempPath()) "linagora-app-access-$([guid]::NewGuid()).json"
				$accessFiles.Add($plan.AccessFile)
				Set-Content -Path $plan.AccessFile -Value (ConvertTo-Json -InputObject @($plan.RequiredAccess) -Depth 5)
			}
			foreach ($change in $changes) {
				try {
					Invoke-Change $change
				} catch {
					$what = $change.Line.Substring(0, 1).ToLower() + $change.Line.Substring(1)
					$again = if ($Renew) { 'it makes every successor again' } else { 'it makes only the changes still to make' }
					throw [System.Management.Automation.ErrorRecord]::new(
						[System.Exception]::new(
							"Could not ${what}: $($_.Exception.Message) Run the script again: ${again}.",
							$_.Exception),
						'ChangeFailed', 'InvalidOperation', $change)
				}
			}
		} finally {
			# A file that was never made must not hide the error that stopped the run.
			$accessFiles | ForEach-Object { Remove-Item -Force -ErrorAction SilentlyContinue $_ }
		}
		Write-Line 'Done.'
	} elseif ($WhatIfPreference) {
		Write-Line 'Dry run: nothing changed.'
	} else {
		Write-Line 'Nothing changed.'
	}
}

foreach ($plan in $plans) {
	if ($null -ne $plan.App) {
		Write-Line ($plan.Definition.ClientIdLine -f (Get-Field $plan.App 'appId'))
	}
}
