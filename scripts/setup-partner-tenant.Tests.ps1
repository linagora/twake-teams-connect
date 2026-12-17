#Requires -Modules @{ ModuleName = 'Pester'; ModuleVersion = '5.0' }

# Runs the partner tenant admin's script against a tenant held in memory, in place of Microsoft
# Graph: the sign-in and every Graph call it makes are mocked, the calls answered from that tenant.

BeforeAll {
	$script:SetupScript = Join-Path $PSScriptRoot 'setup-partner-tenant.ps1'

	# The bridge's delegated permissions, as the bridge asks for them (src/product/port.ts).
	$portSource = Get-Content -Raw (Join-Path $PSScriptRoot '../src/product/port.ts')
	function Read-ScopeList([string]$Name) {
		$list = [regex]::Match($portSource, "export const $Name = \[([^\]]*)\]").Groups[1].Value
		[regex]::Matches($list, "'([^']+)'") | ForEach-Object { $_.Groups[1].Value }
	}
	$script:BridgeScopes = @(Read-ScopeList 'SIGN_IN_SCOPES')
	$script:FileScope = @(Read-ScopeList 'FILE_SCOPES' | Where-Object { $_ -ne 'offline_access' })
	$script:PhotoScope = @(Read-ScopeList 'PHOTO_SCOPES' | Where-Object { $_ -ne 'offline_access' })

	$script:AppId = '0c3e8f21-7b4d-4c55-8e0f-6a2d9b1c4e77'
	$script:TeamId = '9e7d1f30-2c5b-4f6a-b8d1-3e4f5a6b7c88'
	$script:InternalUsers = @(
		[pscustomobject]@{ Name = 'Alice Martin'; Email = 'alice.martin@contoso.com' },
		[pscustomobject]@{ Name = 'Bruno Petit'; Email = 'bruno+teams@contoso.com' }
	)

	# The tenant in memory. A module keeps its state in its own scope, which the mocks reach from
	# inside the script under test as the tests do.
	New-Module -Name FakeTenant -ScriptBlock {
		$script:Tenant = $null

		function Initialize-FakeTenant([string]$TeamId) {
			$script:Tenant = @{
				Organization      = @{
					id              = '5b0f6c2e-1d8a-4a8e-9a43-2f1e7c9d0b11'
					displayName     = 'Fabrikam'
					verifiedDomains = @(@{ name = 'fabrikam.com' }, @{ name = 'fabrikam.onmicrosoft.com' })
				}
				TeamId            = $TeamId
				Users             = [System.Collections.Generic.List[hashtable]]::new()
				TeamMembers       = [System.Collections.Generic.List[string]]::new()
				ServicePrincipals = [System.Collections.Generic.List[hashtable]]::new()
				Grants            = [System.Collections.Generic.List[hashtable]]::new()
				Assignments       = [System.Collections.Generic.List[hashtable]]::new()
				SignIns           = [System.Collections.Generic.List[hashtable]]::new()
				# Each change made, in order, as "<method> <path>".
				Writes            = [System.Collections.Generic.List[string]]::new()
				# The calls Graph refuses, by "<method> <path>".
				Refusals          = @{}
				# Whether a sign-in ends with a session, and the session, once one does.
				SignInCompletes   = $true
				Session           = $null
			}
			$script:Tenant.ServicePrincipals.Add(@{
					id = 'graph-sp'; appId = '00000003-0000-0000-c000-000000000000'; appRoleAssignmentRequired = $false
				})
		}

		function Get-FakeTenant { $script:Tenant }

		# Makes Graph refuse the calls like $Call, a wildcard pattern on "<method> <path>", $Times times
		# or always.
		function Add-Refusal([string]$Call, [int]$Status, [string]$Code, [string]$Message, [string]$RequestId,
			[int]$Times = [int]::MaxValue) {
			$script:Tenant.Refusals[$Call] = @{
				Status = $Status; Code = $Code; Message = $Message; RequestId = $RequestId; Left = $Times
			}
		}

		function Find-Refusal([string]$Call) {
			foreach ($pattern in @($script:Tenant.Refusals.Keys)) {
				$refusal = $script:Tenant.Refusals[$pattern]
				if ($Call -like $pattern -and $refusal.Left -gt 0) {
					$refusal.Left--
					return $refusal
				}
			}
			$null
		}

		# Fails a call as Invoke-MgGraphRequest does when Graph refuses it, as it did in the test tenant
		# on 2026-12-17: the exception gives the status, and the error's details the response, its
		# status line, headers and body.
		function Get-RefusalError([string]$Method, [string]$Path, [hashtable]$Refusal) {
			$status = [System.Net.HttpStatusCode]$Refusal.Status
			$reason = [System.Net.Http.HttpResponseMessage]::new($status).ReasonPhrase
			$exception = [System.Net.Http.HttpRequestException]::new(
				"Response status code does not indicate success: $status ($reason).")
			$record = [System.Management.Automation.ErrorRecord]::new(
				$exception, 'InvokeGraphHttpResponseException', 'InvalidOperation', $null)
			$body = @{
				error = @{
					code       = $Refusal.Code
					message    = $Refusal.Message
					innerError = @{ date = '2026-12-17T06:00:00'; 'request-id' = $Refusal.RequestId }
				}
			} | ConvertTo-Json -Depth 5 -Compress
			$record.ErrorDetails = [System.Management.Automation.ErrorDetails]::new(
				"$Method https://graph.microsoft.com$Path`nHTTP/2.0 $($Refusal.Status) $reason`n" +
				"request-id: $($Refusal.RequestId)`n" +
				"x-ms-ags-diagnostic: {`"ServerInfo`":{`"DataCenter`":`"France Central`"}}`n" +
				"Content-Type: application/json`n`n$body")
			$record
		}

		# Signs in as Connect-MgGraph does, which can end without a session and without an error, as it
		# did in the test tenant on 2026-12-17.
		function Add-SignIn([string[]]$Scopes, [string]$TenantId, [bool]$UseDeviceCode) {
			$script:Tenant.SignIns.Add(@{ Scopes = @($Scopes); TenantId = $TenantId; UseDeviceCode = $UseDeviceCode })
			if ($script:Tenant.SignInCompletes) {
				$script:Tenant.Session = [pscustomobject]@{ TenantId = $script:Tenant.Organization.id; Scopes = @($Scopes) }
			}
		}

		function Get-Session { $script:Tenant.Session }

		function Close-Session {
			if (-not $script:Tenant.Session) { throw 'No application to sign out from.' }
			$script:Tenant.Session = $null
		}

		# A page of a list, with the next page's link as Graph gives it, absolute, when the tenant pages.
		function Get-Page([object[]]$Items, [string]$Path, [string]$Skip) {
			$size = $script:Tenant.PageSize
			if (-not $size) { return @{ value = @($Items) } }
			$from = [int]$Skip
			$page = @{ value = @($Items | Select-Object -Skip $from -First $size) }
			if ($from + $size -lt @($Items).Count) {
				$page['@odata.nextLink'] = "https://graph.microsoft.com$Path`?`$skiptoken=$($from + $size)"
			}
			$page
		}

		function Find-ServicePrincipal([string]$Id) {
			$found = $script:Tenant.ServicePrincipals | Where-Object { $_.id -eq $Id }
			if (-not $found) { throw "404: no service principal $Id" }
			$found
		}

		function Find-User([string]$Id) {
			$found = $script:Tenant.Users | Where-Object { $_.id -eq $Id }
			if (-not $found) { throw "404: no user $Id" }
			$found
		}

		# Answers a Graph call from the tenant, as Invoke-MgGraphRequest does with hashtables: a
		# list under "value". An unknown call fails the test.
		function Invoke-FakeGraph([string]$Method, [uri]$Uri, $Body) {
			$tenant = $script:Tenant
			$path = [uri]::UnescapeDataString($Uri.OriginalString) -replace '^https://graph\.microsoft\.com', ''
			$content = if ($Body) { $Body | ConvertFrom-Json -AsHashtable } else { $null }
			if (-not $tenant.Session) { throw 'Authentication needed. Please call Connect-MgGraph.' }
			$refusal = Find-Refusal "$Method $path"
			if ($refusal) { throw (Get-RefusalError $Method $path $refusal) }
			if ($Method -ne 'GET') { $tenant.Writes.Add("$Method $path") }
			switch -regex ("$Method $path") {
				'^POST /v1\.0/invitations$' {
					$user = @{
						id          = [guid]::NewGuid().ToString()
						mail        = $content.invitedUserEmailAddress
						displayName = $content.invitedUserDisplayName
						userType    = 'Guest'
						invitation  = $content
					}
					$tenant.Users.Add($user)
					return @{
						id              = [guid]::NewGuid().ToString()
						invitedUser     = @{ id = $user.id }
						inviteRedeemUrl = 'https://login.microsoftonline.com/redeem?rd=redemption-secret'
						status          = 'PendingAcceptance'
					}
				}
				"^POST /v1\.0/teams/$($tenant.TeamId)/members$" {
					$user = Find-User ($content['user@odata.bind'] -replace "^.*/users\('([^']+)'\)$", '$1')
					$tenant.TeamMembers.Add($user.id)
					return @{ userId = $user.id; roles = $content.roles }
				}
				'^POST /v1\.0/servicePrincipals$' {
					$application = @{
						id = 'bridge-sp'; appId = $content.appId; appRoleAssignmentRequired = [bool]$content.appRoleAssignmentRequired
					}
					$tenant.ServicePrincipals.Add($application)
					return $application
				}
				'^PATCH /v1\.0/servicePrincipals/([^/]+)$' {
					(Find-ServicePrincipal $Matches[1]).appRoleAssignmentRequired = [bool]$content.appRoleAssignmentRequired
					return $null
				}
				'^GET (?<list>/v1\.0/servicePrincipals/(?<id>[^/?]+)/oauth2PermissionGrants)(\?\$skiptoken=(?<skip>\d+))?$' {
					$list = $Matches.list; $clientId = $Matches.id; $skip = $Matches.skip
					return Get-Page @($tenant.Grants | Where-Object { $_.clientId -eq $clientId }) $list $skip
				}
				'^POST /v1\.0/oauth2PermissionGrants$' {
					$null = Find-ServicePrincipal $content.clientId
					$grant = @{
						id = [guid]::NewGuid().ToString(); clientId = $content.clientId; consentType = $content.consentType
						principalId = $null; resourceId = $content.resourceId; scope = $content.scope
					}
					$tenant.Grants.Add($grant)
					return $grant
				}
				'^PATCH /v1\.0/oauth2PermissionGrants/([^/]+)$' {
					$id = $Matches[1]
					($tenant.Grants | Where-Object { $_.id -eq $id }).scope = $content.scope
					return $null
				}
				'^GET (?<list>/v1\.0/servicePrincipals/(?<id>[^/?]+)/appRoleAssignedTo)(\?\$skiptoken=(?<skip>\d+))?$' {
					$list = $Matches.list; $resourceId = $Matches.id; $skip = $Matches.skip
					return Get-Page @($tenant.Assignments | Where-Object { $_.resourceId -eq $resourceId }) $list $skip
				}
				'^POST /v1\.0/servicePrincipals/([^/]+)/appRoleAssignedTo$' {
					$null = Find-ServicePrincipal $Matches[1]
					$null = Find-User $content.principalId
					$assignment = @{
						id = [guid]::NewGuid().ToString(); principalId = $content.principalId
						resourceId = $content.resourceId; appRoleId = $content.appRoleId
					}
					$tenant.Assignments.Add($assignment)
					return $assignment
				}
				'^GET /v1\.0/organization$' {
					return @{ value = @($tenant.Organization) }
				}
				"^GET /v1\.0/users\?\`$filter=mail eq '(.+)'$" {
					$mail = $Matches[1] -replace "''", "'"
					return @{ value = @($tenant.Users | Where-Object { $_.mail -eq $mail }) }
				}
				"^GET (?<list>/v1\.0/teams/$($tenant.TeamId)/members)(\?\`$skiptoken=(?<skip>\d+))?$" {
					$list = $Matches.list; $skip = $Matches.skip
					return Get-Page @($tenant.TeamMembers | ForEach-Object { @{ userId = $_ } }) $list $skip
				}
				"^GET /v1\.0/servicePrincipals\?\`$filter=appId eq '(.+)'$" {
					$appId = $Matches[1]
					return @{ value = @($tenant.ServicePrincipals | Where-Object { $_.appId -eq $appId }) }
				}
				default { throw "The fake tenant has no answer for: $Method $path" }
			}
		}

		Export-ModuleMember -Function Initialize-FakeTenant, Get-FakeTenant, Add-Refusal, Add-SignIn, Get-Session,
			Close-Session, Invoke-FakeGraph
	} | Import-Module

	# Runs the script, with a CSV file of internal users or a file of its own, and returns the lines it
	# shows and the objects it outputs.
	function Invoke-Setup([hashtable]$Arguments = @{}, [object[]]$InternalUsers = $script:InternalUsers,
		[string]$File = $null) {
		if (-not $File) {
			$File = Join-Path $TestDrive 'internal-users.csv'
			$InternalUsers | Export-Csv -Path $File
		}
		$all = & $script:SetupScript -AppId $script:AppId -InternalUsers $File -TeamId $script:TeamId @Arguments 6>&1
		@{
			Lines  = @($all | Where-Object { $_ -is [System.Management.Automation.InformationRecord] } |
				ForEach-Object { "$($_.MessageData)" })
			Output = @($all | Where-Object { $_ -isnot [System.Management.Automation.InformationRecord] })
		}
	}

	# Graph's refusal of an assignment to an account it does not find yet, as in the test tenant on
	# 2026-12-17, $Times times or always.
	function Add-NotFoundYet([int]$Times = [int]::MaxValue) {
		Add-Refusal 'POST /v1.0/servicePrincipals/*/appRoleAssignedTo' -Status 400 -Code 'Request_BadRequest' `
			-Message 'Not a valid reference update.' -RequestId '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e' -Times $Times
	}
}

AfterAll {
	Remove-Module FakeTenant
}

Describe 'The partner tenant admin''s script' {
	BeforeEach {
		Initialize-FakeTenant -TeamId $script:TeamId
		Mock Connect-MgGraph { Add-SignIn -Scopes $Scopes -TenantId $TenantId -UseDeviceCode $UseDeviceCode.IsPresent }
		Mock Get-MgContext { Get-Session }
		Mock Start-Sleep { }
		Mock Disconnect-MgGraph { Close-Session }
		Mock Invoke-MgGraphRequest { Invoke-FakeGraph -Method $Method -Uri $Uri -Body $Body }
	}

	Context 'in a tenant where nothing is done yet' {
		It 'lists every change in a dry run, signed in to read only, and changes nothing' {
			$run = Invoke-Setup @{ WhatIf = $true }

			(Get-FakeTenant).SignIns.Scopes | Should -Be @('Directory.Read.All', 'TeamMember.Read.All')
			$run.Lines | Should -Contain ("Changes in Fabrikam ($((Get-FakeTenant).Organization.id)) " +
				"for the bridge's app $($script:AppId):")
			$run.Lines | Should -Contain 'Create the bridge''s enterprise application, assignment required'
			$run.Lines | Should -Contain "Consent for the whole tenant to: $($script:BridgeScopes -join ' ')"
			foreach ($internalUser in $script:InternalUsers) {
				$who = "$($internalUser.Name) <$($internalUser.Email)>"
				$run.Lines | Should -Contain "Invite $who as a guest account"
				$run.Lines | Should -Contain "Add $who to the team"
				$run.Lines | Should -Contain "Assign $who to the bridge's enterprise application"
			}
			$run.Lines | Should -Contain 'Dry run: nothing changed.'
			(Get-FakeTenant).Writes | Should -BeNullOrEmpty
		}

		It 'makes every change, requiring assignment before it consents, and a second run changes nothing' {
			$run = Invoke-Setup
			$tenant = Get-FakeTenant

			$tenant.SignIns[0].Scopes | Should -Be @(
				'Directory.Read.All', 'TeamMember.Read.All', 'User.Invite.All',
				'TeamMember.ReadWriteNonOwnerRole.All', 'Application.ReadWrite.All',
				'DelegatedPermissionGrant.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All'
			)
			$application = $tenant.ServicePrincipals | Where-Object { $_.appId -eq $script:AppId }
			$application.appRoleAssignmentRequired | Should -BeTrue
			$tenant.Grants.Count | Should -Be 1
			$tenant.Grants[0].clientId | Should -Be $application.id
			$tenant.Grants[0].consentType | Should -Be 'AllPrincipals'
			$tenant.Grants[0].resourceId | Should -Be 'graph-sp'
			-split $tenant.Grants[0].scope | Should -Be $script:BridgeScopes
			foreach ($internalUser in $script:InternalUsers) {
				$user = $tenant.Users | Where-Object { $_.mail -eq $internalUser.Email }
				$user.displayName | Should -Be $internalUser.Name
				$user.invitation.inviteRedirectUrl | Should -Be "https://myapps.microsoft.com/?tenantid=$($tenant.Organization.id)"
				$user.invitation.sendInvitationMessage | Should -BeTrue
				$tenant.TeamMembers | Should -Contain $user.id
				$assignment = $tenant.Assignments | Where-Object { $_.principalId -eq $user.id }
				$assignment.resourceId | Should -Be $application.id
				$assignment.appRoleId | Should -Be '00000000-0000-0000-0000-000000000000'
			}
			$tenant.Writes.IndexOf('POST /v1.0/servicePrincipals') |
				Should -BeLessThan $tenant.Writes.IndexOf('POST /v1.0/oauth2PermissionGrants')
			$run.Lines | Should -Contain 'Done.'

			$writes = $tenant.Writes.Count
			$second = Invoke-Setup
			$second.Lines | Should -Contain 'Nothing to change.'
			$tenant.Writes.Count | Should -Be $writes
		}

		It 'says why Microsoft Graph refused a change, with the request''s id, and stops there' {
			Add-Refusal 'POST /v1.0/invitations' -Status 400 -Code 'BadRequest' `
				-Message 'The invited address is not valid.' -RequestId '7d6c5b4a-3f2e-4d1c-9b8a-7f6e5d4c3b2a'

			$failure = { Invoke-Setup } | Should -PassThru -Throw (
				'*Could not invite Alice Martin <alice.martin@contoso.com> as a guest account: ' +
				'Microsoft Graph answered 400 BadRequest: The invited address is not valid. ' +
				'(request 7d6c5b4a-3f2e-4d1c-9b8a-7f6e5d4c3b2a)*')
			$failure.Exception.InnerException.InnerException.Message |
				Should -Be 'Response status code does not indicate success: BadRequest (Bad Request).'
			(Get-FakeTenant).Writes | Where-Object { $_ -match '/members$|/appRoleAssignedTo$' } | Should -BeNullOrEmpty
		}

		It 'assigns a guest account it just invited once Graph finds it, saying it waits' {
			Add-NotFoundYet -Times 2

			$run = Invoke-Setup

			$run.Lines | Should -Contain 'Graph does not find Alice Martin <alice.martin@contoso.com> yet: trying again in 5 s.'
			$run.Lines | Should -Contain 'Graph does not find Alice Martin <alice.martin@contoso.com> yet: trying again in 10 s.'
			$run.Lines | Should -Contain 'Done.'
			(Get-FakeTenant).Assignments.Count | Should -Be 2
			Should -Invoke Start-Sleep -Times 2 -Exactly
		}

		It 'stops after a minute when Graph still does not find a guest account it invited' {
			Add-NotFoundYet

			{ Invoke-Setup } | Should -Throw '*Could not assign Alice Martin*Not a valid reference update.*Run the script again*'
			Should -Invoke Start-Sleep -Times 4 -Exactly
			Should -Invoke Start-Sleep -ParameterFilter { $Seconds -eq 30 } -Times 1 -Exactly
		}

		It 'does not wait on a change Graph refuses for an account the run did not invite' {
			$null = Invoke-Setup
			$tenant = Get-FakeTenant
			$tenant.Assignments.Clear()
			Add-NotFoundYet

			{ Invoke-Setup } | Should -Throw '*Could not assign Alice Martin*'
			Should -Invoke Start-Sleep -Times 0 -Exactly
		}

		It 'reads every page of a list Graph pages' {
			$null = Invoke-Setup
			$tenant = Get-FakeTenant
			$tenant.PageSize = 1

			$run = Invoke-Setup

			$run.Lines | Should -Contain 'Nothing to change.'
		}

		It 'prints what the bridge admin declares for the tenant, and never the invitation''s redemption URL' {
			$run = Invoke-Setup

			$run.Output.Count | Should -Be 1
			$declared = $run.Output[0] | ConvertFrom-Json
			$declared.id | Should -Be (Get-FakeTenant).Organization.id
			$declared.name | Should -Be 'Fabrikam'
			$declared.emailDomains | Should -Be @('fabrikam.com', 'fabrikam.onmicrosoft.com')
			$run.Lines | Should -Contain "In ALLOWLIST, add Fabrikam to the tenants of: $($script:InternalUsers.Email -join ', ')"
			(($run.Lines + $run.Output) -join "`n") | Should -Not -Match 'redemption-secret'
		}

		It 'consents to the files and photos permissions too, with -Files and -Photos' {
			$null = Invoke-Setup @{ Files = $true; Photos = $true }

			-split (Get-FakeTenant).Grants[0].scope | Should -Be ($script:BridgeScopes + $script:FileScope + $script:PhotoScope)
		}
	}

	Context 'before any change' {
		It 'stops before signing in when a line lacks a name or an email address' {
			$internalUsers = $script:InternalUsers + [pscustomobject]@{ Name = ''; Email = 'carla@contoso.com' }

			{ Invoke-Setup -InternalUsers $internalUsers } | Should -Throw '*Line 4 of*needs a Name and an Email address*'
			(Get-FakeTenant).SignIns | Should -BeNullOrEmpty
		}

		# The name holds an accented letter, written by its code so that this file stays in ASCII.
		It 'reads a CSV file whose columns semicolons separate, as Excel saves it where decimals take a comma' {
			$name = "L$([char]0xE9)a Moreau"
			$file = Join-Path $TestDrive 'semicolons.csv'
			Set-Content -Path $file -Encoding utf8NoBOM -Value @('Name;Email', "$name;lea.moreau@contoso.com", '')

			$run = Invoke-Setup @{ WhatIf = $true } -File $file

			$run.Lines | Should -Contain "Invite $name <lea.moreau@contoso.com> as a guest account"
		}

		It 'stops before signing in on a CSV file in another encoding than UTF-8' {
			$file = Join-Path $TestDrive 'windows-1252.csv'
			[System.IO.File]::WriteAllBytes($file,
				[System.Text.Encoding]::Latin1.GetBytes("Name,Email`r`nL$([char]0xE9)a Moreau,lea.moreau@contoso.com`r`n"))

			{ Invoke-Setup -File $file } | Should -Throw '*Save*windows-1252.csv in UTF-8*'
			(Get-FakeTenant).SignIns | Should -BeNullOrEmpty
		}

		It 'refuses an internal user whose address is in a domain of the tenant, where no guest account is' {
			$internalUsers = $script:InternalUsers + [pscustomobject]@{ Name = 'Carla Roux'; Email = 'carla.roux@Fabrikam.com' }

			{ Invoke-Setup -InternalUsers $internalUsers } | Should -Throw '*Carla Roux <carla.roux@Fabrikam.com>*fabrikam.com*'
			(Get-FakeTenant).Writes | Should -BeNullOrEmpty
		}

		It 'says the sign-in did not complete when it ends without a session' {
			(Get-FakeTenant).SignInCompletes = $false

			{ Invoke-Setup } | Should -Throw '*sign-in to Microsoft did not complete*'
			(Get-FakeTenant).Writes | Should -BeNullOrEmpty
		}

		It 'signs in to the tenant -TenantId names' {
			$null = Invoke-Setup @{ TenantId = (Get-FakeTenant).Organization.id; WhatIf = $true }

			(Get-FakeTenant).SignIns[0].TenantId | Should -Be (Get-FakeTenant).Organization.id
		}

		It 'signs in with a device code, where no browser opens, with -UseDeviceCode' {
			$null = Invoke-Setup @{ UseDeviceCode = $true; WhatIf = $true }

			(Get-FakeTenant).SignIns[0].UseDeviceCode | Should -BeTrue
		}
	}

	Context 'in a tenant whose tenant admin consented to some permissions before' {
		BeforeEach {
			$tenant = Get-FakeTenant
			$tenant.ServicePrincipals.Add(@{ id = 'bridge-sp'; appId = $script:AppId; appRoleAssignmentRequired = $false })
			$tenant.Grants.Add(@{
					id = 'earlier-grant'; clientId = 'bridge-sp'; consentType = 'AllPrincipals'; principalId = $null
					resourceId = 'graph-sp'; scope = ' User.Read Chat.Read Files.Read.All '
				})
		}

		It 'requires assignment first, then adds the missing permissions to the consent and keeps the others' {
			$missing = $script:BridgeScopes | Where-Object { $_ -notin @('User.Read', 'Chat.Read') }

			$run = Invoke-Setup
			$tenant = Get-FakeTenant

			$run.Lines | Should -Contain 'The consent also covers Files.Read.All, which the script keeps.'
			$run.Lines | Should -Contain 'Require assignment on the bridge''s enterprise application'
			$run.Lines | Should -Contain "Consent for the whole tenant to: $($missing -join ' ')"
			$tenant.Grants.Count | Should -Be 1
			-split $tenant.Grants[0].scope | Should -Be (@('User.Read', 'Chat.Read', 'Files.Read.All') + $missing)
			$tenant.Writes.IndexOf('PATCH /v1.0/servicePrincipals/bridge-sp') |
				Should -BeLessThan $tenant.Writes.IndexOf('PATCH /v1.0/oauth2PermissionGrants/earlier-grant')
		}
	}
}
