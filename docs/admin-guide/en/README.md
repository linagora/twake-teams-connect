# Microsoft Teams in Twake Chat: the organization admin's guide

This guide is for the administrator of a Twake Workplace organization who sets up the link between Twake Chat and Microsoft Teams. It follows the whole process in order, from asking for the integration to the first chat, and tells what to do in each Microsoft 365 tenant, who does it, and what to send to whom. It is also available [in French](../fr/README.md).

The administrator of a Microsoft 365 tenant is often not you: it may be the IT of your own company, or of a partner. Two pages are written to be forwarded to them, and each is complete on its own:

- [The home tenant](home-tenant.md), for the administrator of your organization's own Microsoft 365 tenant.
- [A partner tenant](partner-tenant.md), for the administrator of a partner's Microsoft 365 tenant, where your people get guest accounts.

## What the integration does

Your people move to Twake Chat, and the people they work with can stay in Microsoft Teams without installing anything. Two cases are covered, and your organization can use one or both.

**Case 1: chat from Twake Chat with Microsoft Teams users.** An internal user, a person of your organization who moved to Twake Chat, keeps their one-to-one and group text chats with Microsoft Teams users: colleagues in your own Microsoft 365 tenant, which is the home tenant, and people of partners in other tenants, the partner tenants. Each Microsoft Teams chat shows in Twake Chat as a room. What the internal user writes in the room arrives in the Microsoft Teams chat, and what the others write there arrives in the room.

To do this, the integration, called the bridge, acts in Microsoft Teams in the name of each internal user who agrees, through a Microsoft Teams account that the person holds in each tenant. In a partner tenant it is a guest account, created with the agreement of the partner's tenant admin, with no Microsoft licence assigned to it. In your home tenant it is the account they already have there, under a licence that includes Microsoft Teams. The Microsoft Teams users change nothing: they write to the internal user as they would to any guest, whose name Microsoft Teams follows with (Guest).

What crosses and what does not:

