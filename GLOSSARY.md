# twake-teams-connect

The bridge and the Teams app that let people who move to Twake Chat keep chatting with people who stay on Teams: partners in other Microsoft 365 tenants, and colleagues in their own organization. Giving back the Teams licence of those who moved is a goal: a trial between two test tenants has passed (T11), and a lawyer is still to confirm it.

## People

**Internal user**:
A member of the sponsor's organization who has moved to Twake Chat. French: collaborateur.
_Avoid_: employee, local user

**Teams colleague**:
A member of the sponsor's organization who stays on Teams and chats with internal users from the Twake Chat tab, with a Twake Chat account of their own. French: collègue Teams.
_Avoid_: manager, Teams user

**Partner**:
A Teams user in a partner tenant. French: partenaire.
_Avoid_: external user, guest, federated user

**Sponsor**:
An organization that buys the service from LINAGORA to move some of its people to Twake Chat. Its Microsoft 365 tenant is the home tenant. French: commanditaire.
_Avoid_: client, customer

**Bridge admin**:
The person who runs the bridge and the notification service for the sponsor and keeps the allowlist.
_Avoid_: administrator, operator

**Tenant admin**:
The administrator of a Microsoft 365 tenant, home or partner, whose consent the bridge needs in that tenant. A partner tenant's tenant admin also invites the guest accounts. French: administrateur du tenant.
_Avoid_: admin, global admin

## Tenants

**Home tenant**:
The sponsor's Microsoft 365 tenant. French: tenant d'accueil.
_Avoid_: own tenant, internal tenant

**Partner tenant**:
A Microsoft 365 tenant of one or more partners, independent of the home tenant. French: tenant partenaire.
_Avoid_: external tenant, federated tenant

**Test tenant**:
Linagora's Microsoft 365 tenant that stands in for the home tenant during the proof of concept, and for a partner tenant in the guest account run.

## Teams accounts

**Guest account**:
An internal user's Teams account in a partner tenant, invited by that tenant, without a licence. French: compte invité.
_Avoid_: B2B account, external account

**Licensed account**:
An internal user's Teams account in the home tenant, under a licence that includes Teams. French: compte sous licence.
_Avoid_: home account, Teams licence

## Bridging

**Link**:
The consented association between an internal user's Matrix account and one of their Teams accounts, guest or licensed, through which the bridge acts on Teams in their name. An internal user has at most one link per tenant. French: liaison.
_Avoid_: puppet, login, binding

**Broken link**:
A link through which Microsoft no longer lets the bridge act, as when its account is disabled, no longer sends the bridge the account's Teams messages, as when a quota of Microsoft's is reached, or refuses the account every chat, as once it has no Teams licence. Its internal user relinks it by signing in again through a sign-in URL of that tenant, once the cause is gone. It keeps its portal rooms meanwhile, and the Teams messages sent then reach them once it is relinked. French: liaison rompue.
_Avoid_: expired link, dead link, revoked link

**Alert**:
The report that tells the bridge admin of a failure only they can mend, such as Microsoft rejecting the bridge's own credentials, or the Teams app's. A broken link raises none: its internal user relinks it. French: alerte.
_Avoid_: alarm, page

**Allowlist**:
The internal users who may link, kept by the bridge admin in the bridge's configuration: for each one, their Matrix account, the email address their Teams accounts carry, and the tenants where they have one. On the platform, the bridge's start also tells it which of those tenants are still being prepared for the person. French: liste d'autorisation.
_Avoid_: whitelist, ACL

**Tenant being prepared**:
A tenant of an internal user's allowlist entry where their account is not ready yet, because a tenant setup has not assigned it, and where they have no link: the bridge bot gives them no sign-in URL of it, which Microsoft would refuse, and says that the access there is being prepared. A tenant set up by hand is never being prepared. French: tenant en cours de préparation.
_Avoid_: pending tenant, inactive tenant

