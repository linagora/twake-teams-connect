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

	# LINAGORA's tenant and OpenBao in memory. A module keeps their state in its own scope, which the
	# functions standing for the command lines reach from inside the script under test.
	New-Module -Name FakeLinagora -ScriptBlock {
		$script:State = $null

		function Initialize-Fake([string]$TenantId) {
			$script:State = @{
				SignedInTenant           = $TenantId
				Apps                     = [System.Collections.Generic.List[hashtable]]::new()
				# Microsoft Graph's delegated permissions, each with an id of its own.
				GraphScopes              = @(
					'User.Read', 'offline_access', 'Chat.Read', 'ChatMessage.Send', 'Chat.Create', 'ChatMember.ReadWrite',
					'Files.Read.All', 'User.ReadBasic.All', 'Chat.ReadWrite'
				) | ForEach-Object { @{ value = $_; id = [guid]::NewGuid().ToString() } }
				# Entra answers that it does not find the app, to this many credential resets.
				RefusedCredentialResets  = 0
				# OpenBao's secrets, by "<namespace>/<mount>/<path>", then by key.
				Bao                      = @{}
				BaoCapabilities          = 'create, read, update, patch, delete, list'
				BaoRefusesWrites         = $false
				# Each change, in order, as its command's first words.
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

		function Invoke-FakeAz([object[]]$Arguments) {
			$script:State.AzInputs.Add($Arguments -join ' ')
			$command = ($Arguments | Where-Object { -not "$_".StartsWith('--') } | Select-Object -First 4) -join ' '
			switch -Wildcard ($command) {
				'account show*' { return Send-Answer 0 @{ tenantId = $script:State.SignedInTenant } }
				'ad app list*' {
					$name = Get-Option $Arguments '--display-name'
					return Send-Answer 0 @($script:State.Apps | Where-Object { $_.displayName -eq $name })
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
						web                    = @{ redirectUris = @($uris) }
						requiredResourceAccess = @(Read-AzFile (Get-Option $Arguments '--required-resource-accesses') |
								ConvertFrom-Json -AsHashtable)
						keyCredentials         = @()
					}
					$script:State.Apps.Add($app)
					$script:State.Events.Add('az ad app create')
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
					$script:State.Events.Add('az ad app update')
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
						customKeyIdentifier = [Convert]::ToBase64String([Convert]::FromHexString($certificate.Thumbprint))
						endDateTime         = Get-Option $Arguments '--end-date'
						type                = 'AsymmetricX509Cert'
						usage               = 'Verify'
					}
					$kept = @(if ($Arguments -contains '--append') { $app.keyCredentials })
					$app.keyCredentials = $kept + @($credential)
					$script:State.Events.Add('az ad app credential reset')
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
					foreach ($pair in $rest[3..($rest.Count - 1)]) {
						$key, $value = $pair -split '=', 2
						$script:State.Bao[$secret][$key] = if ($value -eq '-') { $Stdin } else { $value }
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

	# The environment's certificate and private key, as OpenBao holds them: building the pair fails
	# when the key is not the certificate's.
	function Get-StoredPair([hashtable]$Environment) {
		$secret = Get-StoredSecret $Environment
		$prefix = if ($Environment.ContainsKey('OpenBaoKeyPrefix')) { $Environment.OpenBaoKeyPrefix } else { '' }
		return [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem(
			$secret["${prefix}BRIDGE_MICROSOFT_CLIENT_CERTIFICATE"], $secret["${prefix}BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY"])
	}

	# The thumbprint of a certificate the app lists.
	function Get-Thumbprint($Listed) {
		return [Convert]::ToHexString([Convert]::FromBase64String($Listed.customKeyIdentifier))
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

	function Add-HandMadeApp([hashtable]$App) {
		$made = @{ appId = [guid]::NewGuid().ToString(); id = [guid]::NewGuid().ToString(); displayName = 'Twake Teams Connect' } + $App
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
		function global:bao { Invoke-FakeBao $args (@($input) -join "`n") }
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
			$run.Lines | Should -Contain 'Dry run: nothing changed.'
			(Get-Fake).Events | Should -BeNullOrEmpty
			(Get-Fake).BaoWrites | Should -BeNullOrEmpty
		}

		It "creates the multi-tenant app with the six delegated permissions of the bridge's sign-in and the platform's redirect URIs, then gives the environment a certificate whose private key reaches OpenBao alone, before Entra gets the certificate" {
			$run = Invoke-Setup

			$fake = Get-Fake
			$fake.Apps.Count | Should -Be 1
			$app = $fake.Apps[0]
			$app.displayName | Should -Be 'Twake Teams Connect'
			$app.signInAudience | Should -Be 'AzureADMultipleOrgs'
			$app.web.redirectUris | Should -Be $script:DevRedirectUris
			Get-DeclaredScopeList $app | Should -Be $script:BridgeScopes
			$app.keyCredentials.displayName | Should -Be 'Twake Teams Connect dev'
			$pair = Get-StoredPair $script:Dev
			$pair.HasPrivateKey | Should -BeTrue
			Get-Thumbprint $app.keyCredentials[0] | Should -Be $pair.Thumbprint
			$fake.Events | Should -Be @('az ad app create', 'bao kv patch', 'az ad app credential reset')
			$write = $fake.BaoWrites[0]
			$write.Arguments | Should -Contain '-namespace=twake/dev'
			$write.Arguments | Should -Contain '-address=https://openbao.example.org'
			$write.Arguments | Should -Contain "$($script:DevKeys.PrivateKey)=-"
			# Any part of the key's body would show where the key went.
			$body = ((Get-StoredSecret $script:Dev)[$script:DevKeys.PrivateKey] -split "`n" | Where-Object { $_ -notmatch '-----' }) -join ''
			$part = $body.Substring([int]($body.Length / 2), 40)
			$write.Stdin -replace "`n", '' | Should -Match ([regex]::Escape($part))
			$write.Arguments -join '' | Should -Not -Match ([regex]::Escape($part))
			($fake.AzInputs -join '') -replace "`n", '' | Should -Not -Match ([regex]::Escape($part))
			($fake.FileWrites -join '') -replace "`n", '' | Should -Not -Match ([regex]::Escape($part))
			(($run.Lines + $run.Output) -join '') -replace "`n", '' | Should -Not -Match ([regex]::Escape($part))
			$fake.CertificateFiles | ForEach-Object { Test-Path $_ | Should -BeFalse }
			$run.Lines | Should -Contain "The app's client id: $($app.appId), for bridgeMicrosoftClientId in the platform's values."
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

			$app = (Get-Fake).Apps[0]
			(Get-Fake).Apps.Count | Should -Be 1
			$app.web.redirectUris | Should -Be @(
				$script:DevRedirectUris
				'https://teams-connect-platform.staging.example.org/signin/callback'
				'https://teams-connect-platform.staging.example.org/connect/consent/callback'
				'https://teams-connect-platform.staging.example.org/connect/signin/callback'
			)
			$app.keyCredentials.displayName | Should -Be @('Twake Teams Connect dev', 'Twake Teams Connect staging')
			Get-Thumbprint $app.keyCredentials[0] | Should -Be (Get-StoredPair $script:Dev).Thumbprint
			Get-Thumbprint $app.keyCredentials[1] | Should -Be (Get-StoredPair $script:Staging).Thumbprint
			(Get-Fake).Events | Should -Be @('az ad app update', 'bao kv patch', 'az ad app credential reset')
		}

		It "adds the two redirect URIs of a tenant's connection to an app that lists the bridges' sign-in callback alone, and nothing else" {
			(Get-Fake).Apps[0].web = @{ redirectUris = @($script:DevRedirectUris[0]) }

			$run = Invoke-Setup -Arguments @{ WhatIf = $true }
			Invoke-Setup | Out-Null

			$run.Lines | Should -Contain "Add the redirect URIs $($script:DevRedirectUris[1..2] -join ', ')"
			(Get-Fake).Apps[0].web.redirectUris | Should -Be $script:DevRedirectUris
			(Get-Fake).Events | Should -Be @('az ad app update')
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
					customKeyIdentifier = [Convert]::ToBase64String([Convert]::FromHexString($ending.Thumbprint))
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

		It 'completes an app whose answer leaves out its redirect URIs and its permissions' {
			Add-HandMadeApp @{ signInAudience = 'AzureADMultipleOrgs'; keyCredentials = @() } | Out-Null

			Invoke-Setup | Out-Null

			$app = (Get-Fake).Apps[0]
			$app.web.redirectUris | Should -Be $script:DevRedirectUris
			Get-DeclaredScopeList $app | Should -Be $script:BridgeScopes
		}
	}

	Context 'when something is not ready' {
		It "stops in a tenant other than LINAGORA's" {
			(Get-Fake).SignedInTenant = '11111111-2222-3333-4444-555555555555'

			{ Invoke-Setup } | Should -Throw "*sign in to LINAGORA's, az login --tenant $($script:TenantId) --allow-no-subscriptions*"
			(Get-Fake).Events | Should -BeNullOrEmpty
		}

		It 'stops when OpenBao does not let the shell read and patch the secret' {
			(Get-Fake).BaoCapabilities = 'read, update'

			{ Invoke-Setup } | Should -Throw '*read and patch secret/cicd in twake/dev*bao login -method=oidc*'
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
	}
}
