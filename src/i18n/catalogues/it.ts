import type { LinkKind } from '../../notices.js';
import type { Catalogue } from '../catalogue.js';
import { APP_NAME, SCRIPT_NAME } from '../names.js';

const SIGN_IN_URL_SENT = 'l’indirizzo di accesso che il bot del bridge Le ha inviato';
const RETRY = `Riapra ${SIGN_IN_URL_SENT}.`;

const ACCOUNT_KINDS: Readonly<Record<LinkKind, string>> = {
	guest: 'account guest',
	licensed: 'account con licenza'
};

// The reader is addressed as Lei, with Le and Suo written with a capital. The steps are in the
// infinitive, as Microsoft's Italian pages give theirs. Where Microsoft has a word, the page uses
// it as the Microsoft Entra pages in Italian do
// (docs/research/2026-12-21-entra-labels-in-seven-languages.md): tenant, account guest, consenso.
// The steps give the label of the Microsoft Entra admin center in Italian, then in English in
// brackets, since an admin may run the center in English.
export const ITALIAN: Catalogue = {
	common: {
		backToTwakeChat: 'Tornare a Twake Chat',
		labelled: (label, value) => `${label}: ${value}`
	},
	connection: {
		connectTitle: 'Connettere il proprio tenant Microsoft 365',
		connectIntro: (organization, rolePhrase) =>
			`${organization} Le chiede di connettere il Suo tenant Microsoft 365 al Twake Chat dell’organizzazione, ${rolePhrase}.`,
		rolePhrase: { home: 'come tenant di origine', partner: 'come tenant partner' },
		roleExplanation: {
			home: 'Il tenant di origine è il tenant Microsoft 365 dell’organizzazione stessa, in cui le persone passate a Twake Chat mantengono un account Teams con licenza.',
			partner:
				'Un tenant partner è il tenant Microsoft 365 di partner che restano su Teams: le persone dell’organizzazione chattano con loro da Twake Chat, tramite account guest nel Suo tenant.'
		},
		permissionsTitle: `Che cosa può fare l’applicazione ${APP_NAME} nel Suo tenant`,
		permissionsIntro:
			'Lei acconsente, nella pagina di Microsoft, a queste autorizzazioni, tutte delegate: l’applicazione agisce soltanto a nome di un account che vi accede. Una volta connesso il Suo tenant, questa pagina Le spiega come limitarla agli account che Lei le assegna.',
		permissions: {
			'User.Read':
				'Leggere il profilo dell’account che accede: il suo identificatore, il suo tipo, il suo indirizzo e-mail e la sua organizzazione.',
			offline_access:
				'Rimanere connessi, affinché il collegamento di un account sopravviva al suo primo accesso.',
			'Chat.Read':
				'Leggere i messaggi e i membri delle chat di Teams degli account collegati e sottoscrivere le relative notifiche di modifica.',
			'ChatMessage.Send':
				'Inviare in Teams i messaggi che gli account collegati scrivono in Twake Chat.',
			'Chat.Create': 'Aprire chat di Teams per gli account collegati.',
			'ChatMember.ReadWrite':
				'Aggiungere e rimuovere i membri delle chat di gruppo degli account collegati.'
		},
		nextTitle: 'Che cosa succede dopo',
		next: [
			'Lei accede tramite la pagina di Microsoft come amministratore del Suo tenant e acconsente per l’intero tenant.',
			'Lei accede ancora una volta, con lo stesso account, affinché leggiamo il nome e i domini del Suo tenant: questo accesso richiede soltanto la lettura del Suo profilo e non ne viene conservato alcun token.',
			'Questa pagina Le indica poi che cosa resta da fare nel Suo tenant.'
		],
		peopleByHand:
			'Ciò che resta da fare nel Suo tenant riguarda gli account delle persone che l’organizzazione ha scelto per questo tenant, a questi indirizzi e-mail:',
		continueLabel: 'Continuare su Microsoft',
		validity: (expiresAt, formats) =>
			`Questo URL di connessione è valido per un solo utilizzo e scade il ${formats.date(expiresAt)}.`,
		connectedTitle: 'Tenant connesso',
		connectedIntro: (tenant, organization, rolePhrase) =>
			`Il tenant ${tenant} è connesso al Twake Chat di ${organization}, ${rolePhrase}.`,
		progress: {
			starting:
				'Il bridge dell’organizzazione è in fase di avvio, operazione che richiede qualche minuto.',
			restarting:
				'Il bridge dell’organizzazione si riavvia con il Suo tenant, operazione che richiede qualche secondo.',
			waiting:
				'Il bridge dell’organizzazione si avvierà non appena il suo tenant di origine sarà connesso.'
		},
		leftTitle: 'Che cosa resta da fare nel Suo tenant',
		leftIntro:
			'Finché non richiede l’assegnazione, Microsoft consente a tutti gli account del Suo tenant di accedere all’applicazione: esegua questi passaggi ora, in modo che solo gli account interessati la utilizzino.',
		requireAssignmentStep: `Richiedere l’assegnazione: nell’interfaccia di amministrazione di Microsoft Entra, in Applicazioni aziendali (Enterprise applications), aprire ${APP_NAME}, selezionare Proprietà (Properties), quindi impostare l’opzione «Assegnazione richiesta?» («Assignment required?») su Sì e salvare. Gli utenti e le altre applicazioni dovranno poi essere assegnati all’applicazione prima di poterla usare.`,
		assignStep:
			'Assegnare gli account interessati, e solo quelli: in Utenti e gruppi (Users and groups), selezionare Aggiungi utente/gruppo (Add user/group), scegliere ogni account, quindi selezionare Assegna (Assign).',
		inviteStep:
			'Invitare gli account guest: in Utenti (Users), selezionare Nuovo utente (New user), quindi Invitare utente esterno (Invite external user), con l’indirizzo e-mail che l’organizzazione Le fornisce per ciascuna persona. Ogni persona riceve un invito via e-mail e lo accetta.',
		assignGuestsStep:
			'Assegnare gli account guest all’applicazione: in Utenti e gruppi (Users and groups), selezionare Aggiungi utente/gruppo (Add user/group), scegliere ogni account guest, quindi selezionare Assegna (Assign).',
		script: (appId) =>
			`Per un tenant partner, uno script fa tutto questo con un solo comando, account guest inclusi: ${SCRIPT_NAME}, che l’organizzazione può fornirLe. Il suo parametro AppId è ${appId}.`,
		optional: {
			title: 'Autorizzazioni facoltative',
			intro: `Il bridge funziona anche senza di esse. Un’autorizzazione che Lei seleziona si aggiunge a quelle che l’applicazione ${APP_NAME} detiene per tutti gli account del Suo tenant, e nessuna viene rimossa.`,
			grantNote:
				'Se seleziona una casella, la pagina di consenso di Microsoft elenca anche DelegatedPermissionGrant.ReadWrite.All: la sessione ne ha bisogno per aggiungere un’autorizzazione all’applicazione.',
			unticked:
				'Una casella lasciata deselezionata non aggiunge nulla. Potrà dare l’autorizzazione più tardi, con un URL di aggiornamento che l’organizzazione Le invierà.',
			given: (list) => `Già concesse, secondo l’ultima registrazione della piattaforma: ${list}.`,
			consents: {
				files: {
					label: 'File allegati in Teams',
					name: 'file',
					text: 'Permette al bridge di leggere i file che le persone allegano ai loro messaggi di Teams e di trasmetterli a Twake Chat. Senza, Twake Chat mostra solo il nome del file. L’autorizzazione copre tutti i file che l’account collegato può aprire; il bridge legge solo quelli che un messaggio allega.'
				},
				photos: {
					label: 'Foto del profilo',
					name: 'foto',
					text: 'Permette al bridge di mostrare la foto del profilo di ogni persona di Teams come avatar in Twake Chat. Senza, l’avatar è una lettera. Una foto può impiegare un giorno ad apparire. L’autorizzazione stessa dà accesso al profilo di base di tutti gli account del Suo tenant (nome, indirizzo e-mail e foto); il bridge legge solo le foto.'
				},
				edits: {
					label: 'Modifiche ed eliminazioni fatte in Twake Chat',
					name: 'modifiche ed eliminazioni',
					text: 'Permette al bridge di modificare o eliminare in Teams un messaggio che il suo autore modifica o elimina in Twake Chat. Senza, il messaggio resta com’è in Teams, e il bot lo dice al suo autore. L’autorizzazione copre la lettura e la scrittura in tutte le chat che l’account collegato può aprire; il bridge modifica ed elimina solo i messaggi della persona che fa la modifica.'
				}
			}
		},
		setup: {
			title: 'Che cosa fa inoltre la piattaforma nel Suo tenant',
			intro: `Dopo il Suo consenso, la piattaforma prepara anche il Suo tenant, nella Sua sessione: aggiunge l’applicazione ${APP_NAME} al Suo tenant, le concede le sei autorizzazioni qui sotto per tutti gli account del Suo tenant, poi elimina dal Suo tenant la propria applicazione di onboarding e non conserva alcun token.`,
			homeIntro: `Nel tenant di origine dell’organizzazione, la piattaforma assegna inoltre l’applicazione agli account delle persone dell’elenco di elementi consentiti dell’organizzazione, che trova dal loro indirizzo e-mail, poi richiede l’assegnazione, in modo che solo questi account possano accedervi.`,
			partnerIntro: `In un tenant partner, la piattaforma invita inoltre un account guest per ciascuna persona dell’elenco di elementi consentiti dell’organizzazione la cui voce nomina il Suo tenant, all’indirizzo e-mail della sua voce e con il suo nome nella directory dell’organizzazione, senza l’e-mail di invito di Microsoft. Poi assegna l’applicazione a questi account e richiede l’assegnazione, in modo che solo questi account possano accedervi. Non crea alcun team e non aggiunge alcun account guest a un team. Se il Suo tenant limita chi può invitare gli ospiti, il Suo account ha inoltre bisogno del ruolo Mittente dell’invito guest (Guest Inviter) o Amministratore utenti (User Administrator) di Microsoft Entra, altrimenti Microsoft rifiuta gli inviti, e la pagina che segue la preparazione lo dice.`,
			peopleIntro: {
				home: `L’organizzazione ha scelto queste persone per il Suo tenant. La sessione trova l’account di ciascuna all’indirizzo e-mail indicato sotto e lo assegna all’applicazione ${APP_NAME}, in modo che la persona possa accedervi:`,
				partner: `L’organizzazione ha scelto queste persone per il Suo tenant. La sessione trova l’account guest di ciascuna all’indirizzo e-mail indicato sotto, ne invita uno dove il Suo tenant non ne ha, e lo assegna all’applicazione ${APP_NAME}, in modo che la persona possa accedervi:`
			},
			roles:
				'Il Suo account deve avere il ruolo Amministratore applicazione cloud (Cloud Application Administrator) o Amministratore applicazione (Application Administrator) di Microsoft Entra. Non serve alcuna licenza Teams.',
			onboardingTitle: `Che cosa può fare l’applicazione di onboarding ${APP_NAME} nel Suo tenant`,
			onboardingIntro:
				'Microsoft Le mostra queste autorizzazioni nella sua pagina di consenso, che Lei accetta solo per il Suo account. Sono tutte delegate: l’applicazione agisce solo a Suo nome, con i diritti che i Suoi ruoli Le danno.',
			onboardingPermissions: {
				'User.Read': 'Leggere il Suo profilo, il nome e i domini della Sua organizzazione.',
				'User.ReadBasic.All': 'Trovare un account del Suo tenant dal suo indirizzo e-mail.',
				'Application.Read.All':
					'Leggere le applicazioni del Suo tenant, per trovare quella del bridge e leggere le autorizzazioni che le sono state concesse.',
				'Application.ReadWrite.All': `Aggiungere l’applicazione ${APP_NAME} al Suo tenant ed eliminarne l’applicazione di onboarding.`,
				'AppRoleAssignment.ReadWrite.All': `Assegnare account all’applicazione ${APP_NAME}.`,
				'DelegatedPermissionGrant.ReadWrite.All': `Concedere all’applicazione ${APP_NAME} le sue autorizzazioni per tutti gli account del Suo tenant.`,
				'User.Invite.All':
					'Invitare nel Suo tenant gli account guest delle persone dell’elenco di elementi consentiti, solo in un tenant partner.',
				'User.DeleteRestore.All':
					'Eliminare gli account guest che la preparazione ha creato per le persone uscite, se seleziona la casella apposita, solo in un tenant partner.'
			},
			grantTitle: `Che cosa concede la piattaforma all’applicazione ${APP_NAME}`,
			grantIntro:
				'Microsoft non Le mostra questa concessione, che la piattaforma fa da sé dopo il Suo consenso all’applicazione di onboarding. L’applicazione riceve queste sei autorizzazioni, per tutti gli account del Suo tenant:',
			next: [
				'Lei accede sulla pagina di Microsoft, come amministratore del Suo tenant, e accetta le autorizzazioni dell’applicazione di onboarding solo per il Suo account. Lasci deselezionata la casella per tutta la Sua organizzazione, se Microsoft la mostra: la sessione funziona in entrambi i casi.',
				'La piattaforma legge il nome e i domini del Suo tenant, vi aggiunge l’applicazione, le concede le sue autorizzazioni ed elimina dal Suo tenant l’applicazione di onboarding. Non conserva alcun token.',
				'Questa pagina dice poi che cosa è stato fatto e che cosa resta da fare nel Suo tenant.'
			],
			byHand:
				'Se rifiuta l’applicazione di onboarding, può comunque connettere il Suo tenant: dà Lei stesso il consenso all’applicazione sulla pagina di Microsoft, come prima, e prepara a mano il Suo tenant.',
			byHandLabel: 'Connettere senza la preparazione',
			declinedMessage:
				'Microsoft non ha concesso il consenso all’applicazione di onboarding, quindi la piattaforma non ha preparato nulla nel Suo tenant. Riapra l’URL di connessione per ricominciare: funziona ancora.',
			missingRole:
				'Se la pagina di Microsoft chiedeva l’approvazione di un amministratore, l’account con cui ha effettuato l’accesso non ha il ruolo di cui la sessione ha bisogno.',
			declinedByHand: `Può anche connettere il Suo tenant senza l’applicazione di onboarding: dia il consenso all’applicazione ${APP_NAME} sulla pagina di Microsoft, poi prepari a mano il Suo tenant.`,
			declinedLabel: `Dare il consenso all’applicazione ${APP_NAME}`,
			done: `L’applicazione ${APP_NAME} è nel Suo tenant e vi detiene le sue sei autorizzazioni per tutti gli account del Suo tenant. La piattaforma ha eliminato dal Suo tenant la propria applicazione di onboarding e non ha conservato alcun token.`,
			incomplete: {
				application: `La piattaforma non ha potuto aggiungere l’applicazione ${APP_NAME} al Suo tenant: Microsoft ha rifiutato o non ha risposto. Dia il consenso all’applicazione sulla pagina di Microsoft, come dice la guida, poi esegua i passaggi qui sotto.`,
				grant: `La piattaforma ha aggiunto l’applicazione ${APP_NAME} al Suo tenant, ma non ha potuto concederle le sue autorizzazioni: Microsoft ha rifiutato o non ha risposto. Dia il consenso all’applicazione sulla pagina di Microsoft, come dice la guida, poi esegua i passaggi qui sotto.`,
				invitation: `La piattaforma non ha invitato un account guest per ciascuna persona interessata: Microsoft ha rifiutato una chiamata o non ha risposto, oppure le persone che questa pagina nomina hanno un indirizzo e-mail in uno dei domini propri del Suo tenant, o che più account portano. Inviti Lei stesso gli account guest interessati, come indicano i passaggi qui sotto.`,
				assignment: `La piattaforma non ha assegnato l’applicazione a tutti gli account interessati: Microsoft ha rifiutato una chiamata o non ha risposto, oppure le persone che questa pagina nomina non hanno alcun account al loro indirizzo, o ne hanno diversi. Assegni Lei stesso gli account interessati, come indicano i passaggi qui sotto.`,
				deletion: `La piattaforma non ha eliminato tutti gli account guest delle persone uscite: Microsoft ha rifiutato o non ha risposto. Li elimini Lei stesso nell’interfaccia di amministrazione di Microsoft Entra, in Utenti (Users), oppure apra l’URL di aggiornamento qui sotto quando il Suo account ha il ruolo Amministratore utenti o Privileged Authentication Administrator.`,
				requirement: `La piattaforma non ha richiesto l’assegnazione per l’applicazione, quindi ogni account del Suo tenant può ancora accedervi. La richieda Lei stesso, come indicano i passaggi qui sotto, una volta assegnati gli account interessati.`,
				cleanup: `La piattaforma non ha potuto eliminare la propria applicazione di onboarding dal Suo tenant. Elimini Lei stesso l’applicazione aziendale chiamata ${APP_NAME} onboarding: nell’interfaccia di amministrazione di Microsoft Entra, in Applicazioni aziendali (Enterprise applications).`
			},
			progress: {
				title: `Preparazione del Suo tenant`,
				unfinishedTitle: `Preparazione da terminare`,
				stoppedTitle: `Preparazione interrotta`,
				leftAgain: (steps) =>
					`Come la sessione precedente, e per lo stesso motivo, questa sessione non ha potuto terminare ${steps.length > 1 ? 'questi passaggi' : 'questo passaggio'}: ${steps.map((step) => `«${step}»`).join(', ')}.`,
				leftAgainRole: `Anche ogni nuova sessione si fermerà lì, finché l’account con cui ha effettuato l’accesso non avrà uno dei ruoli indicati qui sotto.`,
				running: `La piattaforma sta preparando il Suo tenant, nella Sua sessione. Questa pagina si aggiorna da sola ogni pochi secondi durante la preparazione: la aggiorni Lei stesso se non lo fa.`,
				stepsTitle: `I passaggi della preparazione`,
				steps: {
					application: `Aggiungere l’applicazione ${APP_NAME} al Suo tenant`,
					grant: `Concedere all’applicazione ${APP_NAME} le sue sei autorizzazioni per tutti gli account del Suo tenant`,
					invitation: `Invitare un account guest per ciascuna persona dell’elenco di elementi consentiti`,
					assignment: `Assegnare l’applicazione agli account delle persone dell’elenco di elementi consentiti`,
					deletion: `Eliminare gli account guest delle persone uscite`,
					requirement: `Richiedere l’assegnazione per accedere all’applicazione`,
					cleanup: `Eliminare dal Suo tenant l’applicazione di onboarding`
				},
				states: {
					waiting: `In attesa`,
					running: `In corso`,
					done: `Fatto`,
					nobody: `Nessuno per ora`,
					left: `Da fare`
				},
				invited: (count) => `Account guest invitati: ${count}.`,
				assigned: (count, named) => `Account assegnati: ${count} su ${named}.`,
				unassigned: (count) => `Assegnazioni rimosse per le persone uscite: ${count}.`,
				kept: (count) =>
					`Account di persone uscite che restano assegnati per ora: ${count}. O l’elenco di elementi consentiti di un’altra organizzazione li nomina ancora, oppure l’account della stessa persona al suo nuovo indirizzo non è ancora pronto.`,
				deleted: (count) => `Account guest eliminati: ${count}.`,
				guestsKept: (count) =>
					`Account guest conservati: ${count}. O l’elenco di elementi consentiti di un’altra organizzazione li nomina ancora, oppure la loro persona è tornata, oppure la loro assegnazione non è stata rimossa.`,
				optionalHeld: (list) =>
					`Autorizzazioni facoltative che l’applicazione detiene nel Suo tenant: ${list}.`,
				optionalMissing: (list) =>
					`Autorizzazioni facoltative che l’applicazione non detiene, secondo l’ultima registrazione della piattaforma: ${list}. Il bridge funziona anche senza di esse; potrà darle più tardi, con un URL di aggiornamento che l’organizzazione Le invierà.`,
				peopleTitle: `Persone a cui la piattaforma non ha potuto assegnare l’applicazione`,
				peopleIntro: `La piattaforma non ha trovato alcun account, o ne ha trovati diversi, all’indirizzo e-mail di queste persone dell’elenco di elementi consentiti, e non ne ha assegnato nessuno. Corregga l’indirizzo nell’elenco o l’account, poi assegni Lei stesso l’account, come indicano i passaggi qui sotto.`,
				peopleReasons: {
					'no account': `nessun account a questo indirizzo`,
					'several accounts': `diversi account a questo indirizzo`,
					'own domain': `nessun account a questo indirizzo, che appartiene a uno dei domini propri del Suo tenant: per esso non viene creato alcun account guest`,
					'invalid address': `Microsoft non accetta questo indirizzo per un account guest (per esempio un segno più): per esso non viene creato alcun account guest`
				},
				nextTitle: `Che cosa succede dopo`,
				nobody: {
					home: `Nessuna persona dell’elenco di elementi consentiti dell’organizzazione è ancora collegata al Suo tenant: per ora non deve fare nulla. Quando l’organizzazione avrà aggiunto delle persone, Le invierà un URL di aggiornamento. Lo apra ed effettui l’accesso con lo stesso account: la sessione assegnerà gli account di queste persone all’applicazione.`,
					partner: `Nessuna persona dell’elenco di elementi consentiti dell’organizzazione è ancora collegata al Suo tenant: per ora non deve fare nulla. Quando l’organizzazione avrà aggiunto delle persone, Le invierà un URL di aggiornamento. Lo apra ed effettui l’accesso con lo stesso account: la sessione inviterà un account guest per ciascuna di queste persone e lo assegnerà all’applicazione.`
				},
				nobodyUntilThen: `Fino ad allora può accedere all’applicazione solo un account che le è già assegnato, o un Global Administrator.`,
				nextByHandTitle: `Oppure aggiungerle a mano`,
				nextByHandIntro: `Senza un URL di aggiornamento, esegua questi passaggi per ogni persona che l’organizzazione aggiunge:`,
				refusals: {
					'guest invite settings': `Microsoft ha rifiutato di invitare gli account guest: le impostazioni invito guest (Guest invite settings) del Suo tenant, o i ruoli dell’account con cui ha effettuato l’accesso, non lo consentono. Nell’interfaccia di amministrazione di Microsoft Entra, in Entra ID, Identità esterne (External Identities), Impostazioni di collaborazione esterna (External collaboration settings), «Impostazioni invito guest» stabilisce chi può invitare ospiti: deve consentirlo al Suo account, oppure il Suo account deve avere il ruolo Mittente dell’invito guest (Guest Inviter) o Amministratore utenti (User Administrator). Una modifica di queste impostazioni può richiedere da 15 a 60 minuti per essere applicata.`,
					'cross-tenant access settings': `Microsoft ha rifiutato di invitare un account guest a causa delle impostazioni di accesso tra tenant (Cross-tenant access settings) del Suo tenant: devono consentire la collaborazione B2B con l’organizzazione della persona invitata, e anche l’amministratore di quell’organizzazione deve consentirla. Nell’interfaccia di amministrazione di Microsoft Entra, in Entra ID, Identità esterne (External Identities), controlli le impostazioni di accesso tra tenant.`,
					other: `Microsoft ha rifiutato di invitare un account guest senza dire perché. Di solito la causa è un’impostazione del Suo tenant. Nell’interfaccia di amministrazione di Microsoft Entra, in Entra ID, Identità esterne (External Identities), controlli le impostazioni di collaborazione esterna (External collaboration settings: «Impostazioni invito guest» (Guest invite settings) stabilisce chi può invitare ospiti e «Restrizioni di collaborazione» (Collaboration restrictions) consente o nega gli inviti ai domini) e le impostazioni di accesso tra tenant (Cross-tenant access settings). Il Suo account può anche aver bisogno del ruolo Mittente dell’invito guest (Guest Inviter) o Amministratore utenti (User Administrator).`
				},
				roleNames: {
					'Cloud Application Administrator':
						'Amministratore applicazione cloud (Cloud Application Administrator)',
					'Application Administrator': 'Amministratore applicazione (Application Administrator)',
					'Privileged Role Administrator': 'Privileged Role Administrator',
					'User Administrator': 'Amministratore utenti (User Administrator)',
					'Privileged Authentication Administrator': 'Privileged Authentication Administrator',
					'Guest Inviter': 'Mittente dell’invito guest (Guest Inviter)'
				},
				rolesTitle: `Ruoli di cui questi passaggi hanno bisogno`,
				rolesIntro: `Microsoft ha rifiutato questi passaggi, come fa quando all’account con cui ha effettuato l’accesso manca un ruolo.`,
				rolesWhere: `Nell’interfaccia di amministrazione di Microsoft Entra, in Utenti (Users), apra quell’account, poi Ruoli assegnati (Assigned roles). Un Privileged Role Administrator o un Global Administrator può aggiungervi uno dei ruoli indicati per ciascun passaggio:`,
				finishTitle: `Per terminare`,
				finishWait: `Attenda qualche minuto, finché Microsoft non applica il ruolo.`,
				finishOpen: `Apra questo URL di aggiornamento ed effettui l’accesso con lo stesso account:`,
				finishOnceMended: `Una volta risolto ciò che ha fermato i passaggi, apra questo URL di aggiornamento:`,
				finishTerms: (expiresAt, formats) =>
					`Questo URL è valido per un solo utilizzo e scade il ${formats.date(expiresAt)}, e la sua sessione esegue solo i passaggi rimasti. Lo tenga per sé.`,
				finishWho: `Un amministratore del Suo tenant che ha quel ruolo e il ruolo Amministratore applicazione cloud (Cloud Application Administrator) o Amministratore applicazione (Application Administrator), o un Global Administrator, può aprirlo al Suo posto: quel ruolo da solo non basta perché il suo titolare dia il consenso all’applicazione di onboarding.`,
				finishByHandTitle: `Oppure terminare a mano`,
				interrupted: `La piattaforma si è fermata mentre preparava il Suo tenant. I passaggi qui sopra mostrano che cosa ha fatto prima: faccia Lei stesso gli altri, come indicano i passaggi qui sotto, ed elimini l’applicazione di onboarding se è ancora nel Suo tenant.`,
				bridgeRemoved: `L’organizzazione ha rimosso il proprio bridge mentre la piattaforma preparava il Suo tenant, quindi la piattaforma si è fermata. I passaggi qui sopra mostrano che cosa ha fatto prima: resta nel Suo tenant finché Lei non lo rimuove, come dice la guida.`,
				elsewhereTitle: `Pagina non disponibile`,
				elsewhereMessage: `Questa pagina è riservata al browser che ha avviato la preparazione, e solo per poco tempo. La apra in quel browser; se quel tempo è trascorso, lo chieda alla persona che Le ha inviato l’URL di connessione.`
			}
		},
		update: {
			title: 'Aggiornare il Suo tenant Microsoft 365',
			intro: (organization, rolePhrase) =>
				`${organization} Le chiede di applicare le modifiche in sospeso nel Suo tenant Microsoft 365, che è connesso al Twake Chat dell’organizzazione, ${rolePhrase}.`,
			changesTitle: 'Modifiche in sospeso nel Suo tenant',
			changesIntro: {
				home: `Dalla preparazione del Suo tenant, l’organizzazione ha aggiunto queste persone al proprio elenco di elementi consentiti. La sessione trova l’account di ciascuna all’indirizzo e-mail indicato sotto e lo assegna all’applicazione ${APP_NAME}, in modo che la persona possa accedervi:`,
				partner: `Dalla preparazione del Suo tenant, l’organizzazione ha aggiunto queste persone al proprio elenco di elementi consentiti. La sessione trova l’account guest di ciascuna all’indirizzo e-mail indicato sotto, ne invita uno dove il Suo tenant non ne ha, e lo assegna all’applicazione ${APP_NAME}, in modo che la persona possa accedervi. Se il Suo tenant limita chi può invitare gli ospiti, il Suo account ha inoltre bisogno del ruolo Mittente dell’invito guest (Guest Inviter) o Amministratore utenti (User Administrator) di Microsoft Entra:`
			},
			leftIntro: `Dalla preparazione del Suo tenant, l’organizzazione ha tolto queste persone dal proprio elenco di elementi consentiti, oppure la loro voce non nomina più il Suo tenant, oppure il loro indirizzo è cambiato. La sessione rimuove l’assegnazione all’applicazione ${APP_NAME} dell’account a ciascuno degli indirizzi e-mail indicati sotto, in modo che l’account non apra più il bridge. Lascia assegnato un account dove l’account della stessa persona al suo nuovo indirizzo non è ancora pronto:`,
			deleteTitle: 'Account guest delle persone uscite',
			deleteIntro:
				'La preparazione ha creato questi account guest nel Suo tenant, per persone che l’elenco di elementi consentiti dell’organizzazione non nomina più, per il tenant, a questi indirizzi:',
			deleteLabel: 'Elimina anche questi account guest durante questa sessione',
			deleteNote:
				'Teams mostra allora «Unknown User» (utente sconosciuto) al posto del loro nome nelle chat passate, in modo definitivo. La persona perde anche ogni altro accesso che il Suo tenant aveva dato a questo account, per esempio a team e file. Microsoft conserva un account eliminato per 30 giorni, durante i quali il Suo tenant può ripristinarlo. Eliminare un account richiede il ruolo Amministratore utenti (User Administrator) o Privileged Authentication Administrator di Microsoft Entra. Se seleziona la casella, la sessione chiede inoltre a Microsoft l’autorizzazione User.DeleteRestore.All, che la sua pagina di consenso mostra.',
			deleteUnticked:
				'Se lasciata deselezionata, la casella non elimina nulla: questi account guest restano nel Suo tenant e un URL di aggiornamento li propone di nuovo.',
			deleteOthers: 'La sessione non elimina nessuno degli altri account indicati sopra.',
			deleteChanged:
				'Questo elenco è cambiato mentre la pagina era aperta. Lo rilegga prima di selezionare la casella.',
			deleteGone:
				'Non resta alcun account guest da eliminare: l’elenco è cambiato mentre la pagina era aperta.',
			ticksCleared: 'Nessuna casella è più selezionata: selezioni di nuovo quelle che desidera.',
			noChanges:
				'Nessuna modifica è in sospeso: la sessione verifica soltanto che il Suo tenant sia come lo chiede l’elenco di elementi consentiti dell’organizzazione, poi elimina dal Suo tenant la propria applicazione di onboarding.',
			againTitle: 'Perché Microsoft Le chiede di nuovo il consenso',
			again:
				'Ogni sessione elimina dal Suo tenant l’applicazione di onboarding alla fine, in modo che non ne resti nulla. Microsoft mostra quindi di nuovo la sua pagina di consenso, che Lei accetta solo per il Suo account. Chiede soltanto le autorizzazioni di cui hanno bisogno le modifiche qui sopra.',
			apply:
				'La piattaforma applica le modifiche qui sopra al Suo tenant, elimina dal Suo tenant l’applicazione di onboarding e non conserva alcun token.',
			validity: (expiresAt, formats) =>
				`Questo URL di aggiornamento è valido per un solo utilizzo e scade il ${formats.date(expiresAt)}.`,
			done: `La piattaforma ha applicato le modifiche in sospeso nel Suo tenant. Ha poi eliminato dal Suo tenant la propria applicazione di onboarding e non ha conservato alcun token.`
		},
		failures: {
			unknown: {
				title: 'URL di connessione sconosciuto',
				message:
					'Questo URL di connessione non corrisponde ad alcuna connessione in corso. Ne chieda uno nuovo alla persona che glielo ha inviato.'
			},
			used: {
				title: 'URL di connessione già utilizzato',
				message:
					'Questo URL di connessione è già stato utilizzato: è valido per un solo utilizzo. Se l’ha utilizzato Lei, il Suo tenant è connesso; altrimenti ne chieda uno nuovo alla persona che glielo ha inviato.'
			},
			expired: {
				title: 'URL di connessione scaduto',
				message:
					'Questo URL di connessione è scaduto. Ne chieda uno nuovo alla persona che glielo ha inviato.'
			},
			revoked: {
				title: 'URL di connessione revocato',
				message:
					'Questo URL di connessione è stato revocato: non può più connettere alcun tenant. Ne chieda uno nuovo alla persona che glielo ha inviato.'
			},
			'step expired': {
				title: 'Passaggio scaduto',
				message:
					'Questo passaggio della connessione è scaduto o è già stato utilizzato. Riapra l’URL di connessione: indica se il Suo tenant è connesso, oppure Le permette di ricominciare.'
			},
			'other browser': {
				title: 'Un altro browser',
				message:
					'Questa risposta di Microsoft è arrivata in un browser diverso da quello che ha avviato la connessione: nessun tenant è connesso. Riapra l’URL di connessione, in un solo browser, e percorra tutte le pagine dall’inizio alla fine.'
			},
			'bridge unavailable': {
				title: 'Connessione non disponibile al momento',
				message:
					'Il bridge dell’organizzazione non può accogliere un tenant al momento. Riapra l’URL di connessione tra qualche minuto, oppure si rivolga alla persona che glielo ha inviato.'
			},
			'home tenant exists': {
				title: 'Tenant di origine già connesso',
				message:
					'L’organizzazione ha già un tenant di origine: questo URL di connessione non può più connettere il Suo. Si rivolga alla persona che glielo ha inviato.'
			},
			'consent refused': {
				title: 'Consenso non concesso',
				message:
					'Microsoft non ha concesso il consenso: nessun tenant è connesso. Riapra l’URL di connessione per ricominciare, con un account amministratore del Suo tenant.'
			},
			'sign-in refused': {
				title: 'Accesso interrotto',
				message:
					'L’accesso al Suo tenant non è stato completato: nessun tenant è connesso. Riapra l’URL di connessione per ricominciare.'
			},
			'other tenant': {
				title: 'Tenant diverso da quello che ha acconsentito',
				message:
					'L’account che ha effettuato l’accesso non appartiene al tenant che ha acconsentito: nessun tenant è connesso. Riapra l’URL di connessione per ricominciare, con lo stesso account amministratore.'
			},
			'unusable organization': {
				title: 'Tenant non identificabile',
				message:
					'Microsoft non ha fornito alcun nome o dominio che il bridge possa considerare quello del Suo tenant: nessun tenant è connesso. Si rivolga alla persona che Le ha inviato questo URL di connessione.'
			},
			'already connected': {
				title: 'Tenant già connesso',
				message:
					'Il Suo tenant è già connesso all’organizzazione: non è cambiato nulla. Si rivolga alla persona che Le ha inviato questo URL di connessione.'
			},
			'name taken': {
				title: 'Nome già in uso',
				message:
					'Un altro tenant dell’organizzazione ha il nome del Suo tenant: nessun tenant è connesso. Si rivolga alla persona che Le ha inviato questo URL di connessione.'
			},
			'credentials rejected': {
				title: 'Connessione impossibile al momento',
				message:
					'Non è stato possibile effettuare la connessione: il problema è da parte nostra e siamo stati avvisati. Riapra l’URL di connessione tra qualche ora.'
			},
			'microsoft unavailable': {
				title: 'Microsoft non risponde',
				message:
					'Microsoft non ha risposto come previsto o non ha risposto in tempo: nessun tenant è connesso. Riapra l’URL di connessione tra qualche minuto.'
			},
			'not connected': {
				title: 'Tenant non connesso',
				message:
					'Il bridge non ha potuto accogliere il Suo tenant: nessun tenant è connesso. Riapra l’URL di connessione tra qualche minuto, oppure si rivolga alla persona che glielo ha inviato.'
			},
			'setup running': {
				title: 'Preparazione in corso',
				message:
					'È in corso una preparazione del Suo tenant: nulla è cambiato e l’URL di aggiornamento funziona ancora. Attenda che la preparazione termini, poi riapra l’URL.'
			},
			'no tenant setup': {
				title: 'Niente da aggiornare',
				message:
					'La piattaforma non prepara più il tenant a cui è destinato questo URL: è stato disconnesso, oppure connesso di nuovo a mano. Nulla è cambiato. Si rivolga alla persona che Le ha inviato questo URL.'
			}
		},
		updateFailures: {
			used: {
				title: 'URL di aggiornamento già utilizzato',
				message:
					'Questo URL di aggiornamento è già stato utilizzato: è valido per un solo utilizzo. Se nel Suo tenant ci sono ancora modifiche in attesa, ne chieda uno nuovo alla persona che glielo ha inviato.'
			},
			expired: {
				title: 'URL di aggiornamento scaduto',
				message:
					'Questo URL di aggiornamento è scaduto. Ne chieda uno nuovo alla persona che glielo ha inviato.'
			},
			revoked: {
				title: 'URL di aggiornamento revocato',
				message:
					'Questo URL di aggiornamento è stato revocato, quindi la piattaforma non ha cambiato nulla nel Suo tenant. Ne chieda uno nuovo alla persona che glielo ha inviato.'
			},
			'other browser': {
				title: 'Un altro browser',
				message:
					'Questa risposta di Microsoft è arrivata in un browser diverso da quello che ha avviato l’aggiornamento, quindi la piattaforma non ha cambiato nulla nel Suo tenant. Riapra l’URL di aggiornamento, in un solo browser, e percorra tutte le pagine dall’inizio alla fine.'
			},
			'bridge unavailable': {
				title: 'Aggiornamento non disponibile al momento',
				message:
					'Il bridge dell’organizzazione non è disponibile al momento, quindi la piattaforma non ha cambiato nulla nel Suo tenant. Riapra l’URL di aggiornamento tra qualche minuto, oppure si rivolga alla persona che glielo ha inviato.'
			},
			'consent refused': {
				title: 'Consenso non concesso',
				message:
					'Microsoft non ha concesso il consenso, quindi la piattaforma non ha cambiato nulla nel Suo tenant. Riapra l’URL di aggiornamento per ricominciare, con un account amministratore del Suo tenant.'
			},
			'sign-in refused': {
				title: 'Accesso interrotto',
				message:
					'L’accesso al Suo tenant non è stato completato, quindi la piattaforma non vi ha cambiato nulla. Riapra l’URL di aggiornamento per ricominciare.'
			},
			'other tenant': {
				title: 'Non il tenant di questo URL',
				message:
					'L’account che ha effettuato l’accesso non appartiene al tenant a cui è destinato questo URL, quindi la piattaforma non ha cambiato nulla. Riapra l’URL di aggiornamento ed effettui l’accesso con un account amministratore del tenant interessato.'
			},
			'credentials rejected': {
				title: 'Aggiornamento impossibile al momento',
				message:
					'Non è stato possibile effettuare l’aggiornamento: il problema è da parte nostra e siamo stati avvisati. La piattaforma non ha cambiato nulla nel Suo tenant. Riapra l’URL di aggiornamento tra qualche ora.'
			},
			'microsoft unavailable': {
				title: 'Microsoft non risponde',
				message:
					'Microsoft non ha risposto come previsto o non ha risposto in tempo, quindi la piattaforma non ha cambiato nulla nel Suo tenant. Riapra l’URL di aggiornamento tra qualche minuto.'
			}
		}
	},
	signIn: {
		unknownUrl: {
			title: 'Indirizzo di accesso sconosciuto',
			message:
				'Questo indirizzo di accesso non è valido. Invii il messaggio «link» al bot del bridge per ricevere i Suoi.'
		},
		failed: {
			title: 'Accesso impossibile al momento',
			message:
				'Il bridge non ha potuto elaborare il Suo accesso. Riapra l’indirizzo di accesso tra qualche minuto.'
		},
		noDoublePuppet: {
			title: 'Collegamento non ancora possibile',
			message:
				'Il bridge deve poter pubblicare in Twake Chat, con il Suo account, i messaggi che Lei scrive in Teams, e il Suo account non lo consente ancora: l’amministratore del bridge deve completare la configurazione. Riapra questo indirizzo di accesso a configurazione completata.'
		},
		linkedUrl: (tenant) => ({
			title: 'Account già collegato',
			message: `Il Suo account Teams del tenant ${tenant} è già collegato: questo indirizzo non apre più alcun accesso.`
		}),
		otherAccount: (accountEmail) => ({
			title: 'Account rifiutato',
			message: `Ha effettuato l’accesso con l’account ${accountEmail}, ma l’indirizzo e-mail della Sua voce nell’elenco di elementi consentiti del bridge è un altro: non è stato stabilito alcun collegamento. Se questo account è il Suo, chieda all’amministratore della Sua organizzazione di sostituire l’indirizzo e-mail della Sua voce con quello di questo account, quindi riapra ${SIGN_IN_URL_SENT}: collegherà questo account. Altrimenti, riapra ${SIGN_IN_URL_SENT} e acceda con l’indirizzo e-mail proposto dalla pagina.`
		}),
		linked: (tenant) => ({
			title: 'Account collegato',
			message: `Il Suo account Teams del tenant ${tenant} è collegato. Il bot del bridge Le conferma il collegamento in Twake Chat.`
		}),
		expired: {
			title: 'Accesso scaduto',
			message: `Questo accesso è scaduto o è già stato utilizzato. ${RETRY}`
		},
		notCompleted: (tenant) => ({
			title: 'Accesso interrotto',
			message: `L’accesso al tenant ${tenant} non è stato completato. ${RETRY}`
		}),
		notOnAllowlist: {
			title: 'Collegamento impossibile',
			message:
				'Il Suo account non è più nell’elenco di elementi consentiti del bridge: chieda all’amministratore del bridge di aggiungerlo.'
		},
		notConfirmed: (tenant) => ({
			title: 'Accesso non confermato',
			message: `Microsoft non ha confermato l’accesso al tenant ${tenant}. ${RETRY}`
		}),
		otherTenant: (tenant) => ({
			title: 'Account rifiutato',
			message: `Ha effettuato l’accesso con un account di un tenant diverso da ${tenant}: non è stato stabilito alcun collegamento. ${RETRY} Acceda con l’indirizzo e-mail proposto dalla pagina.`
		}),
		alreadyLinked: (tenant) => ({
			title: 'Account già collegato',
			message: `Il Suo account Teams del tenant ${tenant} è già collegato: non è cambiato nulla.`
		})
	},
	fileUrl: {
		noFile: {
			title: 'File non trovato',
			message:
				'Nessun file è disponibile a questo indirizzo, che potrebbe essere scaduto. Chieda alla persona che Le ha inviato il file di inviarlo di nuovo.'
		},
		unavailable: {
			title: 'File non disponibile al momento',
			message: 'Questo file non è disponibile al momento. Riprovi tra qualche minuto.'
		},
		fileDetails: (size, expiresAt, formats) => {
			const until = `disponibile fino al giorno ${formats.day(expiresAt)}`;
			return size === null ? until : `${formats.size(size)}, ${until}`;
		}
	},
	poll: {
		label: 'Sondaggio',
		howToAnswer: 'Per rispondere, scriva qui la Sua scelta.'
	},
	platform: {
		unknownCallback: {
			title: 'Accesso sconosciuto',
			message:
				'Questo accesso non corrisponde ad alcun bridge. Riapra l’indirizzo di accesso che il bot del bridge Le ha inviato.'
		},
		bridgeUnavailable: {
			title: 'Bridge non disponibile al momento',
			message: 'Il bridge non risponde al momento. Riapra questo indirizzo tra qualche minuto.'
		}
	},
	statements: {
		month: 'Mese',
		previousMonth: 'Mese precedente',
		noPreviousMonth: 'nessuno (primo mese)',
		organizationId: 'Identificatore dell’organizzazione',
		domain: 'Dominio',
		billedInternalUsers: 'Utenti interni fatturati',
		previousBilledInternalUsers: 'Utenti interni fatturati il mese precedente',
		matrixAccount: 'Account Matrix',
		name: 'Nome',
		hasJoined: 'Nuovo rispetto al mese precedente',
		joined: 'Nuovi rispetto al mese precedente',
		left: 'Usciti rispetto al mese precedente',
		yes: 'sì',
		no: 'no',
		notOver: 'Questo mese non è ancora concluso: i dati possono ancora cambiare.',
		noDomains: 'Non è stato possibile leggere i domini: la loro colonna resta vuota.',
		noNames: 'Non è stato possibile leggere i nomi dalla directory: la loro colonna resta vuota.'
	},
	bot: {
		portalRoomTopic:
			'Collegata a una chat di Microsoft Teams. Questa stanza non è crittografata end-to-end: i Suoi messaggi escono da Twake Chat per arrivare in Teams.',
		help: [
			'Comandi del bridge Teams:',
			'• link: invia i Suoi indirizzi di accesso, per ogni tenant senza collegamento attivo',
			'• unlink [<tenant>]: rimuove il Suo collegamento con quel tenant, o tutti i Suoi collegamenti',
			'• status: mostra lo stato dei Suoi collegamenti, tenant per tenant',
			'• chat <e-mail> [<e-mail> ...]: apre una chat di Microsoft Teams con queste persone',
			'• add <e-mail>: aggiunge questa persona a uno dei Suoi gruppi collegati a Microsoft Teams',
			'• reopen: riapre con i Suoi account guest le chat del Suo account con licenza',
			'• help: mostra questo aiuto'
		],
		unknownCommand: 'Comando sconosciuto. Invii «help» per vedere i comandi.',
		unencryptedDirectChat:
			'Il bot del bridge non può leggere i messaggi della chat diretta con crittografia end-to-end in cui lo ha invitato: qui legge i Suoi comandi. Invii «help» per vederli.',
		linking: {
			notOnAllowlist:
				'Il Suo account non è nell’elenco di elementi consentiti del bridge: chieda all’amministratore del bridge di aggiungerlo.',
			signInLine: (tenant, url) => `• ${tenant}: ${url}`,
			signInOffer: {
				one: 'Per collegare il Suo account Teams, apra l’indirizzo di accesso del tenant e acceda:',
				several:
					'Per collegare i Suoi account Teams, apra l’indirizzo di accesso di ciascun tenant e acceda:'
			},
			microsoftAsks:
				'Microsoft Le chiede di accedere con l’account Microsoft della Sua organizzazione, se ne ha uno, altrimenti Le invia un codice al Suo indirizzo e-mail, che deve poter ricevere e-mail. Se poi Microsoft mostra una pagina in cui un’organizzazione partner chiede di leggere il Suo nome e il Suo indirizzo e-mail, la accetti.',
			firstSignInUrls: {
				introduction:
					'Salve, sono il bot del bridge Teams, che collega Twake Chat ai Suoi account Teams. Lei è nell’elenco di elementi consentiti del bridge: può collegare i Suoi account. Una volta collegato un account, il bridge agisce in Teams a Suo nome: legge le Sue chat di Teams per mostrarle qui, vi invia i Suoi messaggi e ne apre di nuove quando Lei lo chiede. Può terminare un collegamento in qualsiasi momento inviandomi «unlink».',
				validity: {
					one: 'Questo indirizzo di accesso resta valido finché l’account non è collegato. Invii «help» per vedere i comandi.',
					several:
						'Questi indirizzi di accesso restano validi finché l’account del tenant non è collegato. Invii «help» per vedere i comandi.'
				},
				help: 'Invii «help» per vedere i comandi.'
			},
			addedSignInUrls: {
				one: 'Il Suo accesso al bridge Teams è cambiato. Per collegare il Suo account Teams del tenant seguente, apra il suo indirizzo di accesso e acceda:',
				several:
					'Il Suo accesso al bridge Teams è cambiato. Per collegare i Suoi account Teams dei tenant seguenti, apra l’indirizzo di accesso di ciascuno e acceda:'
			},
			readySignInUrls: {
				one: 'Il Suo accesso al tenant seguente è pronto. Per collegare il Suo account Teams, apra il suo indirizzo di accesso e acceda:',
				several:
					'Il Suo accesso ai tenant seguenti è pronto. Per collegare i Suoi account Teams, apra l’indirizzo di accesso di ciascuno e acceda:'
			},
			beingPrepared: {
				announced: (tenants, formats) =>
					tenants.length > 1
						? `Il Suo accesso ai tenant ${formats.list(tenants)} è in preparazione: Le scriverò di nuovo, con i loro indirizzi di accesso, non appena ciascuno sarà pronto.`
						: `Il Suo accesso al tenant ${formats.list(tenants)} è in preparazione: Le scriverò di nuovo, con il suo indirizzo di accesso, non appena sarà pronto.`,
				unavailable: (tenants, formats) =>
					tenants.length > 1
						? `Il Suo accesso ai tenant ${formats.list(tenants)} è in preparazione: i loro indirizzi di accesso non sono ancora disponibili.`
						: `Il Suo accesso al tenant ${formats.list(tenants)} è in preparazione: il suo indirizzo di accesso non è ancora disponibile.`
			},
			allLinked:
				'Ciascuno dei Suoi tenant ha già un collegamento attivo: invii «status» per vederli.',
			linkStatus: {
				title: 'Stato dei Suoi collegamenti:',
				none: (tenant) => `• ${tenant}: nessuno`,
				preparing: (tenant) => `• ${tenant}: nessuno per ora, il Suo accesso è in preparazione`,
				broken: (tenant, linkKind) =>
					`• ${tenant}: interrotto (${ACCOUNT_KINDS[linkKind]}), invii «link» per ripristinarlo`,
				active: (tenant, linkKind, { receivesEvents, otherAddress }) =>
					[
						`• ${tenant}: attivo (${ACCOUNT_KINDS[linkKind]})`,
						...(otherAddress === null
							? []
							: [
									`tramite ${otherAddress}, che non è l’indirizzo e-mail della Sua voce nell’elenco di elementi consentiti`
								]),
						...(receivesEvents ? [] : ['senza ricezione dei messaggi di Teams'])
					].join(', ')
			},
			unlinked: (tenants) =>
				tenants.length > 1
					? `Collegamenti rimossi: ${tenants.join(', ')}. Lei lascia le stanze di questi tenant.`
					: `Collegamento rimosso: ${tenants.join(', ')}. Lei lascia le stanze di questo tenant.`,
			linkHasOtherAddress: (tenant, accountEmail, entryEmail) =>
				`Il Suo collegamento con ${tenant} usa l’account ${accountEmail}, mentre la Sua voce nell’elenco di elementi consentiti del bridge ha ora l’indirizzo e-mail ${entryEmail}. Le Sue conversazioni continuano tramite quell’account: se è quello giusto in quel tenant, non deve fare nulla. Per passare all’account ${entryEmail}, invii «unlink ${tenant}», poi «link»: lascerà le stanze di quel tenant e riaprirà le Sue chat con «chat».`,
			linksEndedByAllowlist: ({ named, removed, several }, formats) => {
				const removedLabel = formats.plural(removed, {
					one: 'un tenant rimosso dal bridge',
					other: `${formats.count(removed)} tenant rimossi dal bridge`
				});
				const list = formats.list(removed === 0 ? named : [...named, removedLabel]);
				return [
					`L’elenco di elementi consentiti del bridge non permette più ${several ? 'i Suoi collegamenti' : 'il Suo collegamento'} con ${list}:`,
					`${several ? 'sono terminati' : 'è terminato'}, e il bridge non agisce più in Teams a Suo nome ${several ? 'in questi tenant' : 'in questo tenant'}.`,
					`Lei lascia le stanze ${several ? 'di questi tenant' : 'di questo tenant'}.`,
					'Se si tratta di un errore, si rivolga all’amministratore del bridge.'
				].join(' ');
			},
			bridgeRemoved:
				'Il bridge tra Twake Chat e Microsoft Teams è stato eliminato: non è più possibile alcun collegamento con Teams, e il bridge non agisce più in Teams a Suo nome. Le Sue stanze collegate a chat di Teams restano qui con la loro cronologia, ma ciò che vi si scrive non arriva più in Teams. Lascio questa chat: non risponderò più ai Suoi comandi.',
			noLink: {
				any: 'Non ha alcun collegamento.',
				tenant: (tenant) => `Non ha alcun collegamento con ${tenant}.`
			},
			unknownTenant: (tenants) =>
				`Nessuno dei Suoi tenant porta questo nome. I Suoi tenant: ${tenants.join(', ')}.`,
			linked: (tenant, linkKind, email) =>
				`Collegamento stabilito con ${tenant}: il bridge agisce in Teams tramite il Suo ${ACCOUNT_KINDS[linkKind]} ${email}.`,
			cannotReceiveEvents: (tenant) =>
				`${tenant}: questo account Teams non consente di ricevere i messaggi di Teams; non arriveranno in Twake Chat.`,
			linkBroken: {
				SIGN_IN_REQUIRED: (tenant) =>
					`Il Suo collegamento con ${tenant} è interrotto: Microsoft non consente più al bridge di agire tramite il Suo account Teams. Per ripristinarlo, apra questo indirizzo di accesso e acceda; i messaggi di Teams ricevuti nel frattempo arriveranno in seguito:`,
				QUOTA_REACHED: (tenant) =>
					`Il Suo collegamento con ${tenant} è interrotto: Teams rifiuta di inviare al bridge i messaggi delle Sue chat di Teams, come fa quando viene raggiunta una quota di Microsoft, per il Suo account o per ${tenant}. Avvisi l’amministratore del tenant ${tenant}; una volta liberata la quota, apra questo indirizzo di accesso e acceda, e i messaggi di Teams ricevuti nel frattempo arriveranno in seguito:`,
				ACCOUNT_REFUSED: (tenant) =>
					`Il Suo collegamento con ${tenant} è interrotto: Teams nega al bridge tutte le chat del Suo account, come fa per un account senza licenza Teams. Se la Sua organizzazione ha ritirato questa licenza, invii «reopen»: le Sue chat con i Suoi partner continuano tramite i Suoi account guest nei loro tenant. Altrimenti, avvisi l’amministratore del tenant ${tenant}; una volta ripristinato l’accesso, apra questo indirizzo di accesso e acceda, e i messaggi di Teams ricevuti nel frattempo arriveranno in seguito:`
			}
		},
		chats: {
			usage:
				'Indichi l’indirizzo e-mail di una persona o di più persone: «chat <e-mail> [<e-mail> ...]».',
			groupOpened: (emails) =>
				`La chat di gruppo di Teams con ${emails} è pronta: scriva a queste persone nella stanza che porta i loro nomi.`,
			groupUnsupported: (emails) =>
				`Il bridge non può aprire da Twake Chat una chat di gruppo di Teams con ${emails}: Teams non trova una di queste persone, oppure non lo consente al Suo account. Crei la chat da Teams; apparirà qui con il suo primo messaggio.`,
			groupUnknown: (emails) =>
				`Teams non ha confermato la creazione della chat di gruppo con ${emails}: verifichi in Teams se esiste. Il bridge non la crea una seconda volta, per non duplicarla.`,
			groupNoLink:
				'Nessuno dei Suoi collegamenti raggiunge tutte queste persone: il bridge crea una chat di gruppo di Teams tramite un solo collegamento, con persone che esso raggiunge. Non è stata creata alcuna chat. Crei la chat da Teams; apparirà qui con il suo primo messaggio.',
			groupAllLinked: (emails) =>
				`Tutte queste persone sono su Twake Chat: ${emails}. Lì possono scriversi a vicenda, quindi il bridge non ha creato alcuna chat di gruppo di Teams.`,
			groupOpenedNoRoom: (emails) =>
				`Teams ha aperto la chat di gruppo con ${emails}, ma nessuna stanza è collegata a essa: queste persone sono tutte su Twake Chat, dove possono scriversi a vicenda.`,
			opened: (email) =>
				`La chat di Teams con ${email} è pronta: scriva a questa persona nella stanza che porta il suo nome.`,
			unsupported: (email) =>
				`Il bridge non può aprire da Twake Chat una chat di Teams con ${email}: chieda a questa persona di scriverLe da Teams; a quel punto la chat apparirà qui.`,
			failed: (email) =>
				`Il bridge non è riuscito ad aprire la chat di Teams con ${email}: riprovi più tardi.`,
			linkBroken: (email, tenant) =>
				`Il bridge non è riuscito ad aprire la chat di Teams con ${email}: il Suo collegamento con ${tenant} è interrotto. Per ripristinarlo, apra l’indirizzo di accesso inviato sopra, oppure invii «link» per riceverne uno; richieda poi di nuovo questa chat.`,
			beingPrepared: (email, tenant) =>
				`Il bridge non può ancora aprire una chat di Teams con ${email}: il Suo accesso al tenant ${tenant}, a cui appartiene questo indirizzo, è in preparazione.`,
			encrypted: (email) =>
				`La stanza della Sua chat di Teams con ${email} è crittografata end-to-end: il bridge non la inoltra più.`,
			guestAccountRoom: (tenant, url) =>
				[
					`Un’altra chat di Teams con questa persona passa dal Suo account guest presso ${tenant}, in questa stanza: ${url}`,
					'La stanza attuale resta collegata alla chat precedente, quella del Suo account con licenza.'
				].join('\n'),
			ghostInviteDeclined:
				'Una persona di Microsoft Teams non può essere invitata: per scriverle, invii qui «chat <e-mail>».'
		},
		adds: {
			usage: 'Indichi l’indirizzo e-mail di una persona: «add <e-mail>».',
			noGroup:
				'Non fa parte di alcun gruppo collegato a una chat di Microsoft Teams, quindi non c’è alcun gruppo a cui aggiungere questa persona. Per avviarne uno, invii «chat <e-mail> <e-mail> ...» con più indirizzi.',
			whichGroup: (email, minutes, formats) =>
				`A quale gruppo va aggiunto ${email}? Risponda con il suo numero entro ${formats.count(minutes)} ${formats.plural(minutes, { one: 'minuto', other: 'minuti' })}:`,
			unnamedGroup: 'un gruppo senza nome',
			openedOn: (day) => `aperto il ${day}`,
			wrongNumber: (count, formats) =>
				`Nessun gruppo ha questo numero: risponda con un numero da 1 a ${formats.count(count)}, oppure invii un altro comando.`,
			groupGone:
				'Questo gruppo non è più collegato a una chat di Microsoft Teams. Risponda con il numero di un altro gruppo, oppure invii di nuovo «add <e-mail>».',
			added: (email, group) =>
				`${email} fa ora parte del gruppo${group === null ? '' : ` «${group}»`}: la persona vede i messaggi inviati da adesso in poi, non quelli precedenti.`,
			already: (email, group) =>
				`${email} fa già parte del gruppo${group === null ? '' : ` «${group}»`}: non c’è nulla da aggiungere.`,
			unreachable: (email) =>
				`Il bridge non può aggiungere ${email}: l’account Teams che la aggiungerebbe non trova nessuno a questo indirizzo. Aggiunga la persona da Teams.`,
			unsupported: (email) =>
				`Teams non ha aggiunto ${email} al gruppo, oppure non lo consente al Suo account. Aggiunga la persona da Teams.`,
			failed: (email) =>
				`Il bridge non è riuscito ad aggiungere ${email} al gruppo: riprovi più tardi.`,
			linkBroken: (email) =>
				`Il bridge non è riuscito ad aggiungere ${email} al gruppo: il Suo collegamento è interrotto. Per ripristinarlo, apra l’indirizzo di accesso inviato sopra, oppure invii «link» per riceverne uno; richieda poi di nuovo questa aggiunta.`
		},
		reopenings: {
			usage: (maxLength, formats) =>
				`Invii «reopen» per vedere le chat che i Suoi account guest possono riprendere. Risponda poi con «reopen yes», con «reopen» seguito da numeri oppure, per cambiare un messaggio, con «reopen new <testo>» o «reopen old <testo>», con al massimo ${formats.count(maxLength)} caratteri.`,
			nothing: 'Non ha alcuna chat da riaprire con un account guest.',
			offer: {
				chats: (count, formats) =>
					count === 1
						? 'Il bridge può riaprire questa chat con il Suo account guest:'
						: `Il bridge può riaprire queste ${formats.count(count)} chat con i Suoi account guest:`,
				later: (count, formats) =>
					`${count === 1 ? 'Ne resta un’altra' : `Ne restano altre ${formats.count(count)}`}: invii di nuovo «reopen» quando queste saranno aperte.`,
				newMessage: (message) => `Nella nuova chat scriverà a Suo nome: «${message}»`,
				oldMessage: (message) => `Poi, in quella precedente: «${message}»`,
				noOldMessage:
					'Non scriverà nulla in quella precedente: il collegamento del Suo account con licenza è interrotto.',
				nothingSent: (minutes, formats) =>
					`Non è ancora stato inviato nulla. Risponda entro ${formats.count(minutes)} ${formats.plural(minutes, { one: 'minuto', other: 'minuti' })}:`,
				yes: {
					one: '• reopen yes: riapre questa chat',
					several: '• reopen yes: riapre tutte queste chat'
				},
				some: '• reopen 1 2: riapre solo le chat con questi numeri',
				newWords: '• reopen new <testo>: sostituisce il messaggio della nuova chat',
				oldWords: '• reopen old <testo>: sostituisce quello della chat precedente',
				groups:
					'Le Sue chat di gruppo non vengono riprese: chieda a un partner di aggiungervi il Suo account guest.'
			},
			lost: (chats, formats) =>
				`Nessuno dei Suoi account guest può riprendere: ${formats.list(chats)}.`,
			wrongNumber: (count, formats) =>
				`Uno di questi numeri non è nell’elenco: risponda con numeri da 1 a ${formats.count(count)}, oppure con «reopen yes».`,
			started: (count, formats) =>
				count === 1
					? 'Il bridge sta riaprendo questa chat: Le risponderò a operazione conclusa.'
					: `Il bridge sta riaprendo ${formats.count(count)} chat: Le risponderò a operazione conclusa.`,
			running: (left, formats) =>
				`Il bridge sta già riaprendo le Sue chat, ne restano ${formats.count(left)}: Le risponderò a operazione conclusa.`,
			done: {
				reopened: (count, formats) =>
					count === 1
						? 'Una chat continua con il Suo account guest, nella sua nuova stanza.'
						: `${formats.count(count)} chat continuano con i Suoi account guest, ciascuna nella sua nuova stanza.`,
				none: 'Nessuna chat è stata riaperta.',
				notTold: (chats, formats) =>
					`Riaperte, ma il Suo primo messaggio non è arrivato in Teams, o Teams non lo ha confermato: ${formats.list(chats)}. Scriva nella loro nuova stanza: nulla ha ancora avvisato queste persone che la chat continua lì.`,
				notOpened: (chats, formats) =>
					`Non riaperte: ${formats.list(chats)}. Invii di nuovo «reopen» per riprovare.`
			},
			unnamedChat: 'una chat senza nome',
			others: (count, formats) => (count === 1 ? 'un’altra' : `altre ${formats.count(count)}`),
			messages: {
				inNewChat:
					'Buongiorno, d’ora in poi Le scrivo da questa chat: La prego di rispondermi qui.',
				inOldChat:
					'Buongiorno, presto non leggerò più questa chat. Le ho appena scritto in una nuova: La prego di rispondermi lì.'
			}
		},
		messages: {
			failed: 'Non è stato possibile inviare questo messaggio a Teams.',
			unsupported:
				'Questo messaggio non è stato inviato: il Suo account Teams non consente al bridge di inviare messaggi.',
			unknown:
				'Teams non ha confermato questo messaggio: verifichi in Teams se è arrivato. Il bridge non lo reinvia, per non duplicarlo.',
			linkBroken:
				'Questo messaggio non è stato inviato a Teams: il Suo collegamento è interrotto. Per ripristinarlo, apra l’indirizzo di accesso che il bot del bridge Le ha inviato, oppure gli invii «link»; invii poi di nuovo questo messaggio.',
			linkBrokenBesideGuest: (url) =>
				[
					`Questo messaggio non è stato inviato a Teams: il collegamento del Suo account con licenza è interrotto. Scriva piuttosto a questa persona nella stanza che passa dal Suo account guest: ${url}`,
					'Per ripristinare il Suo collegamento, apra l’indirizzo di accesso che il bot del bridge Le ha inviato, oppure gli invii «link».'
				].join('\n'),
			imageTooLarge: (maxMegabytes) =>
				`Questa immagine non è stata inviata a Teams: supera ${maxMegabytes} MB, la dimensione massima che il bridge può inviarvi.`,
			fileNotSent: 'Questo file non è stato inviato a Teams: il bridge non vi invia file.',
			reactionNotSent:
				'Non è stato possibile trasmettere a Teams la Sua reazione a questo messaggio.',
			reactionNotTakenBack:
				'Non è stato possibile rimuovere in Teams la Sua reazione a questo messaggio: la rimuova da Teams.',
			imagesNotShown: (count, formats) =>
				count === 1
					? 'Non è stato possibile trasmettere un’immagine inviata in Teams: apra Teams per vederla.'
					: `Non è stato possibile trasmettere ${formats.count(count)} immagini inviate in Teams: apra Teams per vederle.`,
			filesNotShown: (names, formats) =>
				names.length === 1
					? `Non è stato possibile trasmettere il file ${formats.list(names.map((name) => `«${name}»`))}, inviato in Teams: apra Teams per vederlo.`
					: `Non è stato possibile trasmettere i file ${formats.list(names.map((name) => `«${name}»`))}, inviati in Teams: apra Teams per vederli.`,
			attachmentsNotShown:
				'Un elemento di un messaggio inviato in Teams, ad esempio una scheda, non può essere mostrato qui: apra Teams per vederlo.',
			textCut:
				'Un messaggio inviato in Teams è troppo lungo per essere mostrato qui per intero: apra Teams per leggerne la fine.',
			editNotSent:
				'La Sua modifica non è stata trasmessa a Teams: i Suoi interlocutori in Teams vedono questo messaggio come lo ha inviato.',
			deletionNotSent:
				'Questo messaggio non è stato eliminato in Teams: i Suoi interlocutori in Teams lo vedono ancora.',
			changeTooOld:
				'Questo messaggio è troppo vecchio perché il bridge lo modifichi o lo elimini in Teams: se vi è arrivato, i Suoi interlocutori in Teams lo vedono ancora com’era.',
			notSent:
				'Questo messaggio non è stato inviato a Teams: il bridge non vi trasmette questo tipo di messaggio.',
			roomForgotten:
				'Questo messaggio non è stato inviato a Teams: questa stanza non è più collegata alla sua chat di Teams. Scriva nella stanza più recente di questa chat; se non esiste ancora, si aprirà con il prossimo messaggio di Teams.',
			editNotShown:
				'Questo messaggio è stato modificato in Teams, ma la modifica non può essere mostrata qui: apra Teams per vederla.',
			inviteRevokedGroup:
				'Invito revocato: in questa stanza si possono invitare solo persone di Microsoft Teams o persone collegate a Teams, come Lei, perché tutti i suoi membri partecipano alla chat di Teams a cui è collegata. Per aggiungere una persona di Teams tramite il suo indirizzo e-mail, invii «add <e-mail>» nella Sua chat diretta con il bot del bridge.',
			memberAdditionUnsupported:
				'Invito revocato: Teams non ha aggiunto questa persona alla chat, oppure non lo consente al Suo account. La aggiunga da Teams.',
			memberAdditionFailed:
				'Invito revocato: il bridge non ha potuto aggiungere questa persona alla chat di Teams. Riprovi più tardi; se il Suo collegamento è interrotto, lo ripristini prima: apra l’indirizzo di accesso che il bot del bridge Le ha inviato, oppure gli invii «link».',
			memberRemovalUnsupported:
				'Teams non ha rimosso questa persona dalla chat, oppure non lo consente al Suo account: torna in questa stanza. La rimuova da Teams.',
			memberRemovalFailed:
				'Il bridge non ha potuto rimuovere questa persona dalla chat di Teams: torna in questa stanza. Riprovi più tardi; se il Suo collegamento è interrotto, lo ripristini prima: apra l’indirizzo di accesso che il bot del bridge Le ha inviato, oppure gli invii «link».'
		},
		rooms: {
			openingNotice:
				'Questa stanza è collegata a una chat di Microsoft Teams. Non passano da una parte all’altra: la formattazione del testo, i messaggi precedenti della chat di Teams, le modifiche e le eliminazioni fatte qui, i voti dei sondaggi, gli adesivi e le posizioni, né le schede e gli altri elementi specifici di Teams.',
			openingNoticeEditsCross:
				'Questa stanza è collegata a una chat di Microsoft Teams. Non passano da una parte all’altra: la formattazione del testo, i messaggi precedenti della chat di Teams, i voti dei sondaggi, gli adesivi e le posizioni, né le schede e gli altri elementi specifici di Teams.',
			inviteRevoked:
				'Invito revocato: solo il bridge invita in questa stanza, e solo le persone della chat di Teams a cui è collegata.',
			encrypted:
				'Questa stanza è ora crittografata end-to-end: il bridge non può più leggere i suoi messaggi e non inoltra più questa chat con Microsoft Teams, in nessuna direzione.',
			unbridged:
				'Il bridge tra Twake Chat e Microsoft Teams è stato eliminato: questa stanza non è più collegata alla sua chat di Teams. Ciò che vi si scrive non arriva più in Teams, e i messaggi di Teams non arrivano più qui. La stanza e la sua cronologia restano qui; le persone di Teams e il bot del bridge la lasciano.',
			closed:
				'Questa stanza non è più collegata alla sua chat di Microsoft Teams: nessuna persona di Twake Chat partecipa più a quella chat tramite un collegamento con Teams. Ciò che vi si scrive non arriva più in Teams, e i messaggi di Teams non arrivano più qui. Le persone di Teams e il bot del bridge la lasciano, così come le persone il cui collegamento è terminato. Per riprendere questa chat in Twake Chat, colleghi di nuovo il Suo account Teams inviando «link» al bot del bridge: si aprirà in una nuova stanza.',
			closedAfterRemoval:
				'Questa stanza non è più collegata alla sua chat di Microsoft Teams: nessuna persona di Twake Chat fa più parte di quella chat in Teams. Ciò che vi si scrive non arriva più in Teams, e i messaggi di Teams non arrivano più qui. Le persone di Teams e il bot del bridge la lasciano; la stanza e la sua cronologia restano qui. Per riprendere questa chat, chieda a qualcuno della chat di Teams di aggiungerLa di nuovo: si aprirà in una nuova stanza con il suo prossimo messaggio. Può anche aprire un’altra chat inviando «chat <e-mail>» al bot del bridge.'
		}
	}
};
