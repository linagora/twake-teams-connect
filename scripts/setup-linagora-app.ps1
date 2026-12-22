#Requires -Version 7.4

<#
.SYNOPSIS
Creates the LINAGORA app every bridge of the platform acts through, or finds it, and gives an
environment a certificate of its own.

.DESCRIPTION
Creates in LINAGORA's tenant the multi-tenant Microsoft Entra app the platform's bridges act through
(ADR 0010), with the six delegated permissions of the bridge's sign-in, or finds it. Then it adds the
environment's redirect URIs, the bridges' sign-in callback and the two callbacks of a tenant's
connection, and a certificate of the environment's own, whose private key goes to the environment's
OpenBao alone, before Entra receives the certificate, and never to a file, an argument or the output.

Sign in first, in a terminal of your own, to Azure's command line with an account that is an
Application Administrator or a Cloud Application Administrator in LINAGORA's tenant,
az login --tenant <tenant id> --allow-no-subscriptions, and to OpenBao's, bao login -method=oidc, in
the environment's namespace. Run it with -WhatIf first: the dry run reads only, and lists every
change. A run changes nothing that is already done. The script prints the app's client id, and no
secret.

.PARAMETER TenantId
LINAGORA's tenant, which Azure's command line is signed in to.

.PARAMETER Environment
The environment, such as dev, staging, production, or contract for the contract suite's runs, which
names its certificate.

.PARAMETER PublicUrl
The environment's public address, the platform's PLATFORM_PUBLIC_URL in HTTPS, or http://localhost
for the contract suite's runs: its /signin/callback, and, for an address in HTTPS, its
/connect/consent/callback and /connect/signin/callback, become redirect URIs of the app.

.PARAMETER OpenBaoNamespace
The environment's OpenBao namespace.

.PARAMETER OpenBaoPath
The secret, in OpenBao's KV store, that the environment reads its secrets from.

.PARAMETER OpenBaoKeyPrefix
What precedes BRIDGE_MICROSOFT_CLIENT_CERTIFICATE and BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY in that
secret's keys.

.PARAMETER OpenBaoAddress
OpenBao's address, BAO_ADDR's by default.

.PARAMETER OpenBaoMount
The KV store's mount.

.PARAMETER AppId
The app's client id, to find it by its id when the tenant has more than one app of its name.

.EXAMPLE
./setup-linagora-app.ps1 -TenantId <tenant id> -Environment dev -PublicUrl https://teams-connect-platform.example.org -OpenBaoNamespace <namespace> -OpenBaoPath <path> -OpenBaoKeyPrefix <prefix> -WhatIf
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
	[guid] $AppId
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$DisplayName = 'Twake Teams Connect'
$GraphAppId = '00000003-0000-0000-c000-000000000000'
# The six delegated permissions of the bridge's sign-in (SIGN_IN_SCOPES in src/product/port.ts) and no
# other: a tenant admin's consent to the app grants what it declares, and a tenant admin consents to
# Files.Read.All and User.ReadBasic.All apart, by choice (docs/setup-m365.md).
$BridgeScopes = @('User.Read', 'offline_access', 'Chat.Read', 'ChatMessage.Send', 'Chat.Create', 'ChatMember.ReadWrite')
$MultiTenant = 'AzureADMultipleOrgs'
# A certificate within this many days of its end gets a successor, which the environment's next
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
if ([string]::IsNullOrWhiteSpace($OpenBaoAddress)) {
	throw "Give OpenBao's address with -OpenBaoAddress, or in BAO_ADDR."
}

# What a run makes of an app: how it finds the app and what it gives it. The functions below take the
# definition of the app they work on. GivenAppId is the client id given on the command line, if any.
# The OpenBao keys are the names of the secret's keys that hold the certificate and its private key.
$LinagoraDefinition = [pscustomobject]@{
	DisplayName           = $DisplayName
	GivenAppId            = $AppId
	Scopes                = $BridgeScopes
	RedirectUris          = $WantedRedirectUris
	CertificateName       = "$DisplayName $Environment"
	OpenBaoCertificateKey = "${OpenBaoKeyPrefix}BRIDGE_MICROSOFT_CLIENT_CERTIFICATE"
	OpenBaoPrivateKeyKey  = "${OpenBaoKeyPrefix}BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY"
}

