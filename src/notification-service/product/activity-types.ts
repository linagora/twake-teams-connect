// The languages of the Teams app's texts (spec #495): English, which the manifest holds and a person
// whose Teams is in any other language reads, and French, in the language file beside it. They are
// not the languages of the pages (docs/languages.md).
export type TeamsAppLanguage = 'en' | 'fr';

interface ActivityTypeTexts {
	// What a person's notification settings in Teams show of the type.
	readonly description: string;
	// The line of the activity feed, with its parameter in braces.
	readonly templateText: string;
}

interface DeclaredActivityType {
	readonly type: string;
	readonly texts: Readonly<Record<TeamsAppLanguage, ActivityTypeTexts>>;
}

// The activity types that the package declares, in their order in the manifest: one for each kind of
// activity notification that the service sends, and no other. Teams writes the line, in the language
// of the Teams colleague, and the service gives the name of who wrote or invited, as `sender`: Teams
// fills a parameter named `actor` itself, "In application-only calls, it takes the name of the Teams
// app." (Send activity feed notifications to users in Microsoft Teams, updated 2026-11-26, read
// 2026-12-26). Each line names Twake Chat, as the Teams Store asks of a notification (Teams Store
// validation guidelines, updated 2026-10-23, read 2026-12-26).
export const ACTIVITY_TYPES = [
	{
		type: 'newMessage',
		texts: {
			en: {
				description: 'New messages in Twake Chat',
				templateText: '{sender} wrote to you in Twake Chat'
			},
			fr: {
				description: 'Nouveaux messages dans Twake Chat',
				templateText: '{sender} vous a écrit dans Twake Chat'
			}
		}
	},
	{
		type: 'newInvitation',
		texts: {
			en: {
				description: 'New invitations in Twake Chat',
				templateText: '{sender} invites you in Twake Chat'
			},
			fr: {
				description: 'Nouvelles invitations dans Twake Chat',
				templateText: '{sender} vous invite dans Twake Chat'
			}
		}
	}
] as const satisfies readonly DeclaredActivityType[];

export type ActivityType = (typeof ACTIVITY_TYPES)[number]['type'];
