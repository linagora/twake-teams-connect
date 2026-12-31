import type { LinkKind } from '../../notices.js';
import type { Catalogue } from '../catalogue.js';
import { APP_NAME, SCRIPT_NAME } from '../names.js';

const SIGN_IN_URL_SENT = 'die Anmelde-URL, die der Bridge-Bot Ihnen geschickt hat';
const RETRY = `Öffnen Sie erneut ${SIGN_IN_URL_SENT}.`;

const ACCOUNT_KINDS: Readonly<Record<LinkKind, string>> = {
	guest: 'Gastkonto',
	licensed: 'lizenziertes Konto'
};

// The reader is addressed as Sie. Where Microsoft has a word, the page uses it as the Microsoft
// Entra pages in German do (docs/research/2026-12-21-entra-labels-in-seven-languages.md): Mandant,
// Gastkonto, Einwilligung. The steps give the label of the Microsoft Entra admin center in German,
// then in English in brackets, since an admin may run the center in English.
export const GERMAN: Catalogue = {
	common: {
		backToTwakeChat: 'Zurück zu Twake Chat',
		labelled: (label, value) => `${label}: ${value}`
	},
	connection: {
		connectTitle: 'Ihren Microsoft 365-Mandanten verbinden',
		connectIntro: (organization, rolePhrase) =>
			`Die Organisation ${organization} bittet Sie, Ihren Microsoft 365-Mandanten mit ihrem Twake Chat zu verbinden, ${rolePhrase}.`,
		rolePhrase: { home: 'und zwar als Heimatmandant', partner: 'und zwar als Partnermandant' },
		roleExplanation: {
			home: 'Der Heimatmandant ist der Microsoft 365-Mandant der Organisation selbst, in dem die Personen, die zu Twake Chat gewechselt sind, ein lizenziertes Teams-Konto behalten.',
			partner:
				'Ein Partnermandant ist der Microsoft 365-Mandant von Partnern, die bei Teams bleiben: Die Personen der Organisation chatten von Twake Chat aus mit ihnen, über Gastkonten in Ihrem Mandanten.'
		},
		permissionsTitle: `Was die Anwendung ${APP_NAME} in Ihrem Mandanten tun darf`,
		permissionsIntro:
			'Auf der Seite von Microsoft erteilen Sie Ihre Einwilligung für diese Berechtigungen, die alle delegiert sind: Die Anwendung handelt nur im Namen eines Kontos, das sich bei ihr anmeldet. Sobald Ihr Mandant verbunden ist, erklärt Ihnen diese Seite, wie Sie die Anwendung auf die Konten beschränken, die Sie ihr zuweisen.',
		permissions: {
			'User.Read':
				'Das Profil des Kontos lesen, das sich anmeldet: seine Kennung, seinen Typ, seine E-Mail-Adresse und seine Organisation.',
			offline_access:
				'Angemeldet bleiben, damit die Verknüpfung eines Kontos über dessen erste Anmeldung hinaus bestehen bleibt.',
			'Chat.Read':
				'Die Nachrichten und die Mitglieder der Teams-Chats der verknüpften Konten lesen und deren Änderungsbenachrichtigungen abonnieren.',
			'ChatMessage.Send':
				'In Teams die Nachrichten senden, die die verknüpften Konten in Twake Chat schreiben.',
			'Chat.Create': 'Teams-Chats für die verknüpften Konten erstellen.',
			'ChatMember.ReadWrite':
				'Die Mitglieder der Gruppenchats der verknüpften Konten hinzufügen und entfernen.'
		},
		nextTitle: 'Wie es weitergeht',
		next: [
			'Sie melden sich auf der Seite von Microsoft als Administrator Ihres Mandanten an und erteilen die Einwilligung für den gesamten Mandanten.',
			'Sie melden sich noch einmal mit demselben Konto an, damit wir den Namen und die Domänen Ihres Mandanten lesen können: Diese Anmeldung verlangt nur die Berechtigung, Ihr Profil zu lesen, und von ihr wird kein Token gespeichert.',
			'Diese Seite listet Ihnen anschließend auf, was in Ihrem Mandanten noch zu tun ist.'
		],
		peopleByHand:
			'Was in Ihrem Mandanten noch zu tun ist, betrifft die Konten der Personen, die die Organisation für ihn ausgewählt hat, unter diesen E-Mail-Adressen:',
		continueLabel: 'Weiter zu Microsoft',
		validity: (expiresAt, formats) =>
			`Diese Verbindungs-URL funktioniert nur einmal und läuft am ${formats.date(expiresAt)} ab.`,
		connectedTitle: 'Mandant verbunden',
		connectedIntro: (tenant, organization, rolePhrase) =>
			`Der Mandant ${tenant} ist mit dem Twake Chat von ${organization} verbunden, ${rolePhrase}.`,
		progress: {
			starting: 'Die Bridge der Organisation wird gerade gestartet, was einige Minuten dauert.',
			restarting:
				'Die Bridge der Organisation startet mit Ihrem Mandanten neu, was einige Sekunden dauert.',
			waiting: 'Die Bridge der Organisation startet, sobald ihr Heimatmandant verbunden ist.'
		},
		leftTitle: 'Was in Ihrem Mandanten noch zu tun ist',
		leftIntro:
			'Solange Sie keine Zuweisung verlangen, erlaubt Microsoft allen Konten Ihres Mandanten, sich bei der Anwendung anzumelden: Führen Sie diese Schritte jetzt aus, damit nur die betroffenen Konten die Anwendung verwenden.',
		requireAssignmentStep: `Zuweisung verlangen: Öffnen Sie im Microsoft Entra Admin Center unter Unternehmensanwendungen (Enterprise applications) die Anwendung ${APP_NAME} und wählen Sie dann Eigenschaften (Properties) aus. Setzen Sie die Option „Zuweisung erforderlich?“ („Assignment required?“) auf Ja und speichern Sie. Benutzer und andere Anwendungen müssen der Anwendung dann zugewiesen werden, bevor sie darauf zugreifen können.`,
		assignStep:
			'Die betroffenen Konten zuweisen, und nur diese: Wählen Sie unter Benutzer und Gruppen (Users and groups) die Option Benutzer/Gruppe hinzufügen (Add user/group), wählen Sie jedes Konto aus und dann Zuweisen (Assign).',
		inviteStep:
			'Die Gastkonten einladen: Wählen Sie unter Benutzer (Users) die Option Neuer Benutzer (New user) und dann Externe Benutzer einladen (Invite external user), mit der E-Mail-Adresse, die die Organisation Ihnen für jede Person nennt. Jede Person erhält eine Einladung per E-Mail, die sie annimmt.',
		assignGuestsStep:
			'Die Gastkonten der Anwendung zuweisen: Wählen Sie unter Benutzer und Gruppen (Users and groups) die Option Benutzer/Gruppe hinzufügen (Add user/group), wählen Sie jedes Gastkonto aus und dann Zuweisen (Assign).',
		script: (appId) =>
			`Für einen Partnermandanten erledigt ein Skript all das mit einem Befehl, einschließlich der Gastkonten: ${SCRIPT_NAME}, das Ihnen die Organisation geben kann. Sein Parameter AppId lautet ${appId}.`,
		optional: {
			title: 'Optionale Berechtigungen',
			intro: `Die Bridge funktioniert auch ohne sie. Eine Berechtigung, die Sie ankreuzen, wird zu denen hinzugefügt, die die App ${APP_NAME} für alle Konten Ihres Mandanten besitzt, und keine wird entfernt.`,
			grantNote:
				'Wenn Sie ein Kästchen ankreuzen, listet die Einwilligungsseite von Microsoft auch DelegatedPermissionGrant.ReadWrite.All auf: Die Sitzung braucht diese Berechtigung, um der App eine Berechtigung hinzuzufügen.',
			unticked:
				'Ein nicht angekreuztes Kästchen fügt nichts hinzu. Sie können die Berechtigung später erteilen, mit einer Aktualisierungs-URL, die die Organisation Ihnen schickt.',
			given: (list) => `Bereits erteilt, nach der letzten Aufzeichnung der Plattform: ${list}.`,
			consents: {
				files: {
					label: 'In Teams angehängte Dateien',
					name: 'Dateien',
					text: 'Erlaubt der Bridge, die Dateien zu lesen, die Personen an ihre Teams-Nachrichten anhängen, und sie nach Twake Chat zu übertragen. Ohne sie zeigt Twake Chat nur den Namen der Datei. Die Berechtigung umfasst jede Datei, die das verknüpfte Konto öffnen kann; die Bridge liest nur die, die eine Nachricht anhängt.'
				},
				photos: {
					label: 'Profilfotos',
					name: 'Fotos',
					text: 'Erlaubt der Bridge, das Profilfoto jeder Person aus Teams als Avatar in Twake Chat anzuzeigen. Ohne sie ist der Avatar ein Buchstabe. Ein Foto kann einen Tag brauchen, bis es erscheint. Die Berechtigung selbst gibt Zugriff auf das Basisprofil aller Konten Ihres Mandanten (Name, E-Mail-Adresse und Foto); die Bridge liest nur die Fotos.'
				},
				edits: {
					label: 'In Twake Chat vorgenommene Änderungen und Löschungen',
					name: 'Änderungen und Löschungen',
					text: 'Erlaubt der Bridge, in Teams eine Nachricht zu ändern oder zu löschen, die ihr Autor in Twake Chat ändert oder löscht. Ohne sie bleibt die Nachricht in Teams, wie sie ist, und der Bridge-Bot teilt es ihrem Autor mit. Die Berechtigung umfasst das Lesen und Schreiben in jedem Chat, den das verknüpfte Konto öffnen kann; die Bridge ändert und löscht nur die Nachrichten der Person, die die Änderung vornimmt.'
				}
			}
		},
		setup: {
			title: 'Was die Plattform in Ihrem Mandanten außerdem tut',
			intro: `Sobald Sie zustimmen, richtet die Plattform Ihren Mandanten auch in Ihrer eigenen Sitzung ein: Sie fügt die App ${APP_NAME} zu Ihrem Mandanten hinzu, erteilt ihr die sechs unten genannten Berechtigungen für alle Konten Ihres Mandanten, löscht dann ihre Onboarding-App aus Ihrem Mandanten und behält kein Token.`,
			homeIntro: `Im Heimatmandanten der Organisation weist die Plattform die App außerdem den Konten der Personen auf der Zulassungsliste der Organisation zu, die sie anhand ihrer E-Mail-Adresse findet, und verlangt dann die Zuweisung, sodass sich nur diese Konten bei der App anmelden können.`,
			partnerIntro: `In einem Partnermandanten lädt die Plattform außerdem für jede Person der Zulassungsliste der Organisation, deren Eintrag Ihren Mandanten nennt, ein Gastkonto ein: unter der E-Mail-Adresse ihres Eintrags, unter ihrem Namen im Verzeichnis der Organisation und ohne die Einladungs-E-Mail von Microsoft. Danach weist sie die App diesen Konten zu und verlangt die Zuweisung, sodass sich nur diese Konten bei der App anmelden können. Sie legt kein Team an und fügt kein Gastkonto zu einem Team hinzu. Wenn Ihr Mandant einschränkt, wer Gäste einladen darf, braucht Ihr Konto außerdem die Rolle Gastladener (Guest Inviter) oder Benutzer-Administrator (User Administrator) von Microsoft Entra, sonst lehnt Microsoft die Einladungen ab, und die Seite, die auf die Einrichtung folgt, sagt es.`,
			peopleIntro: {
				home: `Die Organisation hat diese Personen für Ihren Mandanten ausgewählt. Die Sitzung findet das Konto jeder Person unter der E-Mail-Adresse unten und weist es der App ${APP_NAME} zu, sodass sich die Person bei der App anmelden kann:`,
				partner: `Die Organisation hat diese Personen für Ihren Mandanten ausgewählt. Die Sitzung findet das Gastkonto jeder Person unter der E-Mail-Adresse unten, lädt eines ein, wo Ihr Mandant keines hat, und weist es der App ${APP_NAME} zu, sodass sich die Person bei der App anmelden kann:`
			},
			roles:
				'Ihr Konto braucht die Microsoft-Entra-Rolle Cloud-Anwendungsadministrator (Cloud Application Administrator) oder Anwendungsadministrator (Application Administrator). Eine Teams-Lizenz braucht es nicht.',
			onboardingTitle: `Was die Onboarding-App ${APP_NAME} in Ihrem Mandanten darf`,
			onboardingIntro:
				'Microsoft zeigt Ihnen diese Berechtigungen auf seiner Zustimmungsseite, die Sie nur für Ihr eigenes Konto annehmen. Alle sind delegiert: Die App handelt nur in Ihrem Namen, mit den Rechten, die Ihre Rollen Ihnen geben.',
			onboardingPermissions: {
				'User.Read': 'Ihr Profil sowie den Namen und die Domänen Ihrer Organisation lesen.',
				'User.ReadBasic.All': 'Ein Konto Ihres Mandanten anhand seiner E-Mail-Adresse finden.',
				'Application.Read.All':
					'Die Apps Ihres Mandanten lesen, um die App der Bridge zu finden und die ihr erteilten Berechtigungen zu lesen.',
				'Application.ReadWrite.All': `Die App ${APP_NAME} zu Ihrem Mandanten hinzufügen und die Onboarding-App daraus löschen.`,
				'AppRoleAssignment.ReadWrite.All': `Konten der App ${APP_NAME} zuweisen.`,
				'DelegatedPermissionGrant.ReadWrite.All': `Der App ${APP_NAME} ihre Berechtigungen für alle Konten Ihres Mandanten erteilen.`,
				'User.Invite.All':
					'Die Gastkonten der Personen auf der Zulassungsliste in Ihren Mandanten einladen, nur in einem Partnermandanten.',
				'User.DeleteRestore.All':
					'Die Gastkonten löschen, die die Einrichtung für ausgeschiedene Personen angelegt hat, wenn Sie das Kontrollkästchen dafür aktivieren, nur in einem Partnermandanten.'
			},
			grantTitle: `Was die Plattform der App ${APP_NAME} erteilt`,
			grantIntro:
				'Microsoft zeigt Ihnen diese Erteilung nicht, die die Plattform selbst vornimmt, sobald Sie der Onboarding-App zugestimmt haben. Die App erhält diese sechs Berechtigungen für alle Konten Ihres Mandanten:',
			next: [
				'Sie melden sich auf der Seite von Microsoft als Administrator Ihres Mandanten an und nehmen die Berechtigungen der Onboarding-App nur für Ihr eigenes Konto an. Lassen Sie das Kästchen für Ihre gesamte Organisation leer, falls Microsoft es zeigt: Die Sitzung funktioniert in beiden Fällen.',
				'Die Plattform liest den Namen und die Domänen Ihres Mandanten, fügt die App hinzu, erteilt ihr ihre Berechtigungen und löscht die Onboarding-App aus Ihrem Mandanten. Sie behält kein Token.',
				'Diese Seite sagt dann, was getan wurde und was in Ihrem Mandanten noch zu tun bleibt.'
			],
			byHand:
				'Wenn Sie die Onboarding-App ablehnen, können Sie Ihren Mandanten trotzdem verbinden: Sie stimmen der App selbst auf der Seite von Microsoft zu, wie zuvor, und richten Ihren Mandanten von Hand ein.',
			byHandLabel: 'Ohne die Einrichtung verbinden',
			declinedMessage:
				'Microsoft hat die Einwilligung für die Onboarding-App nicht erteilt, daher hat die Plattform nichts in Ihrem Mandanten eingerichtet. Öffnen Sie die Verbindungs-URL erneut, um von vorn zu beginnen: Sie funktioniert weiterhin.',
			missingRole:
				'Wenn die Seite von Microsoft die Genehmigung eines Administrators verlangt hat, hat das Konto, mit dem Sie sich angemeldet haben, nicht die Rolle, die die Sitzung braucht.',
			declinedByHand: `Sie können Ihren Mandanten auch ohne die Onboarding-App verbinden: Stimmen Sie der App ${APP_NAME} auf der Seite von Microsoft zu und richten Sie Ihren Mandanten dann von Hand ein.`,
			declinedLabel: `Der App ${APP_NAME} zustimmen`,
			done: `Die App ${APP_NAME} ist in Ihrem Mandanten und besitzt dort ihre sechs Berechtigungen für alle Konten Ihres Mandanten. Die Plattform hat ihre Onboarding-App aus Ihrem Mandanten gelöscht und kein Token behalten.`,
			incomplete: {
				application: `Die Plattform konnte die App ${APP_NAME} nicht zu Ihrem Mandanten hinzufügen: Microsoft hat abgelehnt oder nicht geantwortet. Stimmen Sie der App auf der Seite von Microsoft zu, wie es der Leitfaden beschreibt, und führen Sie dann die Schritte unten aus.`,
				grant: `Die Plattform hat die App ${APP_NAME} zu Ihrem Mandanten hinzugefügt, konnte ihr aber ihre Berechtigungen nicht erteilen: Microsoft hat abgelehnt oder nicht geantwortet. Stimmen Sie der App auf der Seite von Microsoft zu, wie es der Leitfaden beschreibt, und führen Sie dann die Schritte unten aus.`,
				invitation: `Die Plattform hat nicht für jede betroffene Person ein Gastkonto eingeladen: Microsoft hat einen Aufruf abgelehnt oder nicht geantwortet, oder die Personen, die diese Seite nennt, haben eine E-Mail-Adresse in einer der eigenen Domänen Ihres Mandanten oder eine, die mehrere Konten tragen. Laden Sie die betroffenen Gastkonten selbst ein, wie die folgenden Schritte es beschreiben.`,
				assignment: `Die Plattform hat die App nicht allen betroffenen Konten zugewiesen: Microsoft hat einen Aufruf abgelehnt oder nicht beantwortet, oder die auf dieser Seite genannten Personen haben unter ihrer Adresse kein Konto oder mehrere. Weisen Sie die betroffenen Konten selbst zu, wie die folgenden Schritte es beschreiben.`,
				deletion: `Die Plattform hat nicht alle Gastkonten der Personen gelöscht, die gegangen sind: Microsoft hat abgelehnt oder nicht geantwortet. Löschen Sie sie selbst im Microsoft Entra Admin Center unter Benutzer (Users), oder öffnen Sie die Aktualisierungs-URL unten, sobald Ihr Konto die Rolle Benutzer-Administrator oder Privileged Authentication Administrator hat.`,
				requirement: `Die Plattform hat die Zuweisung für die App nicht verlangt, sodass sich weiterhin jedes Konto Ihres Mandanten bei der App anmelden kann. Verlangen Sie sie selbst, wie die folgenden Schritte es beschreiben, sobald die betroffenen Konten zugewiesen sind.`,
				cleanup: `Die Plattform konnte ihre Onboarding-App nicht aus Ihrem Mandanten löschen. Löschen Sie die Unternehmensanwendung namens ${APP_NAME} onboarding selbst: im Microsoft Entra Admin Center unter Unternehmensanwendungen (Enterprise applications).`
			},
			progress: {
				title: `Ihr Mandant wird eingerichtet`,
				unfinishedTitle: `Einrichtung noch abzuschließen`,
				stoppedTitle: `Einrichtung angehalten`,
				leftAgain: (steps) =>
					`Wie die vorherige Sitzung und aus demselben Grund konnte diese Sitzung ${steps.length > 1 ? 'diese Schritte' : 'diesen Schritt'} nicht abschließen: ${steps.map((step) => `„${step}“`).join(', ')}.`,
				leftAgainRole: `Jede neue Sitzung endet ebenfalls dort, solange das Konto, mit dem Sie sich angemeldet haben, keine der unten genannten Rollen hat.`,
				running: `Die Plattform richtet Ihren Mandanten in Ihrer Sitzung ein. Diese Seite aktualisiert sich während der Einrichtung alle paar Sekunden selbst: Aktualisieren Sie sie selbst, falls sie es nicht tut.`,
				stepsTitle: `Die Schritte der Einrichtung`,
				steps: {
					application: `Die App ${APP_NAME} zu Ihrem Mandanten hinzufügen`,
					grant: `Der App ${APP_NAME} ihre sechs Berechtigungen für alle Konten Ihres Mandanten erteilen`,
					invitation: `Für jede Person der Zulassungsliste ein Gastkonto einladen`,
					assignment: `Die App den Konten der Personen auf der Zulassungsliste zuweisen`,
					deletion: `Die Gastkonten der Personen löschen, die gegangen sind`,
					requirement: `Die Zuweisung für die Anmeldung bei der App verlangen`,
					cleanup: `Die Onboarding-App aus Ihrem Mandanten löschen`
				},
				states: {
					waiting: `Wartet`,
					running: `Läuft`,
					done: `Erledigt`,
					nobody: `Noch niemand`,
					left: `Noch zu tun`
				},
				invited: (count) => `Eingeladene Gastkonten: ${count}.`,
				assigned: (count, named) => `Zugewiesene Konten: ${count} von ${named}.`,
				unassigned: (count) =>
					`Aufgehobene Zuweisungen für die Personen, die gegangen sind: ${count}.`,
				kept: (count) =>
					`Konten von Personen, die gegangen sind und vorerst zugewiesen bleiben: ${count}. Entweder nennt die Zulassungsliste einer anderen Organisation sie noch, oder das Konto derselben Person unter ihrer neuen Adresse ist noch nicht bereit.`,
				deleted: (count) => `Gelöschte Gastkonten: ${count}.`,
				guestsKept: (count) =>
					`Behaltene Gastkonten: ${count}. Entweder nennt die Zulassungsliste einer anderen Organisation sie noch, oder ihre Person ist zurückgekehrt, oder ihre Zuweisung wurde nicht aufgehoben.`,
				optionalHeld: (list) =>
					`Optionale Berechtigungen, die die App in Ihrem Mandanten besitzt: ${list}.`,
				optionalMissing: (list) =>
					`Optionale Berechtigungen, die die App nicht besitzt, nach der letzten Aufzeichnung der Plattform: ${list}. Die Bridge funktioniert auch ohne sie; Sie können sie später erteilen, mit einer Aktualisierungs-URL, die die Organisation Ihnen schickt.`,
				peopleTitle: `Personen, denen die Plattform kein Konto zuweisen konnte`,
				peopleIntro: `Die Plattform hat unter der E-Mail-Adresse dieser Personen der Zulassungsliste kein Konto oder mehrere gefunden und ihnen keines zugewiesen. Korrigieren Sie die Adresse in der Zulassungsliste oder das Konto und weisen Sie das Konto dann selbst zu, wie die folgenden Schritte es beschreiben.`,
				peopleReasons: {
					'no account': `kein Konto unter dieser Adresse`,
					'several accounts': `mehrere Konten unter dieser Adresse`,
					'own domain': `kein Konto unter dieser Adresse, die zu einer der eigenen Domänen Ihres Mandanten gehört: dafür wird kein Gastkonto angelegt`,
					'invalid address': `Microsoft akzeptiert diese Adresse nicht für ein Gastkonto (zum Beispiel ein Pluszeichen): dafür wird kein Gastkonto angelegt`
				},
				nextTitle: `Wie es weitergeht`,
				nobody: {
					home: `Noch keine Person der Zulassungsliste der Organisation ist Ihrem Mandanten zugeordnet: Sie haben im Moment nichts zu tun. Sobald die Organisation Personen hinzugefügt hat, schickt sie Ihnen eine Aktualisierungs-URL. Öffnen Sie sie und melden Sie sich mit demselben Konto an: Die Sitzung weist dann die Konten dieser Personen der App zu.`,
					partner: `Noch keine Person der Zulassungsliste der Organisation ist Ihrem Mandanten zugeordnet: Sie haben im Moment nichts zu tun. Sobald die Organisation Personen hinzugefügt hat, schickt sie Ihnen eine Aktualisierungs-URL. Öffnen Sie sie und melden Sie sich mit demselben Konto an: Die Sitzung lädt dann für jede dieser Personen ein Gastkonto ein und weist es der App zu.`
				},
				nobodyUntilThen: `Bis dahin kann sich nur ein Konto, das der App bereits zugewiesen ist, oder ein Global Administrator bei ihr anmelden.`,
				nextByHandTitle: `Oder von Hand hinzufügen`,
				nextByHandIntro: `Führen Sie ohne Aktualisierungs-URL diese Schritte für jede Person aus, die die Organisation hinzufügt:`,
				refusals: {
					'guest invite settings': `Microsoft hat das Einladen der Gastkonten abgelehnt: Die Einstellungen für Gastseinladungen (Guest invite settings) Ihres Mandanten oder die Rollen des Kontos, mit dem Sie angemeldet sind, erlauben es nicht. Im Microsoft Entra Admin Center entscheidet unter Entra ID, Externe Identitäten (External Identities), Einstellungen für externe Zusammenarbeit (External collaboration settings) die Einstellung „Einstellungen für Gastseinladungen“, wer Gäste einladen darf: Sie muss Ihr Konto erlauben, oder Ihr Konto muss die Rolle Gastladener (Guest Inviter) oder Benutzer-Administrator (User Administrator) haben. Eine Änderung dieser Einstellung kann 15 bis 60 Minuten brauchen, bis sie gilt.`,
					'cross-tenant access settings': `Microsoft hat das Einladen eines Gastkontos wegen der mandantenübergreifenden Zugriffseinstellungen (Cross-tenant access settings) Ihres Mandanten abgelehnt: Sie müssen die B2B-Zusammenarbeit mit der Organisation der eingeladenen Person erlauben, und auch der Administrator dieser Organisation muss sie erlauben. Prüfen Sie im Microsoft Entra Admin Center unter Entra ID, Externe Identitäten (External Identities), die mandantenübergreifenden Zugriffseinstellungen.`,
					other: `Microsoft hat das Einladen eines Gastkontos abgelehnt, ohne den Grund zu nennen. Meist liegt es an einer Einstellung Ihres Mandanten. Prüfen Sie im Microsoft Entra Admin Center unter Entra ID, Externe Identitäten (External Identities), die Einstellungen für externe Zusammenarbeit (External collaboration settings: „Einstellungen für Gastseinladungen“ (Guest invite settings) entscheidet, wer Gäste einladen darf, und „Einschränkungen für die Zusammenarbeit“ (Collaboration restrictions) erlaubt oder verweigert Einladungen an Domänen) und die mandantenübergreifenden Zugriffseinstellungen (Cross-tenant access settings). Ihr Konto braucht möglicherweise auch die Rolle Gastladener (Guest Inviter) oder Benutzer-Administrator (User Administrator).`
				},
				roleNames: {
					'Cloud Application Administrator':
						'Cloud-Anwendungsadministrator (Cloud Application Administrator)',
					'Application Administrator': 'Anwendungsadministrator (Application Administrator)',
					'Privileged Role Administrator': 'Privileged Role Administrator',
					'User Administrator': 'Benutzer-Administrator (User Administrator)',
					'Privileged Authentication Administrator': 'Privileged Authentication Administrator',
					'Guest Inviter': 'Gastladener (Guest Inviter)'
				},
				rolesTitle: `Rollen, die diese Schritte brauchen`,
				rolesIntro: `Microsoft hat diese Schritte abgelehnt, wie es das tut, wenn dem Konto, mit dem Sie sich angemeldet haben, eine Rolle fehlt.`,
				rolesWhere: `Öffnen Sie im Microsoft Entra Admin Center unter Benutzer (Users) dieses Konto, dann Zugewiesene Rollen (Assigned roles). Ein Privileged Role Administrator oder ein Global Administrator kann dort eine der Rollen hinzufügen, die für jeden Schritt genannt sind:`,
				finishTitle: `So schließen Sie ab`,
				finishWait: `Warten Sie einige Minuten, bis Microsoft die Rolle anwendet.`,
				finishOpen: `Öffnen Sie diese Aktualisierungs-URL und melden Sie sich mit demselben Konto an:`,
				finishOnceMended: `Öffnen Sie diese Aktualisierungs-URL, sobald behoben ist, was die Schritte gestoppt hat:`,
				finishTerms: (expiresAt, formats) =>
					`Diese URL funktioniert nur einmal und läuft am ${formats.date(expiresAt)} ab, und ihre Sitzung macht nur die verbliebenen Schritte. Behalten Sie sie für sich.`,
				finishWho: `Ein Administrator Ihres Mandanten, der diese Rolle und die Rolle Cloud-Anwendungsadministrator (Cloud Application Administrator) oder Anwendungsadministrator (Application Administrator) hat, oder ein Global Administrator, kann sie an Ihrer Stelle öffnen: Diese Rolle allein erlaubt ihrem Inhaber nicht, der Onboarding-App zuzustimmen.`,
				finishByHandTitle: `Oder von Hand abschließen`,
				interrupted: `Die Plattform wurde angehalten, während sie Ihren Mandanten einrichtete. Die Schritte oben zeigen, was sie davor getan hat: Führen Sie die anderen selbst aus, wie die folgenden Schritte es beschreiben, und löschen Sie die Onboarding-App, falls sie noch in Ihrem Mandanten ist.`,
				bridgeRemoved: `Die Organisation hat ihre Bridge entfernt, während die Plattform Ihren Mandanten einrichtete, daher hat die Plattform angehalten. Die Schritte oben zeigen, was sie zuvor getan hat: Es bleibt in Ihrem Mandanten, bis Sie es entfernen, wie der Leitfaden es beschreibt.`,
				elsewhereTitle: `Seite nicht verfügbar`,
				elsewhereMessage: `Diese Seite ist für den Browser bestimmt, der die Einrichtung gestartet hat, und nur für kurze Zeit. Öffnen Sie sie in diesem Browser; ist die Zeit abgelaufen, fragen Sie die Person, die Ihnen die Verbindungs-URL geschickt hat.`
			}
		},
		update: {
			title: 'Ihren Microsoft 365-Mandanten aktualisieren',
			intro: (organization, rolePhrase) =>
				`Die Organisation ${organization} bittet Sie, die ausstehenden Änderungen in Ihrem Microsoft 365-Mandanten anzuwenden, der mit ihrem Twake Chat verbunden ist, ${rolePhrase}.`,
			changesTitle: 'Ausstehende Änderungen in Ihrem Mandanten',
			changesIntro: {
				home: `Seit der Einrichtung Ihres Mandanten hat die Organisation diese Personen zu ihrer Zulassungsliste hinzugefügt. Die Sitzung findet das Konto jeder Person unter der E-Mail-Adresse unten und weist es der App ${APP_NAME} zu, sodass sich die Person bei der App anmelden kann:`,
				partner: `Seit der Einrichtung Ihres Mandanten hat die Organisation diese Personen zu ihrer Zulassungsliste hinzugefügt. Die Sitzung findet das Gastkonto jeder Person unter der E-Mail-Adresse unten, lädt eines ein, wo Ihr Mandant keines hat, und weist es der App ${APP_NAME} zu, sodass sich die Person bei der App anmelden kann. Wenn Ihr Mandant einschränkt, wer Gäste einladen darf, braucht Ihr Konto außerdem die Rolle Gastladener (Guest Inviter) oder Benutzer-Administrator (User Administrator) von Microsoft Entra:`
			},
			leftIntro: `Seit der Einrichtung Ihres Mandanten hat die Organisation diese Personen von ihrer Zulassungsliste entfernt, oder ihr Eintrag nennt Ihren Mandanten nicht mehr, oder ihre Adresse hat sich geändert. Die Sitzung hebt die Zuweisung des Kontos unter jeder E-Mail-Adresse unten zur App ${APP_NAME} auf, damit das Konto die Bridge nicht mehr öffnet. Sie lässt ein Konto zugewiesen, wenn das Konto derselben Person unter ihrer neuen Adresse noch nicht bereit ist:`,
			deleteTitle: 'Gastkonten der Personen, die gegangen sind',
			deleteIntro:
				'Die Einrichtung hat diese Gastkonten in Ihrem Mandanten für Personen angelegt, die die Zulassungsliste der Organisation für ihn unter diesen Adressen nicht mehr nennt:',
			deleteLabel: 'Diese Gastkonten in dieser Sitzung auch löschen',
			deleteNote:
				'Teams zeigt dann in früheren Chats statt ihres Namens „Unknown User“ (unbekannter Benutzer), endgültig. Die Person verliert außerdem jeden anderen Zugriff, den Ihr Mandant diesem Konto gegeben hat, etwa auf Teams (Arbeitsgruppen) und Dateien. Microsoft bewahrt ein gelöschtes Konto 30 Tage auf; in dieser Zeit kann Ihr Mandant es wiederherstellen. Zum Löschen eines Kontos ist die Rolle Benutzer-Administrator (User Administrator) oder Privileged Authentication Administrator von Microsoft Entra nötig. Wenn Sie das Kästchen ankreuzen, fragt die Sitzung Microsoft außerdem nach der Berechtigung User.DeleteRestore.All, die dessen Einwilligungsseite anzeigt.',
			deleteUnticked:
				'Bleibt das Kästchen leer, löscht es nichts: Diese Gastkonten bleiben in Ihrem Mandanten, und eine Aktualisierungs-URL bietet sie erneut an.',
			deleteOthers: 'Die Sitzung löscht keines der anderen oben genannten Konten.',
			deleteChanged:
				'Diese Liste hat sich geändert, während die Seite geöffnet war. Lesen Sie sie erneut, bevor Sie das Kästchen ankreuzen.',
			deleteGone:
				'Es ist kein Gastkonto mehr zu löschen: Die Liste hat sich geändert, während die Seite geöffnet war.',
			ticksCleared: 'Kein Kästchen ist mehr angekreuzt: Kreuzen Sie die gewünschten erneut an.',
			noChanges:
				'Es steht keine Änderung aus: Die Sitzung prüft nur, ob Ihr Mandant so ist, wie es die Zulassungsliste der Organisation verlangt, und löscht danach ihre Onboarding-App aus Ihrem Mandanten.',
			againTitle: 'Warum Microsoft Ihre Einwilligung erneut verlangt',
			again:
				'Jede Sitzung löscht die Onboarding-App am Ende aus Ihrem Mandanten, sodass nichts davon dort bleibt. Microsoft zeigt deshalb seine Zustimmungsseite erneut, die Sie nur für Ihr eigenes Konto annehmen. Sie verlangt nur die Berechtigungen, die die obigen Änderungen brauchen.',
			apply:
				'Die Plattform wendet die obigen Änderungen auf Ihren Mandanten an, löscht die Onboarding-App aus Ihrem Mandanten und behält kein Token.',
			validity: (expiresAt, formats) =>
				`Diese Aktualisierungs-URL funktioniert nur einmal und läuft am ${formats.date(expiresAt)} ab.`,
			done: `Die Plattform hat die ausstehenden Änderungen in Ihrem Mandanten angewendet, danach ihre Onboarding-App aus Ihrem Mandanten gelöscht und kein Token behalten.`
		},
		failures: {
			unknown: {
				title: 'Unbekannte Verbindungs-URL',
				message:
					'Diese Verbindungs-URL passt zu keiner laufenden Verbindung. Bitten Sie die Person, die sie Ihnen geschickt hat, um eine neue.'
			},
			used: {
				title: 'Verbindungs-URL bereits verwendet',
				message:
					'Diese Verbindungs-URL wurde bereits verwendet und kann nur einmal genutzt werden. Wenn Sie die URL selbst verwendet haben, ist Ihr Mandant verbunden; andernfalls bitten Sie die Person, die sie Ihnen geschickt hat, um eine neue.'
			},
			expired: {
				title: 'Verbindungs-URL abgelaufen',
				message:
					'Diese Verbindungs-URL ist abgelaufen. Bitten Sie die Person, die sie Ihnen geschickt hat, um eine neue.'
			},
			revoked: {
				title: 'Verbindungs-URL widerrufen',
				message:
					'Diese Verbindungs-URL wurde widerrufen: Sie kann keinen Mandanten mehr verbinden. Bitten Sie die Person, die sie Ihnen geschickt hat, um eine neue.'
			},
			'step expired': {
				title: 'Schritt abgelaufen',
				message:
					'Dieser Schritt der Verbindung ist abgelaufen oder wurde bereits verwendet. Öffnen Sie die Verbindungs-URL erneut: Dort sehen Sie, ob Ihr Mandant verbunden ist, oder Sie können von vorn beginnen.'
			},
			'other browser': {
				title: 'Anderer Browser',
				message:
					'Diese Antwort von Microsoft ist in einem anderen Browser angekommen als in dem, der die Verbindung gestartet hat: Es ist kein Mandant verbunden. Öffnen Sie die Verbindungs-URL erneut, in einem einzigen Browser, und gehen Sie alle Seiten von Anfang bis Ende durch.'
			},
			'bridge unavailable': {
				title: 'Verbindung vorübergehend nicht verfügbar',
				message:
					'Die Bridge der Organisation kann derzeit keinen Mandanten aufnehmen. Öffnen Sie die Verbindungs-URL in einigen Minuten erneut oder wenden Sie sich an die Person, die sie Ihnen geschickt hat.'
			},
			'home tenant exists': {
				title: 'Heimatmandant bereits verbunden',
				message:
					'Die Organisation hat bereits einen Heimatmandanten: Diese Verbindungs-URL kann Ihren nicht mehr verbinden. Wenden Sie sich an die Person, die sie Ihnen geschickt hat.'
			},
			'consent refused': {
				title: 'Einwilligung nicht erteilt',
				message:
					'Auf der Seite von Microsoft wurde die Einwilligung nicht erteilt: Es ist kein Mandant verbunden. Öffnen Sie die Verbindungs-URL erneut und beginnen Sie mit einem Administratorkonto Ihres Mandanten von vorn.'
			},
			'sign-in refused': {
				title: 'Anmeldung unterbrochen',
				message:
					'Die Anmeldung bei Ihrem Mandanten wurde nicht abgeschlossen: Es ist kein Mandant verbunden. Öffnen Sie die Verbindungs-URL erneut, um von vorn zu beginnen.'
			},
			'other tenant': {
				title: 'Nicht der Mandant, der eingewilligt hat',
				message:
					'Das Konto, das sich angemeldet hat, gehört nicht zu dem Mandanten, der eingewilligt hat: Es ist kein Mandant verbunden. Öffnen Sie die Verbindungs-URL erneut und beginnen Sie mit demselben Administratorkonto von vorn.'
			},
			'unusable organization': {
				title: 'Mandant nicht lesbar',
				message:
					'Microsoft hat weder einen Namen noch eine Domäne geliefert, die die Bridge für Ihren Mandanten übernehmen kann: Es ist kein Mandant verbunden. Wenden Sie sich an die Person, die Ihnen diese Verbindungs-URL geschickt hat.'
			},
			'already connected': {
				title: 'Mandant bereits verbunden',
				message:
					'Ihr Mandant ist bereits mit der Organisation verbunden: Es hat sich nichts geändert. Wenden Sie sich an die Person, die Ihnen diese Verbindungs-URL geschickt hat.'
			},
			'name taken': {
				title: 'Name bereits vergeben',
				message:
					'Ein anderer Mandant der Organisation trägt den Namen Ihres Mandanten: Es ist kein Mandant verbunden. Wenden Sie sich an die Person, die Ihnen diese Verbindungs-URL geschickt hat.'
			},
			'credentials rejected': {
				title: 'Verbindung vorerst nicht möglich',
				message:
					'Die Verbindung konnte nicht hergestellt werden: Das Problem liegt auf unserer Seite, und wir wurden benachrichtigt. Öffnen Sie die Verbindungs-URL in einigen Stunden erneut.'
			},
			'microsoft unavailable': {
				title: 'Microsoft antwortet nicht',
				message:
					'Microsoft hat nicht wie erwartet oder nicht rechtzeitig geantwortet: Es ist kein Mandant verbunden. Öffnen Sie die Verbindungs-URL in einigen Minuten erneut.'
			},
			'not connected': {
				title: 'Mandant nicht verbunden',
				message:
					'Die Bridge konnte Ihren Mandanten nicht aufnehmen: Es ist kein Mandant verbunden. Öffnen Sie die Verbindungs-URL in einigen Minuten erneut oder wenden Sie sich an die Person, die sie Ihnen geschickt hat.'
			},
			'setup running': {
				title: 'Einrichtung läuft',
				message:
					'Eine Einrichtung Ihres Mandanten läuft: Nichts hat sich geändert, und die Aktualisierungs-URL funktioniert weiterhin. Warten Sie, bis die Einrichtung endet, und öffnen Sie die URL dann erneut.'
			},
			'no tenant setup': {
				title: 'Nichts zu aktualisieren',
				message:
					'Die Plattform richtet den Mandanten, für den diese URL gilt, nicht mehr ein: Er wurde getrennt oder von Hand erneut verbunden. Nichts hat sich geändert. Wenden Sie sich an die Person, die Ihnen diese URL geschickt hat.'
			}
		},
		updateFailures: {
			used: {
				title: 'Aktualisierungs-URL bereits verwendet',
				message:
					'Diese Aktualisierungs-URL wurde bereits verwendet und kann nur einmal genutzt werden. Wenn in Ihrem Mandanten noch Änderungen ausstehen, bitten Sie die Person, die sie Ihnen geschickt hat, um eine neue.'
			},
			expired: {
				title: 'Aktualisierungs-URL abgelaufen',
				message:
					'Diese Aktualisierungs-URL ist abgelaufen. Bitten Sie die Person, die sie Ihnen geschickt hat, um eine neue.'
			},
			revoked: {
				title: 'Aktualisierungs-URL widerrufen',
				message:
					'Diese Aktualisierungs-URL wurde widerrufen, daher hat die Plattform nichts in Ihrem Mandanten geändert. Bitten Sie die Person, die sie Ihnen geschickt hat, um eine neue.'
			},
			'other browser': {
				title: 'Anderer Browser',
				message:
					'Diese Antwort von Microsoft ist in einem anderen Browser angekommen als in dem, der die Aktualisierung gestartet hat, daher hat die Plattform nichts in Ihrem Mandanten geändert. Öffnen Sie die Aktualisierungs-URL erneut, in einem einzigen Browser, und gehen Sie alle Seiten von Anfang bis Ende durch.'
			},
			'bridge unavailable': {
				title: 'Aktualisierung vorübergehend nicht verfügbar',
				message:
					'Die Bridge der Organisation ist derzeit nicht verfügbar, daher hat die Plattform nichts in Ihrem Mandanten geändert. Öffnen Sie die Aktualisierungs-URL in einigen Minuten erneut oder wenden Sie sich an die Person, die sie Ihnen geschickt hat.'
			},
			'consent refused': {
				title: 'Einwilligung nicht erteilt',
				message:
					'Microsoft hat die Einwilligung nicht erteilt, daher hat die Plattform nichts in Ihrem Mandanten geändert. Öffnen Sie die Aktualisierungs-URL erneut und beginnen Sie mit einem Administratorkonto Ihres Mandanten von vorn.'
			},
			'sign-in refused': {
				title: 'Anmeldung unterbrochen',
				message:
					'Die Anmeldung bei Ihrem Mandanten wurde nicht abgeschlossen, daher hat die Plattform dort nichts geändert. Öffnen Sie die Aktualisierungs-URL erneut, um von vorn zu beginnen.'
			},
			'other tenant': {
				title: 'Nicht der Mandant dieser URL',
				message:
					'Das Konto, das sich angemeldet hat, gehört nicht zu dem Mandanten, für den diese URL gilt, daher hat die Plattform nichts geändert. Öffnen Sie die Aktualisierungs-URL erneut und melden Sie sich mit einem Administratorkonto des betreffenden Mandanten an.'
			},
			'credentials rejected': {
				title: 'Aktualisierung vorerst nicht möglich',
				message:
					'Die Aktualisierung konnte nicht durchgeführt werden: Das Problem liegt auf unserer Seite, und wir wurden benachrichtigt. Die Plattform hat nichts in Ihrem Mandanten geändert. Öffnen Sie die Aktualisierungs-URL in einigen Stunden erneut.'
			},
			'microsoft unavailable': {
				title: 'Microsoft antwortet nicht',
				message:
					'Microsoft hat nicht wie erwartet oder nicht rechtzeitig geantwortet, daher hat die Plattform nichts in Ihrem Mandanten geändert. Öffnen Sie die Aktualisierungs-URL in einigen Minuten erneut.'
			}
		}
	},
	signIn: {
		unknownUrl: {
			title: 'Unbekannte Anmelde-URL',
			message:
				'Diese Anmelde-URL ist nicht gültig. Senden Sie „link“ an den Bridge-Bot, um Ihre Anmelde-URLs zu erhalten.'
		},
		failed: {
			title: 'Anmeldung vorerst nicht möglich',
			message:
				'Die Bridge konnte Ihre Anmeldung nicht verarbeiten. Öffnen Sie die Anmelde-URL in einigen Minuten erneut.'
		},
		noDoublePuppet: {
			title: 'Verknüpfung noch nicht möglich',
			message:
				'Die Bridge muss die Nachrichten, die Sie in Teams schreiben, unter Ihrem Konto in Twake Chat veröffentlichen können, und Ihr Konto erlaubt ihr das noch nicht: Der Administrator der Bridge muss die Einrichtung abschließen. Öffnen Sie diese Anmelde-URL erneut, sobald das erledigt ist.'
		},
		linkedUrl: (tenant) => ({
			title: 'Konto bereits verknüpft',
			message: `Ihr Teams-Konto bei ${tenant} ist bereits verknüpft: Diese Anmelde-URL öffnet keine Anmeldung mehr.`
		}),
		otherAccount: (accountEmail) => ({
			title: 'Konto abgelehnt',
			message: `Sie haben sich mit dem Konto ${accountEmail} angemeldet, aber die E-Mail-Adresse Ihres Eintrags in der Zulassungsliste der Bridge ist eine andere: Es wurde keine Verknüpfung hergestellt. Wenn dieses Konto Ihnen gehört, bitten Sie den Administrator Ihrer Organisation, die E-Mail-Adresse Ihres Eintrags durch die E-Mail-Adresse dieses Kontos zu ersetzen, und öffnen Sie dann erneut ${SIGN_IN_URL_SENT}: Dadurch wird dieses Konto verknüpft. Andernfalls öffnen Sie erneut ${SIGN_IN_URL_SENT} und melden Sie sich mit der E-Mail-Adresse an, die die Seite vorschlägt.`
		}),
		linked: (tenant) => ({
			title: 'Konto verknüpft',
			message: `Ihr Teams-Konto bei ${tenant} ist verknüpft. Der Bridge-Bot bestätigt Ihnen das in Twake Chat.`
		}),
		expired: {
			title: 'Anmeldung abgelaufen',
			message: `Diese Anmeldung ist abgelaufen oder wurde bereits verwendet. ${RETRY}`
		},
		notCompleted: (tenant) => ({
			title: 'Anmeldung unterbrochen',
			message: `Die Anmeldung bei ${tenant} wurde nicht abgeschlossen. ${RETRY}`
		}),
		notOnAllowlist: {
			title: 'Verknüpfung nicht möglich',
			message:
				'Ihr Konto steht nicht mehr auf der Zulassungsliste der Bridge: Bitten Sie den Administrator der Bridge, Sie dort hinzuzufügen.'
		},
		notConfirmed: (tenant) => ({
			title: 'Anmeldung nicht bestätigt',
			message: `Microsoft hat die Anmeldung bei ${tenant} nicht bestätigt. ${RETRY}`
		}),
		otherTenant: (tenant) => ({
			title: 'Konto abgelehnt',
			message: `Sie haben sich mit einem Konto eines anderen Mandanten als ${tenant} angemeldet: Es wurde keine Verknüpfung hergestellt. ${RETRY} Melden Sie sich mit der E-Mail-Adresse an, die die Seite vorschlägt.`
		}),
		alreadyLinked: (tenant) => ({
			title: 'Konto bereits verknüpft',
			message: `Ihr Teams-Konto bei ${tenant} ist bereits verknüpft: Es hat sich nichts geändert.`
		})
	},
	fileUrl: {
		noFile: {
			title: 'Datei nicht gefunden',
			message:
				'Unter dieser Adresse ist keine Datei verfügbar; die Adresse ist möglicherweise abgelaufen. Bitten Sie die Person, die Ihnen die Datei geschickt hat, sie erneut zu senden.'
		},
		unavailable: {
			title: 'Datei vorübergehend nicht verfügbar',
			message:
				'Diese Datei ist vorübergehend nicht verfügbar. Versuchen Sie es in einigen Minuten erneut.'
		},
		fileDetails: (size, expiresAt, formats) => {
			const until = `verfügbar bis ${formats.day(expiresAt)}`;
			return size === null ? until : `${formats.size(size)}, ${until}`;
		}
	},
	poll: {
		label: 'Umfrage',
		howToAnswer: 'Um zu antworten, schreiben Sie Ihre Wahl hier.'
	},
	platform: {
		unknownCallback: {
			title: 'Unbekannte Anmeldung',
			message:
				'Diese Anmeldung passt zu keiner Bridge. Öffnen Sie erneut die Anmelde-URL, die der Bridge-Bot Ihnen geschickt hat.'
		},
		bridgeUnavailable: {
			title: 'Bridge vorübergehend nicht verfügbar',
			message:
				'Die Bridge antwortet derzeit nicht. Öffnen Sie diese Adresse in einigen Minuten erneut.'
		}
	},
	statements: {
		month: 'Monat',
		previousMonth: 'Vormonat',
		noPreviousMonth: 'keiner (erster Monat)',
		organizationId: 'Kennung der Organisation',
		domain: 'Domäne',
		billedInternalUsers: 'Abgerechnete interne Benutzer',
		previousBilledInternalUsers: 'Abgerechnete interne Benutzer im Vormonat',
		matrixAccount: 'Matrix-Konto',
		name: 'Name',
		hasJoined: 'Seit dem Vormonat hinzugekommen',
		joined: 'Seit dem Vormonat hinzugekommen',
		left: 'Seit dem Vormonat ausgeschieden',
		yes: 'ja',
		no: 'nein',
		notOver: 'Dieser Monat ist noch nicht abgeschlossen: Die Zahlen können sich noch ändern.',
		noDomains: 'Die Domänen konnten nicht gelesen werden: Die zugehörige Spalte bleibt leer.',
		noNames:
			'Die Namen konnten nicht aus dem Verzeichnis gelesen werden: Die zugehörige Spalte bleibt leer.'
	},
	bot: {
		portalRoomTopic:
			'Mit einem Microsoft-Teams-Chat verbunden. Dieser Raum ist nicht Ende-zu-Ende-verschlüsselt: Ihre Nachrichten verlassen Twake Chat in Richtung Teams.',
		help: [
			'Befehle der Teams-Bridge:',
			'• link: sendet Ihnen Ihre Anmelde-URLs für jeden Mandanten ohne aktive Verknüpfung',
			'• unlink [<Mandant>]: entfernt Ihre Verknüpfung mit diesem Mandanten oder alle Ihre Verknüpfungen',
			'• status: zeigt den Zustand Ihrer Verknüpfungen, Mandant für Mandant',
			'• chat <E-Mail> [<E-Mail> ...]: öffnet einen Microsoft-Teams-Chat mit diesen Personen',
			'• add <E-Mail>: fügt diese Person einer Ihrer mit Microsoft Teams verbundenen Gruppen hinzu',
			'• reopen: öffnet die Chats Ihres lizenzierten Kontos über Ihre Gastkonten wieder',
			'• help: zeigt diese Hilfe an'
		],
		unknownCommand: 'Unbekannter Befehl. Senden Sie „help“, um die Befehle zu sehen.',
		unencryptedDirectChat:
			'Der Bridge-Bot kann die Nachrichten des Ende-zu-Ende-verschlüsselten Direktchats, in den Sie ihn eingeladen haben, nicht lesen: Er liest Ihre Befehle hier. Senden Sie „help“, um sie zu sehen.',
		linking: {
			notOnAllowlist:
				'Ihr Konto steht nicht auf der Zulassungsliste der Bridge: Bitten Sie den Administrator der Bridge, Sie dort hinzuzufügen.',
			signInLine: (tenant, url) => `• ${tenant}: ${url}`,
			signInOffer: {
				one: 'Um Ihr Teams-Konto zu verknüpfen, öffnen Sie die Anmelde-URL des Mandanten und melden Sie sich an:',
				several:
					'Um Ihre Teams-Konten zu verknüpfen, öffnen Sie die Anmelde-URL jedes Mandanten und melden Sie sich an:'
			},
			microsoftAsks:
				'Microsoft bittet Sie, sich mit dem Microsoft-Konto Ihrer Organisation anzumelden, falls Sie eines haben, und sendet Ihnen andernfalls einen Code per E-Mail: Ihre E-Mail-Adresse muss E-Mails empfangen können. Wenn Microsoft danach eine Seite anzeigt, auf der eine Partnerorganisation darum bittet, Ihren Namen und Ihre E-Mail-Adresse lesen zu dürfen, akzeptieren Sie sie.',
			firstSignInUrls: {
				introduction:
					'Hallo, ich bin der Bridge-Bot der Teams-Bridge, die Twake Chat mit Ihren Teams-Konten verbindet. Sie stehen auf der Zulassungsliste der Bridge: Sie können Ihre Konten verknüpfen. Sobald ein Konto verknüpft ist, handelt die Bridge in Teams in Ihrem Namen: Die Bridge liest Ihre Teams-Chats, um sie hier anzuzeigen, sendet Ihre Nachrichten dorthin und öffnet auf Ihre Anfrage neue Chats. Sie können eine Verknüpfung jederzeit beenden, indem Sie mir „unlink“ senden.',
				validity: {
					one: 'Diese Anmelde-URL bleibt gültig, bis das Konto verknüpft ist. Senden Sie „help“, um die Befehle zu sehen.',
					several:
						'Diese Anmelde-URLs bleiben gültig, bis das Konto des jeweiligen Mandanten verknüpft ist. Senden Sie „help“, um die Befehle zu sehen.'
				},
				help: 'Senden Sie „help“, um die Befehle zu sehen.'
			},
			addedSignInUrls: {
				one: 'Ihr Zugriff auf die Teams-Bridge hat sich geändert. Um Ihr Teams-Konto des folgenden Mandanten zu verknüpfen, öffnen Sie dessen Anmelde-URL und melden Sie sich an:',
				several:
					'Ihr Zugriff auf die Teams-Bridge hat sich geändert. Um Ihre Teams-Konten der folgenden Mandanten zu verknüpfen, öffnen Sie die Anmelde-URL jedes Mandanten und melden Sie sich an:'
			},
			readySignInUrls: {
				one: 'Ihr Zugriff auf den folgenden Mandanten steht bereit. Um Ihr Teams-Konto zu verknüpfen, öffnen Sie dessen Anmelde-URL und melden Sie sich an:',
				several:
					'Ihr Zugriff auf die folgenden Mandanten steht bereit. Um Ihre Teams-Konten zu verknüpfen, öffnen Sie die Anmelde-URL jedes Mandanten und melden Sie sich an:'
			},
			beingPrepared: {
				announced: (tenants, formats) =>
					tenants.length > 1
						? `Ihr Zugriff auf die Mandanten ${formats.list(tenants)} wird vorbereitet: Sobald ein Zugriff bereit ist, schreibe ich Ihnen noch einmal und sende Ihnen die Anmelde-URL des jeweiligen Mandanten.`
						: `Ihr Zugriff auf den Mandanten ${formats.list(tenants)} wird vorbereitet: Sobald er bereit ist, schreibe ich Ihnen noch einmal und sende Ihnen die Anmelde-URL.`,
				unavailable: (tenants, formats) =>
					tenants.length > 1
						? `Ihr Zugriff auf die Mandanten ${formats.list(tenants)} wird vorbereitet: Deren Anmelde-URLs sind noch nicht verfügbar.`
						: `Ihr Zugriff auf den Mandanten ${formats.list(tenants)} wird vorbereitet: Dessen Anmelde-URL ist noch nicht verfügbar.`
			},
			allLinked:
				'Jeder Ihrer Mandanten hat bereits eine aktive Verknüpfung: Senden Sie „status“, um sie zu sehen.',
			linkStatus: {
				title: 'Zustand Ihrer Verknüpfungen:',
				none: (tenant) => `• ${tenant}: keine`,
				preparing: (tenant) => `• ${tenant}: noch keine, Ihr Zugriff wird vorbereitet`,
				broken: (tenant, linkKind) =>
					`• ${tenant}: unterbrochen (${ACCOUNT_KINDS[linkKind]}), senden Sie „link“, um sie wiederherzustellen`,
				active: (tenant, linkKind, { receivesEvents, otherAddress }) =>
					[
						`• ${tenant}: aktiv (${ACCOUNT_KINDS[linkKind]})`,
						...(otherAddress === null
							? []
							: [
									`über ${otherAddress}, nicht über die E-Mail-Adresse Ihres Eintrags in der Zulassungsliste`
								]),
						...(receivesEvents ? [] : ['ohne Empfang von Teams-Nachrichten'])
					].join(', ')
			},
			unlinked: (tenants) =>
				tenants.length > 1
					? `Verknüpfungen entfernt: ${tenants.join(', ')}. Sie verlassen die Räume dieser Mandanten.`
					: `Verknüpfung entfernt: ${tenants.join(', ')}. Sie verlassen die Räume dieses Mandanten.`,
			linkHasOtherAddress: (tenant, accountEmail, entryEmail) =>
				`Ihre Verknüpfung mit ${tenant} nutzt das Konto ${accountEmail}, während Ihr Eintrag in der Zulassungsliste der Bridge jetzt die E-Mail-Adresse ${entryEmail} hat. Ihr Austausch läuft über dieses Konto weiter: Wenn es in diesem Mandanten das richtige ist, müssen Sie nichts tun. Um zum Konto ${entryEmail} zu wechseln, senden Sie „unlink ${tenant}“ und dann „link“: Sie verlassen damit die Räume dieses Mandanten und öffnen Ihre Chats mit „chat“ wieder.`,
			linksEndedByAllowlist: ({ named, removed, several }, formats) => {
				const removedLabel = formats.plural(removed, {
					one: 'einem aus der Bridge entfernten Mandanten',
					other: `${formats.count(removed)} aus der Bridge entfernten Mandanten`
				});
				const list = formats.list(removed === 0 ? named : [...named, removedLabel]);
				return [
					`Die Zulassungsliste der Bridge erlaubt ${several ? 'Ihre Verknüpfungen' : 'Ihre Verknüpfung'} mit ${list} nicht mehr:`,
					`${several ? 'Die Verknüpfungen wurden beendet' : 'Die Verknüpfung wurde beendet'}, und die Bridge handelt in Teams ${several ? 'in diesen Mandanten' : 'in diesem Mandanten'} nicht mehr in Ihrem Namen.`,
					`Sie verlassen die Räume ${several ? 'dieser Mandanten' : 'dieses Mandanten'}.`,
					'Wenn das ein Fehler ist, wenden Sie sich an den Administrator der Bridge.'
				].join(' ');
			},
			bridgeRemoved:
				'Die Bridge zwischen Twake Chat und Microsoft Teams wurde gelöscht: Es ist keine Verknüpfung mit Teams mehr möglich, und die Bridge handelt in Teams nicht mehr in Ihrem Namen. Ihre mit Teams-Chats verbundenen Räume bleiben mit ihrem Verlauf hier erhalten, doch was dort geschrieben wird, gelangt nicht mehr zu Teams. Ich verlasse diesen Chat: Ich werde auf Ihre Befehle nicht mehr antworten.',
			noLink: {
				any: 'Sie haben keine Verknüpfung.',
				tenant: (tenant) => `Sie haben keine Verknüpfung mit ${tenant}.`
			},
			unknownTenant: (tenants) =>
				`Keiner Ihrer Mandanten trägt diesen Namen. Ihre Mandanten: ${tenants.join(', ')}.`,
			linked: (tenant, linkKind, email) =>
				`Verknüpfung mit ${tenant} hergestellt: Die Bridge handelt in Teams über Ihr ${ACCOUNT_KINDS[linkKind]} ${email}.`,
			cannotReceiveEvents: (tenant) =>
				`${tenant}: Dieses Teams-Konto kann keine Teams-Nachrichten empfangen; sie kommen nicht in Twake Chat an.`,
			linkBroken: {
				SIGN_IN_REQUIRED: (tenant) =>
					`Ihre Verknüpfung mit ${tenant} ist unterbrochen: Microsoft lässt die Bridge nicht mehr über Ihr Teams-Konto handeln. Um sie wiederherzustellen, öffnen Sie diese Anmelde-URL und melden Sie sich an; die zwischenzeitlich eingegangenen Teams-Nachrichten kommen anschließend an:`,
				QUOTA_REACHED: (tenant) =>
					`Ihre Verknüpfung mit ${tenant} ist unterbrochen: Teams weigert sich, der Bridge die Nachrichten Ihrer Teams-Chats zu senden, wie es das tut, wenn ein Microsoft-Kontingent erreicht ist, für Ihr Konto oder für ${tenant}. Informieren Sie den Administrator des Mandanten ${tenant}; sobald das Kontingent wieder frei ist, öffnen Sie diese Anmelde-URL und melden Sie sich an, und die zwischenzeitlich eingegangenen Teams-Nachrichten kommen anschließend an:`,
				ACCOUNT_REFUSED: (tenant) =>
					`Ihre Verknüpfung mit ${tenant} ist unterbrochen: Teams verweigert der Bridge alle Chats Ihres Kontos, wie es das bei einem Konto ohne Teams-Lizenz tut. Wenn Ihre Organisation diese Lizenz entzogen hat, senden Sie „reopen“: Ihre Chats mit Ihren Partnern laufen über Ihre Gastkonten in deren Mandanten weiter. Andernfalls informieren Sie den Administrator des Mandanten ${tenant}; sobald der Zugriff wieder besteht, öffnen Sie diese Anmelde-URL und melden Sie sich an, und die zwischenzeitlich eingegangenen Teams-Nachrichten kommen anschließend an:`
			}
		},
		chats: {
			usage:
				'Geben Sie die E-Mail-Adresse einer Person oder mehrerer Personen an: „chat <E-Mail> [<E-Mail> ...]“.',
			groupOpened: (emails) =>
				`Der Teams-Gruppenchat mit ${emails} ist bereit: Schreiben Sie den Personen in dem Raum, der ihre Namen trägt.`,
			groupUnsupported: (emails) =>
				`Die Bridge kann von Twake Chat aus keinen Teams-Gruppenchat mit ${emails} öffnen: Teams findet eine dieser Personen nicht oder erlaubt es Ihrem Konto nicht. Erstellen Sie den Chat in Teams; er erscheint dann hier mit seiner ersten Nachricht.`,
			groupUnknown: (emails) =>
				`Teams hat die Erstellung des Gruppenchats mit ${emails} nicht bestätigt: Prüfen Sie in Teams, ob er existiert. Die Bridge erstellt ihn nicht ein zweites Mal, um ihn nicht zu verdoppeln.`,
			groupNoLink:
				'Keine Ihrer Verknüpfungen erreicht alle diese Personen: Die Bridge erstellt einen Teams-Gruppenchat nur über eine einzige Verknüpfung, mit Personen, die diese erreicht. Es wurde kein Chat erstellt. Erstellen Sie den Chat in Teams; er erscheint dann hier mit seiner ersten Nachricht.',
			groupAllLinked: (emails) =>
				`Alle diese Personen sind in Twake Chat: ${emails}. Dort können sie sich gegenseitig schreiben, daher hat die Bridge keinen Teams-Gruppenchat erstellt.`,
			groupOpenedNoRoom: (emails) =>
				`Teams hat den Gruppenchat mit ${emails} geöffnet, aber kein Raum ist mit ihm verbunden: Diese Personen sind alle in Twake Chat, wo sie sich gegenseitig schreiben können.`,
			opened: (email) =>
				`Der Teams-Chat mit ${email} ist bereit: Schreiben Sie der Person in dem Raum, der ihren Namen trägt.`,
			unsupported: (email) =>
				`Die Bridge kann von Twake Chat aus keinen Teams-Chat mit ${email} öffnen: Bitten Sie diese Person, Ihnen aus Teams zu schreiben; der Chat erscheint dann hier.`,
			failed: (email) =>
				`Die Bridge konnte den Teams-Chat mit ${email} nicht öffnen: Versuchen Sie es später erneut.`,
			linkBroken: (email, tenant) =>
				`Die Bridge konnte den Teams-Chat mit ${email} nicht öffnen: Ihre Verknüpfung mit ${tenant} ist unterbrochen. Um sie wiederherzustellen, öffnen Sie die weiter oben geschickte Anmelde-URL oder senden Sie „link“, um eine zu erhalten; fordern Sie diesen Chat danach erneut an.`,
			beingPrepared: (email, tenant) =>
				`Die Bridge kann noch keinen Teams-Chat mit ${email} öffnen: Ihr Zugriff auf den Mandanten ${tenant}, zu dem diese Adresse gehört, wird vorbereitet.`,
			encrypted: (email) =>
				`Der Raum Ihres Teams-Chats mit ${email} ist Ende-zu-Ende-verschlüsselt: Die Bridge leitet ihn nicht mehr weiter.`,
			guestAccountRoom: (tenant, url) =>
				[
					`Ein weiterer Teams-Chat mit dieser Person läuft über Ihr Gastkonto bei ${tenant}, in diesem Raum: ${url}`,
					'Dieser Raum hier bleibt mit dem früheren Chat verbunden, dem Ihres lizenzierten Kontos.'
				].join('\n'),
			ghostInviteDeclined:
				'Eine Person aus Microsoft Teams kann nicht eingeladen werden: Um ihr zu schreiben, senden Sie hier „chat <E-Mail>“.'
		},
		adds: {
			usage: 'Geben Sie die E-Mail-Adresse einer Person an: „add <E-Mail>“.',
			noGroup:
				'Sie sind in keiner Gruppe, die mit einem Microsoft-Teams-Chat verbunden ist, daher gibt es keine Gruppe, der diese Person hinzugefügt werden kann. Um eine zu starten, senden Sie „chat <E-Mail> <E-Mail> ...“ mit mehreren Adressen.',
			whichGroup: (email, minutes, formats) =>
				`Zu welcher Gruppe soll ${email} hinzugefügt werden? Antworten Sie innerhalb von ${formats.count(minutes)} ${formats.plural(minutes, { one: 'Minute', other: 'Minuten' })} mit ihrer Nummer:`,
			unnamedGroup: 'eine Gruppe ohne Namen',
			openedOn: (day) => `geöffnet am ${day}`,
			wrongNumber: (count, formats) =>
				`Keine Gruppe hat diese Nummer: Antworten Sie mit einer Nummer von 1 bis ${formats.count(count)} oder senden Sie einen anderen Befehl.`,
			groupGone:
				'Diese Gruppe ist nicht mehr mit einem Microsoft-Teams-Chat verbunden. Antworten Sie mit der Nummer einer anderen Gruppe oder senden Sie „add <E-Mail>“ erneut.',
			added: (email, group) =>
				`${email} ist jetzt in der Gruppe${group === null ? '' : ` „${group}“`}: Die Person sieht die ab jetzt gesendeten Nachrichten, nicht die früheren.`,
			already: (email, group) =>
				`${email} ist bereits in der Gruppe${group === null ? '' : ` „${group}“`}: Es gibt nichts hinzuzufügen.`,
			unreachable: (email) =>
				`Die Bridge kann ${email} nicht hinzufügen: Das Teams-Konto, das die Person hinzufügen würde, findet niemanden unter dieser Adresse. Fügen Sie die Person in Teams hinzu.`,
			unsupported: (email) =>
				`Teams hat ${email} der Gruppe nicht hinzugefügt oder erlaubt es Ihrem Konto nicht. Fügen Sie die Person in Teams hinzu.`,
			failed: (email) =>
				`Die Bridge konnte ${email} der Gruppe nicht hinzufügen: Versuchen Sie es später erneut.`,
			linkBroken: (email) =>
				`Die Bridge konnte ${email} der Gruppe nicht hinzufügen: Ihre Verknüpfung ist unterbrochen. Um sie wiederherzustellen, öffnen Sie die weiter oben geschickte Anmelde-URL oder senden Sie „link“, um eine zu erhalten; fordern Sie diese Hinzufügung danach erneut an.`
		},
		reopenings: {
			usage: (maxLength, formats) =>
				`Senden Sie „reopen“, um die Chats zu sehen, die Ihre Gastkonten übernehmen können. Antworten Sie dann mit „reopen yes“, mit „reopen“ und Nummern oder, um eine Nachricht zu ändern, mit „reopen new <Text>“ oder „reopen old <Text>“, mit höchstens ${formats.count(maxLength)} Zeichen.`,
			nothing: 'Sie haben keinen Chat, der über ein Gastkonto wieder zu öffnen ist.',
			offer: {
				chats: (count, formats) =>
					count === 1
						? 'Die Bridge kann diesen Chat über Ihr Gastkonto wieder öffnen:'
						: `Die Bridge kann diese ${formats.count(count)} Chats über Ihre Gastkonten wieder öffnen:`,
				later: (count, formats) =>
					`${count === 1 ? 'Ein weiterer folgt' : `${formats.count(count)} weitere folgen`}: Senden Sie erneut „reopen“, sobald diese geöffnet sind.`,
				newMessage: (message) => `Im neuen Chat schreibt sie in Ihrem Namen: „${message}“`,
				oldMessage: (message) => `Danach im alten: „${message}“`,
				noOldMessage:
					'Im alten schreibt sie nichts: Die Verknüpfung Ihres lizenzierten Kontos ist unterbrochen.',
				nothingSent: (minutes, formats) =>
					`Es wurde noch nichts gesendet. Antworten Sie innerhalb von ${formats.count(minutes)} ${formats.plural(minutes, { one: 'Minute', other: 'Minuten' })}:`,
				yes: {
					one: '• reopen yes: öffnet diesen Chat wieder',
					several: '• reopen yes: öffnet alle diese Chats wieder'
				},
				some: '• reopen 1 2: öffnet nur die Chats mit diesen Nummern wieder',
				newWords: '• reopen new <Text>: ersetzt die Nachricht im neuen Chat',
				oldWords: '• reopen old <Text>: ersetzt die Nachricht im alten Chat',
				groups:
					'Ihre Gruppenchats werden nicht übernommen: Bitten Sie einen Partner, Ihr Gastkonto dort hinzuzufügen.'
			},
			lost: (chats, formats) =>
				`Keines Ihrer Gastkonten kann diese Chats übernehmen: ${formats.list(chats)}.`,
			wrongNumber: (count, formats) =>
				`Eine dieser Nummern steht nicht in der Liste: Antworten Sie mit Nummern von 1 bis ${formats.count(count)} oder mit „reopen yes“.`,
			started: (count, formats) =>
				count === 1
					? 'Die Bridge öffnet diesen Chat wieder: Ich antworte Ihnen, sobald es erledigt ist.'
					: `Die Bridge öffnet ${formats.count(count)} Chats wieder: Ich antworte Ihnen, sobald es erledigt ist.`,
			running: (left, formats) =>
				`Die Bridge öffnet Ihre Chats bereits wieder, es fehlen noch ${formats.count(left)}: Ich antworte Ihnen, sobald es erledigt ist.`,
			done: {
				reopened: (count, formats) =>
					count === 1
						? 'Ein Chat läuft über Ihr Gastkonto weiter, in seinem neuen Raum.'
						: `${formats.count(count)} Chats laufen über Ihre Gastkonten weiter, jeder in seinem neuen Raum.`,
				none: 'Es wurde kein Chat wieder geöffnet.',
				notTold: (chats, formats) =>
					`Wieder geöffnet, aber Ihre erste Nachricht ist nicht in Teams angekommen, oder Teams hat sie nicht bestätigt: ${formats.list(chats)}. Schreiben Sie in deren neuem Raum: Diese Personen wissen noch nicht, dass der Chat dort weitergeht.`,
				notOpened: (chats, formats) =>
					`Nicht wieder geöffnet: ${formats.list(chats)}. Senden Sie erneut „reopen“, um es noch einmal zu versuchen.`
			},
			unnamedChat: 'ein Chat ohne Namen',
			others: (count, formats) =>
				count === 1 ? 'ein weiterer' : `${formats.count(count)} weitere`,
			messages: {
				inNewChat:
					'Guten Tag, ich schreibe Ihnen ab jetzt in diesem Chat: Bitte antworten Sie mir hier.',
				inOldChat:
					'Guten Tag, ich werde diesen Chat bald nicht mehr lesen. Ich habe Ihnen soeben in einem neuen Chat geschrieben: Bitte antworten Sie mir dort.'
			}
		},
		messages: {
			failed: 'Diese Nachricht konnte nicht an Teams gesendet werden.',
			unsupported:
				'Diese Nachricht wurde nicht gesendet: Ihr Teams-Konto erlaubt der Bridge nicht, Nachrichten zu senden.',
			unknown:
				'Teams hat diese Nachricht nicht bestätigt: Prüfen Sie in Teams, ob sie angekommen ist. Die Bridge sendet sie nicht erneut, damit sie nicht doppelt ankommt.',
			linkBroken:
				'Diese Nachricht wurde nicht an Teams gesendet: Ihre Verknüpfung ist unterbrochen. Um sie wiederherzustellen, öffnen Sie die Anmelde-URL, die der Bridge-Bot Ihnen geschickt hat, oder senden Sie ihm „link“; senden Sie diese Nachricht danach erneut.',
			linkBrokenBesideGuest: (url) =>
				[
					`Diese Nachricht wurde nicht an Teams gesendet: Die Verknüpfung Ihres lizenzierten Kontos ist unterbrochen. Schreiben Sie dieser Person stattdessen in dem Raum, der über Ihr Gastkonto läuft: ${url}`,
					'Um Ihre Verknüpfung wiederherzustellen, öffnen Sie die Anmelde-URL, die der Bridge-Bot Ihnen geschickt hat, oder senden Sie ihm „link“.'
				].join('\n'),
			imageTooLarge: (maxMegabytes) =>
				`Dieses Bild wurde nicht an Teams gesendet: Es überschreitet ${maxMegabytes} MB, die maximale Größe, die die Bridge dorthin senden kann.`,
			fileNotSent:
				'Diese Datei wurde nicht an Teams gesendet: Die Bridge sendet dorthin keine Dateien.',
			reactionNotSent:
				'Ihre Reaktion auf diese Nachricht konnte nicht an Teams übermittelt werden.',
			reactionNotTakenBack:
				'Ihre Reaktion auf diese Nachricht konnte in Teams nicht entfernt werden: Entfernen Sie sie in Teams.',
			imagesNotShown: (count, formats) =>
				count === 1
					? 'Ein in Teams gesendetes Bild konnte nicht übermittelt werden: Öffnen Sie Teams, um es zu sehen.'
					: `${formats.count(count)} in Teams gesendete Bilder konnten nicht übermittelt werden: Öffnen Sie Teams, um sie zu sehen.`,
			filesNotShown: (names, formats) =>
				names.length === 1
					? `Die in Teams gesendete Datei ${formats.list(names.map((name) => `„${name}“`))} konnte nicht übermittelt werden: Öffnen Sie Teams, um sie zu sehen.`
					: `Die in Teams gesendeten Dateien ${formats.list(names.map((name) => `„${name}“`))} konnten nicht übermittelt werden: Öffnen Sie Teams, um sie zu sehen.`,
			attachmentsNotShown:
				'Ein Element einer in Teams gesendeten Nachricht, zum Beispiel eine Karte, kann hier nicht angezeigt werden: Öffnen Sie Teams, um es zu sehen.',
			textCut:
				'Eine in Teams gesendete Nachricht ist zu lang, um hier vollständig angezeigt zu werden: Öffnen Sie Teams, um das Ende zu lesen.',
			editNotSent:
				'Ihre Änderung wurde nicht an Teams übermittelt: Ihre Gesprächspartner in Teams sehen diese Nachricht so, wie Sie sie gesendet haben.',
			deletionNotSent:
				'Diese Nachricht wurde in Teams nicht gelöscht: Ihre Gesprächspartner in Teams sehen sie weiterhin.',
			changeTooOld:
				'Diese Nachricht ist zu alt, als dass die Bridge sie in Teams noch ändern oder löschen könnte: Falls sie dort angekommen ist, sehen Ihre Gesprächspartner in Teams sie weiterhin unverändert.',
			notSent:
				'Diese Nachricht wurde nicht an Teams gesendet: Die Bridge übermittelt diese Art von Nachrichten nicht dorthin.',
			roomForgotten:
				'Diese Nachricht wurde nicht an Teams gesendet: Dieser Raum ist nicht mehr mit seinem Teams-Chat verbunden. Schreiben Sie im neuesten Raum dieses Chats; falls es noch keinen gibt, öffnet er sich mit der nächsten Nachricht aus Teams.',
			editNotShown:
				'Diese Nachricht wurde in Teams bearbeitet, aber die Änderung kann hier nicht angezeigt werden: Öffnen Sie Teams, um sie zu sehen.',
			inviteRevokedGroup:
				'Einladung zurückgezogen: In diesen Raum können nur Personen aus Microsoft Teams oder, wie Sie, mit Teams verknüpfte Personen eingeladen werden, da alle seine Mitglieder an dem Teams-Chat teilnehmen, mit dem er verbunden ist. Um eine Person aus Teams über ihre E-Mail-Adresse hinzuzufügen, senden Sie „add <E-Mail>“ in Ihrem Direktchat mit dem Bridge-Bot.',
			memberAdditionUnsupported:
				'Einladung zurückgezogen: Teams hat diese Person dem Chat nicht hinzugefügt oder erlaubt es Ihrem Konto nicht. Fügen Sie sie in Teams hinzu.',
			memberAdditionFailed:
				'Einladung zurückgezogen: Die Bridge konnte diese Person dem Teams-Chat nicht hinzufügen. Versuchen Sie es später erneut; ist Ihre Verknüpfung unterbrochen, stellen Sie sie zuerst wieder her: Öffnen Sie die Anmelde-URL, die der Bridge-Bot Ihnen geschickt hat, oder senden Sie ihm „link“.',
			memberRemovalUnsupported:
				'Teams hat diese Person nicht aus dem Chat entfernt oder erlaubt es Ihrem Konto nicht: Sie kehrt in diesen Raum zurück. Entfernen Sie sie in Teams.',
			memberRemovalFailed:
				'Die Bridge konnte diese Person nicht aus dem Teams-Chat entfernen: Sie kehrt in diesen Raum zurück. Versuchen Sie es später erneut; ist Ihre Verknüpfung unterbrochen, stellen Sie sie zuerst wieder her: Öffnen Sie die Anmelde-URL, die der Bridge-Bot Ihnen geschickt hat, oder senden Sie ihm „link“.'
		},
		rooms: {
			openingNotice:
				'Dieser Raum ist mit einem Microsoft-Teams-Chat verbunden. Folgendes gelangt nicht von der einen Seite zur anderen: die Textformatierung, die früheren Nachrichten des Teams-Chats, hier vorgenommene Änderungen und Löschungen, die Stimmen in Umfragen, Sticker und Standorte sowie Karten und andere Teams-eigene Elemente.',
			openingNoticeEditsCross:
				'Dieser Raum ist mit einem Microsoft-Teams-Chat verbunden. Folgendes gelangt nicht von der einen Seite zur anderen: die Textformatierung, die früheren Nachrichten des Teams-Chats, die Stimmen in Umfragen, Sticker und Standorte sowie Karten und andere Teams-eigene Elemente.',
			inviteRevoked:
				'Einladung zurückgezogen: In diesen Raum lädt nur die Bridge ein, und zwar nur die Personen des Teams-Chats, mit dem er verbunden ist.',
			encrypted:
				'Dieser Raum ist jetzt Ende-zu-Ende-verschlüsselt: Die Bridge kann seine Nachrichten nicht mehr lesen und leitet diesen Chat mit Microsoft Teams in keine Richtung mehr weiter.',
			unbridged:
				'Die Bridge zwischen Twake Chat und Microsoft Teams wurde gelöscht: Dieser Raum ist nicht mehr mit seinem Teams-Chat verbunden. Was hier geschrieben wird, gelangt nicht mehr zu Teams, und Nachrichten aus Teams kommen hier nicht mehr an. Der Raum und sein Verlauf bleiben hier erhalten; die Personen aus Teams und der Bridge-Bot verlassen ihn.',
			closed:
				'Dieser Raum ist nicht mehr mit seinem Teams-Chat verbunden: Niemand aus Twake Chat nimmt mehr über eine Verknüpfung mit Teams an diesem Chat teil. Was hier geschrieben wird, gelangt nicht mehr zu Teams, und Nachrichten aus Teams kommen hier nicht mehr an. Die Personen aus Teams und der Bridge-Bot verlassen ihn, ebenso die Personen, deren Verknüpfung beendet wurde. Um diesen Chat in Twake Chat wieder aufzunehmen, verknüpfen Sie Ihr Teams-Konto erneut, indem Sie dem Bridge-Bot „link“ senden: Er wird in einem neuen Raum geöffnet.',
			closedAfterRemoval:
				'Dieser Raum ist nicht mehr mit seinem Teams-Chat verbunden: Niemand aus Twake Chat gehört in Teams noch zu diesem Chat. Was hier geschrieben wird, gelangt nicht mehr zu Teams, und Nachrichten aus Teams kommen hier nicht mehr an. Die Personen aus Teams und der Bridge-Bot verlassen ihn; der Raum und sein Verlauf bleiben hier erhalten. Um diesen Chat wieder aufzunehmen, bitten Sie jemanden im Teams-Chat, Sie wieder hinzuzufügen: Er wird mit der nächsten Nachricht in einem neuen Raum geöffnet. Sie können auch einen anderen Chat beginnen, indem Sie dem Bridge-Bot „chat <E-Mail>“ senden.'
		}
	}
};