**Preparation notice**:
The bridge bot's writing, on its own, that an internal user's access to a tenant being prepared is being prepared, and that it writes again with the sign-in URL once the account there is ready: in the first message, or in a message of its own. The bridge records each notice, so that it makes it once. French: avis de préparation.
_Avoid_: waiting message, delay message

**Sign-in URL**:
The address the bridge bot sends an internal user for one tenant of their allowlist entry without a link, or whose link broke. Each visit opens a sign-in at that tenant, until the tenant has a link that is not broken, and only while the bridge admin has let double puppeting cover the internal user. French: adresse de connexion.
_Avoid_: sign-in link, login URL

**Sign-in offer**:
The bridge bot's writing, on its own, of the sign-in URL of one tenant of an internal user's allowlist entry: in the first message, or in a message of its own: once the allowlist names the tenant for them, as a tenant added to their entry or one named again after the allowlist dropped it, or once the account is ready in a tenant that was being prepared. The bridge records each offer, so that it makes it once. French: offre de connexion.
_Avoid_: invitation, proposal

**File URL**:
The address the bridge serves for one file an internal user sent in a portal room, which a Teams message carries and which opens the file for whoever has it while the bridge admin leaves file URLs on, until it expires or the file's event is deleted. French: adresse de fichier.
_Avoid_: file link, download link

**File details**:
What the bridge writes in parentheses after a file's name in the Teams message that carries its file URL: the file's size, when the event gives one, and the day the file URL expires. The Teams users of the chat read it, so it is in the bridge's language. French: détails du fichier.
_Avoid_: file line, file info

**Bridge bot**:
The Matrix user owned by the bridge that talks with each internal user in a direct chat, where it sends the sign-in URLs and answers the commands, and that posts the bridge's notices in each portal room. French: bot de la passerelle.
_Avoid_: bridge account, service bot

**Bridge's language**:
The language in which the bridge writes what speaks to a whole room, as the topic of a portal room, what the Teams users of a chat read, as the file details, and what it says to a person whose own language it does not know. One of the seven languages of Twake's front ends, French unless the bridge admin chooses another. French: langue de la passerelle.
_Avoid_: default language, bot language

**Notice's audience**:
Whom a notice of the bridge bot speaks to: a person, whom it answers or whose direct chat with the bot it is posted in, or the whole room, whose members may each read another language. The homeserver outbox keeps it with the notice while the notice waits to be sent, so that the notice is written in the language its audience reads then. French: destinataire d'un avis.
_Avoid_: recipient, target

**Twake Chat server**:
The server of an organization's Twake Chat that keeps what its Matrix homeserver does not, such as a copy of the language each person chose in the common settings of Twake Workplace, which it answers while its own common settings are on, and whose address and common settings the homeserver's well-known names. The bridge asks it for a person's language. It is not the address of Twake Chat the app, which `TWAKE_CHAT_URL` holds. French: serveur Twake Chat.
_Avoid_: Twake server, chat backend

**Person's language**:
The language in which the bridge bot writes to an internal user, in their direct chat with it or in reply to their message: the one among the seven that they chose in the common settings of Twake Workplace, which the organization's Twake Chat server keeps a copy of and the bridge asks each time it writes. When the server does not name one, because it does not answer, names none or is not asked, it is the language the server last named for them, which the bridge keeps while its allowlist names them. It is the bridge's language when they chose a language of none of the seven, or when the server never named one for them. French: langue de la personne.
_Avoid_: user language, locale

**First message**:
What the bridge bot writes first to an internal user the allowlist names, in the direct chat they have with it, or in an unencrypted one it opens once their Matrix account exists: that they may link, what a link lets the bridge do in their name, a sign-in offer for each tenant of their entry without a link whose account is ready, and a preparation notice for each tenant being prepared. French: premier message.
_Avoid_: welcome message, onboarding message

**Ghost**:
A Matrix user owned by the bridge that stands in Twake Chat for one Teams user without a link. French: fantôme.
_Avoid_: puppet, virtual user, bridged user

