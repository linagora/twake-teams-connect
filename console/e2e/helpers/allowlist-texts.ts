import type { Locale } from './texts';

// The Allowlist section's words as each language says them, written out here rather than read from
// the console's dictionaries, so that a journey fails on a wording nobody meant to change. The
// journeys run in UTC, which the dates below are written in.
export interface AllowlistTexts {
	readonly navigation: string;
	readonly windowTitle: (organization: string) => string;
	readonly title: string;
	readonly add: string;
	readonly empty: string;
	readonly bridgeNone: string;
	readonly bridgeWaiting: string;
	readonly bridgeFailing: string;
	// What the screen says when the directory does not tell who the people are, by how it did not.
	readonly directory: {
		readonly unavailable: string;
		readonly unknown: string;
		readonly unconfigured: string;
	};
	// The platform does not answer the read of the allowlist.
	readonly platformMessage: string;
	readonly linkMade: string;
	readonly linkNotMade: string;
	// The link that broke at the time the stack says, `2026-12-12T14:03:00.000Z`.
	readonly linkBrokenAtStackTime: string;
	readonly left: string;
	readonly disabled: string;
	readonly account: (account: string) => string;
	readonly editButton: string;
	readonly removeButton: string;
	readonly search: {
		readonly title: string;
		readonly label: string;
		readonly submit: string;
		// Under the field: how many characters a search takes, and that it starts as the text is typed.
		readonly hint: string;
		readonly problem: string;
		// The status while the directory is searched.
		readonly progress: string;
		readonly results: (count: number) => string;
		readonly none: string;
		readonly more: string;
		readonly pick: string;
		readonly already: string;
		readonly directoryUnavailable: string;
	};
	readonly form: {
		readonly addTitle: (name: string) => string;
		readonly editTitle: (name: string) => string;
		// The title of the form of an entry whose person the directory does not name.
		readonly editTitleUnnamed: string;
		readonly address: string;
		readonly addressHint: string;
		readonly problemAddress: string;
		readonly problemTenants: string;
		readonly submitAdd: string;
		readonly submitEdit: string;
		readonly back: string;
		readonly cancel: string;
		// What the form says while the bridge applies the change.
		readonly progress: string;
	};
	readonly removal: {
		readonly title: (name: string) => string;
		// The question about an entry whose person the directory does not name.
		readonly titleUnnamed: string;
		readonly warning: string;
		readonly left: string;
		readonly submit: string;
		readonly cancel: string;
		// What the question says while the bridge applies the removal.
		readonly progress: string;
	};
	// What the screen says once the bridge runs with a change, up to the time of day, which the
	// journeys do not know: a journey reads the start of the sentence.
	readonly outcome: {
		readonly added: (name: string) => string;
		readonly changed: (name: string) => string;
		readonly removed: (name: string) => string;
		// A change that changed nothing, which the bridge started nothing again for.
		readonly unchanged: (name: string) => string;
	};
	// The bridge's refusal of an address another entry has, in the person's language.
	readonly emailTaken: string;
	readonly refusedTitle: string;
	// The other words the bridge's refusals come in, which a form that checks its values first and a
	// person who is alone on the allowlist's page reach only when the bridge's checks differ.
	readonly refused: {
		readonly invalidEmail: string;
		readonly noTenant: string;
		readonly unknownTenant: string;
		readonly foreignAccount: string;
		readonly other: string;
	};
	// Why a change did not end in the bridge running with it, when it was not the bridge's refusal.
	readonly failure: {
		readonly notFound: string;
		readonly notListed: string;
		readonly directory: string;
		readonly stepSaved: string;
		readonly stepNotSaved: string;
		readonly platform: string;
	};
}

