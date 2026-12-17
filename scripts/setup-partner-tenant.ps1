#Requires -Version 7.0
#Requires -Modules @{ ModuleName = 'Microsoft.Graph.Authentication'; ModuleVersion = '2.0' }

<#
.SYNOPSIS
Sets up a partner tenant for the Twake Teams Connect bridge, in one command.

.DESCRIPTION
Invites each internal user of the list as a guest account under their name, adds the guest accounts
to a team, consents for the whole tenant to the bridge's delegated permissions, requires assignment
on the bridge's enterprise application, and assigns the guest accounts to it. Internal users are the
people of the bridge's sponsor who moved to Twake Chat: each chats with the tenant's Teams users
from their guest account, through the bridge.

Run it with -WhatIf first: the dry run signs in to read only, lists every change, and makes none.
A second run changes nothing that is already done. The script prints what the bridge admin
declares for the tenant, and no secret.

.PARAMETER AppId
The bridge's app id, which the bridge admin gives.

.PARAMETER InternalUsers
A CSV file in UTF-8, with the columns Name and Email, which commas or semicolons separate: one
internal user per line, with the email address the bridge admin gives for them.

.PARAMETER TeamId
The id of the team the guest accounts join, its group id.

.PARAMETER TenantId
The tenant to sign in to, when the account can sign in to several.

.PARAMETER UseDeviceCode
Sign in with a code to type in a browser elsewhere, where the shell can open no browser, as in
Azure Cloud Shell.

.PARAMETER Files
Consent to Files.Read.All too, so that the files attached in the tenant's chats show in Twake Chat.

.PARAMETER Photos
Consent to User.ReadBasic.All too, so that Twake Chat shows the profile photos of the tenant's
Teams users.