**Double puppeting**:
The bridge acting in Twake Chat through a linked internal user's own Matrix account, rather than through a ghost, as when it shows there a message they wrote in Teams, their edit or deletion of it, or a reaction they made, and their edit or deletion in Teams of a message they sent from Twake Chat, or a reaction they set from there and take back in Teams. The bridge admin lets it do so for each internal user of the allowlist. French: double puppeting.
_Avoid_: impersonation, puppet alone

**Listing time**:
How long after the bridge set a reaction in Teams for an internal user a read of its message may still not list it: no page of Microsoft's says how soon a read lists a reaction, so the portal room keeps the reaction until that time is over, and the bridge takes it back from the room only if the message does not list it then. 30 seconds unless the bridge admin sets another. French: délai de listage.
_Avoid_: margin, grace period

**Portal room**:
The Matrix room that mirrors one Teams chat. French: salon.
_Avoid_: bridged room, mirror room

**Closed portal room**:
A portal room that no longer mirrors its Teams chat, because no internal user with a link is left in that chat, their links having ended or Teams having removed them from it: nothing crosses in it, the bridge bot, the ghosts and the internal users whose link ended leave it, and it stays with its history for the people still in it, those Teams removed among them. A later link or message opens another portal room for the chat. French: salon fermé.
_Avoid_: archived room, dead room

**History**:
The Teams chat's recent messages a portal room opens with: those before the message that opened it, or, for a room a new link opens, those before the link. French: historique.
_Avoid_: backfill, archive

**Opening notice**:
The bridge bot's first message in a portal room, before its history, which tells what does not cross between Twake Chat and Teams. French: avis d'ouverture.
_Avoid_: welcome message, banner

**Catch-up**:
A reading of one link's Teams chats for the messages that changed since its last one, so that a message whose notification never came still reaches its portal room. The reconciliation is the catch-up that comes once a day; the others come at once when the bridge may have missed notifications, after a link's new subscription or a long stop. A new link's first catch-up also opens the portal rooms of its recent chats. French: rattrapage.
_Avoid_: sync, backfill, polling

**Chat request**:
An internal user's `chat <email> [<email> ...]` that the bridge bot took and has yet to answer, once the bridge opened the 1:1 Teams chat with the person the address names, or the Teams group chat with the people the addresses name, or found it could not. A link reaches an address when a person it saw has it, or when it is a guest link in the partner tenant the address's domain belongs to, and a group chat goes through the one link that reaches every address. French: demande de discussion.
_Avoid_: chat invite, chat order

**Group**:
A Teams group chat as an internal user sees it in Twake Chat: its portal room, which they have joined and which the bridge relays, so not one it found encrypted. The add command lists the groups an internal user is in. French: groupe.
_Avoid_: group room, group conversation

**Add request**:
An internal user's `add <email>` that the bridge bot took and has yet to end, once the bridge added the person the address names to a group the internal user is in, or found it could not. It lists the internal user's groups first, and asks which one when there are several, which a number answers within fifteen minutes. The person is added through the one link that reaches the group's chat. French: demande d'ajout.
_Avoid_: invite, add order

**Reopening**:
The opening, through a guest account of an internal user, of a 1:1 they have through their licensed account, with the same Teams user, so that it goes on once the Teams licence is given back. An internal user asks the bridge bot for it with `reopen`, and gets an offer first: the chats their guest accounts reach, and the two messages the bridge would write in their name, one in each new chat and one in the old. Nothing leaves before they confirm the offer. French: réouverture.
_Avoid_: migration, transfer, chat move

**Member change**:
An invite of a ghost or of an internal user with a link into a group's portal room, or the removal of a member from it, that an internal user makes and the bridge carries to the Teams chat through that user's link; or the addition of the person an add request names by address, which no invite carries. French: changement de membres.
_Avoid_: membership sync, member update

**Room review**:
The bridge's check of one portal room after a change of links that may reach it, a link that ended or one that started, or a read that Teams refused to a link, which looks for a link that is not broken and reads the room's Teams chat, then has the room follow the chat's members, which takes the ghost of an account whose link started out of the room and puts its internal user there, or closes the room when none reads the chat. French: revue d'un salon.
_Avoid_: room sync, cleanup