export const ALLOWLIST_TEXTS: Readonly<Record<Locale, AllowlistTexts>> = {
	en: {
		navigation: 'Allowlist',
		windowTitle: (organization) => `Allowlist of ${organization} - Twake Teams Connect`,
		title: 'Allowlist',
		add: 'Add a person',
		empty:
			'No one is on the allowlist yet. Add the people of the organization who may link their Teams accounts.',
		bridgeNone: 'This organization has no bridge yet. LINAGORA creates it.',
		bridgeWaiting:
			"The bridge starts once the organization's home tenant is connected. People can be added to the allowlist once it runs.",
		bridgeFailing:
			'The bridge keeps stopping: a change of the allowlist may not be applied. LINAGORA looks into it.',
		directory: {
			unavailable:
				"Twake Workplace's directory does not answer, so the names of the people, and those who left, cannot be shown now, and no one can be added. Try again in a moment.",
			unknown:
				"Twake Workplace's directory does not know this organization, so no one can be added from it.",
			unconfigured:
				'No Twake Workplace directory is set up on this platform, so no one can be added from it.'
		},
		platformMessage: 'The platform does not answer. Try again in a moment.',
		linkMade: 'Link made',
		linkNotMade: 'Link not made',
		linkBrokenAtStackTime: 'Link broken since Dec 12, 2026, 2:03 PM',
		left: 'No longer in the directory',
		disabled: 'Account disabled',
		account: (account) => `Matrix account: ${account}`,
		editButton: 'Change',
		removeButton: 'Remove',
		search: {
			title: 'Add a person',
			label: 'Name or address',
			submit: 'Search',
			hint: 'At least two characters. The search starts as you type.',
			problem: 'Enter at least two characters.',
			progress: 'Searching the directory…',
			results: (count) => `Results: ${String(count)}`,
			none: 'No one in the directory matches this search.',
			more: 'Show more people',
			pick: 'Add',
			already: 'Already on the allowlist',
			directoryUnavailable: 'The directory does not answer. Try again in a moment.'
		},
		form: {
			addTitle: (name) => `Add ${name}`,
			editTitle: (name) => `Change the entry of ${name}`,
			editTitleUnnamed: 'Change the entry',
			address: "Address of this person's Teams accounts",
			addressHint:
				'The address the partner tenant invited their guest account at: their Twake address, unless the invitation went to another one.',
			problemAddress: 'Enter an email address.',
			problemTenants: 'Tick at least one tenant.',
			submitAdd: 'Add to the list',
			submitEdit: 'Save',
			back: 'Back to the search',
			cancel: 'Cancel',
			progress: 'Saving. The bridge restarts to apply the change, which takes a few seconds…'
		},
		removal: {
			title: (name) => `Remove ${name} from the allowlist?`,
			titleUnnamed: 'Remove this person from the allowlist?',
			warning:
				'Their links end in every tenant: this person no longer reaches Teams chats from Twake Chat. The bridge restarts to apply the change, which takes a few seconds.',
			left: 'The directory no longer lists this person.',
			submit: 'Remove',
			cancel: 'Cancel',
			progress: 'Removing. The bridge restarts to apply the change, which takes a few seconds…'
		},
		outcome: {
			added: (name) => `${name} was added. The bridge restarted with the new allowlist at`,
			changed: (name) =>
				`The entry of ${name} was changed. The bridge restarted with the new allowlist at`,
			removed: (name) => `${name} was removed. The bridge restarted without them at`,
			unchanged: (name) =>
				`Nothing changed for ${name}: the allowlist was as asked already, so the bridge did not restart.`
		},
		emailTaken:
			'Another entry of the allowlist has this address: an address belongs to one person.',
		refusedTitle: 'The bridge refused the change.',
		refused: {
			invalidEmail: 'This address is not an email address.',
			noTenant: 'Tick at least one tenant.',
			unknownTenant:
				'A tenant of this entry is not connected any more. Refresh the page and choose again.',
			foreignAccount: "This account is not on the organization's server.",
			other: 'The change is not one the bridge takes.'
		},
		failure: {
			notFound: 'This entry, or the bridge, is not there any more. Refresh the page.',
			notListed: 'The directory does not list this person, or no longer does.',
			directory:
				'The directory does not answer, so the platform cannot tell that this person is listed. Try again in a moment.',
			stepSaved:
				'The change is saved, but the bridge did not start again with it. It starts again by itself: if it does not, tell LINAGORA.',
			stepNotSaved:
				'The change is not saved: the bridge could not start again, and keeps running with the allowlist it had. Try again in a moment, and tell LINAGORA if it fails again.',
			platform:
				'The platform does not answer. Refresh the page to see whether the change was made, or try again in a moment.'
		}
	},
	fr: {
		navigation: 'Liste d’autorisation',
		windowTitle: (organization) => `Liste d’autorisation de ${organization} - Twake Teams Connect`,
		title: 'Liste d’autorisation',
		add: 'Ajouter une personne',
		empty:
			'Personne n’est encore sur la liste d’autorisation. Ajoutez les personnes de l’organisation qui peuvent lier leurs comptes Teams.',
		bridgeNone: 'Cette organisation n’a pas encore de passerelle. LINAGORA la crée.',
		bridgeWaiting:
			'La passerelle démarre dès que le tenant d’accueil de l’organisation est connecté. On pourra ajouter des personnes à la liste d’autorisation une fois qu’elle fonctionne.',
		bridgeFailing:
			'La passerelle s’arrête sans cesse : une modification de la liste d’autorisation peut ne pas s’appliquer. LINAGORA s’en occupe.',
		directory: {
			unavailable:
				'L’annuaire de Twake Workplace ne répond pas : les noms des personnes, et celles qui sont parties, ne peuvent pas être affichés pour l’instant, et l’on ne peut ajouter personne. Réessayez dans un instant.',
			unknown:
				'L’annuaire de Twake Workplace ne connaît pas cette organisation : l’on ne peut y choisir personne.',
			unconfigured:
				'Aucun annuaire de Twake Workplace n’est configuré sur cette plateforme : l’on ne peut y choisir personne.'
		},
		platformMessage: 'La plateforme ne répond pas. Réessayez dans un instant.',
		linkMade: 'Liaison faite',
		linkNotMade: 'Liaison non faite',
		linkBrokenAtStackTime: 'Liaison rompue depuis le 12 déc. 2026, 14:03',
		left: 'Plus dans l’annuaire',
		disabled: 'Compte désactivé',
		account: (account) => `Compte Matrix : ${account}`,
		editButton: 'Modifier',
		removeButton: 'Retirer',
		search: {
			title: 'Ajouter une personne',
			label: 'Nom ou adresse',
			submit: 'Rechercher',
			hint: 'Au moins deux caractères. La recherche démarre pendant la saisie.',
			problem: 'Saisissez au moins deux caractères.',
			progress: 'Recherche dans l’annuaire…',
			results: (count) => `Résultats : ${String(count)}`,
			none: 'Personne dans l’annuaire ne correspond à cette recherche.',
			more: 'Afficher plus de personnes',
			pick: 'Ajouter',
			already: 'Déjà sur la liste d’autorisation',
			directoryUnavailable: 'L’annuaire ne répond pas. Réessayez dans un instant.'
		},
		form: {
			addTitle: (name) => `Ajouter ${name}`,
			editTitle: (name) => `Modifier l’entrée de ${name}`,
			editTitleUnnamed: 'Modifier l’entrée',
			address: 'Adresse des comptes Teams de cette personne',
			addressHint:
				'L’adresse à laquelle le tenant partenaire a invité son compte invité : son adresse Twake, sauf si l’invitation a été envoyée à une autre.',
			problemAddress: 'Saisissez une adresse électronique.',
			problemTenants: 'Cochez au moins un tenant.',
			submitAdd: 'Ajouter à la liste',
			submitEdit: 'Enregistrer',
			back: 'Retour à la recherche',
			cancel: 'Annuler',
			progress:
				'Enregistrement en cours. La passerelle redémarre pour appliquer la modification, ce qui prend quelques secondes…'
		},
		removal: {
			title: (name) => `Retirer ${name} de la liste d’autorisation ?`,
			titleUnnamed: 'Retirer cette personne de la liste d’autorisation ?',
			warning:
				'Ses liaisons prennent fin dans chaque tenant : cette personne n’atteint plus les discussions Teams depuis Twake Chat. La passerelle redémarre pour appliquer la modification, ce qui prend quelques secondes.',
			left: 'L’annuaire ne liste plus cette personne.',
			submit: 'Retirer',
			cancel: 'Annuler',
			progress:
				'Retrait en cours. La passerelle redémarre pour appliquer la modification, ce qui prend quelques secondes…'
		},
		outcome: {
			added: (name) =>
				`${name} figure maintenant sur la liste d’autorisation. La passerelle a redémarré avec la nouvelle liste à`,
			changed: (name) =>
				`L’entrée de ${name} a été modifiée. La passerelle a redémarré avec la nouvelle liste à`,
			removed: (name) =>
				`${name} ne figure plus sur la liste d’autorisation. La passerelle a redémarré sans cette personne à`,
			unchanged: (name) =>
				`Rien n’a changé pour ${name} : la liste d’autorisation était déjà telle que demandée, donc la passerelle n’a pas redémarré.`
		},
		emailTaken:
			'Une autre entrée de la liste d’autorisation a cette adresse : une adresse appartient à une seule personne.',
		refusedTitle: 'La passerelle a refusé la modification.',
		refused: {
			invalidEmail: 'Cette adresse n’est pas une adresse électronique.',
			noTenant: 'Cochez au moins un tenant.',
			unknownTenant:
				'Un tenant de cette entrée n’est plus connecté. Actualisez la page et choisissez à nouveau.',
			foreignAccount: 'Ce compte n’est pas sur le serveur de l’organisation.',
			other: 'La passerelle n’accepte pas cette modification.'
		},
		failure: {
			notFound: 'Cette entrée, ou la passerelle, n’existe plus. Actualisez la page.',
			notListed: 'L’annuaire ne liste pas cette personne, ou ne la liste plus.',
			directory:
				'L’annuaire ne répond pas : la plateforme ne peut pas vérifier que cette personne y figure. Réessayez dans un instant.',
			stepSaved:
				'La modification est enregistrée, mais la passerelle n’a pas redémarré avec elle. Elle redémarre d’elle-même ; sinon, prévenez LINAGORA.',
			stepNotSaved:
				'La modification n’est pas enregistrée : la passerelle n’a pas pu redémarrer, et continue avec la liste d’autorisation qu’elle avait. Réessayez dans un instant, et prévenez LINAGORA si cela échoue encore.',
			platform:
				'La plateforme ne répond pas. Actualisez la page pour voir si la modification a eu lieu, ou réessayez dans un instant.'
		}
	}
};