.EXAMPLE
./setup-partner-tenant.ps1 -AppId <app id> -InternalUsers internal-users.csv -TeamId <team id> -WhatIf
#>
[CmdletBinding(SupportsShouldProcess)]
param(
	[Parameter(Mandatory)] [guid] $AppId,
	[Parameter(Mandatory)] [string] $InternalUsers,
	[Parameter(Mandatory)] [guid] $TeamId,
	[guid] $TenantId,
	[switch] $UseDeviceCode,
	[switch] $Files,
	[switch] $Photos
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# The bridge's delegated permissions, which its sign-in asks for (SIGN_IN_SCOPES, src/product/port.ts),
# and the two it asks for apart, when the tenant admin consented to them (FILE_SCOPES, PHOTO_SCOPES).
$BridgeScopes = @('User.Read', 'offline_access', 'Chat.Read', 'ChatMessage.Send', 'Chat.Create', 'ChatMember.ReadWrite')
if ($Files) { $BridgeScopes += 'Files.Read.All' }
if ($Photos) { $BridgeScopes += 'User.ReadBasic.All' }
# A dry run signs in with the read permissions alone, so that it can change nothing, whatever happens.
$ReadScopes = @('Directory.Read.All', 'TeamMember.Read.All')
$WriteScopes = @(
	'User.Invite.All',
	'TeamMember.ReadWriteNonOwnerRole.All',
	'Application.ReadWrite.All',
	'DelegatedPermissionGrant.ReadWrite.All',
	'AppRoleAssignment.ReadWrite.All'
)
$GraphAppId = '00000003-0000-0000-c000-000000000000'
# The bridge's app declares no app role, so an assignment names the default access.
$DefaultAccess = '00000000-0000-0000-0000-000000000000'
$RetryDelaysInSeconds = @(5, 10, 15, 30)

enum ChangeKind {
	CreateApplication
	RequireAssignment
	Consent
	Invite
	AddToTeam
	Assign
}

class InternalUser {
	[string] $Name
	[string] $Email
	[string] $UserId
	[bool] $Invited

	InternalUser([string]$Name, [string]$Email) {
		$this.Name = $Name
		$this.Email = $Email
	}

	[string] ToString() {
		return "$($this.Name) <$($this.Email)>"
	}
}

class Change {
	[ChangeKind] $Kind
	[string] $Line
	[InternalUser] $InternalUser

	Change([ChangeKind]$Kind, [string]$Line, [InternalUser]$InternalUser) {
		$this.Kind = $Kind
		$this.Line = $Line
		$this.InternalUser = $InternalUser
	}
}

# What the run read of the tenant, which its changes complete.
class TenantState {
	[hashtable] $Organization
	[hashtable] $Graph
	[hashtable] $Application
	[hashtable] $Grant
	[string[]] $Consented = @()
	[string[]] $MissingScopes = @()
}

class GraphRefusal {
	[string] $Text
	[int] $Status
	[string] $Code
	[string] $Message

	# Graph does not find yet an account it has just made: in the test tenant on 2026-12-17, it
	# refused the assignment of a guest account invited 2 s before, and accepted it 22 s later.
	[bool] IsAccountNotFoundYet() {
		return $this.Code -eq 'Request_BadRequest' -and $this.Message -eq 'Not a valid reference update.'
	}
}

function Write-Line([string]$Line) {
	Write-Information $Line -InformationAction Continue
}

function Invoke-Graph([string]$Method, [string]$Path, $Body = $null) {
	$request = @{ Method = $Method; Uri = $Path; OutputType = 'HashTable' }
	if ($null -ne $Body) {
		$request.Body = $Body | ConvertTo-Json -Depth 5 -Compress
		$request.ContentType = 'application/json'
	}
	try {
		Invoke-MgGraphRequest @request
	} catch {
		$refusal = Get-GraphRefusal $_
		throw [System.Management.Automation.ErrorRecord]::new(
			[System.Exception]::new($refusal.Text, $_.Exception), 'GraphRefusal', 'InvalidOperation', $refusal)
	}
}

# Invoke-MgGraphRequest gives Graph's answer in the error's details, after its status line and
# headers; its exception says only the status.
function Get-GraphRefusal([System.Management.Automation.ErrorRecord]$Failure) {
	$refusal = [GraphRefusal]@{ Text = $Failure.Exception.Message }
	$response = if ($Failure.ErrorDetails) { $Failure.ErrorDetails.Message } else { '' }
	$body = [regex]::Match($response, '\{\s*"error"\s*:[\s\S]*$')
	if (-not $body.Success) { return $refusal }
	try {
		$answered = ($body.Value | ConvertFrom-Json -AsHashtable).error
	} catch {
		return $refusal
	}
	$status = [regex]::Match($response, '^HTTP/\S+ (\d{3})', 'Multiline')
	if ($status.Success) { $refusal.Status = [int]$status.Groups[1].Value }
	$refusal.Code = $answered['code']
	$refusal.Message = $answered['message']
	$answer = (@($refusal.Status, $refusal.Code) | Where-Object { $_ }) -join ' '
	$request = if ($answered['innerError']) { " (request $($answered['innerError']['request-id']))" } else { '' }
	$refusal.Text = "Microsoft Graph answered ${answer}: $($refusal.Message)$request"
	$refusal
}

# Graph pages its lists.
function Get-GraphList([string]$Path) {
	$items = [System.Collections.Generic.List[object]]::new()
	$next = $Path
	while ($next) {
		$page = Invoke-Graph 'GET' $next
		foreach ($item in $page.value) { $items.Add($item) }
		$next = $page['@odata.nextLink']
	}
	$items.ToArray()
}

# OData doubles a quote inside a string.
function Get-GraphListWhere([string]$Path, [string]$Property, [string]$Value) {
	$literal = "'" + $Value.Replace("'", "''") + "'"
	Get-GraphList ($Path + '?$filter=' + [uri]::EscapeDataString("$Property eq $literal"))
}

function Get-GraphItemWhere([string]$Path, [string]$Property, [string]$Value) {
	$items = @(Get-GraphListWhere $Path $Property $Value)
	if ($items.Count -gt 0) { $items[0] } else { $null }
}

function Get-Column([object]$Row, [string]$Name) {
	$column = $Row.PSObject.Properties[$Name]
	if ($column) { "$($column.Value)".Trim() } else { '' }
}

# Excel separates a CSV file's columns with semicolons where the decimal separator is a comma, as in
# French ("Import or export text (.txt or .csv) files", Microsoft Support, read 2026-12-17). A file
# in another encoding than UTF-8 would send Graph mangled names.
function Read-InternalUserList([string]$Path) {
	$bytes = [System.IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Path).ProviderPath)
	try {
		$text = [System.Text.UTF8Encoding]::new($false, $true).GetString($bytes).TrimStart([char]0xFEFF)
	} catch [System.Text.DecoderFallbackException] {
		throw "Save $Path in UTF-8: it holds characters in another encoding."
	}
	$lines = @($text -split "`r?`n")
	$numbers = @(0..($lines.Count - 1) | Where-Object { $lines[$_].Trim() })
	if ($numbers.Count -lt 2) { throw "$Path lists no internal user." }
	$header = $lines[$numbers[0]]
	$delimiter = if ($header.Contains(';') -and -not $header.Contains(',')) { ';' } else { ',' }
	$rows = @($numbers | ForEach-Object { $lines[$_] } | ConvertFrom-Csv -Delimiter $delimiter)
	$seen = @{}
	for ($index = 0; $index -lt $rows.Count; $index++) {
		$lineNumber = $numbers[$index + 1] + 1
		$name = Get-Column $rows[$index] 'Name'
		$email = Get-Column $rows[$index] 'Email'
		if (-not $name -or $email -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') {
			throw "Line $lineNumber of ${Path}: each internal user needs a Name and an Email address."
		}
		if ($seen.ContainsKey($email)) { throw "Line $lineNumber of ${Path}: $email is listed twice." }
		$seen[$email] = $true
		[InternalUser]::new($name, $email)
	}
}