**People seen**:
The Teams users of a link's tenant whom the link saw among the members of its chats, each with the address Teams lists for them, by which a chat request finds them. French: personnes vues.
_Avoid_: contacts, address book, directory

**Teams chat**:
A 1:1 or group chat in Teams. Channels and meeting chats are not Teams chats here.
_Avoid_: conversation, channel

## Teams app

**Teams app**:
The app the tenant admin installs in Teams for Teams colleagues: the Twake Chat tab and its activity notifications. French: application Teams.
_Avoid_: bot, plugin, Teams integration

**Twake Chat tab**:
Twake Chat shown as a personal app inside Teams. French: onglet Twake Chat.
_Avoid_: embed, Teams integration

**Activity notification**:
The notice in a Teams colleague's Teams activity feed that a Twake Chat message or invitation waits for them. French: notification d'activité.
_Avoid_: push, alert

**Notification service**:
The service that sends Teams colleagues their activity notifications, in the Teams app's name. It runs apart from the bridge, which a sponsor that has only Teams colleagues to reach does without. French: service de notification.
_Avoid_: notifier, push service

**Pairing**:
The association, proved on both sides, between a Teams colleague's Twake Chat account and their Teams account, through which their activity notifications reach them. A Teams colleague pairs when they first sign in to the Twake Chat tab, without typing anything, and the pairing ends when they sign out, or once no push has come for it in a year. Unlike a link, it lets nothing act on Teams in their name. French: appairage.
_Avoid_: link, binding, mapping

**Tenant registry**:
The home tenants that a notification service serves, each with its organization's homeserver. It says where the Twake Chat tab signs a Teams colleague in: one whose tenant it does not hold neither signs in nor pairs. It holds one home tenant when the Teams app is that tenant's own, and as many as were added to it when the Teams app is the Teams Store's. French: registre des tenants.
_Avoid_: connected tenants, tenant directory

**Sign-in code**:
The random value that the notification service gives the Twake Chat tab with a Teams colleague's homeserver, and that the tab hands to the window in which they sign in. For ten minutes, the window gets the same homeserver for it, and so takes none from the page that opened it. It signs nobody in. French: code de connexion.
_Avoid_: login token, sign-in URL

## Platform

**Platform**:
The service where LINAGORA runs one bridge per sponsor, creates it, keeps its allowlist and tenants, and counts the internal users it bills the sponsor for. French: plateforme.
_Avoid_: instance, control plane, SaaS

**Platform admin**:
A LINAGORA person who runs the platform and the bridges on it. French: administrateur de la plateforme.
_Avoid_: operator, ops, superadmin

**Organization admin**:
The administrator of a sponsor's Twake Workplace organization, who keeps its bridge's allowlist and tenants on the platform, as a bridge admin does for a bridge outside it. French: administrateur de l'organisation.
_Avoid_: sponsor admin, customer admin, tenant admin

**Console**:
The platform's own web application, where the platform admin creates a sponsor's bridge, and where an organization admin connects the organization's tenants and keeps its allowlist, until Twake Pro and the Twake dashboard take its place. French: console.
_Avoid_: dashboard, admin panel, back office

**Twake Pro**:
Twake Workplace's application where an organization admin runs their organization: its people, its Twake Chat and its other services, its bridge included. French: Twake Pro.
_Avoid_: admin panel, admin app

**Twake dashboard**:
Twake Workplace's internal application where LINAGORA people run its organizations and their deployments, and where the platform admins run the platform. French: dashboard Twake.
_Avoid_: admin dashboard, back office

**Workplace directory**:
Twake Workplace's directory of accounts and organizations, ldap-rest in front of it, which tells the platform who owns or administers each organization, and lists an organization's accounts, which the platform only reads. French: annuaire de Twake Workplace.
_Avoid_: LDAP, user base, address book