enum ChangeKind {
	CreateApplication
	MakeMultiTenant
	AddRedirectUri
	DeclarePermissions
	AddCertificate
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

# Reading the secret is not enough: a key OpenBao lets this shell write but not read would look
# missing, and every run would make another certificate.
function Assert-OpenBaoAccess {
	$answer = Invoke-Bao @('token', 'capabilities') @("$OpenBaoMount/data/$OpenBaoPath")
	$allowed = @(if ($null -ne $answer) { $answer.Trim() -split ',\s*' })
	if (-not ($allowed -contains 'root' -or ($allowed -contains 'read' -and $allowed -contains 'patch'))) {
		throw "OpenBao does not let this shell read and patch $OpenBaoSecret`: sign in to it, bao login -method=oidc."
	}
}

function Find-App($Definition) {
	if ($Definition.GivenAppId) {
		return Invoke-Az @('ad', 'app', 'show', '--id', $Definition.GivenAppId.ToString())
	}
	$found = @(Invoke-Az @('ad', 'app', 'list', '--display-name', $Definition.DisplayName) |
			Where-Object { (Get-Field $_ 'displayName') -eq $Definition.DisplayName })
	if ($found.Count -gt 1) {
		throw "The tenant has $($found.Count) apps named $($Definition.DisplayName): give the platform's with -AppId."
	}
	return $found | Select-Object -First 1
}

# The app's requiredResourceAccess, with Microsoft Graph's entry made of the app's permissions alone,
# as Graph's ids name them, and the other resources' entries as they are.
function Get-RequiredAccess($App, $GraphScopes, $Definition) {
	$scopeIds = foreach ($scope in $Definition.Scopes) {
		$found = $GraphScopes | Where-Object { (Get-Field $_ 'value') -eq $scope }
		if ($null -eq $found) { throw "Microsoft Graph declares no delegated permission $scope." }
		$found.id
	}
	$others = @((Get-List $App 'requiredResourceAccess') | Where-Object { (Get-Field $_ 'resourceAppId') -ne $GraphAppId })
	return @($others) + @([ordered]@{
			resourceAppId  = $GraphAppId
			resourceAccess = @($scopeIds | ForEach-Object { [ordered]@{ id = $_; type = 'Scope' } })
		})
}

# The Graph permissions the app declares, by name, an application permission or an unknown one by its
# type and id.
function Get-DeclaredScopeList($App, $GraphScopes) {
	$graph = (Get-List $App 'requiredResourceAccess') | Where-Object { (Get-Field $_ 'resourceAppId') -eq $GraphAppId } |
		Select-Object -First 1
	$names = foreach ($access in (Get-List $graph 'resourceAccess')) {
		$scope = $GraphScopes | Where-Object { (Get-Field $_ 'id') -eq (Get-Field $access 'id') }
		if ((Get-Field $access 'type') -eq 'Scope' -and $null -ne $scope) { $scope.value }
		else { "$(Get-Field $access 'type') $(Get-Field $access 'id')" }
	}
	return @($names | Sort-Object)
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

# Graph gives a key credential's identifier, the certificate's thumbprint unless given otherwise, as a
# binary value (keyCredential resource, updated 2026-04-20, read 2026-12-19), which it writes in base64
# as it writes the certificate's own bytes: the first run against Entra checks it, when the next one
# changes nothing.
function ConvertTo-Thumbprint([string]$Identifier) {
	try {
		return [Convert]::ToHexString([Convert]::FromBase64String($Identifier))
	} catch {
		return ''
	}
}

function Test-CertificateInPlace($ListedCertificates, $Stored, $Definition) {
	if ($null -eq $Stored -or $Stored.NotAfter -le [DateTimeOffset]::UtcNow.AddDays($RenewalMarginDays)) { return $false }
	$listed = @($ListedCertificates | Where-Object {
			(Get-Field $_ 'displayName') -eq $Definition.CertificateName -and
			(ConvertTo-Thumbprint (Get-Field $_ 'customKeyIdentifier')) -eq $Stored.Thumbprint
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

# Makes a change to its app, and keeps the app as it is then in the plan, for the changes after it.
function Invoke-Change([Change]$Change) {
	$plan = $Change.Plan
	$definition = $plan.Definition
	switch ($Change.Kind) {
		CreateApplication {
			$plan.App = Invoke-Az (@(
					'ad', 'app', 'create', '--display-name', $definition.DisplayName, '--sign-in-audience', $MultiTenant,
					'--web-redirect-uris') + $definition.RedirectUris + @('--required-resource-accesses', "@$($plan.AccessFile)"))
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
	}
}

function Format-RedirectUris([string[]]$Uris) {
	return "redirect URI$(if ($Uris.Count -gt 1) { 's' }) $($Uris -join ', ')"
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
				"Create the multi-tenant app $($Definition.DisplayName), with the six delegated permissions of the bridge's sign-in and the $(Format-RedirectUris $Definition.RedirectUris)", $plan))
	} else {
		if ((Get-Field $App 'signInAudience') -ne $MultiTenant) {
			$plan.Changes.Add([Change]::new('MakeMultiTenant', 'Make the app multi-tenant', $plan))
		}
		$missingRedirectUris = @($Definition.RedirectUris | Where-Object { $plan.RedirectUris -notcontains $_ })
		if ($missingRedirectUris.Count -gt 0) {
			$plan.Changes.Add([Change]::new('AddRedirectUri', "Add the $(Format-RedirectUris $missingRedirectUris)", $plan))
		}
		$declared = @(Get-DeclaredScopeList $App $GraphScopes)
		if (($declared -join ' ') -ne (($Definition.Scopes | Sort-Object) -join ' ')) {
			$current = if ($declared.Count -gt 0) { $declared -join ', ' } else { 'none' }
			$plan.Changes.Add([Change]::new('DeclarePermissions',
					"Declare the six delegated permissions of the bridge's sign-in, $($Definition.Scopes -join ' '), in place of: $current", $plan))
		}
	}
	if (-not (Test-CertificateInPlace $listedCertificates $stored $Definition)) {
		$plan.Changes.Add([Change]::new('AddCertificate',
				"Add the certificate $($Definition.CertificateName), valid one year, whose private key goes to OpenBao, $OpenBaoSecret", $plan))
	}
	return $plan
}

$account = Invoke-Az @('account', 'show')
if ((Get-Field $account 'tenantId') -ne $TenantId.ToString()) {
	throw "Azure's command line is signed in to the tenant $(Get-Field $account 'tenantId'): sign in to LINAGORA's, az login --tenant $TenantId --allow-no-subscriptions."
}
Assert-OpenBaoAccess

$linagoraApp = Find-App $LinagoraDefinition
$graphScopes = Get-List (Invoke-Az @('ad', 'sp', 'show', '--id', $GraphAppId)) 'oauth2PermissionScopes'
$plan = Get-AppPlan $LinagoraDefinition $linagoraApp $graphScopes
$changes = $plan.Changes

if ($changes.Count -eq 0) {
	Write-Line 'Nothing to change.'
} else {
	Write-Line "Changes in the tenant ${TenantId}:"
	$changes | ForEach-Object { Write-Line $_.Line }
	if ($PSCmdlet.ShouldProcess("$DisplayName in $TenantId", "Make the $($changes.Count) changes listed")) {
		$plan.AccessFile = Join-Path ([System.IO.Path]::GetTempPath()) "linagora-app-access-$([guid]::NewGuid()).json"
		Set-Content -Path $plan.AccessFile -Value (ConvertTo-Json -InputObject @($plan.RequiredAccess) -Depth 5)
		try {
			foreach ($change in $changes) {
				try {
					Invoke-Change $change
				} catch {
					$what = $change.Line.Substring(0, 1).ToLower() + $change.Line.Substring(1)
					throw [System.Management.Automation.ErrorRecord]::new(
						[System.Exception]::new(
							"Could not ${what}: $($_.Exception.Message) Run the script again: it makes only the changes still to make.",
							$_.Exception),
						'ChangeFailed', 'InvalidOperation', $change)
				}
			}
		} finally {
			Remove-Item -Force $plan.AccessFile
		}
		Write-Line 'Done.'
	} elseif ($WhatIfPreference) {
		Write-Line 'Dry run: nothing changed.'
	} else {
		Write-Line 'Nothing changed.'
	}
}

if ($null -ne $plan.App) {
	Write-Line "The app's client id: $(Get-Field $plan.App 'appId'), for bridgeMicrosoftClientId in the platform's values."
}