function Invoke-Change([Change]$Change, [TenantState]$Tenant) {
	switch ($Change.Kind) {
		([ChangeKind]::CreateApplication) {
			$Tenant.Application = Invoke-Graph 'POST' '/v1.0/servicePrincipals' @{
				appId = "$AppId"; appRoleAssignmentRequired = $true
			}
		}
		([ChangeKind]::RequireAssignment) {
			$null = Invoke-Graph 'PATCH' "/v1.0/servicePrincipals/$($Tenant.Application.id)" @{
				appRoleAssignmentRequired = $true
			}
		}
		([ChangeKind]::Consent) {
			if ($null -eq $Tenant.Grant) {
				$null = Invoke-Graph 'POST' '/v1.0/oauth2PermissionGrants' @{
					clientId = $Tenant.Application.id; consentType = 'AllPrincipals'; resourceId = $Tenant.Graph.id
					scope = $Tenant.MissingScopes -join ' '
				}
			} else {
				$null = Invoke-Graph 'PATCH' "/v1.0/oauth2PermissionGrants/$($Tenant.Grant.id)" @{
					scope = ($Tenant.Consented + $Tenant.MissingScopes) -join ' '
				}
			}
		}
		# The answer holds the invitation's redemption URL, which is never shown.
		([ChangeKind]::Invite) {
			$invitation = Invoke-Graph 'POST' '/v1.0/invitations' @{
				invitedUserEmailAddress = $Change.InternalUser.Email
				invitedUserDisplayName  = $Change.InternalUser.Name
				inviteRedirectUrl       = "https://myapps.microsoft.com/?tenantid=$($Tenant.Organization.id)"
				sendInvitationMessage   = $true
			}
			$Change.InternalUser.UserId = $invitation.invitedUser.id
			$Change.InternalUser.Invited = $true
		}
		([ChangeKind]::AddToTeam) {
			$null = Invoke-Graph 'POST' "/v1.0/teams/$TeamId/members" @{
				'@odata.type'     = '#microsoft.graph.aadUserConversationMember'
				roles             = @()
				'user@odata.bind' = "https://graph.microsoft.com/v1.0/users('$($Change.InternalUser.UserId)')"
			}
		}
		([ChangeKind]::Assign) {
			$null = Invoke-Graph 'POST' "/v1.0/servicePrincipals/$($Tenant.Application.id)/appRoleAssignedTo" @{
				principalId = $Change.InternalUser.UserId; resourceId = $Tenant.Application.id; appRoleId = $DefaultAccess
			}
		}
	}
}

$internalUserList = @(Read-InternalUserList $InternalUsers)
$signIn = @{
	Scopes       = if ($WhatIfPreference) { $ReadScopes } else { $ReadScopes + $WriteScopes }
	ContextScope = 'Process'
	NoWelcome    = $true
}
if ($PSBoundParameters.ContainsKey('TenantId')) { $signIn.TenantId = "$TenantId" }
if ($UseDeviceCode) { $signIn.UseDeviceCode = $true }
Connect-MgGraph @signIn
# Connect-MgGraph can end without a session and without an error, as it did in the test tenant on
# 2026-12-17 when no one signed in on the page it opened.
if (-not (Get-MgContext)) {
	throw 'The sign-in to Microsoft did not complete: run the script again, and sign in on the page it opens.'
}