- Text, replies, reactions, images and files cross, and so do the edits and deletions made in Microsoft Teams. A room that a Microsoft Teams message opens starts with the chat's latest messages, twenty at most, from the last thirty days.
- A file that someone attaches in Microsoft Teams crosses when the tenant admin gave an optional consent, by ticking its box in the session or by hand, as the tenant pages describe. Without it, the person in Twake Chat sees the file's name and a note that it did not cross. In a chat with several of your people, a file that the message's author did not make crosses only if each of them can open it in Microsoft Teams. A chat brings over at most 1 GB of images and files a day: the next ones stay in Microsoft Teams, the bridge bot says so in the room, and the texts go on. The profile photos of the Microsoft Teams people show in Twake Chat in the same way, with a second optional consent, and can take up to a day to appear; without it they show a letter.
- A file, or an image larger than 3 MB, sent from Twake Chat reaches the Microsoft Teams chat as a file URL, an address that opens the file without signing in, for seven days unless LINAGORA set another time. LINAGORA can turn file URLs off for an organization that refuses addresses that open for whoever has them: a file then does not cross, and its author is told.
- An edit or a deletion made in Twake Chat crosses when the tenant admin gave a third optional consent, by ticking its box in the session or by hand, as the tenant pages describe, from the next change on and with no restart. An edit replaces the whole text of the message in Microsoft Teams with what the person wrote, so that the mentions and the formatting of a message written in Microsoft Teams are lost. The caption of a file cannot be edited. Without the consent, or when Microsoft Teams refuses, the person is told in the room that the Microsoft Teams chat still shows the message as it was. A room opened before the consent keeps listing these changes among what does not cross in its first message, and the first message of a room opened after it no longer does.
- What does not cross: the formatting of text, the older messages of a chat, the votes of a poll, stickers, locations, and cards or other elements that exist only in Microsoft Teams. The first message of each room says so. A poll made in Twake Chat reaches Teams as a text, with its question and its answers.
- Group chats made in Microsoft Teams appear in Twake Chat. An internal user starts one from Twake Chat by sending the bridge bot `chat` with several email addresses, all of people that one link of theirs finds. In a group's room they invite a person of Microsoft Teams, or another internal user, and remove a person of Microsoft Teams, and the Microsoft Teams chat follows through their link; when Microsoft Teams refuses, the bridge undoes the change in the room and says so. Microsoft Teams lets a guest account add a person, and not remove one: a member of the chat with a Microsoft Teams account of the tenant removes them in Microsoft Teams. Twake Chat's window for adding people cannot find a person of Microsoft Teams, so the internal user can also name the person by address, with `add` in their direct chat with the bridge bot, as [what an internal user sees](#what-an-internal-user-sees) tells.

**Case 2: the Twake Chat tab in Microsoft Teams.** A Teams colleague, a person of your organization who stays on Microsoft Teams, chats with the internal users from inside Microsoft Teams, in a tab called Twake Chat that shows Twake Chat, signed in with a Twake Chat account of their own. When a message or an invitation waits for them, Microsoft Teams tells them in its activity feed, and a click opens the chat in the tab. This needs a Teams app that the administrator of your home tenant installs, and it needs Twake Chat to let Microsoft Teams show it: ask LINAGORA whether it does for your organization.

## Who does what

| Who | What they do |
| --- | --- |
| LINAGORA | Turns on the Microsoft Teams section of Twake Pro for your organization, creates and removes its bridge, and runs it. For case 2, runs the service that sends the activity notifications. |
| You, the organization admin | Ask for the bridge, accept the agreement with LINAGORA for your organization or have it accepted, choose the people who get an account in each tenant, ask for a connection URL for each tenant and send it, keep the allowlist, follow the bridge in Twake Pro, and tell your people what to expect. |
| The administrator of your home tenant | Connects the tenant with the connection URL, whose session also assigns the app to the accounts of the people you chose, applies the later changes with an update URL, and for case 2 sets up and installs the Teams app. See [the home tenant](home-tenant.md). |
| The administrator of each partner tenant | Connects the tenant with the connection URL, whose session also creates the guest accounts of the people you chose and assigns the app to them, and applies the later changes with an update URL. See [a partner tenant](partner-tenant.md). |
| The internal users | Open the sign-in URL that the bridge bot sends them, once for each tenant, and sign in to Microsoft: with their organization's Microsoft account if they have one, and otherwise with a code sent to their email address. |
| The Teams colleagues, for case 2 | Open Twake Chat in Microsoft Teams and sign in to Twake Chat. |

## The process, in order

Where the platform sets the tenants up, the administrator of each tenant steps in once: you choose the people when you ask for the connection URL, and its one session connects the tenant and sets their accounts up (steps 3 and 4). They step in again, with an update URL, for the people who join or leave later, and for the first ones where the connection URL named nobody (step 6).

### 1. Ask LINAGORA to turn on Microsoft Teams

Sign in to Twake Pro and open Microsoft Teams in the left menu, under Workplace configuration. If you do not see it, or if the page says "Microsoft Teams is not activated for your organization", select Contact us and say that you want it, whether you want case 1, case 2 or both, and, if you want the language of the bridge to be another than French, which one. LINAGORA turns the section on and creates the bridge of your organization. The page then shows the bridge's state, Waiting for its home tenant. [What an internal user sees](#what-an-internal-user-sees) tells what the bridge's language changes.

If Twake Pro says that your account cannot manage the Microsoft Teams bridge, ask an owner of your organization to give you access.

### 2. Decide who needs an account where

For each internal user, list the tenants where they will have a Microsoft Teams account: your home tenant, where it is their licensed account, and each partner tenant, where it is a guest account. For each person, write down their name and one email address. It must be the address that their Microsoft Teams accounts carry: for a guest account, the address that the invitation goes to, which is their Twake address unless you use another one. It must be able to receive mail, since Microsoft may send the person a code there at the sign-in. An address belongs to one person on the allowlist.

You need this list for the next steps: you choose the people of a tenant when you ask for its connection URL, the allowlist holds these addresses, and the guest accounts are invited at them.

### 3. Connect your home tenant

**The agreement first.** Before the first tenant, a person who may commit your organization accepts an agreement with LINAGORA. It says what your organization authorizes, what becomes of the copied messages, and how to stop. In Twake Pro, under Connect a tenant, they select Read and accept the agreement, read the text, enter their position in the organization, tick the two boxes, then select Accept the agreement. Once is enough for every tenant. Twake Pro then shows who accepted it, in which position and when, and Read the agreement again opens the text that was accepted.

- If you may not commit your organization, ask one of its owners to give access to the section to a person who may, or ask LINAGORA for the agreement to sign on paper: LINAGORA records it once signed.
- Without the agreement, Twake Pro gives no connection URL. A bridge that ran before it was asked for goes on running, with its tenants and their update URLs.
- Where Twake Pro does not show the agreement yet, LINAGORA sends it to you to sign.

The bridge starts once the home tenant is connected. In Twake Pro, under Connect a tenant, select Get a URL for the home tenant, and choose the people who have an account in it (step 2). A window shows the connection URL, with a Copy button. Send it to the administrator of your Microsoft 365 tenant together with the page [the home tenant](home-tenant.md), by email or chat.

About the connection URL:

- Twake Pro shows it once and keeps no copy. If you lose it, revoke it in the list Connection URLs not used yet and ask for another.
- It works once, and it is valid until the date the window shows: seven days after you asked, unless LINAGORA set another time.
- Send it to the right person and to nobody else: whoever opens it can connect a tenant to your bridge, and reads the email addresses of the people it names.
- The page it opens names your organization, the role of the tenant, the email addresses of the people you chose, the permissions the app asks and what happens next, in the language of the browser. Then the administrator signs in to LINAGORA's onboarding app and accepts its consent page, for their own account alone, where the platform sets tenants up, or consents on Microsoft's page to the bridge's app. No Twake account is needed.

About the people that a connection URL names:

- You choose them as you add people to the allowlist ([step 5](#5-put-the-people-on-the-allowlist)), a hundred at most for one URL. A person who is on the allowlist already keeps the address of their entry.
- They join the allowlist for that tenant when it connects, and not before: nobody has access while the URL waits. A person you take off the allowlist meanwhile is taken off the URL too, and gets no access from its session.
- To change the people of a URL that nobody used yet, revoke it and ask for another. The people you add or remove once the tenant is connected are for an update URL (step 6).
- Where Twake Pro does not offer the choice yet, ask LINAGORA, who asks for such a URL on the platform. A URL that names nobody still connects its tenant: put the people on the allowlist then (step 5), and have their accounts set up with an update URL (step 6).

Once the tenant is connected, it appears in Twake Pro under Microsoft tenants, with the name and the email domains that Microsoft gave, and the bridge goes to Starting, then to Running after a few minutes. If a connection does not finish, the list Connection URLs not used yet shows the reason of the last attempt under the URL, and what the administrator does about it, which is usually to open the URL again.

The page that ends the administrator's session counts the accounts it assigned among the people you chose, and names those whom it could not assign. Where the URL named nobody, it shows No one for now at the step that assigns the accounts, and tells the administrator, under What comes next, to wait for the update URL of step 6: they have nothing to do before it.

### 4. Connect each partner tenant

A partner's tenant admin decides to invite your people as guests and to consent: ask them first. For each partner tenant, in Twake Pro, under Connect a tenant, select Get a URL for a partner tenant, choose the people who get a guest account in it, as for the home tenant, and send the partner's tenant admin:

- the connection URL, with the same rules as above;
- the page [a partner tenant](partner-tenant.md);
- the list of your people for that tenant, with their name and address: one line per person, in a CSV file with the columns Name and Email if they use the script;
- if they use the script, [setup-partner-tenant.ps1](https://github.com/linagora/twake-teams-connect/blob/main/scripts/setup-partner-tenant.ps1). Under What is left to do in this tenant, Twake Pro gives the app id that the script asks for.

The partner page also tells the partner's tenant admin what to pass on to the people of their tenant who chat with your internal users: to find a guest account by its email address, and to pick the entry marked Guest.

The administrator accepts the onboarding app's consent page: the session connects the tenant, invites a guest account for each person you chose who has none there, and assigns the app to the account of each. Or they consent to the bridge's app, which connects the tenant alone, and do the rest by hand or with the script. The tenant appears in Twake Pro as a partner tenant. Its name is what your people read in the bridge bot's message and what the allowlist calls the tenant: correct it in Twake Pro, with Correct, if it is not clear. Its email domains matter too: when an internal user asks the bridge bot to open a chat with an address, the bridge looks for the person among those it has already seen, then in the partner tenants whose email domains include that address's domain. Correct them if a partner's people use another domain than the ones Microsoft gave.

### 5. Put the people on the allowlist

The allowlist holds the people who may link their Microsoft Teams accounts. The people you chose with a connection URL are on it once their tenant is connected: check their entries, and add here the people whom no URL named. In Twake Pro, open Microsoft Teams, then Allowlist, then Add a person:

1. Search your organization's directory by name or address. Type at least two characters: the search starts as you type, or when you select Search, and Show more people lists the next ones.
2. Pick the person. Check the Email address that Twake Pro proposes: it must be the address that their Microsoft Teams accounts carry (step 2), which for a guest account is the one that the invitation went to.
3. Under Tenants where this person has a Microsoft Teams account, tick the tenants, and untick those where they have none.
4. Select Add.

The bridge restarts to apply the change, which takes a few seconds, and messages written meanwhile cross once it runs again. The bridge bot then writes to the person first, with their sign-in URLs, or with a word that the access to a tenant is being prepared where its account is not ready ([what an internal user sees](#what-an-internal-user-sees) tells), as soon as their Twake Chat account exists: at once if they already signed in to Twake Chat, otherwise within the hour that follows their first sign-in. To fix an entry later, select Change on it: the address and the tenants can change. Remove takes the person off the allowlist and ends their links.

A person who left your organization shows the chip No longer in the directory, and one whose account is disabled shows Account disabled. Each entry also shows the state of its link: Link made, Link not made, Link broken since a date, or Link state unknown.

### 6. Set the accounts up with the update URL

The people whom a connection URL named need nothing more: its session set their accounts up. This step is for the people you put on the allowlist yourself. In a tenant that the platform set up, they have no account ready: the app requires assignment, so Microsoft would refuse their sign-in, and the bridge bot tells them that their access is being prepared. For each tenant that their entries name, ask for an update URL and send it to the tenant's administrator with the same page as before, [the home tenant](home-tenant.md) or [a partner tenant](partner-tenant.md), which tell what its session does: in your home tenant, it assigns the app to the people's accounts; in a partner tenant, it first invites the guest accounts that are missing. The bridge bot then sends each person their sign-in URL.

The URL works as a connection URL does: once, until the date it shows, and you can revoke it. Where Twake Pro does not offer it yet, ask LINAGORA, who asks for it on the platform.

A tenant that was set up by hand or with the script has no update URL: its administrator invites, assigns and removes the accounts themselves, and the bridge bot gives the sign-in URL without waiting for them.

**When the allowlist changes later.** The tenant has changes waiting again, and a new update URL applies them:

- A person you add waits until the session has set their account up.
- A person you take off the allowlist, or whose entry no longer names the tenant, loses their links at once, but their account stays assigned to the app until the session removes its assignment.
- A person whose address you change is both: the account at the earlier address leaves, and the one at the new address is added. If they are already linked, their exchanges go on through the earlier account meanwhile.

The session deletes a guest account that the setup made only where the tenant's administrator ticks the box that the page offers for it, as [a partner tenant](partner-tenant.md#deleting-the-guest-accounts-of-the-people-who-left) tells. It keeps an account assigned where it has a reason to, which its last page tells the administrator: the change stays waiting, and the next session tries again.

### 7. Tell the people

Each internal user gets, in Twake Chat, a direct chat from the bridge bot. A guest account that a session invited comes with no email. One that the partner's administrator invited by hand or with the script comes with an invitation email from their tenant, which the person need not accept first: opening the bridge bot's sign-in URL redeems the invitation. [What an internal user sees](#what-an-internal-user-sees) tells what happens to them. Tell them before it does. You can adapt this message:

> Microsoft Teams is now connected to Twake Chat. A bot called the bridge bot will write to you in a direct chat in Twake Chat, with a sign-in URL for each Microsoft Teams account you have. Open each URL: Microsoft asks you to sign in with your organization's Microsoft account if you have one, and otherwise sends a code to your email address, which must be able to receive mail. Where a partner invited you as a guest, Microsoft may then show a page where the partner organization asks to read your name and email address: accept it. It takes one sign-in for each account, once. After that your Microsoft Teams chats appear in Twake Chat as rooms, and what you write there reaches Microsoft Teams. The bot writes to you in the language you chose in the common settings of Twake Workplace. Send it help to see its commands, and unlink to end a link whenever you want.

### 8. Case 2: set up the Twake Chat tab

The administrator of your home tenant sets up the Teams app of the tab and installs it for your Teams colleagues, as [the home tenant](home-tenant.md#case-2-the-twake-chat-tabs-teams-app) says. LINAGORA does its part of it: ask LINAGORA how to hand over what the page lists. Each Teams colleague also needs a Twake Chat account of your organization, which you create as for any person of your organization.

Tell the Teams colleagues that Twake Chat is now among their apps in Microsoft Teams, that they may need to restart Microsoft Teams to see it, and that on the first opening Twake Chat asks them to sign in with their Twake Chat account, in a window that Microsoft Teams opens. They stay signed in after that, and Microsoft Teams tells them in its activity feed of each new message or invitation that their Twake Chat notification settings let through. A click on it opens the chat in the tab. Nothing needs to be typed to make the notifications reach them: the tab pairs the two accounts by itself at the first sign-in.

### 9. Check with a first chat

The surest first test: ask a Microsoft Teams user of a tenant where an internal user has an account to write to that account. In a partner tenant, they search the guest account by its email address, since a search by name may find nothing, and pick the entry marked Guest, not the entry Search the address externally that Teams shows below it, as [the partner's page](partner-tenant.md#how-your-people-find-a-guest-account) says. The room appears in Twake Chat, where the internal user answers. An internal user can also open a chat: in their direct chat with the bridge bot, they send chat followed by the address of the person. If the bridge cannot find the person that way, the bot says so, and asks them to write first from Microsoft Teams.

## What to send to whom

| When | You send | To |
| --- | --- | --- |
| Step 3 | The connection URL for the home tenant, and [the home tenant](home-tenant.md) | The administrator of your home tenant, and for case 2 the list of the Teams colleagues |
| Step 4 | The connection URL for the partner tenant, [a partner tenant](partner-tenant.md), the list of your people with their addresses, and the script if they use it | The administrator of that partner tenant |
| Step 6, each time the allowlist changes for a tenant that the platform set up | An update URL for that tenant, and the page of that tenant | The administrator of that tenant |
| Step 7 | The message above | The internal users |
| Step 8 | A word that Twake Chat is among their Microsoft Teams apps | The Teams colleagues |

## In Twake Pro, day to day

Everything is under Microsoft Teams in the left menu. The page links to three more: Allowlist, Trace and Statements. While the bridge is being deleted, it lists no tenant and no person, and links to Trace and Statements only.

### The bridge's state

| State | What it means | What to do |
| --- | --- | --- |
| Being created | LINAGORA is creating the bridge | Nothing |
| Creation stopped | The creation stopped at a step that the page names | Contact us |
| Waiting for its home tenant | The bridge starts once the home tenant is connected | Get a connection URL for the home tenant (step 3) |
| Starting | The home tenant is connected and the bridge starts, which takes a few minutes | Nothing |
| Start failed | The bridge did not start, at a step that the page names | Contact us |
| Running | The people on the allowlist can link their Microsoft Teams accounts | Nothing |
| Failing | The bridge keeps stopping | Contact us |
| Being deleted | The bridge is being removed and its links end | Nothing |
| Deletion stopped | The removal stopped at a step that the page names | Contact us |
| In another state | A state that the page does not know | Contact us if something seems wrong |

If the service that runs the bridge does not answer, the page says that what it shows may be out of date, and offers Try again. If the directory of your organization does not answer, Twake Pro cannot check your access, or show the names of the people, and says so: try again in a moment.

### Tenants and connection URLs

Microsoft tenants lists the home tenant and the partner tenants, each with its name and email domains. Each has a collapsible What is left to do in this tenant, which lists what its administrator does in Microsoft and, for a partner tenant, names the script and gives its app id.

- Correct changes a tenant's name or email domains by hand, where Microsoft's are wrong. The tenant admin does not consent again. Correct and Disconnect wait for the bridge to start, which takes a few minutes, and are offered once it has.
- Disconnect takes a tenant off the bridge. For a partner tenant, the links made in it end, the bridge bot tells the people concerned, and an allowlist entry that names this tenant alone is removed. For the home tenant, every link of the organization ends, whatever the tenant it is made in, the bridge stops, and it waits until a home tenant is connected again. The partner tenants stay connected. To connect a tenant again, get a new connection URL. The consent stays given in the tenant until its administrator takes it back, which the tenant pages tell how to do. The answer to a disconnection, which the console shows and Twake Pro gets, tells what stays in the tenant: the LINAGORA app and, in a partner tenant, the guest accounts that its sessions made, counted. The tenant's administrator removes them as the tenant page says ([a partner tenant](partner-tenant.md#ending-access), [the home tenant](home-tenant.md#ending-access)).
- A tenant whose setup is incomplete lists the steps left, each with the Entra roles that let an account make it: one is enough. Microsoft refused the step, as it does when its tenant admin's account holds none of these roles. The platform does not know whether that is the cause: a setting of the tenant can produce the same refusal. Its tenant admin's page gave them an update URL to finish, once their account holds one of the roles or in the hands of an admin who holds every role, and that URL is listed under Connection URLs not used yet, which you may revoke or replace with another. A step with no role named was left for a reason that no role mends: Microsoft did not answer, the tenant's cross-tenant access settings refuse the invitations, or a person's address is one that no guest account can take.
- Connection URLs not used yet lists each URL that nobody used, with its role, the day you asked and its last day, and the reason of the last attempt if one failed. Update URLs are listed too, and name the tenant they are for. Revoke makes one stop working, for a URL sent to the wrong person.

### Allowlist

[Step 5](#5-put-the-people-on-the-allowlist) tells how to add a person and what the entries show, and [step 6](#6-set-the-accounts-up-with-the-update-url) what to ask for after a change. Change corrects an address or the tenants of an entry. A person who is already linked stays linked with the account of the earlier address when you change it, and their exchanges go on: once the account of the new address can be linked, the bridge bot tells them so, and how to move to it. An address that Microsoft itself changed for the same account needs nothing more than its correction here. Remove takes the person off: Twake Pro warns that their links end and that the bridge restarts, which takes a few seconds, and the bridge bot tells them.

### Trace

Trace lists the changes made to your bridge, newest first: who made them, when and whether they worked. You can filter by Author, Action, From and To, and the trace keeps twelve months. It records the creation and the deletion of the bridge, the acceptance of the agreement, the changes of tenants, of the allowlist and of the bridge's language, and the asks, the revocations and the uses of connection URLs and of update URLs. The people of LINAGORA appear as LINAGORA, and a failure is told without its technical reason.

### Statements

Statements lists the internal users billed for your organization, month by month, from the first month where your organization had a bridge or a link. An internal user is billed for a month when they had a link on at least one day of it, a broken one included, and counts once however many links and tenants they have. Months run in UTC. Open a month to read the number of billed internal users, the number the month before, who joined and who left since, and to Download CSV. The current month shows Not over, since its figures may still change. No price appears: the statement counts people.

## What an internal user sees

**The bridge bot's first message.** The bridge bot writes to each person on the allowlist in Twake Chat, in their latest direct chat with it or in one it opens, once their Twake Chat account exists. The message says that they are on the allowlist and may link their accounts, what a link lets the bridge do, which is to read their Microsoft Teams chats to show them in Twake Chat, send their messages there and open new chats when they ask, and that they can end a link at any time by sending unlink. It then gives one sign-in URL for each tenant of their entry whose account is ready, tells what Microsoft asks at them (see **The sign-in**, below), and says that each stays valid until that tenant's account is linked. If you add a tenant to their entry later, the bot writes again with that tenant's URL. Each of its messages that gives a sign-in URL, including its answer to link and its message when a link breaks, tells what Microsoft asks too.

**When the access to a tenant is being prepared.** In a tenant that the platform sets up in its tenant admin's session, Microsoft refuses a person's sign-in until the setup has assigned their account to the app and, for a guest account, invited it. Until then the bridge bot gives no sign-in URL for that tenant. It tells the person once, in its first message or in a message of its own, that their access to the tenant is being prepared and that it will write again.

Once the session has made the account ready, the bot writes a message of its own that says the access is ready and gives the tenant's sign-in URL, with what Microsoft asks at it. That is the session of the connection URL, for the people it named, and the session of an update URL for the others ([step 6](#6-set-the-accounts-up-with-the-update-url)).

The bot's answers to link, status and chat say that the access is being prepared too. A tenant that its administrator set up by hand is not concerned: the bot gives its URL at once.

**The sign-in.** They open the URL, which opens Microsoft's own sign-in. Microsoft asks them to sign in with their organization's Microsoft account if they have one for their address, and otherwise sends a code to their email address, which must be able to receive mail. For a guest account, the sign-in redeems the partner's invitation: the person need not have accepted the invitation email, and Microsoft may then show a page where the partner organization asks to read their name and email address, which they accept. That page appears at a first sign-in only. The tenant's multifactor authentication and Conditional Access rules stay in force, so Microsoft may also ask the person to register a multifactor method, as [the partner page](partner-tenant.md#multifactor-authentication) tells. A page then says that the account is linked, and the bridge bot confirms it in the chat with the tenant's name. It takes one sign-in for each tenant, once. The pages are in the language of their browser.

**After the link.** The Microsoft Teams chats that the account had in the last thirty days appear as rooms in Twake Chat, with their latest messages, and new messages cross both ways. To start a chat, they send the bot chat followed by the address of one person, or of several, and the bot opens a Microsoft Teams chat with that person, or a group chat with these people; or the other person writes first. A group chat opens through one of their Teams accounts, which must reach every address: otherwise the bot says so, and creates nothing. It creates nothing either when that account has seen each of the people in its chats and each of them has a link, since they are all on Twake Chat and can write to each other there: the bot says so. If it learns this only once Teams has opened the chat, it says that the chat exists and that no room is bridged to it. To add a person of Microsoft Teams to a group, the internal user sends the bot add followed by the person's address, in their direct chat with it: the bot adds them to a group, which is a group chat the internal user is in, and confirms it with the group's name. The person sees the messages sent from then on, not the earlier ones, and their ghost joins the group's room, or, for a person who has a link, their Twake Chat account is invited to it. When the internal user is in several groups, the bot lists them, each with a number and, for groups that share a name, the day their room opened, and asks which: the internal user answers with the number alone, within 15 minutes, and any other command cancels the question. The bridge adds the person through the Microsoft Teams account of the internal user that is in the group's chat, so it finds them as `chat` does: a person that account saw in its chats, or, for a guest account, anyone whose address is in the partner's tenant. Where it finds no one at the address, Microsoft Teams refuses, or the person is in the group already, the bot says so, and suggests adding them from Microsoft Teams where that is possible. The command works in the direct chat with the bot alone: typed in a room, it is a message that goes to Microsoft Teams. The bot's commands are link, unlink, status, chat, add, reopen and help: link sends the sign-in URLs of the tenants that have no active link, status shows each link as active, with its account's address when it is not the one of their entry, none or broken, unlink with a tenant's name ends one link, unlink alone ends them all, and reopen has the chats of a licensed account go on through a guest account, as [Giving back a Teams licence](#giving-back-a-teams-licence) explains. When a link ends, the person leaves the rooms of that link's chats. A room that no one in Twake Chat is linked to any more closes, so that nothing crosses in it any more, and the chat opens again in a new room once an account is linked again.

**What the bridge says in the rooms.** The first message of each room lists what does not cross. When a message cannot be sent or shown, the bridge bot says so in the room, for example when an edit made in Twake Chat did not reach Microsoft Teams.

**The language.** The bridge bot writes to each person in the language that person chose in the common settings of Twake Workplace, one of the seven languages of Twake (German, English, Spanish, French, Italian, Russian or Vietnamese): its help, its answers to the commands, its messages about links and sign-in URLs, and its notices in reply to a message of the person's. The bridge asks your organization's Twake Chat server for that language each time the bot writes, and reads nothing else of the person, so that a person who changes it reads the next message in the new one. The server answers only while its common settings are on. Where they are off, or while it does not answer, the bot writes in the language it last knew for the person, which the bridge keeps for the people on your allowlist and forgets for a person once the allowlist stops naming them. Where it never knew one, and to a person who chose a language of none of the seven, the bot writes in the language of the bridge, which LINAGORA sets when it creates the bridge, French unless you ask for another, and can change later: ask LINAGORA. What speaks to a whole room, whose members may each read another language, is in the language of the bridge: the topic of each room, the notice that opens it, the notices that a room got encrypted, that an invitation was revoked and that the bridge is removed, the pointer from a room to the room of the same person's chat through a guest account, and what a Teams message could not bring. A change of the language of the bridge does not rewrite the topic of the rooms it already made. When a person sends a file from Twake Chat, the file details that follow its name in the Teams chat, its size and the day its URL expires, are in the language of the bridge too, since the Teams users of the chat read them. The sign-in and connection pages follow the language of the browser.

**A broken link.** A link breaks when Microsoft no longer lets the bridge act through an account, for example when the tenant's administrator disabled it, or when Microsoft Teams stops sending the bridge the messages of the account's chats, as it does when a Microsoft quota is reached for the account or its tenant. The bot says which, and sends a new sign-in URL. In the second case it tells the person to notify the tenant's administrator. The person opens the URL once the cause is gone, and the Microsoft Teams messages sent meanwhile arrive after it.

If a person cannot link:

| What they see | What it means | What to do |
| --- | --- | --- |
| Account refused, with the account they signed in with | The address of their allowlist entry is not that account's | If the account is theirs, change the address of their entry in Twake Pro to that account's address, then they open the same sign-in URL again. Otherwise they sign in with the address that the page suggests. |
| Account refused, about another tenant | They used an account of another tenant than the URL's | They open the URL again and use the address that the page suggests |
| Sign-in expired, Sign-in interrupted, Sign-in failed or Sign-in not confirmed | The sign-in did not complete or was already used | They open the sign-in URL again, or send link to the bridge bot for a new one |
| Unknown sign-in URL | The address is not valid | They send link to the bridge bot |
| The bot says that their access to a tenant is being prepared | Their account in that tenant is not ready yet: not assigned to the app and, for a guest account, not invited | They wait for the bot's message that it is ready. If it does not come, ask the tenant's administrator, using the tenant page |
| Account already linked | Their account in that tenant is linked already: the URL opens no sign-in, or nothing changes | Nothing: they send status to see their links |
| Link not possible, about the allowlist | They are no longer on the allowlist | Add them again if that is wrong |
| Link not possible yet | The bridge must still be set up to post their messages under their Twake Chat account | Contact us |
| Bridge unavailable for now, or Unknown sign-in | The bridge does not answer, or the sign-in matches no bridge | They open the sign-in URL from the bridge bot again in a few minutes |
| Microsoft refuses the sign-in itself | The tenant requires assignment, and the account is not assigned to the app, or the tenant has not consented | Ask the tenant's administrator, using the tenant page |
| Microsoft asks them to register a multifactor method, or to install Microsoft Authenticator | The tenant requires multifactor authentication | They follow Microsoft's page, once. See [the partner page](partner-tenant.md#multifactor-authentication) |

## How a link ends

| Who | How | What happens |
| --- | --- | --- |
| The internal user | Sends unlink to the bridge bot | The link ends, and they leave the rooms of its chats. They can link again with link. |
| You | Remove the person from the allowlist | Their links end when the bridge restarts, a few seconds later, and the bridge bot tells them. They leave the rooms of those links' chats. |
| You | Untick a tenant in their entry with Change | Their link in that tenant ends, and the bridge bot tells them. They leave the rooms of its chats. |
| You | Disconnect a tenant | See Tenants and connection URLs above. |
| Your home tenant's admin | Takes back the person's Teams licence | The link of their licensed account breaks within an hour, and the bridge bot tells them. Their rooms stay, with nothing crossing there, and their other links go on. If the licence comes back, Microsoft takes a few minutes to recognise it everywhere: the person waits a little before they link again, and starts over if the link breaks once more. See [Giving back a Teams licence](#giving-back-a-teams-licence) before you take it. |
| The tenant admin | Disables the person's account in Microsoft Entra | The link breaks the next time the bridge refreshes it, which is for each message and at least every 45 minutes. Enabling the account again lets the person link again. |
| LINAGORA | Removes the bridge, at your request | Every link ends, and the bot tells each person. Their rooms stay with their history, but nothing crosses any more, and the bot and the Microsoft Teams people leave them. |

Revoking a guest account's sessions in Microsoft Entra does not end its link: Microsoft documents that refresh tokens are not revoked for guest users in the tenant that invited them. Disable the account instead.

To stop using the integration, ask LINAGORA to remove the bridge with Contact us. Twake Pro refuses to turn off any chat application of your organization, or to delete the organization, while it has a bridge.

### Giving back a Teams licence

Ask LINAGORA first whether you can give licences back: a lawyer is still to confirm that a guest account is enough in place of a licence. The switch has been tried with one person between two test tenants: start with one person too.

The switch suits someone who uses Teams only for their partners, and has a guest account in each partner's tenant. A chat opened with their licensed account does not move to a guest account: they open a new one from Twake Chat, where their partners then write to them. Follow this order:

1. Connect the tenant of each partner the person writes to, and add that tenant to their allowlist entry.
2. The person links their guest account in each of them, with the sign-in URLs the bot sends. When they send it status, each partner tenant must show an active link.
3. The person sends the bot reopen. The bot lists the 1:1s that their guest accounts can take over, and shows the two messages that the bridge will write in their name: one in each new chat, and one in the old chat, which asks the partner to answer in the new one. Nothing is sent before the person answers: reopen yes reopens all the chats, and reopen followed by numbers reopens some of them. To use their own words, they first send reopen new, or reopen old, followed by their text. The partner gets the message in a new Teams chat, where the person is marked Guest, and the bot points to the new room in the old one. Once it is done, the bot says how many chats go on, and names those that do not.
4. The person opens their groups again: they send the bot chat followed by several addresses of one tenant, then write in the new room and ask the partners to go on there. A group that joins several tenants is made in Teams, by a partner.
5. Before you go on, the person checks that their partners write in the new chats. In the old ones, Teams will still show a partner's messages as sent, and nobody will read them.
6. Take the Teams licence back in your home tenant. The old rooms can still be read, but nothing crosses there any more. A person who had not sent reopen can still do it then: the bridge writes in the new chats, and no longer in the old ones.
7. Untick your home tenant in the person's entry once they no longer need those rooms: they then leave them.

Keep the licence of anyone who still uses Teams for something else, such as the meetings they organize or your organization's channels.

## What the bridge keeps

The bridge keeps no text, image or file of a message: they stay in Twake Chat and in Microsoft Teams. Its database, which LINAGORA runs, keeps what tells it who is linked and which messages crossed.

| What | For how long |
| --- | --- |
| A link: the person's Twake Chat account, their Microsoft account and the token that Microsoft gave for it, encrypted, with the addresses of the people seen in their chats, which the chat command uses | Until the link ends |
| Which room shows which chat, and how many bytes of images and files it took on the last day it took some | Until the room closes, once no internal user with a link is left in the chat |
| The identifiers of a message that crossed, of its images and files, and of the reactions to it, with its time and, for a message written in Twake Chat, its sender | Until the room closes, or thirty days after the message is deleted; less if LINAGORA set a time |
| The address of a file sent to Microsoft Teams | Seven days, unless LINAGORA set another time |
| The identifiers of the work done, such as the notifications that Microsoft sent and the calls to Twake Chat | Thirty days |
| The periods in which each person had a link, which the statements count | After the link ends too, and after the bridge is removed |

A backup of the database holds what the bridge erased until the backup expires. LINAGORA's logs name the messages by their identifiers too, never by their text, and are kept for a time of their own.

A message deleted in Microsoft Teams thus disappears from Twake Chat, however old it is, as long as its room is open. If LINAGORA set a time, an edit, a deletion or a reaction no longer crosses past it: the other side keeps the message as it was, and the bridge bot says so to the person who edits or deletes it in Twake Chat. A person whose link stayed broken for longer than that time does not find the older messages of that period in Twake Chat when they link again.

### If a tenant deletes its messages after a time

A retention rule of Microsoft 365 may delete the messages of Microsoft Teams chats past an age. It deletes them for everyone in the chat: the rule of one organization is enough, even where the others have none ([Messages unexpectedly deleted by retention policies](https://learn.microsoft.com/en-us/troubleshoot/microsoftteams/teams-im-presence/messages-unexpectedly-deleted-retention-policy), updated 2026-11-09, read 2026-12-31).

The bridge takes out of Twake Chat each message whose deletion Microsoft notifies, however old it is. Microsoft's documentation does not say whether it notifies those of a retention rule too, and a run started on 2026-12-31 has to show it. Until then, count on these messages staying in Twake Chat. The administrator of a tenant that has such a rule tells the organization admin its time before connecting the tenant.

## LINAGORA's onboarding app

LINAGORA registers, in its own Microsoft tenant, a second app next to the one the bridge acts through: the onboarding app. It exists so that the platform can set a tenant up for a tenant admin, in that admin's own session. Where a connection URL's page offers it, the tenant admin signs in to the onboarding app and accepts its consent page for their own account alone. The platform then adds the bridge's app to the tenant, grants it its six permissions for every account of the tenant, which Microsoft's page does not show, invites the guest accounts that a partner tenant lacks, assigns the app to the accounts of the people whom the allowlist names for the tenant, requires assignment, deletes the onboarding app from the tenant and keeps no token. What a session leaves, the tenant admin does by hand or with a script, as the tenant pages say. The onboarding app is apart from the bridge's app on purpose: a consent to an app covers every permission registered on it, so the consent to the bridge's app never grants anything of the setup.

An update URL's session signs in to the onboarding app again, for the changes waiting in a tenant that is set up: the consent page shows again, since each session deletes the app when it ends, and the session asks for the permissions that its changes need, as the list below says. It refuses an account of another tenant than the URL's before it writes anything.

A connection URL's page says whether the platform also sets the tenant up, which it does where LINAGORA's settings name the onboarding app. Microsoft's consent page then names the onboarding app and its permissions, and a tenant admin who declines it connects the tenant as before, with Microsoft's own consent to the bridge's app and the setup done by hand. If a step of the session fails, the tenant stays connected, the platform's admin API and its answer for Twake Pro tell that its setup is incomplete, and the page that the tenant admin reads says what they do. If that page never comes, because the platform stopped during the session, the onboarding app's enterprise application may still be in your tenant. Where Twake Pro shows the tenant, an update URL finishes the setup and deletes that application; where it does not, a connection URL starts it again. You can also delete the application from Enterprise applications in the Microsoft Entra admin center, and do the setup by hand.

What the onboarding app may do is what its registration lists, and no more:

- It holds delegated permissions of Microsoft Graph alone: it acts only as the tenant admin who is signed in, with the rights that admin has in their tenant. It holds no application permission, so it can do nothing in a tenant while no tenant admin is signed in.
- It holds no offline access, so Microsoft gives the platform no refresh token for it. By design, the platform keeps its token in memory for the setup alone and drops it when the setup ends.
- It holds no permission to read a chat, a message or a file.
- It holds `DelegatedPermissionGrant.ReadWrite.All`, so that a session can grant delegated consent for the whole tenant: the bridge's six permissions, and the optional consents that a tenant admin ticks. Microsoft says it allows the app to "manage permission grants for delegated permissions exposed by any API (including Microsoft Graph), on behalf of the signed in user", and its consent page names it "Manage all delegated permission grants". Its `AppRoleAssignment.ReadWrite.All` is another power. Microsoft says it manages "permission grants for application permissions to any API" and "application assignments for any app", and warns that such a permission allows an application to grant additional privileges to itself, to other applications or to any user. The platform uses it to assign the bridge's users to the bridge's enterprise application.
- By design, a session asks only for the permissions that its changes need: `User.Read`, `User.ReadBasic.All`, `Application.Read.All`, `Application.ReadWrite.All` and `AppRoleAssignment.ReadWrite.All` every time, `DelegatedPermissionGrant.ReadWrite.All` in a tenant's first session, in a later session of a tenant whose last session did not make the grant, and when an optional consent is ticked later, `User.Invite.All` when a guest account is to be invited, and `User.DeleteRestore.All` when the tenant admin ticks the deletion of guest accounts.
- A session reads what the app's grant holds with `Application.Read.All`, and asks for no `Directory.Read.All`. Microsoft's page [List a service principal's oauth2PermissionGrants](https://learn.microsoft.com/en-us/graph/api/serviceprincipal-list-oauth2permissiongrants) (updated 2025-07-23, read 2026-12-25) names `Directory.Read.All` as the least privileged permission for that read, and a run on 2026-12-23 read the grants in a session whose permissions held neither that one nor `DelegatedPermissionGrant.ReadWrite.All`. Where Microsoft refuses the read, the session notes nothing of the optional permissions and leaves no step: the page goes on offering the boxes as it did.

Its eight permissions, with what the setup uses each for and what Microsoft says each allows ([Microsoft Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference), read on 2026-12-22, and on 2026-12-24 for `DelegatedPermissionGrant.ReadWrite.All` and `User.DeleteRestore.All`):

| Permission | The setup uses it to | Microsoft says it allows |
| --- | --- | --- |
| `User.Read` | Read the tenant's name and domains | Read the profile of the signed-in user and basic company information |
| `User.ReadBasic.All` | Find an account by its address | Read a basic profile of other users: display name, first and last name, email address and photo |
| `Application.Read.All` | Find the bridge's enterprise application, and read the permissions that its grant holds | Read applications and service principals |
| `Application.ReadWrite.All` | Require assignment on the bridge's enterprise application, and create it where the tenant has none | Create, read, update and delete applications and service principals, and manage app role assignments except those exposed by Microsoft Graph, but not delegated permission grants |
| `AppRoleAssignment.ReadWrite.All` | Assign an account to the bridge's enterprise application | Manage permission grants for application permissions to any API, and application assignments for any app. Microsoft cautions that it allows an application to grant additional privileges to itself, to other applications or to any user |
| `DelegatedPermissionGrant.ReadWrite.All` | Grant the bridge's app its six permissions for every account of the tenant, and the optional ones that the tenant admin ticks | Manage permission grants for delegated permissions exposed by any API, Microsoft Graph included |
| `User.Invite.All` | Invite a guest account | Invite guest users to the organization |
| `User.DeleteRestore.All` | Delete a guest account | Delete and restore users. Microsoft's "Delete a user" page names `User.ReadWrite.All` alone for deleting a user, and a test run showed on 2026-12-23 that `User.DeleteRestore.All` is enough to delete a guest account, so the registration does not hold `User.ReadWrite.All`, which reads and writes the whole profile of every user |

The permissions are registered for these steps, and they allow what the last column says: three of them are broad, `Application.ReadWrite.All`, `AppRoleAssignment.ReadWrite.All` and `DelegatedPermissionGrant.ReadWrite.All`. A tenant admin who does not want to give them declines the onboarding app, and does the setup by hand, as the pages [connecting your home tenant](home-tenant.md) and [connecting a partner tenant](partner-tenant.md) say.

## About this guide

The Microsoft pages linked in this guide were last read on 2026-12-22. Microsoft renames the menus of its admin centers from time to time: where a step does not match what you see, the linked page says where the setting is now.

This guide lives with the integration's code, in [English](../en/README.md) and in [French](../fr/README.md), and changes in the same change as the process it describes.
