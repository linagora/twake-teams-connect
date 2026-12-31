import type { LinkKind } from '../../notices.js';
import type { Catalogue } from '../catalogue.js';
import { APP_NAME, SCRIPT_NAME } from '../names.js';

const SIGN_IN_URL_SENT = 'the sign-in URL from the bridge bot';
const RETRY = `Open ${SIGN_IN_URL_SENT} again.`;

const ACCOUNT_KINDS: Readonly<Record<LinkKind, string>> = {
	guest: 'guest account',
	licensed: 'licensed account'
};

// The steps of the connection are those of docs/setup-m365.md, in the Microsoft Entra admin
// center's own words.
export const ENGLISH: Catalogue = {
	common: {
		backToTwakeChat: 'Return to Twake Chat',
		labelled: (label, value) => `${label}: ${value}`
	},
	connection: {
		connectTitle: 'Connect your Microsoft 365 tenant',
		connectIntro: (organization, rolePhrase) =>
			`${organization} asks you to connect your Microsoft 365 tenant to its Twake Chat, ${rolePhrase}.`,
		rolePhrase: { home: 'as its home tenant', partner: 'as a partner tenant' },
		roleExplanation: {
			home: 'The home tenant is the organization’s own Microsoft 365 tenant, where the people who moved to Twake Chat keep a licensed Teams account.',
			partner:
				'A partner tenant is the Microsoft 365 tenant of partners who stay on Teams: the organization’s people chat with them from Twake Chat, through guest accounts in your tenant.'
		},
		permissionsTitle: `What the ${APP_NAME} app may do in your tenant`,
		permissionsIntro:
			'You consent on Microsoft’s page to these permissions, all of them delegated: the app acts only in the name of an account that signs in to it. Once your tenant is connected, this page tells you how to limit it to the accounts you assign to it.',
		permissions: {
			'User.Read':
				'Read the profile of the account that signs in: its id, its type, its email address and its organization.',
			offline_access: 'Stay signed in, so that an account’s link outlives its first sign-in.',
			'Chat.Read':
				'Read the messages and the members of the Teams chats of the accounts that link, and subscribe to their change notifications.',
			'ChatMessage.Send':
				'Send in Teams the messages that the accounts that link write in Twake Chat.',
			'Chat.Create': 'Open Teams chats for the accounts that link.',
			'ChatMember.ReadWrite':
				'Add and remove the members of the group chats of the accounts that link.'
		},
		nextTitle: 'What happens next',
		next: [
			'You sign in on Microsoft’s page, as an administrator of your tenant, and consent for the whole tenant.',
			'You sign in once more, with the same account, so that we read your tenant’s name and domains: that sign-in only asks to read your profile, and no token of it is kept.',
			'This page then lists what is left to do in your tenant.'
		],
		peopleByHand:
			'What is left to do in your tenant concerns the accounts of the people whom the organization chose for it, at these email addresses:',
		continueLabel: 'Continue to Microsoft',
		validity: (expiresAt, formats) =>
			`This connection URL works once and expires on ${formats.date(expiresAt)}.`,
		connectedTitle: 'Tenant connected',
		connectedIntro: (tenant, organization, rolePhrase) =>
			`The tenant ${tenant} is connected to ${organization}’s Twake Chat, ${rolePhrase}.`,
		progress: {
			starting: 'The organization’s bridge is being started, which takes a few minutes.',
			restarting:
				'The organization’s bridge is restarting with your tenant, which takes a few seconds.',
			waiting: 'The organization’s bridge starts once its home tenant is connected.'
		},
		leftTitle: 'What is left to do in your tenant',
		leftIntro:
			'Until you require assignment, Microsoft lets every account of your tenant sign in to the app: do these steps now, so that only the accounts concerned use it.',
		requireAssignmentStep: `Require assignment: in the Microsoft Entra admin center, under Enterprise applications, open ${APP_NAME}, then Properties, set “Assignment required?” to Yes and save. Users and other applications must then be assigned to the app before they can use it.`,
		assignStep:
			'Assign the accounts concerned, and only them: under Users and groups, Add user/group, pick each account, then Assign.',
		inviteStep:
			'Invite the guest accounts: under Users, New user, Invite external user, with the email address the organization gives you for each person. Each person receives an invitation by email, which they redeem.',
		assignGuestsStep:
			'Assign the guest accounts to the app: under Users and groups, Add user/group, pick each guest account, then Assign.',
		script: (appId) =>
			`For a partner tenant, one script does all of this in one command, the guest accounts included: ${SCRIPT_NAME}, which the organization can give you. Its AppId parameter is ${appId}.`,
		optional: {
			title: 'Optional permissions',
			intro: `The bridge works without them. A permission that you tick is added to those that the ${APP_NAME} app holds for every account of your tenant, and none is removed.`,
			grantNote:
				'If you tick a box, Microsoft’s consent page also lists DelegatedPermissionGrant.ReadWrite.All: the session needs it to add a permission to the app.',
			unticked:
				'A box left unticked adds nothing. You can give the permission later, with an update URL that the organization sends you.',
			given: (list) => `Already given, as the platform last recorded: ${list}.`,
			consents: {
				files: {
					label: 'Files attached in Teams',
					name: 'files',
					text: 'Lets the bridge read the files that people attach to their Teams messages, and bring them to Twake Chat. Without it, Twake Chat shows only the name of the file. The permission covers every file that the account of a link can open; the bridge reads only those that a message attaches.'
				},
				photos: {
					label: 'Profile photos',
					name: 'photos',
					text: 'Lets the bridge show the profile photo of each Teams person as their avatar in Twake Chat. Without it, each of them shows as a letter. A photo can take a day to appear. The permission itself reads the basic profile of every account of your tenant, its name, email address and photo; the bridge reads photos only.'
				},
				edits: {
					label: 'Edits and deletions made in Twake Chat',
					name: 'edits and deletions',
					text: 'Lets the bridge edit or delete in Teams a message that its author edits or deletes in Twake Chat. Without it, the message stays as it is in Teams, and the bot tells its author. The permission covers reading and writing in every chat that the linked account can open; the bridge edits and deletes only the messages of the person who makes the change.'
				}
			}
		},
		setup: {
			title: 'What the platform also does in your tenant',
			intro: `Once you consent, the platform also sets your tenant up, in your own session: it adds the ${APP_NAME} app to your tenant, grants it the six permissions below for every account of your tenant, then deletes its onboarding app from your tenant and keeps no token.`,
			homeIntro: `In the organization’s home tenant, the platform also assigns the app to the accounts of the people on the organization’s allowlist, found by their email address, and then requires assignment, so that only these accounts can sign in to it.`,
			partnerIntro: `In a partner tenant, the platform also invites a guest account for each person on the organization’s allowlist whose entry names your tenant, at the email address of their entry and under their name in the organization’s directory, without Microsoft’s invitation email. It then assigns the app to these accounts and requires assignment, so that only they can sign in to it. It makes no team and adds no guest account to one. Where your tenant restricts who may invite guests, your account also needs the Guest Inviter or the User Administrator role of Microsoft Entra, or Microsoft refuses the invitations, and the page that follows the setup says so.`,
			peopleIntro: {
				home: `The organization chose these people for your tenant. The session finds the account of each at the email address below and assigns it to the ${APP_NAME} app, so that the person can sign in to it:`,
				partner: `The organization chose these people for your tenant. The session finds the guest account of each at the email address below, invites one where your tenant has none, and assigns it to the ${APP_NAME} app, so that the person can sign in to it:`
			},
			roles:
				'Your account needs the Cloud Application Administrator or the Application Administrator role of Microsoft Entra. It needs no Teams licence.',
			onboardingTitle: `What the ${APP_NAME} onboarding app may do in your tenant`,
			onboardingIntro:
				'Microsoft shows you these permissions on its consent page, which you accept for your own account alone. They are all delegated: the app acts only as you, with the rights your roles give you.',
			onboardingPermissions: {
				'User.Read': 'Read your profile and your organization’s name and domains.',
				'User.ReadBasic.All': 'Find an account of your tenant by its email address.',
				'Application.Read.All':
					'Read the apps of your tenant, to find the bridge’s app and to read the permissions granted to it.',
				'Application.ReadWrite.All': `Add the ${APP_NAME} app to your tenant, and delete the onboarding app from it.`,
				'AppRoleAssignment.ReadWrite.All': `Assign accounts to the ${APP_NAME} app.`,
				'DelegatedPermissionGrant.ReadWrite.All': `Grant the ${APP_NAME} app its permissions for every account of your tenant.`,
				'User.Invite.All':
					'Invite the guest accounts of the people on the allowlist to your tenant, in a partner tenant only.',
				'User.DeleteRestore.All':
					'Delete the guest accounts that the setup made for the people who left, where you tick the box for it, in a partner tenant only.'
			},
			grantTitle: `What the platform grants the ${APP_NAME} app`,
			grantIntro:
				'Microsoft does not show you this grant, which the platform makes itself once you consent to the onboarding app. The app gets these six permissions, for every account of your tenant:',
			next: [
				'You sign in on Microsoft’s page, as an administrator of your tenant, and accept the onboarding app’s permissions for your own account alone. Leave the box for your whole organization unticked, if Microsoft shows it: the session works either way.',
				'The platform reads your tenant’s name and domains, adds the app to your tenant, grants it its permissions, and deletes the onboarding app from your tenant. It keeps no token.',
				'This page then says what was done and what is left to do in your tenant.'
			],
			byHand:
				'If you decline the onboarding app, you can still connect your tenant: you consent to the app yourself on Microsoft’s page, as before, and set your tenant up by hand.',
			byHandLabel: 'Connect without the setup',
			declinedMessage:
				'Microsoft did not give the consent to the onboarding app, so the platform set nothing up in your tenant. Open the connection URL again to start over: it still works.',
			missingRole:
				'If Microsoft’s page asked for an admin’s approval, the account you signed in with does not hold the role that the session needs.',
			declinedByHand: `You can also connect your tenant without the onboarding app: consent to the ${APP_NAME} app on Microsoft’s page, then set your tenant up by hand.`,
			declinedLabel: `Consent to the ${APP_NAME} app`,
			done: `The ${APP_NAME} app is in your tenant and holds its six permissions for every account of your tenant. The platform deleted its onboarding app from your tenant and kept no token.`,
			incomplete: {
				application: `The platform could not add the ${APP_NAME} app to your tenant: Microsoft refused, or did not answer. Consent to the app on Microsoft’s page, as the guide says, then do the steps below.`,
				grant: `The platform added the ${APP_NAME} app to your tenant but could not grant it its permissions: Microsoft refused, or did not answer. Consent to the app on Microsoft’s page, as the guide says, then do the steps below.`,
				invitation: `The platform did not invite a guest account for every person concerned: Microsoft refused or did not answer a call, or the people this page names have an email address in one of your tenant’s own domains, or that several accounts carry. Invite the guest accounts concerned yourself, as the steps below say.`,
				assignment: `The platform did not assign the app to every account concerned: Microsoft refused or did not answer a call, or the people this page names have no account at their address, or several. Assign the accounts concerned yourself, as the steps below say.`,
				deletion: `The platform did not delete all the guest accounts of the people who left: Microsoft refused, or did not answer. Delete them yourself in the Microsoft Entra admin center, under Users, or open the update URL below once your account holds the User Administrator or the Privileged Authentication Administrator role.`,
				requirement: `The platform did not require assignment on the app, so that every account of your tenant can still sign in to it. Require it yourself, as the steps below say, once the accounts concerned are assigned.`,
				cleanup: `The platform could not delete its onboarding app from your tenant. Delete the enterprise application named ${APP_NAME} onboarding yourself: in the Microsoft Entra admin center, under Enterprise applications.`
			},
			progress: {
				title: `Setting up your tenant`,
				unfinishedTitle: `Setup to finish`,
				stoppedTitle: `Setup stopped`,
				leftAgain: (steps) =>
					`Like the session before it, and for the same reason, this session could not finish ${steps.length > 1 ? 'these steps' : 'this step'}: ${steps.map((step) => `“${step}”`).join(', ')}.`,
				leftAgainRole: `Each new session stops there too, until the account you signed in with holds one of the roles named below.`,
				running: `The platform is setting your tenant up, in your session. This page refreshes itself every few seconds while the setup runs: refresh it yourself if it does not.`,
				stepsTitle: `The steps of the setup`,
				steps: {
					application: `Add the ${APP_NAME} app to your tenant`,
					grant: `Grant the ${APP_NAME} app its six permissions for every account of your tenant`,
					invitation: `Invite a guest account for each person on the allowlist`,
					assignment: `Assign the app to the accounts of the people on the allowlist`,
					deletion: `Delete the guest accounts of the people who left`,
					requirement: `Require assignment to sign in to the app`,
					cleanup: `Delete the onboarding app from your tenant`
				},
				states: {
					waiting: `Waiting`,
					running: `In progress`,
					done: `Done`,
					nobody: `No one for now`,
					left: `Left to do`
				},
				invited: (count) => `Guest accounts invited: ${count}.`,
				assigned: (count, named) => `Accounts assigned: ${count} of ${named}.`,
				unassigned: (count) => `Assignments removed for the people who left: ${count}.`,
				kept: (count) =>
					`Accounts of people who left that stay assigned for now: ${count}. Either another organization’s allowlist still names them, or the account of the same person at their new address is not ready yet.`,
				deleted: (count) => `Guest accounts deleted: ${count}.`,
				guestsKept: (count) =>
					`Guest accounts kept: ${count}. Either another organization’s allowlist still names them, or their person came back, or their assignment was not removed.`,
				optionalHeld: (list) => `Optional permissions that the app holds in your tenant: ${list}.`,
				optionalMissing: (list) =>
					`Optional permissions that the app does not hold, as the platform last recorded: ${list}. The bridge works without them; you can give them later, with an update URL that the organization sends you.`,
				peopleTitle: `People the platform could not assign`,
				peopleIntro: `The platform found no account, or more than one, at the email address of these people of the allowlist, and assigned none to them. Fix the address in the allowlist or the account, then assign the account yourself, as the steps below say.`,
				peopleReasons: {
					'no account': `no account at this address`,
					'several accounts': `several accounts at this address`,
					'own domain': `no account at this address, which is in one of your tenant’s own domains: no guest account is made for it`,
					'invalid address': `Microsoft does not accept this address for a guest account (a plus sign, for example): no guest account is made for it`
				},
				nextTitle: `What comes next`,
				nobody: {
					home: `No one on the organization’s allowlist is attached to your tenant yet: you have nothing to do for now. Once the organization has added people, it sends you an update URL. Open it and sign in with the same account: its session assigns their accounts to the app.`,
					partner: `No one on the organization’s allowlist is attached to your tenant yet: you have nothing to do for now. Once the organization has added people, it sends you an update URL. Open it and sign in with the same account: its session invites a guest account for each of them and assigns it to the app.`
				},
				nobodyUntilThen: `Until then, only an account already assigned to the app, or a Global Administrator, can sign in to it.`,
				nextByHandTitle: `Or add them by hand`,
				nextByHandIntro: `Without an update URL, do these steps for each person the organization adds:`,
				refusals: {
					'guest invite settings': `Microsoft refused to invite the guest accounts: your tenant’s guest invite settings, or the roles of the account you signed in with, do not allow it. In the Microsoft Entra admin center, under Entra ID, External Identities, External collaboration settings, “Guest invite settings” decides who may invite guests: it must allow your account, or your account must hold the Guest Inviter or the User Administrator role. A change of this setting can take 15 to 60 minutes to apply.`,
					'cross-tenant access settings': `Microsoft refused to invite a guest account because of your tenant’s cross-tenant access settings: they must allow B2B collaboration with the organization of the person invited, and that organization’s admin must allow it too. In the Microsoft Entra admin center, under Entra ID, External Identities, check the cross-tenant access settings.`,
					other: `Microsoft refused to invite a guest account and did not say why. A setting of your tenant usually causes it. In the Microsoft Entra admin center, under Entra ID, External Identities, check the external collaboration settings (“Guest invite settings” decides who may invite guests, and “Collaboration restrictions” allows or denies invitations to domains) and the cross-tenant access settings. Your account may also need the Guest Inviter or the User Administrator role.`
				},
				roleNames: {
					'Cloud Application Administrator': 'Cloud Application Administrator',
					'Application Administrator': 'Application Administrator',
					'Privileged Role Administrator': 'Privileged Role Administrator',
					'User Administrator': 'User Administrator',
					'Privileged Authentication Administrator': 'Privileged Authentication Administrator',
					'Guest Inviter': 'Guest Inviter'
				},
				rolesTitle: `Roles these steps need`,
				rolesIntro: `Microsoft refused these steps, as it does when the account you signed in with lacks a role.`,
				rolesWhere: `In the Microsoft Entra admin center, under Users, open that account, then Assigned roles. A Privileged Role Administrator or a Global Administrator can add there one of the roles named for each step:`,
				finishTitle: `To finish`,
				finishWait: `Wait a few minutes, until Microsoft applies the role.`,
				finishOpen: `Open this update URL, and sign in with the same account:`,
				finishOnceMended: `Once what stopped the steps is mended, open this update URL:`,
				finishTerms: (expiresAt, formats) =>
					`This URL works once and expires on ${formats.date(expiresAt)}, and its session makes only the steps left. Keep it to yourself.`,
				finishWho: `An administrator of your tenant who holds that role and the Cloud Application Administrator or the Application Administrator role, or a Global Administrator, can open it in your place: that role alone does not let its holder consent to the onboarding app.`,
				finishByHandTitle: `Or finish by hand`,
				interrupted: `The platform stopped while it was setting your tenant up. The steps above show what it did before: do the others yourself, as the steps below say, and delete the onboarding app if it is still in your tenant.`,
				bridgeRemoved: `The organization removed its bridge while the platform was setting your tenant up, so the platform stopped. The steps above show what it did before: it stays in your tenant until you remove it, as the guide says.`,
				elsewhereTitle: `Page not available`,
				elsewhereMessage: `This page is for the browser that started the setup, and for a short time only. Open it in that browser; if the time has passed, ask the person who sent you the connection URL.`
			}
		},
		update: {
			title: 'Update your Microsoft 365 tenant',
			intro: (organization, rolePhrase) =>
				`${organization} asks you to apply the changes waiting in your Microsoft 365 tenant, which is connected to its Twake Chat, ${rolePhrase}.`,
			changesTitle: 'Changes waiting in your tenant',
			changesIntro: {
				home: `Since your tenant was set up, the organization added these people to its allowlist. The session finds the account of each at the email address below and assigns it to the ${APP_NAME} app, so that the person can sign in to it:`,
				partner: `Since your tenant was set up, the organization added these people to its allowlist. The session finds the guest account of each at the email address below, invites one where your tenant has none, and assigns it to the ${APP_NAME} app, so that the person can sign in to it. Where your tenant restricts who may invite guests, your account also needs the Guest Inviter or the User Administrator role of Microsoft Entra:`
			},
			leftIntro: `Since your tenant was set up, the organization removed these people from its allowlist, or their entry no longer names your tenant, or their address changed. The session removes the assignment of the account at each email address below to the ${APP_NAME} app, so that the account no longer opens the bridge. It leaves an account assigned where the account of the same person at their new address is not ready yet:`,
			deleteTitle: 'Guest accounts of the people who left',
			deleteIntro:
				'The setup made these guest accounts in your tenant, for people whom the organization’s allowlist no longer names for it at these addresses:',
			deleteLabel: 'Also delete these guest accounts in this session',
			deleteNote:
				'Teams then shows “Unknown User” instead of their name in past chats, for good. The person also loses any other access that your tenant gave this account, such as to teams and files. Microsoft keeps a deleted account for 30 days, during which your tenant can restore it. Deleting an account takes the User Administrator or the Privileged Authentication Administrator role of Microsoft Entra. If you tick the box, the session also asks Microsoft for the User.DeleteRestore.All permission, which its consent page shows.',
			deleteUnticked:
				'Left unticked, the box deletes nothing: these guest accounts stay in your tenant, and an update URL offers them again.',
			deleteOthers: 'The session deletes none of the other accounts above.',
			deleteChanged:
				'This list changed while the page was open. Read it again before you tick the box.',
			deleteGone:
				'There is no guest account left to delete: the list changed while the page was open.',
			ticksCleared: 'No box is ticked now: tick again the ones you want.',
			noChanges:
				'No change is waiting: the session only checks that your tenant is as the organization’s allowlist asks, then deletes its onboarding app from your tenant.',
			againTitle: 'Why Microsoft asks for your consent again',
			again:
				'Each session deletes the onboarding app from your tenant when it ends, so that nothing of it stays there. Microsoft therefore shows its consent page again, which you accept for your own account alone. It asks only for the permissions that the changes above need.',
			apply:
				'The platform applies the changes above to your tenant, deletes the onboarding app from your tenant, and keeps no token.',
			validity: (expiresAt, formats) =>
				`This update URL works once and expires on ${formats.date(expiresAt)}.`,
			done: `The platform applied the changes waiting in your tenant, then deleted its onboarding app from your tenant and kept no token.`
		},
		failures: {
			unknown: {
				title: 'Unknown connection URL',
				message:
					'This connection URL matches no connection in progress. Ask the person who sent it for a new one.'
			},
			used: {
				title: 'Connection URL already used',
				message:
					'This connection URL was already used: it works once. If you used it yourself, your tenant is connected; otherwise, ask the person who sent it for a new one.'
			},
			expired: {
				title: 'Connection URL expired',
				message: 'This connection URL expired. Ask the person who sent it for a new one.'
			},
			revoked: {
				title: 'Connection URL revoked',
				message:
					'This connection URL was revoked: it can no longer connect a tenant. Ask the person who sent it for a new one.'
			},
			'step expired': {
				title: 'Step expired',
				message:
					'This step of the connection expired or was already used. Open the connection URL again: it says whether your tenant is connected, or lets you start over.'
			},
			'other browser': {
				title: 'Another browser',
				message:
					'This answer from Microsoft reached a browser other than the one that started the connection: no tenant is connected. Open the connection URL again, in one browser, and go through every page from start to end.'
			},
			'bridge unavailable': {
				title: 'Connection unavailable for now',
				message:
					'The organization’s bridge cannot take a tenant for now. Open the connection URL again in a few minutes, or ask the person who sent it.'
			},
			'home tenant exists': {
				title: 'Home tenant already connected',
				message:
					'The organization already has a home tenant: this connection URL can no longer connect yours. Ask the person who sent it.'
			},
			'consent refused': {
				title: 'Consent not given',
				message:
					'Microsoft did not give the consent: no tenant is connected. Open the connection URL again to start over, with an administrator account of your tenant.'
			},
			'sign-in refused': {
				title: 'Sign-in interrupted',
				message:
					'The sign-in to your tenant did not complete: no tenant is connected. Open the connection URL again to start over.'
			},
			'other tenant': {
				title: 'Not the tenant that consented',
				message:
					'The account that signed in does not belong to the tenant that consented: no tenant is connected. Open the connection URL again to start over, with the same administrator account.'
			},
			'unusable organization': {
				title: 'Tenant unreadable',
				message:
					'Microsoft gave no name or domain that the bridge can take for your tenant: no tenant is connected. Ask the person who sent you this connection URL.'
			},
			'already connected': {
				title: 'Tenant already connected',
				message:
					'Your tenant is already connected to the organization: nothing changed. Ask the person who sent you this connection URL.'
			},
			'name taken': {
				title: 'Name already taken',
				message:
					'Another tenant of the organization has your tenant’s name: no tenant is connected. Ask the person who sent you this connection URL.'
			},
			'credentials rejected': {
				title: 'Connection impossible for now',
				message:
					'The connection could not be made: the problem is on our side, and we were told. Open the connection URL again in a few hours.'
			},
			'microsoft unavailable': {
				title: 'Microsoft does not answer',
				message:
					'Microsoft did not answer as expected, or not in time: no tenant is connected. Open the connection URL again in a few minutes.'
			},
			'not connected': {
				title: 'Tenant not connected',
				message:
					'The bridge could not take your tenant: no tenant is connected. Open the connection URL again in a few minutes, or ask the person who sent it.'
			},
			'setup running': {
				title: 'Setup in progress',
				message:
					'A setup of your tenant is running: nothing changed, and the update URL still works. Wait until the setup ends, then open the URL again.'
			},
			'no tenant setup': {
				title: 'Nothing to update',
				message:
					'The platform no longer sets up the tenant that this URL is for: it was disconnected, or connected again by hand. Nothing changed. Ask the person who sent you this URL.'
			}
		},
		updateFailures: {
			used: {
				title: 'Update URL already used',
				message:
					'This update URL was already used: it works once. If changes still wait in your tenant, ask the person who sent it for a new one.'
			},
			expired: {
				title: 'Update URL expired',
				message: 'This update URL expired. Ask the person who sent it for a new one.'
			},
			revoked: {
				title: 'Update URL revoked',
				message:
					'This update URL was revoked, so the platform changed nothing in your tenant. Ask the person who sent it for a new one.'
			},
			'other browser': {
				title: 'Another browser',
				message:
					'This answer from Microsoft reached a browser other than the one that started the update, so the platform changed nothing in your tenant. Open the update URL again, in one browser, and go through every page from start to end.'
			},
			'bridge unavailable': {
				title: 'Update unavailable for now',
				message:
					'The organization’s bridge is not available for now, so the platform changed nothing in your tenant. Open the update URL again in a few minutes, or ask the person who sent it.'
			},
			'consent refused': {
				title: 'Consent not given',
				message:
					'Microsoft did not give the consent, so the platform changed nothing in your tenant. Open the update URL again to start over, with an administrator account of your tenant.'
			},
			'sign-in refused': {
				title: 'Sign-in interrupted',
				message:
					'The sign-in to your tenant did not complete, so the platform changed nothing in it. Open the update URL again to start over.'
			},
			'other tenant': {
				title: 'Not the tenant of this URL',
				message:
					'The account that signed in does not belong to the tenant that this URL is for, so the platform changed nothing. Open the update URL again and sign in with an administrator account of the tenant concerned.'
			},
			'credentials rejected': {
				title: 'Update impossible for now',
				message:
					'The update could not be made: the problem is on our side, and we were told. The platform changed nothing in your tenant. Open the update URL again in a few hours.'
			},
			'microsoft unavailable': {
				title: 'Microsoft does not answer',
				message:
					'Microsoft did not answer as expected, or not in time, so the platform changed nothing in your tenant. Open the update URL again in a few minutes.'
			}
		}
	},
	signIn: {
		unknownUrl: {
			title: 'Unknown sign-in URL',
			message: 'This sign-in URL is not valid. Send “link” to the bridge bot to receive yours.'
		},
		failed: {
			title: 'Sign-in failed',
			message:
				'The bridge could not process your sign-in. Open the sign-in URL again in a few minutes.'
		},
		noDoublePuppet: {
			title: 'Link not possible yet',
			message:
				'The bridge must be able to post the messages you write in Teams to Twake Chat under your account, and your account does not allow it yet: the bridge admin must finish the setup. Open this URL again once it is done.'
		},
		linkedUrl: (tenant) => ({
			title: 'Account already linked',
			message: `Your Teams account in ${tenant} is already linked: this URL no longer opens a sign-in.`
		}),
		otherAccount: (accountEmail) => ({
			title: 'Account refused',
			message: `You signed in with the account ${accountEmail}, but your entry in the bridge’s allowlist has a different email address: no link was made. If this account is yours, ask your organization admin to replace the email address in your entry with ${accountEmail}, then open ${SIGN_IN_URL_SENT} again: it will link this account. Otherwise, open ${SIGN_IN_URL_SENT} again and sign in with the email address the page suggests.`
		}),
		linked: (tenant) => ({
			title: 'Account linked',
			message: `Your Teams account in ${tenant} is linked. You will receive a confirmation from the bridge bot in Twake Chat.`
		}),
		expired: {
			title: 'Sign-in expired',
			message: `This sign-in expired or was already used. ${RETRY}`
		},
		notCompleted: (tenant) => ({
			title: 'Sign-in interrupted',
			message: `The sign-in to ${tenant} did not complete. ${RETRY}`
		}),
		notOnAllowlist: {
			title: 'Link not possible',
			message:
				'Your account is no longer on the bridge’s allowlist: ask the bridge admin to add you to it.'
		},
		notConfirmed: (tenant) => ({
			title: 'Sign-in not confirmed',
			message: `Microsoft did not confirm the sign-in to ${tenant}. ${RETRY}`
		}),
		otherTenant: (tenant) => ({
			title: 'Account refused',
			message: `You signed in with an account from a tenant other than ${tenant}: no link was made. ${RETRY} Sign in with the email address the page suggests.`
		}),
		alreadyLinked: (tenant) => ({
			title: 'Account already linked',
			message: `Your Teams account in ${tenant} is already linked: nothing changed.`
		})
	},
	fileUrl: {
		noFile: {
			title: 'File not found',
			message:
				'No file is available at this address, which may have expired. Ask the person who sent you the file to send it again.'
		},
		unavailable: {
			title: 'File unavailable for now',
			message: 'This file is unavailable for now. Try again in a few minutes.'
		},
		fileDetails: (size, expiresAt, formats) => {
			const until = `available until ${formats.day(expiresAt)}`;
			return size === null ? until : `${formats.size(size)}, ${until}`;
		}
	},
	poll: {
		label: 'Poll',
		howToAnswer: 'To answer, write your choice here.'
	},
	platform: {
		unknownCallback: {
			title: 'Unknown sign-in',
			message:
				'This sign-in does not match any bridge. Open the sign-in URL from the bridge bot again.'
		},
		bridgeUnavailable: {
			title: 'Bridge unavailable for now',
			message: 'The bridge does not answer for now. Open this URL again in a few minutes.'
		}
	},
	statements: {
		month: 'Month',
		previousMonth: 'Month before',
		noPreviousMonth: 'none (first month)',
		organizationId: 'Organization ID',
		domain: 'Domain',
		billedInternalUsers: 'Billed internal users',
		previousBilledInternalUsers: 'Billed internal users the month before',
		matrixAccount: 'Matrix account',
		name: 'Name',
		hasJoined: 'Joined since the month before',
		joined: 'Joined since the month before',
		left: 'Left since the month before',
		yes: 'yes',
		no: 'no',
		notOver: 'This month is not over: the figures may still change.',
		noDomains: 'The domains could not be read: their column is left empty.',
		noNames: 'The names could not be read from the directory: their column is left empty.'
	},
	bot: {
		portalRoomTopic:
			'Bridged to a Microsoft Teams chat. This room is not end-to-end encrypted: your messages leave Twake Chat for Teams.',
		help: [
			'Teams bridge commands:',
			'• link: sends your sign-in URLs, for each tenant without an active link',
			'• unlink [<tenant>]: removes your link with that tenant, or all your links',
			'• status: shows the state of your links, tenant by tenant',
			'• chat <email> [<email> ...]: opens a Microsoft Teams chat with these people',
			'• add <email>: adds this person to one of your groups bridged to Microsoft Teams',
			'• reopen: reopens the chats of your licensed account through your guest accounts',
			'• help: shows this help'
		],
		unknownCommand: 'Unknown command. Send “help” to see the commands.',
		unencryptedDirectChat:
			'The bridge bot cannot read the messages in the end-to-end encrypted direct chat you invited it to: it reads your commands here. Send “help” to see them.',
		linking: {
			notOnAllowlist:
				'Your account is not on the bridge’s allowlist: ask the bridge admin to add you to it.',
			signInLine: (tenant, url) => `• ${tenant}: ${url}`,
			signInOffer: {
				one: 'To link your Teams account, open the tenant’s sign-in URL and sign in:',
				several: 'To link your Teams accounts, open the sign-in URL of each tenant and sign in:'
			},
			microsoftAsks:
				'Microsoft asks you to sign in with your organization’s Microsoft account if you have one, and otherwise sends a code to your email address, which must be able to receive mail. If Microsoft then shows a page where a partner organization asks to read your name and email address, accept it.',
			firstSignInUrls: {
				introduction:
					'Hello, I am the Teams bridge bot. The bridge connects Twake Chat to your Teams accounts. You are on the bridge’s allowlist: you can link your accounts. Once an account is linked, the bridge acts in Teams on your behalf: it reads your Teams chats to show them here, sends your messages to them and opens new ones when you ask. You can end a link at any time by sending me “unlink”.',
				validity: {
					one: 'This sign-in URL stays valid until the account is linked. Send “help” to see the commands.',
					several:
						'These sign-in URLs stay valid until the tenant’s account is linked. Send “help” to see the commands.'
				},
				help: 'Send “help” to see the commands.'
			},
			addedSignInUrls: {
				one: 'Your access to the Teams bridge has changed. To link your Teams account in the following tenant, open its sign-in URL and sign in:',
				several:
					'Your access to the Teams bridge has changed. To link your Teams accounts in the following tenants, open the sign-in URL of each and sign in:'
			},
			readySignInUrls: {
				one: 'Your access to the following tenant is ready. To link your Teams account, open its sign-in URL and sign in:',
				several:
					'Your access to the following tenants is ready. To link your Teams accounts, open the sign-in URL of each and sign in:'
			},
			beingPrepared: {
				announced: (tenants, formats) =>
					tenants.length > 1
						? `Your access to the tenants ${formats.list(tenants)} is being prepared: I will write to you again, with their sign-in URLs, as soon as each is ready.`
						: `Your access to the tenant ${formats.list(tenants)} is being prepared: I will write to you again, with its sign-in URL, as soon as it is ready.`,
				unavailable: (tenants, formats) =>
					tenants.length > 1
						? `Your access to the tenants ${formats.list(tenants)} is being prepared: their sign-in URLs are not available yet.`
						: `Your access to the tenant ${formats.list(tenants)} is being prepared: its sign-in URL is not available yet.`
			},
			allLinked: 'Each of your tenants already has an active link: send “status” to see them.',
			linkStatus: {
				title: 'Status of your links:',
				none: (tenant) => `• ${tenant}: none`,
				preparing: (tenant) => `• ${tenant}: none yet, your access is being prepared`,
				broken: (tenant, linkKind) =>
					`• ${tenant}: broken (${ACCOUNT_KINDS[linkKind]}), send “link” to restore it`,
				active: (tenant, linkKind, { receivesEvents, otherAddress }) =>
					[
						`• ${tenant}: active (${ACCOUNT_KINDS[linkKind]})`,
						...(otherAddress === null
							? []
							: [
									`through ${otherAddress}, which is not the email address in your allowlist entry`
								]),
						...(receivesEvents ? [] : ['not receiving Teams messages'])
					].join(', ')
			},
			unlinked: (tenants) =>
				tenants.length > 1
					? `Links removed: ${tenants.join(', ')}. You leave the rooms of these tenants.`
					: `Link removed: ${tenants.join(', ')}. You leave the rooms of this tenant.`,
			linkHasOtherAddress: (tenant, accountEmail, entryEmail) =>
				`Your link with ${tenant} uses the account ${accountEmail}, while your entry in the bridge’s allowlist now has the email address ${entryEmail}. Your exchanges go on through that account: if it is the right one in that tenant, you have nothing to do. To move to the account ${entryEmail}, send “unlink ${tenant}”, then “link”: you will leave the rooms of that tenant, and open your chats again with “chat”.`,
			linksEndedByAllowlist: ({ named, removed, several }, formats) => {
				const removedLabel = formats.plural(removed, {
					one: 'a tenant removed from the bridge',
					other: `${formats.count(removed)} tenants removed from the bridge`
				});
				const list = formats.list(removed === 0 ? named : [...named, removedLabel]);
				return [
					`The bridge’s allowlist no longer allows your ${several ? 'links' : 'link'} with ${list}:`,
					`${several ? 'they have ended' : 'it has ended'}, and the bridge no longer acts in Teams on your behalf in ${several ? 'these tenants' : 'this tenant'}.`,
					`You leave the rooms of ${several ? 'these tenants' : 'this tenant'}.`,
					'If this is a mistake, ask the bridge admin.'
				].join(' ');
			},
			bridgeRemoved:
				'The bridge between Twake Chat and Microsoft Teams has been removed: no link with Teams is possible anymore, and the bridge no longer acts in Teams on your behalf. Your rooms bridged to Teams chats stay here with their history, but what is written in them no longer reaches Teams. I am leaving this chat: I will no longer answer your commands.',
			noLink: {
				any: 'You have no links.',
				tenant: (tenant) => `You have no link with ${tenant}.`
			},
			unknownTenant: (tenants) =>
				`None of your tenants has that name. Your tenants: ${tenants.join(', ')}.`,
			linked: (tenant, linkKind, email) =>
				`Link established with ${tenant}: the bridge acts in Teams through your ${ACCOUNT_KINDS[linkKind]} ${email}.`,
			cannotReceiveEvents: (tenant) =>
				`${tenant}: this Teams account does not let the bridge receive Teams messages; they will not arrive in Twake Chat.`,
			linkBroken: {
				SIGN_IN_REQUIRED: (tenant) =>
					`Your link with ${tenant} is broken: Microsoft no longer lets the bridge act through your Teams account. To restore it, open this sign-in URL and sign in; the Teams messages received in the meantime will then arrive:`,
				QUOTA_REACHED: (tenant) =>
					`Your link with ${tenant} is broken: Teams refuses to send the bridge the messages from your Teams chats, as it does when a Microsoft quota is reached for your account or for ${tenant}. Notify the tenant admin of ${tenant}; once the quota has been freed up, open this sign-in URL and sign in, and the Teams messages received in the meantime will then arrive:`,
				ACCOUNT_REFUSED: (tenant) =>
					`Your link with ${tenant} is broken: Teams refuses the bridge every chat of your account, as it does for an account without a Teams licence. If your organization took that licence back, send “reopen”: your chats with your partners go on through your guest accounts in their tenants. Otherwise, notify the tenant admin of ${tenant}; once the access is restored, open this sign-in URL and sign in, and the Teams messages received in the meantime will then arrive:`
			}
		},
		chats: {
			usage: 'Give the email address of one person, or of several: “chat <email> [<email> ...]”.',
			groupOpened: (emails) =>
				`The Teams group chat with ${emails} is ready: write to them in the room with their names.`,
			groupUnsupported: (emails) =>
				`The bridge cannot open a Teams group chat with ${emails} from Twake Chat: Teams does not find one of these people, or does not allow your account to. Create the chat from Teams, and it will appear here with its first message.`,
			groupUnknown: (emails) =>
				`Teams did not confirm the creation of the group chat with ${emails}: check in Teams whether it exists. The bridge does not create it a second time, so as not to duplicate it.`,
			groupNoLink:
				'None of your links reaches all these people: the bridge creates a Teams group chat through a single link, with people that link reaches. No chat was created. Create the chat from Teams, and it will appear here with its first message.',
			groupAllLinked: (emails) =>
				`All these people are on Twake Chat: ${emails}. They can write to each other there, so the bridge created no Teams group chat.`,
			groupOpenedNoRoom: (emails) =>
				`Teams opened the group chat with ${emails}, but no room is bridged to it: these people are all on Twake Chat, where they can write to each other.`,
			opened: (email) =>
				`The Teams chat with ${email} is ready: write to them in the room with their name.`,
			unsupported: (email) =>
				`The bridge cannot open a Teams chat with ${email} from Twake Chat: ask this person to write to you from Teams, and the chat will then appear here.`,
			failed: (email) => `The bridge could not open the Teams chat with ${email}: try again later.`,
			linkBroken: (email, tenant) =>
				`The bridge could not open the Teams chat with ${email}: your link with ${tenant} is broken. To restore it, open the sign-in URL sent above, or send “link” to receive one; then ask for this chat again.`,
			beingPrepared: (email, tenant) =>
				`The bridge cannot open a Teams chat with ${email} yet: your access to the tenant ${tenant}, where this address is, is being prepared.`,
			encrypted: (email) =>
				`The room for your Teams chat with ${email} is end-to-end encrypted: the bridge no longer relays it.`,
			guestAccountRoom: (tenant, url) =>
				[
					`Another Teams chat with this person goes through your guest account at ${tenant}, in this room: ${url}`,
					'The room you are in now stays bridged to the earlier chat, the one through your licensed account.'
				].join('\n'),
			ghostInviteDeclined:
				'A person from Microsoft Teams cannot be invited: to write to them, send “chat <email>” here.'
		},
		adds: {
			usage: 'Give the email address of one person: “add <email>”.',
			noGroup:
				'You are in no group bridged to a Microsoft Teams chat, so there is no group to add this person to. To start one, send “chat <email> <email> ...” with several addresses.',
			whichGroup: (email, minutes, formats) =>
				`Which group should ${email} be added to? Answer with its number within ${formats.count(minutes)} ${formats.plural(minutes, { one: 'minute', other: 'minutes' })}:`,
			unnamedGroup: 'a group without a name',
			openedOn: (day) => `opened on ${day}`,
			wrongNumber: (count, formats) =>
				`No group has this number: answer with a number from 1 to ${formats.count(count)}, or send another command.`,
			groupGone:
				'This group is no longer bridged to a Microsoft Teams chat. Answer with the number of another group, or send “add <email>” again.',
			added: (email, group) =>
				`${email} is now in the group${group === null ? '' : ` “${group}”`}: they see the messages sent from now on, not the earlier ones.`,
			already: (email, group) =>
				`${email} is already in the group${group === null ? '' : ` “${group}”`}: there is nothing to add.`,
			unreachable: (email) =>
				`The bridge cannot add ${email}: the Teams account that would add them finds no one at this address. Add them from Teams.`,
			unsupported: (email) =>
				`Teams did not add ${email} to the group, or does not allow your account to. Add them from Teams.`,
			failed: (email) => `The bridge could not add ${email} to the group: try again later.`,
			linkBroken: (email) =>
				`The bridge could not add ${email} to the group: your link is broken. To restore it, open the sign-in URL sent above, or send “link” to receive one; then ask for this addition again.`
		},
		reopenings: {
			usage: (maxLength, formats) =>
				`Send “reopen” to see the chats that your guest accounts can take over. Then answer with “reopen yes”, with “reopen” and numbers, or, to change a message, with “reopen new <text>” or “reopen old <text>”, in at most ${formats.count(maxLength)} characters.`,
			nothing: 'You have no chat to reopen through a guest account.',
			offer: {
				chats: (count, formats) =>
					count === 1
						? 'The bridge can reopen this chat through your guest account:'
						: `The bridge can reopen these ${formats.count(count)} chats through your guest accounts:`,
				later: (count, formats) =>
					`${count === 1 ? 'One more follows' : `${formats.count(count)} more follow`}: send “reopen” again once these are open.`,
				newMessage: (message) => `In the new chat, it will write in your name: “${message}”`,
				oldMessage: (message) => `Then, in the old one: “${message}”`,
				noOldMessage:
					'It will write nothing in the old one: the link of your licensed account is broken.',
				nothingSent: (minutes, formats) =>
					`Nothing has been sent yet. Answer within ${formats.count(minutes)} ${formats.plural(minutes, { one: 'minute', other: 'minutes' })}:`,
				yes: {
					one: '• reopen yes: reopens this chat',
					several: '• reopen yes: reopens all these chats'
				},
				some: '• reopen 1 2: reopens only the chats with these numbers',
				newWords: '• reopen new <text>: replaces the message in the new chat',
				oldWords: '• reopen old <text>: replaces the one in the old chat',
				groups:
					'Your group chats are not reopened: ask a partner to add your guest account to them.'
			},
			lost: (chats, formats) =>
				`None of your guest accounts can take over: ${formats.list(chats)}.`,
			wrongNumber: (count, formats) =>
				`One of these numbers is not in the list: answer with numbers from 1 to ${formats.count(count)}, or with “reopen yes”.`,
			started: (count, formats) =>
				count === 1
					? 'The bridge is reopening this chat: I will answer you once it is done.'
					: `The bridge is reopening ${formats.count(count)} chats: I will answer you once it is done.`,
			running: (left, formats) =>
				`The bridge is already reopening your chats, with ${formats.count(left)} left: I will answer you once it is done.`,
			done: {
				reopened: (count, formats) =>
					count === 1
						? 'One chat goes on through your guest account, in its new room.'
						: `${formats.count(count)} chats go on through your guest accounts, each in its new room.`,
				none: 'No chat was reopened.',
				notTold: (chats, formats) =>
					`Reopened, but your first message did not reach Teams, or Teams did not confirm it: ${formats.list(chats)}. Write in their new room: nothing has told these people yet that the chat goes on there.`,
				notOpened: (chats, formats) =>
					`Not reopened: ${formats.list(chats)}. Send “reopen” again to retry.`
			},
			unnamedChat: 'a chat without a name',
			others: (count, formats) => (count === 1 ? 'one other' : `${formats.count(count)} others`),
			messages: {
				inNewChat: 'Hello, I now write to you from this chat: please answer me here.',
				inOldChat:
					'Hello, I will soon stop reading this chat. I have just written to you in a new one: please answer me there.'
			}
		},
		messages: {
			failed: 'This message could not be sent to Teams.',
			unsupported:
				'This message was not sent: your Teams account does not let the bridge send messages.',
			unknown:
				'Teams did not confirm this message: check in Teams whether it arrived. The bridge does not send it again, so as not to duplicate it.',
			linkBroken:
				'This message was not sent to Teams: your link is broken. To restore it, open the sign-in URL the bridge bot sent you, or send it “link”; then send this message again.',
			linkBrokenBesideGuest: (url) =>
				[
					`This message was not sent to Teams: the link of your licensed account is broken. Write to this person instead in the room that goes through your guest account: ${url}`,
					'To restore your link, open the sign-in URL the bridge bot sent you, or send it “link”.'
				].join('\n'),
			imageTooLarge: (maxMegabytes) =>
				`This image was not sent to Teams: it exceeds ${maxMegabytes} MB, the largest size the bridge can send there.`,
			fileNotSent: 'This file was not sent to Teams: the bridge does not send files there.',
			reactionNotSent: 'Your reaction to this message could not be passed on to Teams.',
			reactionNotTakenBack:
				'Your reaction to this message could not be removed in Teams: remove it from Teams.',
			imagesNotShown: (count, formats) =>
				count === 1
					? 'An image sent in Teams could not be passed on: open Teams to see it.'
					: `${formats.count(count)} images sent in Teams could not be passed on: open Teams to see them.`,
			filesNotShown: (names, formats) =>
				names.length === 1
					? `The file ${formats.list(names.map((name) => `“${name}”`))}, sent in Teams, could not be passed on: open Teams to see it.`
					: `The files ${formats.list(names.map((name) => `“${name}”`))}, sent in Teams, could not be passed on: open Teams to see them.`,
			attachmentsNotShown:
				'An item in a message sent in Teams, such as a card, cannot be shown here: open Teams to see it.',
			textCut:
				'A message sent in Teams is too long to be shown here in full: open Teams to read the end of it.',
			editNotSent:
				'Your edit was not passed on to Teams: the other people in the Teams chat see this message as you sent it.',
			deletionNotSent:
				'This message was not deleted in Teams: the other people in the Teams chat still see it.',
			changeTooOld:
				'This message is too old for the bridge to edit or delete it in Teams: if it reached Teams, the other people in the Teams chat still see it as it was.',
			notSent:
				'This message was not sent to Teams: the bridge does not pass this type of message on to Teams.',
			roomForgotten:
				'This message was not sent to Teams: this room is no longer bridged to its Teams chat. Write in the newest room of this chat; if there is none yet, it opens with the next message from Teams.',
			editNotShown:
				'This message was edited in Teams, but the edit cannot be shown here: open Teams to see it.',
			inviteRevokedGroup:
				'Invitation withdrawn: only people from Microsoft Teams, or people linked to Teams like you, can be invited to this room, since all its members take part in the Teams chat it is bridged to. To add a person from Teams by their email address, send “add <email>” in your direct chat with the bridge bot.',
			memberAdditionUnsupported:
				'Invitation withdrawn: Teams did not add this person to the chat, or does not allow your account to. Add them from Teams.',
			memberAdditionFailed:
				'Invitation withdrawn: the bridge could not add this person to the Teams chat. Try again later; if your link is broken, restore it first: open the sign-in URL the bridge bot sent you, or send it “link”.',
			memberRemovalUnsupported:
				'Teams did not remove this person from the chat, or does not allow your account to: they come back to this room. Remove them from Teams.',
			memberRemovalFailed:
				'The bridge could not remove this person from the Teams chat: they come back to this room. Try again later; if your link is broken, restore it first: open the sign-in URL the bridge bot sent you, or send it “link”.'
		},
		rooms: {
			openingNotice:
				'This room is bridged to a Microsoft Teams chat. The following do not cross from one side to the other: text formatting, the earlier messages in the Teams chat, edits and deletions made here, poll votes, stickers and locations, or cards and other items specific to Teams.',
			openingNoticeEditsCross:
				'This room is bridged to a Microsoft Teams chat. The following do not cross from one side to the other: text formatting, the earlier messages in the Teams chat, poll votes, stickers and locations, or cards and other items specific to Teams.',
			inviteRevoked:
				'Invitation withdrawn: only the bridge invites people to this room, and only the people in the Teams chat it is bridged to.',
			encrypted:
				'This room is now end-to-end encrypted: the bridge can no longer read its messages, and no longer relays this chat with Microsoft Teams, in either direction.',
			unbridged:
				'The bridge between Twake Chat and Microsoft Teams has been removed: this room is no longer bridged to its Teams chat. What is written here no longer reaches Teams, and messages from Teams no longer arrive here. The room and its history stay here; the people from Teams and the bridge bot leave it.',
			closed:
				'This room is no longer bridged to its Microsoft Teams chat: no one from Twake Chat takes part in that chat through a link to Teams anymore. What is written here no longer reaches Teams, and messages from Teams no longer arrive here. The people from Teams and the bridge bot leave it, and so do the people whose link ended. To pick this chat up again in Twake Chat, link your Teams account again by sending “link” to the bridge bot: it will open in a new room.',
			closedAfterRemoval:
				'This room is no longer bridged to its Microsoft Teams chat: no one from Twake Chat is a member of that chat in Teams anymore. What is written here no longer reaches Teams, and messages from Teams no longer arrive here. The people from Teams and the bridge bot leave it; the room and its history stay here. To pick this chat up again, ask someone in the Teams chat to add you back: it will open in a new room with its next message. You can also start another chat by sending “chat <email>” to the bridge bot.'
		}
	}
};