try {
	$tenant = [TenantState]::new()
	$tenant.Organization = (Invoke-Graph 'GET' '/v1.0/organization').value[0]
	$domains = @($tenant.Organization.verifiedDomains | ForEach-Object { $_.name })
	# An address in one of the tenant's own domains is a member's, whom no invitation makes a guest
	# account.
	foreach ($internalUser in $internalUserList) {
		$domain = $internalUser.Email.Substring($internalUser.Email.LastIndexOf('@') + 1)
		$ownDomain = $domains | Where-Object { $_ -eq $domain } | Select-Object -First 1
		if ($ownDomain) {
			throw "$internalUser has an address in $ownDomain, one of this tenant's domains: a guest account is for an address outside them."
		}
	}
	$tenant.Graph = Get-GraphItemWhere '/v1.0/servicePrincipals' 'appId' $GraphAppId
	if ($null -eq $tenant.Graph) { throw 'This tenant has no service principal for Microsoft Graph.' }

	$tenant.Application = Get-GraphItemWhere '/v1.0/servicePrincipals' 'appId' "$AppId"
	$assigned = @()
	if ($null -ne $tenant.Application) {
		$tenant.Grant = Get-GraphList "/v1.0/servicePrincipals/$($tenant.Application.id)/oauth2PermissionGrants" |
			Where-Object { $_.consentType -eq 'AllPrincipals' -and $_.resourceId -eq $tenant.Graph.id } |
			Select-Object -First 1
		if ($null -ne $tenant.Grant) { $tenant.Consented = @(-split $tenant.Grant.scope) }
		$assigned = @(Get-GraphList "/v1.0/servicePrincipals/$($tenant.Application.id)/appRoleAssignedTo" |
				ForEach-Object { $_.principalId })
	}
	$members = @(Get-GraphList "/v1.0/teams/$TeamId/members" | ForEach-Object { $_.userId })
	$tenant.MissingScopes = @($BridgeScopes | Where-Object { $tenant.Consented -notcontains $_ })
	# A tenant admin may have consented to more than this run asks for, such as the files' permission.
	$extraScopes = @($tenant.Consented | Where-Object { $BridgeScopes -notcontains $_ })
	if ($extraScopes.Count -gt 0) {
		Write-Line "The consent also covers $($extraScopes -join ' '), which the script keeps."
	}

	# In this order, no account can use the consent before assignment is required.
	$changes = [System.Collections.Generic.List[Change]]::new()
	if ($null -eq $tenant.Application) {
		$changes.Add([Change]::new('CreateApplication', 'Create the bridge''s enterprise application, assignment required', $null))
	} elseif (-not $tenant.Application.appRoleAssignmentRequired) {
		$changes.Add([Change]::new('RequireAssignment', 'Require assignment on the bridge''s enterprise application', $null))
	}
	if ($tenant.MissingScopes.Count -gt 0) {
		$changes.Add([Change]::new('Consent', "Consent for the whole tenant to: $($tenant.MissingScopes -join ' ')", $null))
	}
	foreach ($internalUser in $internalUserList) {
		$user = Get-GraphItemWhere '/v1.0/users' 'mail' $internalUser.Email
		if ($null -eq $user) {
			$changes.Add([Change]::new('Invite', "Invite $internalUser as a guest account", $internalUser))
		} else {
			$internalUser.UserId = $user.id
		}
		if ($null -eq $user -or $members -notcontains $user.id) {
			$changes.Add([Change]::new('AddToTeam', "Add $internalUser to the team", $internalUser))
		}
		if ($null -eq $user -or $assigned -notcontains $user.id) {
			$changes.Add([Change]::new('Assign', "Assign $internalUser to the bridge's enterprise application", $internalUser))
		}
	}

	$target = "$($tenant.Organization.displayName) ($($tenant.Organization.id))"
	if ($changes.Count -eq 0) {
		Write-Line 'Nothing to change.'
	} else {
		Write-Line "Changes in $target for the bridge's app ${AppId}:"
		$changes | ForEach-Object { Write-Line $_.Line }
		if ($PSCmdlet.ShouldProcess($target, "Make the $($changes.Count) changes listed")) {
			foreach ($change in $changes) {
				$tries = 0
				while ($true) {
					try {
						Invoke-Change $change $tenant
						break
					} catch {
						$refusal = $_.TargetObject
						if ($change.InternalUser -and $change.InternalUser.Invited -and $tries -lt $RetryDelaysInSeconds.Count -and
							$refusal -is [GraphRefusal] -and $refusal.IsAccountNotFoundYet()) {
							$delay = $RetryDelaysInSeconds[$tries]
							Write-Line "Graph does not find $($change.InternalUser) yet: trying again in $delay s."
							Start-Sleep -Seconds $delay
							$tries++
							continue
						}
						$what = $change.Line.Substring(0, 1).ToLower() + $change.Line.Substring(1)
						throw [System.Management.Automation.ErrorRecord]::new(
							[System.Exception]::new(
								"Could not ${what}: $($_.Exception.Message) Run the script again: it makes only the changes still to make.",
								$_.Exception),
							'ChangeFailed', 'InvalidOperation', $change)
					}
				}
			}
			Write-Line 'Done.'
		} elseif ($WhatIfPreference) {
			Write-Line 'Dry run: nothing changed.'
		} else {
			Write-Line 'Nothing changed.'
		}
	}

	# The bridge matches the addresses of the tenant's Teams users against its email domains.
	Write-Line 'The bridge admin declares this tenant in TENANTS, among the partners:'
	[ordered]@{
		id           = $tenant.Organization.id
		name         = $tenant.Organization.displayName
		emailDomains = $domains
	} | ConvertTo-Json -Compress
	Write-Line "In ALLOWLIST, add $($tenant.Organization.displayName) to the tenants of: $($internalUserList.Email -join ', ')"
} finally {
	Disconnect-MgGraph | Out-Null
}
