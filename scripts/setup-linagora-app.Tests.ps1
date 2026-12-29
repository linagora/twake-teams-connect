#Requires -Modules @{ ModuleName = 'Pester'; ModuleVersion = '5.0' }

# Runs the platform admin's script against LINAGORA's tenant and an OpenBao held in memory, in place
# of Azure's and OpenBao's command lines, which CI does not install: functions of those names answer
# each call from them.

BeforeAll {
	$script:SetupScript = Join-Path $PSScriptRoot 'setup-linagora-app.ps1'

	# The six delegated permissions of the bridge's sign-in, as the bridge asks for them
	# (src/product/port.ts).
	$portSource = Get-Content -Raw (Join-Path $PSScriptRoot '../src/product/port.ts')
	$list = [regex]::Match($portSource, 'export const SIGN_IN_SCOPES = \[([^\]]*)\]').Groups[1].Value
	$script:BridgeScopes = @([regex]::Matches($list, "'([^']+)'") | ForEach-Object { $_.Groups[1].Value } | Sort-Object)

	$script:TenantId = '7c1f2e3d-4b5a-4c6d-8e7f-9a0b1c2d3e4f'
	$script:Dev = @{
		Environment      = 'dev'
		PublicUrl        = 'https://teams-connect-platform.dev.example.org'
		OpenBaoAddress   = 'https://openbao.example.org'
		OpenBaoNamespace = 'twake/dev'
		OpenBaoPath      = 'cicd'
		OpenBaoKeyPrefix = 'TWAKE_TEAMS_CONNECT_PLATFORM_'
	}

	# The redirect URIs an address gets: the bridges' sign-in callback, then the two callbacks of a
	# tenant's connection, as the platform's code names them (src/platform/connections/microsoft.ts).
	$connectionSource = Get-Content -Raw (Join-Path $PSScriptRoot '../src/platform/connections/microsoft.ts')
	$connectionPaths = @([regex]::Matches($connectionSource, "makeUrlUnder\(publicUrl, '([^']+)'\)") | ForEach-Object { "/$($_.Groups[1].Value)" })
	$script:DevRedirectUris = @(@('/signin/callback') + $connectionPaths | ForEach-Object { "$($script:Dev.PublicUrl)$_" })

	# The onboarding app's redirect URI is the callback of the session's sign-in, whose token does the
	# tenant setup, built as the platform builds the connection's sign-in callback.
	$signInPath = [regex]::Match($connectionSource,
		"makeSignInRedirectUri\(publicUrl: string\): string \{\s*return makeUrlUnder\(publicUrl, '([^']+)'\)").Groups[1].Value
	$script:SessionRedirectPath = "/$signInPath"
	$script:DevSessionRedirectUris = @("$($script:Dev.PublicUrl)$($script:SessionRedirectPath)")
	$script:OnboardingName = 'Twake Teams Connect onboarding'
	# The delegated permissions of the tenant setup, the least privileged ones of its Graph calls
	# (docs/research/2026-12-22-onboarding-automation.md; the deletion of a guest account, a run of
	# 2026-12-23, docs/test-report.md), by what each is for.
	$script:OnboardingScopes = @(
		'User.Read'                            # the organization's read, as the sign-in does
		'User.ReadBasic.All'                   # find an account by its address
		'Application.Read.All'                 # read the LINAGORA app's service principal, to assign it
		'Application.ReadWrite.All'            # require assignment, create that service principal
		'AppRoleAssignment.ReadWrite.All'      # assign the account
		'DelegatedPermissionGrant.ReadWrite.All' # grant the LINAGORA app its permissions for the whole tenant
		'User.Invite.All'                      # invite a guest account
		'User.DeleteRestore.All'               # delete a guest account
	)
	# What the script declared for the onboarding app before the eight, which an environment registered
	# earlier still declares beside the team's permissions: no grant, and User.ReadWrite.All to delete a
	# guest account.
	$script:EarlierOnboardingScopes = @(
		'User.Read', 'User.ReadBasic.All', 'User.Invite.All', 'User.ReadWrite.All', 'Application.Read.All',
		'Application.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All'
	)
	# The permissions of a team, which an onboarding app registered with the earlier ten declares.
	$script:TeamScopes = @('Team.Create', 'TeamMember.Read.All', 'TeamMember.ReadWriteNonOwnerRole.All')
	$script:Staging = @{
		Environment      = 'staging'
		PublicUrl        = 'https://teams-connect-platform.staging.example.org'
		OpenBaoAddress   = 'https://openbao.example.org'
		OpenBaoNamespace = 'twake/staging'
		OpenBaoPath      = 'apps'
	}
	$script:DevKeys = @{
		Certificate = 'TWAKE_TEAMS_CONNECT_PLATFORM_BRIDGE_MICROSOFT_CLIENT_CERTIFICATE'
		PrivateKey  = 'TWAKE_TEAMS_CONNECT_PLATFORM_BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY'
	}
	# The onboarding app's keys are not the bridges' (BRIDGE_ settings reach every bridge).
	$script:DevOnboardingKeys = @{
		Certificate = 'TWAKE_TEAMS_CONNECT_PLATFORM_ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE'
		PrivateKey  = 'TWAKE_TEAMS_CONNECT_PLATFORM_ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY'
	}

	# The Teams Store's app: the address of its tab, whose domain Entra wants in lowercase, and the scope
	# that the notification service asks of a Teams token.
	$script:TabName = 'Twake Chat tab'
	$script:Tab = @{ TabUrl = 'https://Chat.Example.org/teams?client=teams' }
	$tokenSource = Get-Content -Raw (Join-Path $PSScriptRoot '../src/notification-service/product/teams-token.ts')
	$script:TabScope = [regex]::Match($tokenSource, "export const TEAMS_TOKEN_SCOPE = '([^']+)'").Groups[1].Value
	# Teams for desktop and mobile, and Teams on the web (docs/setup-m365.md, "Its Microsoft Entra app").
	$script:TeamsClients = @('1fec8e78-bce4-4aaf-ab1b-5451cc387264', '5e3ce6c0-2b1f-4285-8d4b-75ee78787346')
	# Not the bridges' either: the platform hands them every BRIDGE_ setting.
	$script:TabSecretKey = 'TWAKE_TEAMS_CONNECT_PLATFORM_NOTIFICATION_SERVICE_MICROSOFT_CLIENT_SECRET'
	# The scope first, then the clients authorized for it.
	$script:TabEvents = @(
		'az ad app create Twake Chat tab', 'az rest PATCH Twake Chat tab', 'az rest PATCH Twake Chat tab'
		'az ad sp create Twake Chat tab', 'az rest addPassword Twake Chat tab', 'bao kv patch'
	)

	# LINAGORA's tenant and OpenBao in memory. A module keeps their state in its own scope, which the
	# functions standing for the command lines reach from inside the script under test.
	New-Module -Name FakeLinagora -ScriptBlock {
		$script:State = $null

		function Initialize-Fake([string]$TenantId) {
			$script:State = @{
				SignedInTenant           = $TenantId
				# The identities that Graph lists for the signed-in account: a work account's, by default.
				SignedInIdentities       = @(@{ signInType = 'userPrincipalName'; issuer = 'linagora.example.org'; issuerAssignedId = 'admin@linagora.example.org' })
				Apps                     = [System.Collections.Generic.List[hashtable]]::new()
				# The apps, by client id, whose service principal the tenant holds.
				ServicePrincipals        = [System.Collections.Generic.List[string]]::new()
				# The client secrets that Entra made, which it gives once.
				ClientSecrets            = [System.Collections.Generic.List[string]]::new()
				# Microsoft Graph's delegated permissions, each with an id of its own.
				GraphScopes              = @(
					'User.Read', 'offline_access', 'Chat.Read', 'ChatMessage.Send', 'Chat.Create', 'ChatMember.ReadWrite',
					'Files.Read.All', 'User.ReadBasic.All', 'Chat.ReadWrite',
					'User.Invite.All', 'User.DeleteRestore.All', 'Application.Read.All', 'Application.ReadWrite.All',
					'AppRoleAssignment.ReadWrite.All', 'DelegatedPermissionGrant.ReadWrite.All',
					# Permissions the onboarding app must not hold, listed beside the others as Graph lists them.
					'User.ReadWrite.All', 'Team.Create', 'TeamMember.Read.All', 'TeamMember.ReadWriteNonOwnerRole.All',
					'Directory.ReadWrite.All', 'User.Read.All', 'Team.ReadBasic.All', 'TeamMember.ReadWrite.All'
				) | ForEach-Object { @{ value = $_; id = [guid]::NewGuid().ToString() } }
				# Entra answers that it does not find the app, to this many credential resets.
				RefusedCredentialResets  = 0
				# And to this many of each other command, by its name in the events.
				Refusals                 = @{}
				# OpenBao's secrets, by "<namespace>/<mount>/<path>", then by key.
				Bao                      = @{}
				BaoCapabilities          = 'create, read, update, patch, delete, list'
				BaoRefusesWrites         = $false
				# Each change, in order, as its command's first words, and the name of the app it changes.
				Events                   = [System.Collections.Generic.List[string]]::new()
				# Everything that left the script: the command lines' arguments, the files Azure's read,
				# what OpenBao's read on its standard input, and what the script wrote to files.
				AzInputs                 = [System.Collections.Generic.List[string]]::new()
				BaoWrites                = [System.Collections.Generic.List[hashtable]]::new()
				FileWrites               = [System.Collections.Generic.List[string]]::new()
				CertificateFiles         = [System.Collections.Generic.List[string]]::new()
			}
		}

		function Get-Fake { $script:State }

		function Add-FileWrite([string]$Text) { $script:State.FileWrites.Add($Text) }

		function Get-Option([object[]]$Arguments, [string]$Name) {
			$index = [array]::IndexOf($Arguments, $Name)
			if ($index -lt 0) { return $null }
			return $Arguments[$index + 1]
		}

		# The values after an option, up to the next option.
		function Get-OptionValueList([object[]]$Arguments, [string]$Name) {
			$index = [array]::IndexOf($Arguments, $Name)
			if ($index -lt 0) { return $null }
			$values = @()
			for ($i = $index + 1; $i -lt $Arguments.Count -and -not "$($Arguments[$i])".StartsWith('--'); $i++) {
				$values += $Arguments[$i]
			}
			return , $values
		}

		function Read-AzFile([string]$Value) {
			$text = Get-Content -Raw $Value.Substring(1)
			$script:State.AzInputs.Add($text)
			return $text
		}

		function Send-Answer([int]$Exit, $Value = $null) {
			$global:LASTEXITCODE = $Exit
			if ($null -ne $Value) { ConvertTo-Json -InputObject $Value -Depth 10 }
		}

		function Find-FakeApp([string]$Id) {
			return $script:State.Apps | Where-Object { $_.appId -eq $Id -or $_.id -eq $Id } | Select-Object -First 1
		}

		# Whether Entra refuses the command this time, as it does while it does not find the app.
		function Test-Refused([string]$Command) {
			if ([int]$script:State.Refusals[$Command] -le 0) { return $false }
			$script:State.Refusals[$Command]--
			return $true
		}

		# What Graph does with a request on an app, which Azure's command line sends as it is: it answers
		# nothing to a change (204), and gives a client secret in the answer to addPassword alone, where the
		# app lists its first three characters.
		function Invoke-FakeGraphWrite([object[]]$Arguments) {
			$target = (Get-Option $Arguments '--url') -replace '^https://graph\.microsoft\.com/v1\.0/applications/', '' -split '/'
			$name = if ($target.Count -gt 1) { $target[1] } else { Get-Option $Arguments '--method' }
			$body = Read-AzFile (Get-Option $Arguments '--body') | ConvertFrom-Json -AsHashtable
			if (Test-Refused "az rest $name") { return Send-Answer 1 }
			$app = Find-FakeApp $target[0]
			$answer = $null
			switch ($name) {
				'PATCH' {
					# Entra authorizes a client in advance for a scope that the app holds before the request alone
					# (run of 2026-12-28).
					$held = @($app.api.oauth2PermissionScopes | ForEach-Object { $_.id })
					$asked = @($body.api.preAuthorizedApplications | ForEach-Object { $_.delegatedPermissionIds })
					if (@($asked | Where-Object { $held -notcontains $_ }).Count -gt 0) { return Send-Answer 1 }
					foreach ($property in $body.Keys) { $app[$property] = $body[$property] }
				}
				'addPassword' {
					$secret = "$([guid]::NewGuid().ToString('N').Substring(0, 3))8Q~$([guid]::NewGuid().ToString('N'))"
					$script:State.ClientSecrets.Add($secret)
					$credential = @{
						keyId       = [guid]::NewGuid().ToString()
						displayName = $body.passwordCredential.displayName
						endDateTime = $body.passwordCredential.endDateTime
						hint        = $secret.Substring(0, 3)
						secretText  = $null
					}
					$app.passwordCredentials = @($app.passwordCredentials | Where-Object { $null -ne $_ }) + @($credential)
					$answer = $credential.Clone()
					$answer.secretText = $secret
				}
				'removePassword' {
					$app.passwordCredentials = @($app.passwordCredentials | Where-Object { $_.keyId -ne $body.keyId })
				}
				default { throw "The fake Graph has no answer for: $name" }
			}
			$script:State.Events.Add("az rest $name $($app.displayName)")
			return Send-Answer 0 $answer
		}

		function Invoke-FakeAz([object[]]$Arguments) {
			$script:State.AzInputs.Add($Arguments -join ' ')
			$command = ($Arguments | Where-Object { -not "$_".StartsWith('--') } | Select-Object -First 4) -join ' '
			switch -Wildcard ($command) {
				'account show*' { return Send-Answer 0 @{ tenantId = $script:State.SignedInTenant } }
				'rest GET https://graph.microsoft.com/v1.0/me?$select=identities*' {
					return Send-Answer 0 @{ identities = @($script:State.SignedInIdentities) }
				}
				'rest PATCH https://graph.microsoft.com/v1.0/applications/*' { return Invoke-FakeGraphWrite $Arguments }
				'rest POST https://graph.microsoft.com/v1.0/applications/*' { return Invoke-FakeGraphWrite $Arguments }
				'ad sp list*' {
					$id = [regex]::Match((Get-Option $Arguments '--filter'), "^appId eq '([^']+)'$").Groups[1].Value
					return Send-Answer 0 @($script:State.ServicePrincipals | Where-Object { $_ -eq $id } | ForEach-Object { @{ appId = $_ } })
				}
				'ad sp create*' {
					if (Test-Refused 'az ad sp create') { return Send-Answer 1 }
					$app = Find-FakeApp (Get-Option $Arguments '--id')
					$script:State.ServicePrincipals.Add($app.appId)
					$script:State.Events.Add("az ad sp create $($app.displayName)")
					return Send-Answer 0 @{ appId = $app.appId }
				}
				'ad app list*' {
					# Azure's command line filters on startswith(displayName, ...): the apps whose name
					# begins with the one given (azure-cli, role/custom.py, read 2026-12-22).
					$name = Get-Option $Arguments '--display-name'
					return Send-Answer 0 @($script:State.Apps |
							Where-Object { $_.displayName.StartsWith($name, [System.StringComparison]::OrdinalIgnoreCase) })
				}
				'ad app show*' {
					$app = Find-FakeApp (Get-Option $Arguments '--id')
					if ($null -eq $app) { return Send-Answer 3 }
					return Send-Answer 0 $app
				}
				'ad sp show*' {
					return Send-Answer 0 @{ appId = '00000003-0000-0000-c000-000000000000'; oauth2PermissionScopes = $script:State.GraphScopes }
				}
				'ad app credential list*' {
					return Send-Answer 0 @((Find-FakeApp (Get-Option $Arguments '--id')).keyCredentials)
				}
				'ad app create*' {
					$uris = Get-OptionValueList $Arguments '--web-redirect-uris'
					$app = @{
						appId                  = [guid]::NewGuid().ToString()
						id                     = [guid]::NewGuid().ToString()
						displayName            = Get-Option $Arguments '--display-name'
						signInAudience         = Get-Option $Arguments '--sign-in-audience'
						web                    = @{ redirectUris = @($uris | Where-Object { $null -ne $_ }) }
						requiredResourceAccess = @(Read-AzFile (Get-Option $Arguments '--required-resource-accesses') |
								ConvertFrom-Json -AsHashtable)
						keyCredentials         = @()
					}
					$script:State.Apps.Add($app)
					$script:State.Events.Add("az ad app create $($app.displayName)")
					return Send-Answer 0 $app
				}
				'ad app update*' {
					$app = Find-FakeApp (Get-Option $Arguments '--id')
					$audience = Get-Option $Arguments '--sign-in-audience'
					if ($null -ne $audience) { $app.signInAudience = $audience }
					$uris = Get-OptionValueList $Arguments '--web-redirect-uris'
					if ($null -ne $uris) { $app.web = @{ redirectUris = @($uris) } }
					$access = Get-Option $Arguments '--required-resource-accesses'
					if ($null -ne $access) { $app.requiredResourceAccess = @(Read-AzFile $access | ConvertFrom-Json -AsHashtable) }
					$script:State.Events.Add("az ad app update $($app.displayName)")
					return Send-Answer 0
				}
				'ad app credential reset*' {
					if ($script:State.RefusedCredentialResets -gt 0) {
						$script:State.RefusedCredentialResets--
						return Send-Answer 3
					}
					$app = Find-FakeApp (Get-Option $Arguments '--id')
					$file = Get-Option $Arguments '--cert'
					$script:State.CertificateFiles.Add($file.Substring(1))
					$certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem((Read-AzFile $file))
					$credential = @{
						displayName         = Get-Option $Arguments '--display-name'
						# Graph lists the identifier in hexadecimal, as the run of 2026-12-25 read it, though its
						# page gives the property as a binary value.
						customKeyIdentifier = $certificate.Thumbprint
						endDateTime         = Get-Option $Arguments '--end-date'
						type                = 'AsymmetricX509Cert'
						usage               = 'Verify'
					}
					$kept = @(if ($Arguments -contains '--append') { $app.keyCredentials })
					$app.keyCredentials = $kept + @($credential)
					$script:State.Events.Add("az ad app credential reset $($app.displayName)")
					return Send-Answer 0 @{ appId = $app.appId; tenant = $script:State.SignedInTenant }
				}
				default { throw "The fake tenant has no answer for: az $command" }
			}
		}

		function Invoke-FakeBao([object[]]$Arguments, [string]$Stdin) {
			$namespace = ($Arguments | Where-Object { "$_".StartsWith('-namespace=') }) -replace '^-namespace=', ''
			$mount = ($Arguments | Where-Object { "$_".StartsWith('-mount=') }) -replace '^-mount=', ''
			$rest = @($Arguments | Where-Object { -not "$_".StartsWith('-') })
			$command = "$($rest[0]) $($rest[1])"
			$secret = "$namespace/$mount/$($rest[2])"
			switch ($command) {
				'token capabilities' {
					$global:LASTEXITCODE = 0
					return $script:State.BaoCapabilities
				}
				'kv get' {
					$field = ($Arguments | Where-Object { "$_".StartsWith('-field=') }) -replace '^-field=', ''
					$data = $script:State.Bao[$secret]
					if ($null -eq $data -or -not $data.ContainsKey($field)) {
						$global:LASTEXITCODE = 2
						return
					}
					$global:LASTEXITCODE = 0
					return $data[$field]
				}
				'kv patch' {
					$script:State.BaoWrites.Add(@{ Arguments = @($Arguments); Stdin = $Stdin })
					if ($script:State.BaoRefusesWrites) {
						$global:LASTEXITCODE = 2
						return
					}
					if (-not $script:State.Bao.ContainsKey($secret)) { $script:State.Bao[$secret] = @{} }
					# OpenBao reads the keys and their values as JSON for an argument that is - alone, and keeps
					# the standard input as it is, its last end of line included, for KEY=- (openbao 2.7.3, tried
					# on 2026-12-27).
					if ($Arguments[-1] -eq '-') {
						$given = $Stdin | ConvertFrom-Json -AsHashtable
						foreach ($key in $given.Keys) { $script:State.Bao[$secret][$key] = $given[$key] }
					} else {
						foreach ($pair in $rest[3..($rest.Count - 1)]) {
							$key, $value = $pair -split '=', 2
							$script:State.Bao[$secret][$key] = if ($value -eq '-') { $Stdin } else { $value }
						}
					}
					$script:State.Events.Add('bao kv patch')
					$global:LASTEXITCODE = 0
					return "== Secret Path ==`n$secret"
				}
				default { throw "The fake OpenBao has no answer for: bao $command" }
			}
		}

		Export-ModuleMember -Function Initialize-Fake, Get-Fake, Add-FileWrite, Invoke-FakeAz, Invoke-FakeBao
	} | Import-Module

	# Runs the script for an environment, and returns the lines it shows and everything else it writes,
	# its other streams included.
	function Invoke-Setup([hashtable]$Environment = $script:Dev, [hashtable]$Arguments = @{}) {
		$all = & $script:SetupScript -TenantId $script:TenantId @Environment @Arguments *>&1
		@{
			Lines  = @($all | Where-Object { $_ -is [System.Management.Automation.InformationRecord] } |
				ForEach-Object { "$($_.MessageData)" })
			Output = @($all | Where-Object { $_ -isnot [System.Management.Automation.InformationRecord] } |
				ForEach-Object { "$_" })
		}
	}

	function Get-AppNamed([string]$Name) {
		return (Get-Fake).Apps | Where-Object { $_.displayName -eq $Name } | Select-Object -First 1
	}

	# The names of the Graph permissions the app declares, in order.
	function Get-DeclaredScopeList($App) {
		$graph = $App.requiredResourceAccess | Where-Object { $_.resourceAppId -eq '00000003-0000-0000-c000-000000000000' }
		$names = foreach ($access in $graph.resourceAccess) {
			$access.type | Should -Be 'Scope'
			((Get-Fake).GraphScopes | Where-Object { $_.id -eq $access.id }).value
		}
		return @($names | Sort-Object)
	}

	function Get-StoredSecret([hashtable]$Environment) {
		return (Get-Fake).Bao["$($Environment.OpenBaoNamespace)/secret/$($Environment.OpenBaoPath)"]
	}

	# The environment's certificate and private key of an app, the bridges' unless the owner is given, as
	# OpenBao holds them: building the pair fails when the key is not the certificate's.
	function Get-StoredPair([hashtable]$Environment, [string]$Owner = 'BRIDGE') {
		$secret = Get-StoredSecret $Environment
		$prefix = if ($Environment.ContainsKey('OpenBaoKeyPrefix')) { $Environment.OpenBaoKeyPrefix } else { '' }
		return [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem(
			$secret["${prefix}${Owner}_MICROSOFT_CLIENT_CERTIFICATE"], $secret["${prefix}${Owner}_MICROSOFT_CLIENT_PRIVATE_KEY"])
	}

	# The private key reaches OpenBao on its standard input alone: no part of it is in the command line's
	# arguments, in what Azure's command line reads, in a file the script writes or in a line it shows.
	# Any part of the key's body would show where the key went.
	function Assert-KeyReachedOpenBaoAlone($Run, [hashtable]$Write, [string]$KeyName, [hashtable]$Environment) {
		$Write.Arguments | Should -Contain "$KeyName=-"
		$body = ((Get-StoredSecret $Environment)[$KeyName] -split "`n" | Where-Object { $_ -notmatch '-----' }) -join ''
		$part = $body.Substring([int]($body.Length / 2), 40)
		$Write.Stdin -replace "`n", '' | Should -Match ([regex]::Escape($part))
		Assert-ShownNowhere $part ($Run.Lines + $Run.Output)
	}

	# No argument of a command line, nothing Azure's reads, no file the script writes and no text it shows
	# holds that part of a secret.
	function Assert-ShownNowhere([string]$Part, [string[]]$Shown) {
		$fake = Get-Fake
		$arguments = $fake.BaoWrites | ForEach-Object { $_.Arguments }
		foreach ($texts in $arguments, $fake.AzInputs, $fake.FileWrites, $Shown) {
			($texts -join '') -replace "`n", '' | Should -Not -Match ([regex]::Escape($Part))
		}
	}

	# Teams' two clients, and no other, hold the scope of the tab's app in advance.
	function Assert-TeamsClientsAlone([hashtable]$App) {
		$scope = $App.api.oauth2PermissionScopes | Where-Object { $_.value -ceq $script:TabScope }
		$clients = $App.api.preAuthorizedApplications
		$clients.appId | Sort-Object | Should -Be $script:TeamsClients
		$clients | ForEach-Object { $_.delegatedPermissionIds | Should -Be @($scope.id) }
	}

	# The thumbprint of a certificate the app lists.
	function Get-Thumbprint($Listed) {
		return $Listed.customKeyIdentifier
	}

	# A certificate of the environment's name, and its key, which end in the days given.
	function Build-TestPair([int]$Days) {
		$rsa = [System.Security.Cryptography.RSA]::Create(2048)
		$request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
			'CN=Twake Teams Connect dev', $rsa, [System.Security.Cryptography.HashAlgorithmName]::SHA256,
			[System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
		$now = [DateTimeOffset]::UtcNow
		$certificate = $request.CreateSelfSigned($now.AddDays(-1), $now.AddDays($Days))
		return @{
			CertificatePem = $certificate.ExportCertificatePem()
			PrivateKeyPem  = $rsa.ExportPkcs8PrivateKeyPem()
			Thumbprint     = $certificate.Thumbprint
			NotAfter       = $now.AddDays($Days)
		}
	}

	# The line of a run that says what it declares for the onboarding app, in place of what the app
	# declared.
	function Get-OnboardingDeclaration($Run) {
		$declared = @($Run.Lines | Where-Object { $_.StartsWith('Declare the delegated permissions of the tenant setup, ') })
		$declared.Count | Should -Be 1
		return $declared[0]
	}

	# An app of LINAGORA's name, unless the properties given name another.
	function Add-HandMadeApp([hashtable]$App) {
		$made = @{ appId = [guid]::NewGuid().ToString(); id = [guid]::NewGuid().ToString(); displayName = 'Twake Teams Connect' }
		foreach ($property in $App.Keys) { $made[$property] = $App[$property] }
		(Get-Fake).Apps.Add($made)
		return $made
	}
}

AfterAll {
	Remove-Item Function:\az, Function:\bao -ErrorAction SilentlyContinue
	Remove-Module FakeLinagora
}

Describe 'The platform admin''s script for the LINAGORA app' {
	BeforeEach {
		Initialize-Fake -TenantId $script:TenantId
		# Functions rather than mocks: under the script's strict mode, Pester's mock of a command loses
		# what the script writes on its standard input, the private key.
		function global:az { Invoke-FakeAz $args }
		# PowerShell ends each text that it pipes to a program with an end of line.
		function global:bao { Invoke-FakeBao $args (@($input | ForEach-Object { "$_`n" }) -join '') }
		Mock Start-Sleep { }
		Mock Set-Content { Add-FileWrite "$Value"; & (Get-Command Set-Content -CommandType Cmdlet) @PesterBoundParameters }
	}

	Context 'in a tenant without the app' {
		It 'lists every change in a dry run, and changes nothing' {
			$run = Invoke-Setup -Arguments @{ WhatIf = $true }

			$run.Lines | Should -Contain ("Create the multi-tenant app Twake Teams Connect, with the six delegated permissions of " +
				"the bridge's sign-in and the redirect URIs $($script:DevRedirectUris -join ', ')")
			$run.Lines | Should -Contain ('Add the certificate Twake Teams Connect dev, valid one year, whose private key goes to ' +
				'OpenBao, secret/cicd in twake/dev')
			$run.Lines | Should -Contain ("Create the multi-tenant onboarding app Twake Teams Connect onboarding, with the delegated " +
				"permissions of the tenant setup and the redirect URI $($script:DevSessionRedirectUris -join ', ')")
			$run.Lines | Should -Contain ('Add the certificate Twake Teams Connect onboarding dev, valid one year, whose private key goes ' +
				'to OpenBao, secret/cicd in twake/dev')
			$run.Lines | Should -Contain 'Dry run: nothing changed.'
			(Get-Fake).Events | Should -BeNullOrEmpty
			(Get-Fake).BaoWrites | Should -BeNullOrEmpty
		}

		It "creates the multi-tenant app with the six delegated permissions of the bridge's sign-in and the platform's redirect URIs, then gives the environment a certificate whose private key reaches OpenBao alone, before Entra gets the certificate" {
			$run = Invoke-Setup

			$fake = Get-Fake
			$app = Get-AppNamed 'Twake Teams Connect'
			$app.signInAudience | Should -Be 'AzureADMultipleOrgs'
			$app.web.redirectUris | Should -Be $script:DevRedirectUris
			Get-DeclaredScopeList $app | Should -Be $script:BridgeScopes
			$app.keyCredentials.displayName | Should -Be 'Twake Teams Connect dev'
			$pair = Get-StoredPair $script:Dev
			$pair.HasPrivateKey | Should -BeTrue
			Get-Thumbprint $app.keyCredentials[0] | Should -Be $pair.Thumbprint
			$fake.Events | Should -Be @(
				'az ad app create Twake Teams Connect', 'bao kv patch', 'az ad app credential reset Twake Teams Connect'
				"az ad app create $($script:OnboardingName)", 'bao kv patch', "az ad app credential reset $($script:OnboardingName)"
			)
			$write = $fake.BaoWrites[0]
			$write.Arguments | Should -Contain '-namespace=twake/dev'
			$write.Arguments | Should -Contain '-address=https://openbao.example.org'
			Assert-KeyReachedOpenBaoAlone $run $write $script:DevKeys.PrivateKey $script:Dev
			$fake.CertificateFiles | ForEach-Object { Test-Path $_ | Should -BeFalse }
			$run.Lines | Should -Contain "The app's client id: $($app.appId), for bridgeMicrosoftClientId in the platform's values."
		}

		It "creates the multi-tenant onboarding app apart from the LINAGORA app, with the session's redirect URI alone" {
			Invoke-Setup | Out-Null

			$fake = Get-Fake
			$fake.Apps.Count | Should -Be 2
			$linagora = Get-AppNamed 'Twake Teams Connect'
			$onboarding = Get-AppNamed $script:OnboardingName
			$onboarding.appId | Should -Not -Be $linagora.appId
			$onboarding.signInAudience | Should -Be 'AzureADMultipleOrgs'
			$onboarding.web.redirectUris | Should -Be $script:DevSessionRedirectUris
		}

		It "gives the onboarding app the eight delegated permissions of the tenant setup alone: the grant and the deletion of a guest account come, User.ReadWrite.All does not, and neither do an application permission, offline_access or the access to another resource" {
			Invoke-Setup | Out-Null

			$onboarding = Get-AppNamed $script:OnboardingName
			$declared = Get-DeclaredScopeList $onboarding
			$declared | Should -Be ($script:OnboardingScopes | Sort-Object)
			$declared | Should -Contain 'DelegatedPermissionGrant.ReadWrite.All'
			$declared | Should -Contain 'User.DeleteRestore.All'
			$declared | Should -Not -Contain 'User.ReadWrite.All'
			$declared | Should -Not -Contain 'offline_access'
			@($onboarding.requiredResourceAccess).Count | Should -Be 1
		}

		It "gives the onboarding app a certificate of the environment, as the LINAGORA app has one, whose private key reaches OpenBao alone, in keys of its own, before Entra gets the certificate" {
			$run = Invoke-Setup

			$fake = Get-Fake
			$onboarding = Get-AppNamed $script:OnboardingName
			$onboarding.keyCredentials.displayName | Should -Be 'Twake Teams Connect onboarding dev'
			$pair = Get-StoredPair $script:Dev 'ONBOARDING'
			$pair.HasPrivateKey | Should -BeTrue
			Get-Thumbprint $onboarding.keyCredentials[0] | Should -Be $pair.Thumbprint
			# The LINAGORA app's pair is left as it is, beside the onboarding app's.
			(Get-StoredPair $script:Dev).Thumbprint | Should -Not -Be $pair.Thumbprint
			$write = $fake.BaoWrites[1]
			$write.Arguments | Should -Contain '-namespace=twake/dev'
			$write.Arguments | Should -Not -Contain "$($script:DevKeys.PrivateKey)=-"
			Assert-KeyReachedOpenBaoAlone $run $write $script:DevOnboardingKeys.PrivateKey $script:Dev
			$fake.CertificateFiles | ForEach-Object { Test-Path $_ | Should -BeFalse }
			$run.Lines | Should -Contain ('Add the certificate Twake Teams Connect onboarding dev, valid one year, whose private key goes ' +
				'to OpenBao, secret/cicd in twake/dev')
			$run.Lines | Should -Contain "The onboarding app's client id: $($onboarding.appId), for ONBOARDING_MICROSOFT_CLIENT_ID in the platform's settings."
		}

		It "tries again to give Entra the certificate while Entra does not find the app it has just made" {
			(Get-Fake).RefusedCredentialResets = 2

			$run = Invoke-Setup

			$run.Lines | Should -Contain 'Entra may not find the app yet: trying again in 5 s.'
			Should -Invoke Start-Sleep -Times 2 -Exactly
			Get-Thumbprint (Get-Fake).Apps[0].keyCredentials[0] | Should -Be (Get-StoredPair $script:Dev).Thumbprint
		}

		It "gives the contract suite's runs the localhost redirect URI, and refuses another address in HTTP or one with a path" {
			$contract = $script:Dev.Clone()
			$contract.Environment = 'contract'
			# Entra ignores the port of a localhost redirect URI, which the app then lists without it.
			$contract.PublicUrl = 'http://localhost:3000'

			$inHttp = $script:Dev.Clone()
			$inHttp.PublicUrl = 'http://teams-connect-platform.dev.example.org'
			$withPath = $script:Dev.Clone()
			$withPath.PublicUrl = 'https://teams-connect-platform.dev.example.org/platform'

			Invoke-Setup $contract | Out-Null
			{ Invoke-Setup $inHttp } | Should -Throw '*in HTTPS*'
			{ Invoke-Setup $withPath } | Should -Throw '*public address alone*'

			(Get-Fake).Apps[0].web.redirectUris | Should -Be @('http://localhost/signin/callback')
			(Get-Fake).Apps[0].keyCredentials.displayName | Should -Be 'Twake Teams Connect contract'
			# The runs of the tenant setup catch the session's sign-in on localhost, as the contract suite does.
			(Get-AppNamed $script:OnboardingName).web.redirectUris | Should -Be @("http://localhost$($script:SessionRedirectPath)")
			(Get-AppNamed $script:OnboardingName).keyCredentials.displayName | Should -Be 'Twake Teams Connect onboarding contract'
		}
	}

	Context 'once the app exists' {
		BeforeEach {
			Invoke-Setup | Out-Null
			(Get-Fake).Events.Clear()
		}

		It 'changes nothing on a second run' {
			$run = Invoke-Setup

			$run.Lines | Should -Contain 'Nothing to change.'
			(Get-Fake).Events | Should -BeNullOrEmpty
		}

		It "adds another environment's redirect URIs and a certificate of its own, and keeps the first environment's" {
			Invoke-Setup $script:Staging | Out-Null

			$app = Get-AppNamed 'Twake Teams Connect'
			$app.web.redirectUris | Should -Be @(
				$script:DevRedirectUris
				'https://teams-connect-platform.staging.example.org/signin/callback'
				'https://teams-connect-platform.staging.example.org/connect/consent/callback'
				'https://teams-connect-platform.staging.example.org/connect/signin/callback'
			)
			$app.keyCredentials.displayName | Should -Be @('Twake Teams Connect dev', 'Twake Teams Connect staging')
			Get-Thumbprint $app.keyCredentials[0] | Should -Be (Get-StoredPair $script:Dev).Thumbprint
			Get-Thumbprint $app.keyCredentials[1] | Should -Be (Get-StoredPair $script:Staging).Thumbprint
			$onboarding = Get-AppNamed $script:OnboardingName
			$onboarding.web.redirectUris | Should -Be @(
				$script:DevSessionRedirectUris
				'https://teams-connect-platform.staging.example.org/connect/signin/callback'
			)
			$onboarding.keyCredentials.displayName | Should -Be @('Twake Teams Connect onboarding dev', 'Twake Teams Connect onboarding staging')
			Get-Thumbprint $onboarding.keyCredentials[0] | Should -Be (Get-StoredPair $script:Dev 'ONBOARDING').Thumbprint
			Get-Thumbprint $onboarding.keyCredentials[1] | Should -Be (Get-StoredPair $script:Staging 'ONBOARDING').Thumbprint
			(Get-Fake).Events | Should -Be @(
				'az ad app update Twake Teams Connect', 'bao kv patch', 'az ad app credential reset Twake Teams Connect'
				"az ad app update $($script:OnboardingName)", 'bao kv patch', "az ad app credential reset $($script:OnboardingName)"
			)
		}

		It "adds the two redirect URIs of a tenant's connection to an app that lists the bridges' sign-in callback alone, and nothing else" {
			(Get-Fake).Apps[0].web = @{ redirectUris = @($script:DevRedirectUris[0]) }

			$run = Invoke-Setup -Arguments @{ WhatIf = $true }
			Invoke-Setup | Out-Null

			$run.Lines | Should -Contain "Add the redirect URIs $($script:DevRedirectUris[1..2] -join ', ')"
			(Get-Fake).Apps[0].web.redirectUris | Should -Be $script:DevRedirectUris
			(Get-Fake).Events | Should -Be @('az ad app update Twake Teams Connect')
		}

		It 'gives the environment a new certificate when OpenBao no longer holds the one Entra lists' {
			$before = (Get-StoredPair $script:Dev).Thumbprint
			(Get-StoredSecret $script:Dev).Remove($script:DevKeys.Certificate)

			Invoke-Setup | Out-Null

			$credentials = (Get-Fake).Apps[0].keyCredentials
			$credentials.Count | Should -Be 2
			$after = (Get-StoredPair $script:Dev).Thumbprint
			$after | Should -Not -Be $before
			Get-Thumbprint $credentials[1] | Should -Be $after
		}

		It "gives the environment a new certificate when OpenBao's private key is not the certificate's" {
			(Get-StoredSecret $script:Dev)[$script:DevKeys.PrivateKey] = (Build-TestPair 365).PrivateKeyPem

			Invoke-Setup | Out-Null

			(Get-Fake).Apps[0].keyCredentials.Count | Should -Be 2
			(Get-StoredPair $script:Dev).HasPrivateKey | Should -BeTrue
		}

		It 'gives the environment a successor to a certificate that ends within thirty days' {
			$ending = Build-TestPair 10
			$secret = Get-StoredSecret $script:Dev
			$secret[$script:DevKeys.Certificate] = $ending.CertificatePem
			$secret[$script:DevKeys.PrivateKey] = $ending.PrivateKeyPem
			(Get-Fake).Apps[0].keyCredentials = @(@{
					displayName         = 'Twake Teams Connect dev'
					customKeyIdentifier = $ending.Thumbprint
					endDateTime         = $ending.NotAfter.ToString('o')
				})

			Invoke-Setup | Out-Null

			$credentials = (Get-Fake).Apps[0].keyCredentials
			$credentials.Count | Should -Be 2
			$successor = Get-StoredPair $script:Dev
			$successor.Thumbprint | Should -Not -Be $ending.Thumbprint
			$successor.NotAfter.ToUniversalTime() | Should -BeGreaterThan ([DateTime]::UtcNow.AddDays(360))
			Get-Thumbprint $credentials[1] | Should -Be $successor.Thumbprint
		}

		It 'finds the app by its id when the tenant has another of its name' {
			$id = (Get-Fake).Apps[0].appId
			Add-HandMadeApp @{ signInAudience = 'AzureADMyOrg'; web = @{ redirectUris = @() }; requiredResourceAccess = @(); keyCredentials = @() } |
				Out-Null

			{ Invoke-Setup } | Should -Throw '*apps named Twake Teams Connect: give the platform''s with -AppId*'
			$run = Invoke-Setup -Arguments @{ AppId = $id }

			$run.Lines | Should -Contain 'Nothing to change.'
		}

		It 'finds the onboarding app by its id when the tenant has another of its name' {
			$id = (Get-AppNamed $script:OnboardingName).appId
			Add-HandMadeApp @{
				displayName = $script:OnboardingName; signInAudience = 'AzureADMyOrg'; web = @{ redirectUris = @() }
				requiredResourceAccess = @(); keyCredentials = @()
			} | Out-Null

			{ Invoke-Setup } | Should -Throw "*apps named $($script:OnboardingName): give the platform's onboarding app with -OnboardingAppId*"
			$run = Invoke-Setup -Arguments @{ OnboardingAppId = $id }

			$run.Lines | Should -Contain 'Nothing to change.'
		}

		It "refuses an id that makes the LINAGORA app the onboarding app, or the onboarding app the LINAGORA app, before it changes anything" {
			$linagora = Get-AppNamed 'Twake Teams Connect'
			$onboarding = Get-AppNamed $script:OnboardingName

			{ Invoke-Setup -Arguments @{ OnboardingAppId = $linagora.appId } } | Should -Throw '*are one app*-OnboardingAppId*'
			{ Invoke-Setup -Arguments @{ AppId = $onboarding.appId } } | Should -Throw '*are one app*-OnboardingAppId*'
			(Get-Fake).Events | Should -BeNullOrEmpty
		}

		It "makes the onboarding app beside a LINAGORA app that exists, and changes nothing of the LINAGORA app's registration" {
			# An environment the previous version of the script registered: the LINAGORA app and its
			# certificate, and no onboarding app.
			$fake = Get-Fake
			$fake.Apps.Remove((Get-AppNamed $script:OnboardingName)) | Out-Null
			$secret = Get-StoredSecret $script:Dev
			$secret.Remove($script:DevOnboardingKeys.Certificate)
			$secret.Remove($script:DevOnboardingKeys.PrivateKey)
			$linagoraBefore = ConvertTo-Json (Get-AppNamed 'Twake Teams Connect') -Depth 10
			$pairBefore = (Get-StoredPair $script:Dev).Thumbprint

			$run = Invoke-Setup

			$fake.Events | Should -Be @(
				"az ad app create $($script:OnboardingName)", 'bao kv patch', "az ad app credential reset $($script:OnboardingName)"
			)
			ConvertTo-Json (Get-AppNamed 'Twake Teams Connect') -Depth 10 | Should -Be $linagoraBefore
			(Get-StoredPair $script:Dev).Thumbprint | Should -Be $pairBefore
			$run.Lines | Should -Not -Contain 'Make the app multi-tenant'
			Get-DeclaredScopeList (Get-AppNamed 'Twake Teams Connect') | Should -Be $script:BridgeScopes
		}

		It "makes the LINAGORA app in a tenant that has the onboarding app alone, though the onboarding app's name begins with the LINAGORA app's, and leaves the onboarding app as it is" {
			$fake = Get-Fake
			$fake.Apps.Remove((Get-AppNamed 'Twake Teams Connect')) | Out-Null
			$secret = Get-StoredSecret $script:Dev
			$secret.Remove($script:DevKeys.Certificate)
			$secret.Remove($script:DevKeys.PrivateKey)
			$onboardingBefore = ConvertTo-Json (Get-AppNamed $script:OnboardingName) -Depth 10

			Invoke-Setup | Out-Null

			$fake.Events | Should -Be @(
				'az ad app create Twake Teams Connect', 'bao kv patch', 'az ad app credential reset Twake Teams Connect'
			)
			ConvertTo-Json (Get-AppNamed $script:OnboardingName) -Depth 10 | Should -Be $onboardingBefore
		}
	}

	Context 'with an app made by hand' {
		It "makes it multi-tenant, with the six delegated permissions of the bridge's sign-in in place of those it declared, and the platform's redirect URIs" {
			$graphScopes = (Get-Fake).GraphScopes
			$extra = ($graphScopes | Where-Object { $_.value -eq 'Chat.ReadWrite' }).id
			$userRead = ($graphScopes | Where-Object { $_.value -eq 'User.Read' }).id
			Add-HandMadeApp @{
				signInAudience         = 'AzureADMyOrg'
				web                    = @{ redirectUris = @('https://other.example.org/callback') }
				requiredResourceAccess = @(@{
						resourceAppId  = '00000003-0000-0000-c000-000000000000'
						resourceAccess = @(@{ id = $userRead; type = 'Scope' }, @{ id = $extra; type = 'Scope' })
					})
				keyCredentials         = @()
			} | Out-Null

			$run = Invoke-Setup

			$run.Lines | Should -Contain ("Declare the six delegated permissions of the bridge's sign-in, " +
				"User.Read offline_access Chat.Read ChatMessage.Send Chat.Create ChatMember.ReadWrite, in place of: Chat.ReadWrite, User.Read")
			$app = (Get-Fake).Apps[0]
			$app.signInAudience | Should -Be 'AzureADMultipleOrgs'
			$app.web.redirectUris | Should -Be (@('https://other.example.org/callback') + $script:DevRedirectUris)
			Get-DeclaredScopeList $app | Should -Be $script:BridgeScopes
			$app.keyCredentials.displayName | Should -Be 'Twake Teams Connect dev'
		}

		It "makes the onboarding app multi-tenant, with the delegated permissions of the tenant setup in place of the permissions and the other resources' access it declared, and adds the session's redirect URI" {
			$graphScopes = (Get-Fake).GraphScopes
			$idOf = { param([string]$Name) ($graphScopes | Where-Object { $_.value -eq $Name }).id }
			Add-HandMadeApp @{
				displayName            = $script:OnboardingName
				signInAudience         = 'AzureADMyOrg'
				web                    = @{ redirectUris = @('https://other.example.org/callback') }
				requiredResourceAccess = @(
					@{
						resourceAppId  = '00000003-0000-0000-c000-000000000000'
						resourceAccess = @(
							@{ id = (& $idOf 'User.Read'); type = 'Scope' }
							@{ id = (& $idOf 'offline_access'); type = 'Scope' }
							@{ id = (& $idOf 'Directory.ReadWrite.All'); type = 'Scope' }
							@{ id = '33333333-4444-5555-6666-777777777777'; type = 'Role' }
						)
					}
					@{
						resourceAppId  = '22222222-3333-4444-5555-666666666666'
						resourceAccess = @(@{ id = '44444444-5555-6666-7777-888888888888'; type = 'Scope' })
					}
				)
				keyCredentials         = @()
			} | Out-Null

			$run = Invoke-Setup

			$run.Lines | Should -Contain 'Make the onboarding app multi-tenant'
			$run.Lines | Should -Contain "Add the onboarding app's redirect URI $($script:DevSessionRedirectUris -join ', ')"
			$declaration = Get-OnboardingDeclaration $run
			foreach ($was in 'Directory.ReadWrite.All', 'offline_access', 'Role 33333333-4444-5555-6666-777777777777',
				'access to resource 22222222-3333-4444-5555-666666666666') {
				$declaration | Should -Match ("in place of: .*" + [regex]::Escape($was))
			}
			$onboarding = Get-AppNamed $script:OnboardingName
			$onboarding.signInAudience | Should -Be 'AzureADMultipleOrgs'
			$onboarding.web.redirectUris | Should -Be (@('https://other.example.org/callback') + $script:DevSessionRedirectUris)
			Get-DeclaredScopeList $onboarding | Should -Be ($script:OnboardingScopes | Sort-Object)
			@($onboarding.requiredResourceAccess).Count | Should -Be 1
			# The LINAGORA app, made in the same run, keeps the bridge's permissions apart from the onboarding app's.
			Get-DeclaredScopeList (Get-AppNamed 'Twake Teams Connect') | Should -Be $script:BridgeScopes
		}

		It 'takes the team permissions and User.ReadWrite.All off an onboarding app that the earlier version of the script registered with them, and adds the grant and the deletion of a guest account' {
			$graphScopes = (Get-Fake).GraphScopes
			$earlier = @(($script:EarlierOnboardingScopes + $script:TeamScopes) | ForEach-Object {
					$name = $_
					@{ id = ($graphScopes | Where-Object { $_.value -eq $name }).id; type = 'Scope' }
				})
			Add-HandMadeApp @{
				displayName            = $script:OnboardingName
				signInAudience         = 'AzureADMultipleOrgs'
				web                    = @{ redirectUris = $script:DevSessionRedirectUris }
				requiredResourceAccess = @(@{ resourceAppId = '00000003-0000-0000-c000-000000000000'; resourceAccess = $earlier })
				keyCredentials         = @()
			} | Out-Null

			$run = Invoke-Setup

			$declaration = Get-OnboardingDeclaration $run
			foreach ($permission in ($script:TeamScopes + 'User.ReadWrite.All')) {
				$declaration | Should -Match ('in place of: .*' + [regex]::Escape($permission))
			}
			$declared = Get-DeclaredScopeList (Get-AppNamed $script:OnboardingName)
			$declared | Should -Be ($script:OnboardingScopes | Sort-Object)
			$declared | Should -Not -Contain 'User.ReadWrite.All'
		}

		It 'completes an app whose answer leaves out its redirect URIs and its permissions' {
			Add-HandMadeApp @{ signInAudience = 'AzureADMultipleOrgs'; keyCredentials = @() } | Out-Null

			Invoke-Setup | Out-Null

			$app = (Get-Fake).Apps[0]
			$app.web.redirectUris | Should -Be $script:DevRedirectUris
			Get-DeclaredScopeList $app | Should -Be $script:BridgeScopes
		}
	}

	Context "with the address of the Teams Store's tab" {
		It "lists the changes of the tab's app in a dry run, and changes nothing" {
			$run = Invoke-Setup -Arguments ($script:Tab + @{ WhatIf = $true })

			$run.Lines | Should -Contain "Create the tab's app, Twake Chat tab, multi-tenant, with no permission and no redirect URI"
			$run.Lines | Should -Contain ("Give the tab's app the Application ID URI api://chat.example.org/<its client id>, the scope $($script:TabScope), " +
				"v2.0 tokens and Teams' two clients authorized in advance, $($script:TeamsClients -join ' and ')")
			$run.Lines | Should -Contain "Create the service principal of the tab's app in the tenant"
			$run.Lines | Should -Contain ('Add the client secret Twake Chat tab dev, valid eleven months, which goes to OpenBao, ' +
				'secret/cicd in twake/dev')
			$run.Lines | Should -Contain 'Dry run: nothing changed.'
			(Get-Fake).Events | Should -BeNullOrEmpty
			(Get-Fake).BaoWrites | Should -BeNullOrEmpty
		}

		It "registers the tab's app beside the two others: multi-tenant, with the tab's Application ID URI, the one scope that the notification service asks of a Teams token, Teams' two clients authorized in advance, v2.0 tokens, no permission, no redirect URI and a service principal" {
			$run = Invoke-Setup -Arguments $script:Tab

			$app = Get-AppNamed $script:TabName
			$app.signInAudience | Should -Be 'AzureADMultipleOrgs'
			$app.identifierUris | Should -BeExactly @("api://chat.example.org/$($app.appId)")
			$app.api.requestedAccessTokenVersion | Should -Be 2
			@($app.api.oauth2PermissionScopes).Count | Should -Be 1
			$scope = $app.api.oauth2PermissionScopes[0]
			$scope.value | Should -BeExactly $script:TabScope
			$scope.isEnabled | Should -BeTrue
			# For tenant admins alone to consent to: a person's own consent gives it to no other client.
			$scope.type | Should -Be 'Admin'
			$scope.adminConsentDisplayName | Should -Not -BeNullOrEmpty
			$scope.adminConsentDescription | Should -Not -BeNullOrEmpty
			Assert-TeamsClientsAlone $app
			$app.requiredResourceAccess | Should -BeNullOrEmpty
			$app.web.redirectUris | Should -BeNullOrEmpty
			(Get-Fake).ServicePrincipals | Should -Be @($app.appId)
			(Get-Fake).Apps.Count | Should -Be 3
			(Get-Fake).Events | Select-Object -Last $script:TabEvents.Count | Should -Be $script:TabEvents
			$run.Lines | Should -Contain "The client id of the tab's app: $($app.appId), for MICROSOFT_CLIENT_ID of the notification service and of the Teams app's package."
		}

		It "puts the client secret of the tab's app in the environment's secret as Entra made it, for less than a year, and shows it nowhere" {
			$run = Invoke-Setup -Arguments $script:Tab

			$made = (Get-Fake).ClientSecrets
			$made.Count | Should -Be 1
			$secret = Get-StoredSecret $script:Dev
			$secret[$script:TabSecretKey] | Should -BeExactly $made[0]
			$secret.Keys | Should -Contain $script:DevKeys.PrivateKey
			Assert-ShownNowhere $made[0] ($run.Lines + $run.Output)
			$credential = (Get-AppNamed $script:TabName).passwordCredentials[0]
			$credential.displayName | Should -Be 'Twake Chat tab dev'
			[DateTimeOffset]$credential.endDateTime | Should -BeGreaterThan ([DateTimeOffset]::UtcNow.AddDays(330))
			[DateTimeOffset]$credential.endDateTime | Should -BeLessThan ([DateTimeOffset]::UtcNow.AddDays(340))
		}

		It "changes nothing on a second run, nor on a run without the tab's address" {
			Invoke-Setup -Arguments $script:Tab | Out-Null
			(Get-Fake).Events.Clear()

			(Invoke-Setup -Arguments $script:Tab).Lines | Should -Contain 'Nothing to change.'
			(Invoke-Setup).Lines | Should -Contain 'Nothing to change.'

			(Get-Fake).Events | Should -BeNullOrEmpty
		}

		It 'tries again each change while Entra does not find the app it has just made' {
			(Get-Fake).Refusals = @{ 'az rest PATCH' = 1; 'az ad sp create' = 1; 'az rest addPassword' = 1 }

			Invoke-Setup -Arguments $script:Tab | Out-Null

			Should -Invoke Start-Sleep -Times 3 -Exactly
			(Get-Fake).Events | Select-Object -Last $script:TabEvents.Count | Should -Be $script:TabEvents
			(Get-StoredSecret $script:Dev)[$script:TabSecretKey] | Should -BeExactly (Get-Fake).ClientSecrets[0]
		}

		It 'gives the environment a new client secret when <Case>, and leaves the old one in Entra' -ForEach @(
			@{ Case = 'OpenBao no longer holds the one Entra lists'; Break = { (Get-StoredSecret $script:Dev).Remove($script:TabSecretKey) } }
			@{ Case = "OpenBao's is not the one Entra lists"; Break = { (Get-StoredSecret $script:Dev)[$script:TabSecretKey] = 'another' } }
			@{
				Case  = 'it ends within thirty days'
				Break = { (Get-AppNamed $script:TabName).passwordCredentials[0].endDateTime = [DateTimeOffset]::UtcNow.AddDays(29).ToString('o') }
			}
		) {
			Invoke-Setup -Arguments $script:Tab | Out-Null
			(Get-Fake).Events.Clear()
			& $Break

			Invoke-Setup -Arguments $script:Tab | Out-Null

			(Get-Fake).Events | Should -Be @('az rest addPassword Twake Chat tab', 'bao kv patch')
			(Get-AppNamed $script:TabName).passwordCredentials.Count | Should -Be 2
			(Get-StoredSecret $script:Dev)[$script:TabSecretKey] | Should -BeExactly (Get-Fake).ClientSecrets[1]
		}

		It 'gives each credential of the environment a successor with -Renew, leaves the old ones in Entra, and changes nothing else' {
			Invoke-Setup -Arguments $script:Tab | Out-Null
			$before = @('BRIDGE', 'ONBOARDING' | ForEach-Object { (Get-StoredPair $script:Dev $_).Thumbprint })
			(Get-Fake).Events.Clear()
			$renewal = $script:Tab + @{ Renew = $true }

			(Invoke-Setup -Arguments ($renewal + @{ WhatIf = $true })).Lines | Should -Contain 'Dry run: nothing changed.'
			(Get-Fake).Events | Should -BeNullOrEmpty
			Invoke-Setup -Arguments $renewal | Out-Null

			(Get-Fake).Events | Should -Be @(
				'bao kv patch', 'az ad app credential reset Twake Teams Connect'
				'bao kv patch', "az ad app credential reset $($script:OnboardingName)"
				'az rest addPassword Twake Chat tab', 'bao kv patch'
			)
			$after = @('BRIDGE', 'ONBOARDING' | ForEach-Object { (Get-StoredPair $script:Dev $_).Thumbprint })
			$listed = @('Twake Teams Connect', $script:OnboardingName | ForEach-Object { , @((Get-AppNamed $_).keyCredentials) })
			foreach ($i in 0, 1) {
				$after[$i] | Should -Not -Be $before[$i]
				@($listed[$i] | ForEach-Object { Get-Thumbprint $_ }) | Should -Be @($before[$i], $after[$i])
			}
			(Get-AppNamed $script:TabName).passwordCredentials.Count | Should -Be 2
			(Get-StoredSecret $script:Dev)[$script:TabSecretKey] | Should -BeExactly (Get-Fake).ClientSecrets[1]
			(Invoke-Setup -Arguments $script:Tab).Lines | Should -Contain 'Nothing to change.'
		}

		It 'takes the client secret back from Entra when OpenBao refuses it, and a run once it accepts adds another' {
			Invoke-Setup | Out-Null
			(Get-Fake).BaoRefusesWrites = $true

			$failure = { Invoke-Setup -Arguments $script:Tab } |
				Should -Throw '*Could not add the client secret*OpenBao refused*Entra no longer has it*Run the script again*' -PassThru
			(Get-AppNamed $script:TabName).passwordCredentials | Should -BeNullOrEmpty
			Assert-ShownNowhere (Get-Fake).ClientSecrets[0] @("$failure")

			(Get-Fake).BaoRefusesWrites = $false
			Invoke-Setup -Arguments $script:Tab | Out-Null

			(Get-StoredSecret $script:Dev)[$script:TabSecretKey] | Should -BeExactly (Get-Fake).ClientSecrets[1]
		}

		It 'names the client secret to remove by hand when OpenBao refuses it and Entra does not take it back' {
			Invoke-Setup | Out-Null
			(Get-Fake).BaoRefusesWrites = $true
			(Get-Fake).Refusals = @{ 'az rest removePassword' = 1 }

			$failure = { Invoke-Setup -Arguments $script:Tab } | Should -Throw '*OpenBao refused*remove it there by hand*' -PassThru

			"$failure" | Should -Match ([regex]::Escape((Get-AppNamed $script:TabName).passwordCredentials[0].keyId))
		}

		It "completes an app made by hand: multi-tenant, with no permission in place of its own, its scope enabled, Teams' two clients in place of any other, and the tab's URI beside the one it had" {
			$userRead = ((Get-Fake).GraphScopes | Where-Object { $_.value -eq 'User.Read' }).id
			$other = '11111111-2222-3333-4444-555555555555'
			$made = Add-HandMadeApp @{
				displayName            = $script:TabName
				signInAudience         = 'AzureADMyOrg'
				requiredResourceAccess = @(@{
						resourceAppId  = '00000003-0000-0000-c000-000000000000'
						resourceAccess = @(@{ id = $userRead; type = 'Scope' })
					})
				api                    = @{
					requestedAccessTokenVersion = $null
					oauth2PermissionScopes      = @(@{
							id = '99999999-8888-7777-6666-555555555555'; value = $script:TabScope; type = 'Admin'; isEnabled = $false
							adminConsentDisplayName = 'Sign in'; adminConsentDescription = 'Sign in to the tab'
						})
					preAuthorizedApplications   = @(@{ appId = $other; delegatedPermissionIds = @('99999999-8888-7777-6666-555555555555') })
				}
			}
			$made.identifierUris = @("api://$($made.appId)")

			$run = Invoke-Setup -Arguments $script:Tab

			$run.Lines | Should -Contain "Make the tab's app multi-tenant"
			$run.Lines | Should -Contain "Declare no permission for the tab's app, in place of: User.Read"
			$run.Lines | Should -Contain ("Give the tab's app the Application ID URI api://chat.example.org/$($made.appId), the scope $($script:TabScope), " +
				"v2.0 tokens and Teams' two clients authorized in advance, $($script:TeamsClients -join ' and '), in place of: $other")
			$app = Get-AppNamed $script:TabName
			$app.signInAudience | Should -Be 'AzureADMultipleOrgs'
			$app.requiredResourceAccess | Should -BeNullOrEmpty
			$app.identifierUris | Should -BeExactly @("api://$($made.appId)", "api://chat.example.org/$($made.appId)")
			$app.api.requestedAccessTokenVersion | Should -Be 2
			$app.api.oauth2PermissionScopes.id | Should -Be @('99999999-8888-7777-6666-555555555555')
			$app.api.oauth2PermissionScopes[0].isEnabled | Should -BeTrue
			$app.api.oauth2PermissionScopes[0].adminConsentDisplayName | Should -Be 'Sign in'
			Assert-TeamsClientsAlone $app
			(Get-Fake).Events | Should -Not -Contain 'az ad app create Twake Chat tab'
		}

		It "gives an app what it lacks alone, and keeps another scope that it exposes" {
			Invoke-Setup -Arguments $script:Tab | Out-Null
			(Get-Fake).Events.Clear()
			$app = Get-AppNamed $script:TabName
			$app.api.requestedAccessTokenVersion = 1
			$app.api.oauth2PermissionScopes += @{ id = '99999999-8888-7777-6666-555555555555'; value = 'another'; isEnabled = $true }

			$run = Invoke-Setup -Arguments $script:Tab

			$run.Lines | Should -Contain "Give the tab's app v2.0 tokens"
			(Get-Fake).Events | Should -Be @('az rest PATCH Twake Chat tab')
			$app.api.requestedAccessTokenVersion | Should -Be 2
			$app.api.oauth2PermissionScopes.value | Sort-Object | Should -Be @($script:TabScope, 'another')
			$app.identifierUris | Should -BeExactly @("api://chat.example.org/$($app.appId)")
			Assert-TeamsClientsAlone $app
		}

		It "refuses an app that serves another address, before it changes anything, and gives this address an app of its own by its id" {
			Invoke-Setup -Arguments $script:Tab | Out-Null
			(Get-Fake).Events.Clear()
			$first = ConvertTo-Json (Get-AppNamed $script:TabName) -Depth 10
			$elsewhere = @{ TabUrl = 'https://chat.staging.example.org/teams' }

			{ Invoke-Setup $script:Staging $elsewhere } | Should -Throw '*api://chat.example.org/*one tab address*-TabAppId*'
			(Get-Fake).Events | Should -BeNullOrEmpty

			$second = Add-HandMadeApp @{ displayName = 'Twake Chat tab staging'; signInAudience = 'AzureADMultipleOrgs' }
			Invoke-Setup $script:Staging ($elsewhere + @{ TabAppId = $second.appId }) | Out-Null

			$second.identifierUris | Should -BeExactly @("api://chat.staging.example.org/$($second.appId)")
			(Get-StoredSecret $script:Staging)['NOTIFICATION_SERVICE_MICROSOFT_CLIENT_SECRET'] | Should -BeExactly (Get-Fake).ClientSecrets[1]
			ConvertTo-Json (Get-AppNamed $script:TabName) -Depth 10 | Should -Be $first
		}

		It "finds the tab's app by its id when the tenant has another of its name" {
			Invoke-Setup -Arguments $script:Tab | Out-Null
			$id = (Get-AppNamed $script:TabName).appId
			Add-HandMadeApp @{ displayName = $script:TabName; signInAudience = 'AzureADMyOrg' } | Out-Null

			{ Invoke-Setup -Arguments $script:Tab } | Should -Throw "*apps named Twake Chat tab: give the tab's with -TabAppId*"
			$run = Invoke-Setup -Arguments ($script:Tab + @{ TabAppId = $id })

			$run.Lines | Should -Contain 'Nothing to change.'
		}

		It "refuses the id of the LINAGORA app or of the onboarding app for the tab's, before it changes anything" {
			Invoke-Setup | Out-Null
			(Get-Fake).Events.Clear()

			foreach ($name in 'Twake Teams Connect', $script:OnboardingName) {
				$id = (Get-AppNamed $name).appId
				{ Invoke-Setup -Arguments ($script:Tab + @{ TabAppId = $id }) } | Should -Throw "*$id*-TabAppId*"
			}
			(Get-Fake).Events | Should -BeNullOrEmpty
		}

		It 'refuses <Case>, which the notification service would refuse too' -ForEach @(
			@{ Case = 'an address in HTTP'; Address = 'http://chat.example.org/teams' }
			@{ Case = 'an address with a port'; Address = 'https://chat.example.org:8443/teams' }
			@{ Case = 'a name alone'; Address = 'chat.example.org' }
		) {
			{ Invoke-Setup -Arguments @{ TabUrl = $Address } } | Should -Throw '*in HTTPS and without a port*'
			(Get-Fake).Events | Should -BeNullOrEmpty
		}

		It "refuses the id of the tab's app without the tab's address" {
			{ Invoke-Setup -Arguments @{ TabAppId = [guid]::NewGuid() } } | Should -Throw '*-TabUrl*'
		}
	}

	Context 'signed in with an account that is not a work account' {
		It 'stops before any change, in a dry run too, when a personal Microsoft account would register <Missing>' -ForEach @(
			@{ Missing = 'Twake Teams Connect' }, @{ Missing = 'Twake Teams Connect onboarding' }, @{ Missing = 'Twake Chat tab' }
		) {
			Invoke-Setup -Arguments $script:Tab | Out-Null
			$fake = Get-Fake
			$fake.Apps.Remove((Get-AppNamed $Missing)) | Out-Null
			$fake.Events.Clear()
			$fake.BaoWrites.Clear()
			# Graph lists such an account's two identities, the tenant's and Microsoft's.
			$fake.SignedInIdentities = @(
				@{ signInType = 'userPrincipalName'; issuer = 'linagora.example.org'; issuerAssignedId = 'jane_mail.example.org#EXT#@linagora.example.org' }
				@{ signInType = 'federated'; issuer = 'MicrosoftAccount'; issuerAssignedId = $null }
			)

			foreach ($dryRun in $true, $false) {
				{ Invoke-Setup -Arguments ($script:Tab + @{ WhatIf = $dryRun }) } |
					Should -Throw "*personal Microsoft account*sign in with a work account of LINAGORA's tenant, az login --tenant $($script:TenantId)*"
			}

			$fake.Events | Should -BeNullOrEmpty
			$fake.BaoWrites | Should -BeNullOrEmpty
		}

		It 'stops when Microsoft Graph does not say which account it is' {
			(Get-Fake).SignedInIdentities = @()

			{ Invoke-Setup } | Should -Throw '*lists no identity of the signed-in account*'
			(Get-Fake).Events | Should -BeNullOrEmpty
		}
	}

	Context 'when something is not ready' {
		It "stops in a tenant other than LINAGORA's" {
			(Get-Fake).SignedInTenant = '11111111-2222-3333-4444-555555555555'

			{ Invoke-Setup } | Should -Throw "*sign in to LINAGORA's, az login --tenant $($script:TenantId) --allow-no-subscriptions*"
			(Get-Fake).Events | Should -BeNullOrEmpty
		}

		It 'stops when OpenBao does not let the shell <Lacks> the secret' -ForEach @(
			@{ Lacks = 'read'; Capabilities = 'create, list, patch, update' }
			@{ Lacks = 'write'; Capabilities = 'list, read' }
		) {
			(Get-Fake).BaoCapabilities = $Capabilities

			{ Invoke-Setup } | Should -Throw '*read and write secret/cicd in twake/dev*bao login -method=oidc*'
			(Get-Fake).Events | Should -BeNullOrEmpty
		}

		It 'gives Entra no certificate when OpenBao refuses its write, and a run once it accepts adds it' {
			(Get-Fake).BaoRefusesWrites = $true

			{ Invoke-Setup } | Should -Throw '*Could not add the certificate*OpenBao refused*Run the script again*'
			(Get-Fake).Apps[0].keyCredentials | Should -BeNullOrEmpty

			(Get-Fake).BaoRefusesWrites = $false
			Invoke-Setup | Out-Null

			Get-Thumbprint (Get-Fake).Apps[0].keyCredentials[0] | Should -Be (Get-StoredPair $script:Dev).Thumbprint
		}

		It "gives Entra no certificate of the onboarding app when OpenBao refuses its write, and a run once it accepts adds it, beside the LINAGORA app's" {
			Invoke-Setup | Out-Null
			$linagoraPair = (Get-StoredPair $script:Dev).Thumbprint
			(Get-AppNamed $script:OnboardingName).keyCredentials = @()
			(Get-StoredSecret $script:Dev).Remove($script:DevOnboardingKeys.Certificate)
			(Get-Fake).BaoRefusesWrites = $true

			{ Invoke-Setup } | Should -Throw "*Could not add the certificate $($script:OnboardingName) dev*OpenBao refused*Run the script again*"
			(Get-AppNamed $script:OnboardingName).keyCredentials | Should -BeNullOrEmpty

			(Get-Fake).BaoRefusesWrites = $false
			Invoke-Setup | Out-Null

			Get-Thumbprint (Get-AppNamed $script:OnboardingName).keyCredentials[0] | Should -Be (Get-StoredPair $script:Dev 'ONBOARDING').Thumbprint
			(Get-StoredPair $script:Dev).Thumbprint | Should -Be $linagoraPair
		}
	}
}