**Trace**:
The platform's record, kept for twelve months, of each change made to its bridges, wherever it was asked, and of each failed attempt through a connection URL: its time, its author with the application the change came through (the command line, the console, Twake Pro or the Twake dashboard) and the role the author acted in (platform admin or organization admin), its organization, its action, its targets by id and its outcome, with the step and the reason of a failure, and with no message's content, token or URL. A platform admin reads every organization's; an organization admin reads their own organization's, where a LINAGORA person is named LINAGORA alone and a failure is told without its technical reason. French: trace.
_Avoid_: audit log, journal, history

**Tenant connection**:
The act by which a tenant admin, through a connection URL an organization admin gives them, consents to the LINAGORA app and signs in once, so that the platform knows the tenant, its name and its domains, as the home tenant or a partner tenant of the organization's bridge, and puts the people chosen with the URL on the allowlist for it. French: connexion d'un tenant.
_Avoid_: tenant onboarding, tenant registration

**Connection URL**:
The unguessable URL, serving once and for a limited time, that an organization admin gives a tenant admin for a tenant connection, and that can be revoked before it is used. The organization admin may choose with it the people whom the tenant gives access to. It is pending until it is used, expires or is revoked. French: URL de connexion.
_Avoid_: connection link, consent link, invitation

**Tenant setup**:
What the platform does in a tenant, in its tenant admin's session, so that the bridge can act there: add the LINAGORA app with its permissions, require assignment on it, assign the accounts and, in a partner tenant, invite the guest accounts; and, for a person who left the allowlist, remove the assignment and, if the tenant admin chooses it, delete the guest account that a tenant setup created. French: préparation du tenant.
_Avoid_: provisioning, onboarding

**Onboarding app**:
LINAGORA's second Microsoft Entra app, apart from the one the bridge acts through, whose delegated permissions the platform uses for a tenant setup, with a token it keeps for no longer than the tenant admin's session, at whose end the platform deletes the app from the tenant. French: application d'onboarding.
_Avoid_: setup app, admin app

**Update URL**:
The URL, unguessable, serving once and for a limited time, whose session applies every change waiting in a connected tenant's tenant setup. An organization admin asks for it and gives it to the tenant admin, or the page of a session that left steps gives it. It can be revoked before it is used. French: URL de mise à jour.
_Avoid_: update link, reconnection URL

**Agreement**:
What a sponsor accepts before a tenant of its organization connects: that the bridge accompanies its people's move from Teams to Twake Chat, and what LINAGORA does with the messages meanwhile. An organization admin accepts it online for the sponsor, or LINAGORA records the one signed on paper. A tenant admin's consent is another thing: it lets LINAGORA's app into one tenant. French: accord.
_Avoid_: consent, contract, terms of use

**Billed internal user**:
An internal user who had a link, broken or not, on at least one day of a month, and for whom the platform bills the sponsor that month. French: collaborateur facturé.
_Avoid_: seat, active user, licence

**Statement**:
The billed internal users of an organization for one month, each counted once whatever the number of their links and of the organization's bridges, and their number, which the platform gives for the sponsor's invoice. French: relevé.
_Avoid_: invoice, report, usage

## Rollout

**Verdict**:
The Go, Conditional Go or No-Go that the production readiness review gives one scope of a case, for the sponsor's decision. A Go opens a pilot, a Conditional Go opens it once each of its conditions is met, and a No-Go does not. French: verdict.
_Avoid_: decision, rating, score

**Pilot**:
The phase after the proof of concept in which a few of a sponsor's internal users chat through the bridge with one or two partner tenants, before the sponsor decides whether all of them do. In case 2, a few of the sponsor's Teams colleagues chat with internal users from the Twake Chat tab, before the sponsor decides whether all of them do. French: pilote.
_Avoid_: trial, beta, rollout

**Switchover**:
The moment a partner tenant starts reaching the sponsor's internal users through their guest accounts there, once its tenant admin has invited them and consented to the bridge. Once every partner tenant that an internal user chats with has switched over, no partner needs that person's licensed account any more. French: bascule.
_Avoid_: migration, cutover, onboarding
