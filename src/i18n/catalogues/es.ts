import type { LinkKind } from '../../notices.js';
import type { Catalogue } from '../catalogue.js';
import { APP_NAME, SCRIPT_NAME } from '../names.js';

const SIGN_IN_URL_SENT = 'la dirección de inicio de sesión que el bot del puente le envió';
const RETRY = `Vuelva a abrir ${SIGN_IN_URL_SENT}.`;

const ACCOUNT_KINDS: Readonly<Record<LinkKind, string>> = {
	guest: 'cuenta de invitado',
	licensed: 'cuenta con licencia'
};

// The reader is addressed as usted. Where Microsoft has a word, the page uses it as the Microsoft
// Entra pages in Spanish do (docs/research/2026-12-21-entra-labels-in-seven-languages.md):
// inquilino, cuenta de invitado, consentimiento. The steps give the label of the Microsoft Entra
// admin center in Spanish, then in English in brackets, since an admin may run the center in
// English.
export const SPANISH: Catalogue = {
	common: {
		backToTwakeChat: 'Volver a Twake Chat',
		labelled: (label, value) => `${label}: ${value}`
	},
	connection: {
		connectTitle: 'Conectar su inquilino de Microsoft 365',
		connectIntro: (organization, rolePhrase) =>
			`${organization} le pide que conecte su inquilino de Microsoft 365 al Twake Chat de la organización, ${rolePhrase}.`,
		rolePhrase: { home: 'como inquilino de origen', partner: 'como inquilino asociado' },
		roleExplanation: {
			home: 'El inquilino de origen es el propio inquilino de Microsoft 365 de la organización, donde las personas que han pasado a Twake Chat conservan una cuenta de Teams con licencia.',
			partner:
				'Un inquilino asociado es el inquilino de Microsoft 365 de organizaciones asociadas que siguen en Teams: las personas de la organización chatean con ellas desde Twake Chat, mediante cuentas de invitado en su inquilino.'
		},
		permissionsTitle: `Lo que la aplicación ${APP_NAME} puede hacer en su inquilino`,
		permissionsIntro:
			'Usted da su consentimiento, en la página de Microsoft, a estos permisos, todos delegados: la aplicación solo actúa en nombre de una cuenta que inicia sesión en ella. Una vez conectado su inquilino, esta página le explica cómo limitarla a las cuentas que usted le asigne.',
		permissions: {
			'User.Read':
				'Leer el perfil de la cuenta que inicia sesión: su identificador, su tipo, su dirección de correo electrónico y su organización.',
			offline_access:
				'Mantener la sesión iniciada, para que la vinculación de una cuenta sobreviva a su primer inicio de sesión.',
			'Chat.Read':
				'Leer los mensajes y los miembros de los chats de Teams de las cuentas vinculadas, y suscribirse a sus notificaciones de cambios.',
			'ChatMessage.Send':
				'Enviar a Teams los mensajes que las cuentas vinculadas escriben en Twake Chat.',
			'Chat.Create': 'Abrir chats de Teams para las cuentas vinculadas.',
			'ChatMember.ReadWrite':
				'Agregar y quitar los miembros de los chats de grupo de las cuentas vinculadas.'
		},
		nextTitle: 'Qué ocurre a continuación',
		next: [
			'Usted inicia sesión en la página de Microsoft, como administrador de su inquilino, y da su consentimiento para todo el inquilino.',
			'Usted inicia sesión una vez más, con la misma cuenta, para que leamos el nombre y los dominios de su inquilino: ese inicio de sesión solo pide leer su perfil, y no se guarda ningún token.',
			'A continuación, esta página le indica lo que queda por hacer en su inquilino.'
		],
		peopleByHand:
			'Lo que queda por hacer en su inquilino se refiere a las cuentas de las personas que la organización ha elegido para él, con estas direcciones de correo electrónico:',
		continueLabel: 'Continuar con Microsoft',
		validity: (expiresAt, formats) =>
			`Esta URL de conexión solo puede utilizarse una vez y caduca el ${formats.date(expiresAt)}.`,
		connectedTitle: 'Inquilino conectado',
		connectedIntro: (tenant, organization, rolePhrase) =>
			`El inquilino ${tenant} está conectado al Twake Chat de ${organization}, ${rolePhrase}.`,
		progress: {
			starting: 'El puente de la organización se está iniciando, lo que tarda unos minutos.',
			restarting:
				'El puente de la organización se reinicia con su inquilino, lo que tarda unos segundos.',
			waiting:
				'El puente de la organización se iniciará cuando se conecte el inquilino de origen de la organización.'
		},
		leftTitle: 'Lo que queda por hacer en su inquilino',
		leftIntro:
			'Mientras no exija la asignación, Microsoft deja que todas las cuentas de su inquilino inicien sesión en la aplicación: siga estos pasos ahora, para que solo la usen las cuentas correspondientes.',
		requireAssignmentStep: `Exigir la asignación: en el Centro de administración de Microsoft Entra, en Aplicaciones empresariales (Enterprise applications), abra ${APP_NAME} y, a continuación, seleccione Propiedades (Properties); establezca la opción «¿Asignación necesaria?» («Assignment required?») en Sí y guarde. Los usuarios y las demás aplicaciones deberán entonces estar asignados a la aplicación antes de poder usarla.`,
		assignStep:
			'Asignar las cuentas correspondientes, y solo ellas: en Usuarios y grupos (Users and groups), seleccione Agregar usuario o grupo (Add user/group), elija cada cuenta y seleccione Asignar (Assign).',
		inviteStep:
			'Invitar a las cuentas de invitado: en Usuarios (Users), seleccione Nuevo usuario (New user) y, a continuación, Invitar usuario externo (Invite external user), con la dirección de correo electrónico que la organización le da para cada persona. Cada persona recibe una invitación por correo electrónico y la acepta.',
		assignGuestsStep:
			'Asignar las cuentas de invitado a la aplicación: en Usuarios y grupos (Users and groups), seleccione Agregar usuario o grupo (Add user/group), elija cada cuenta de invitado y seleccione Asignar (Assign).',
		script: (appId) =>
			`Para un inquilino asociado, un script hace todo esto con un solo comando, cuentas de invitado incluidas: ${SCRIPT_NAME}, que puede darle la organización. Su parámetro AppId es ${appId}.`,
		optional: {
			title: 'Permisos opcionales',
			intro: `El puente funciona sin ellos. Un permiso que usted marca se suma a los que la aplicación ${APP_NAME} tiene para todas las cuentas de su inquilino, y no se quita ninguno.`,
			grantNote:
				'Si marca una casilla, la página de consentimiento de Microsoft también enumera DelegatedPermissionGrant.ReadWrite.All: la sesión lo necesita para añadir un permiso a la aplicación.',
			unticked:
				'Una casilla sin marcar no añade nada. Podrá dar el permiso más tarde, con una URL de actualización que la organización le enviará.',
			given: (list) => `Ya concedidos, según el último registro de la plataforma: ${list}.`,
			consents: {
				files: {
					label: 'Archivos adjuntos en Teams',
					name: 'archivos',
					text: 'Permite al puente leer los archivos que las personas adjuntan a sus mensajes de Teams y transmitirlos a Twake Chat. Sin él, Twake Chat solo muestra el nombre del archivo. El permiso cubre todos los archivos que la cuenta vinculada puede abrir; el puente solo lee los que adjunta un mensaje.'
				},
				photos: {
					label: 'Fotos de perfil',
					name: 'fotos',
					text: 'Permite al puente mostrar la foto de perfil de cada persona de Teams como avatar en Twake Chat. Sin él, el avatar es una letra. Una foto puede tardar un día en aparecer. El permiso en sí da acceso al perfil básico de todas las cuentas de su inquilino (nombre, dirección de correo electrónico y foto); el puente solo lee las fotos.'
				},
				edits: {
					label: 'Modificaciones y eliminaciones hechas en Twake Chat',
					name: 'modificaciones y eliminaciones',
					text: 'Permite al puente modificar o eliminar en Teams un mensaje que su autor modifica o elimina en Twake Chat. Sin él, el mensaje se queda como está en Teams, y el bot se lo dice a su autor. El permiso cubre la lectura y la escritura en todos los chats que la cuenta vinculada puede abrir; el puente solo modifica y elimina los mensajes de la persona que hace el cambio.'
				}
			}
		},
		setup: {
			title: 'Lo que la plataforma hace además en su inquilino',
			intro: `Una vez que usted da su consentimiento, la plataforma también prepara su inquilino, en su propia sesión: añade la aplicación ${APP_NAME} a su inquilino, le concede los seis permisos de abajo para todas las cuentas de su inquilino, luego elimina de su inquilino su aplicación de incorporación y no conserva ningún token.`,
			homeIntro: `En el inquilino de origen de la organización, la plataforma también asigna la aplicación a las cuentas de las personas de la lista de permitidos de la organización, que encuentra por su dirección de correo electrónico, y luego exige la asignación, para que solo esas cuentas puedan iniciar sesión en ella.`,
			partnerIntro: `En un inquilino asociado, la plataforma también invita una cuenta de invitado para cada persona de la lista de permitidos de la organización cuya entrada nombra su inquilino, con la dirección de correo electrónico de su entrada y con su nombre en el directorio de la organización, sin el correo de invitación de Microsoft. Después asigna la aplicación a esas cuentas y exige la asignación, para que solo ellas puedan iniciar sesión en ella. No crea ningún equipo ni añade ninguna cuenta de invitado a uno. Si su inquilino limita quién puede invitar a invitados, su cuenta necesita además el rol Invitador de invitados (Guest Inviter) o Administrador de usuarios (User Administrator) de Microsoft Entra; de lo contrario, Microsoft rechaza las invitaciones, y la página que sigue a la preparación lo dice.`,
			peopleIntro: {
				home: `La organización ha elegido a estas personas para su inquilino. La sesión busca la cuenta de cada una con la dirección de correo electrónico indicada y la asigna a la aplicación ${APP_NAME}, para que la persona pueda iniciar sesión en ella:`,
				partner: `La organización ha elegido a estas personas para su inquilino. La sesión busca la cuenta de invitado de cada una con la dirección de correo electrónico indicada, invita una donde su inquilino no tiene ninguna, y la asigna a la aplicación ${APP_NAME}, para que la persona pueda iniciar sesión en ella:`
			},
			roles:
				'Su cuenta necesita el rol de Administrador de aplicaciones en la nube (Cloud Application Administrator) o de Administrador de aplicaciones (Application Administrator) de Microsoft Entra. No necesita ninguna licencia de Teams.',
			onboardingTitle: `Lo que la aplicación de incorporación ${APP_NAME} puede hacer en su inquilino`,
			onboardingIntro:
				'Microsoft le muestra estos permisos en su página de consentimiento, que usted acepta solo para su propia cuenta. Todos son delegados: la aplicación solo actúa en su nombre, con los derechos que le dan sus roles.',
			onboardingPermissions: {
				'User.Read': 'Leer su perfil, y el nombre y los dominios de su organización.',
				'User.ReadBasic.All':
					'Encontrar una cuenta de su inquilino por su dirección de correo electrónico.',
				'Application.Read.All':
					'Leer las aplicaciones de su inquilino, para encontrar la del puente y leer los permisos que se le han concedido.',
				'Application.ReadWrite.All': `Añadir la aplicación ${APP_NAME} a su inquilino y eliminar de él la aplicación de incorporación.`,
				'AppRoleAssignment.ReadWrite.All': `Asignar cuentas a la aplicación ${APP_NAME}.`,
				'DelegatedPermissionGrant.ReadWrite.All': `Conceder a la aplicación ${APP_NAME} sus permisos para todas las cuentas de su inquilino.`,
				'User.Invite.All':
					'Invitar a su inquilino las cuentas de invitado de las personas de la lista de permitidos, solo en un inquilino asociado.',
				'User.DeleteRestore.All':
					'Eliminar las cuentas de invitado que la preparación creó para las personas que se han ido, si marca la casilla correspondiente, solo en un inquilino asociado.'
			},
			grantTitle: `Lo que la plataforma concede a la aplicación ${APP_NAME}`,
			grantIntro:
				'Microsoft no le muestra esta concesión, que la plataforma hace ella misma cuando usted ha dado su consentimiento a la aplicación de incorporación. La aplicación recibe estos seis permisos, para todas las cuentas de su inquilino:',
			next: [
				'Usted inicia sesión en la página de Microsoft, como administrador de su inquilino, y acepta los permisos de la aplicación de incorporación solo para su propia cuenta. Deje sin marcar la casilla para toda su organización, si Microsoft la muestra: la sesión funciona de las dos maneras.',
				'La plataforma lee el nombre y los dominios de su inquilino, le añade la aplicación, le concede sus permisos y elimina de su inquilino la aplicación de incorporación. No conserva ningún token.',
				'Esta página dice luego lo que se hizo y lo que queda por hacer en su inquilino.'
			],
			byHand:
				'Si rechaza la aplicación de incorporación, aun así puede conectar su inquilino: usted mismo da su consentimiento a la aplicación en la página de Microsoft, como antes, y prepara su inquilino a mano.',
			byHandLabel: 'Conectar sin la preparación',
			declinedMessage:
				'Microsoft no ha dado el consentimiento a la aplicación de incorporación, así que la plataforma no ha preparado nada en su inquilino. Vuelva a abrir la URL de conexión para empezar de nuevo: sigue funcionando.',
			missingRole:
				'Si la página de Microsoft pedía la aprobación de un administrador, la cuenta con la que inició sesión no tiene el rol que necesita la sesión.',
			declinedByHand: `También puede conectar su inquilino sin la aplicación de incorporación: dé su consentimiento a la aplicación ${APP_NAME} en la página de Microsoft y luego prepare su inquilino a mano.`,
			declinedLabel: `Dar el consentimiento a la aplicación ${APP_NAME}`,
			done: `La aplicación ${APP_NAME} está en su inquilino y tiene en él sus seis permisos para todas las cuentas de su inquilino. La plataforma eliminó de su inquilino su aplicación de incorporación y no conservó ningún token.`,
			incomplete: {
				application: `La plataforma no pudo añadir la aplicación ${APP_NAME} a su inquilino: Microsoft la rechazó o no respondió. Dé su consentimiento a la aplicación en la página de Microsoft, como dice la guía, y haga luego los pasos de abajo.`,
				grant: `La plataforma añadió la aplicación ${APP_NAME} a su inquilino, pero no pudo concederle sus permisos: Microsoft lo rechazó o no respondió. Dé su consentimiento a la aplicación en la página de Microsoft, como dice la guía, y haga luego los pasos de abajo.`,
				invitation: `La plataforma no invitó una cuenta de invitado para cada persona afectada: Microsoft rechazó una llamada o no respondió, o las personas que nombra esta página tienen una dirección de correo electrónico de uno de los dominios propios de su inquilino, o que llevan varias cuentas. Invite usted mismo las cuentas de invitado afectadas, como dicen los pasos de abajo.`,
				assignment: `La plataforma no asignó la aplicación a todas las cuentas correspondientes: Microsoft rechazó una llamada o no respondió, o las personas que esta página nombra no tienen ninguna cuenta en su dirección, o tienen varias. Asigne usted mismo las cuentas correspondientes, como dicen los pasos de abajo.`,
				deletion: `La plataforma no eliminó todas las cuentas de invitado de las personas que se han ido: Microsoft rechazó una llamada o no respondió. Elimínelas usted mismo en el centro de administración de Microsoft Entra, en Usuarios (Users), o abra la URL de actualización que figura más abajo cuando su cuenta tenga el rol Administrador de usuarios o Privileged Authentication Administrator.`,
				requirement: `La plataforma no exigió la asignación en la aplicación, de modo que todas las cuentas de su inquilino aún pueden iniciar sesión en ella. Exíjala usted mismo, como dicen los pasos de abajo, una vez asignadas las cuentas correspondientes.`,
				cleanup: `La plataforma no pudo eliminar su aplicación de incorporación de su inquilino. Elimine usted mismo la aplicación empresarial llamada ${APP_NAME} onboarding: en el centro de administración de Microsoft Entra, en Aplicaciones empresariales (Enterprise applications).`
			},
			progress: {
				title: `Preparación de su inquilino`,
				unfinishedTitle: `Preparación por terminar`,
				stoppedTitle: `Preparación detenida`,
				leftAgain: (steps) =>
					`Como la sesión anterior, y por el mismo motivo, esta sesión no pudo terminar ${steps.length > 1 ? 'estos pasos' : 'este paso'}: ${steps.map((step) => `«${step}»`).join(', ')}.`,
				leftAgainRole: `Cada nueva sesión se detendrá también ahí mientras la cuenta con la que inició sesión no tenga uno de los roles indicados abajo.`,
				running: `La plataforma está preparando su inquilino, en su sesión. Esta página se actualiza sola cada pocos segundos mientras dura la preparación: actualícela usted mismo si no lo hace.`,
				stepsTitle: `Los pasos de la preparación`,
				steps: {
					application: `Añadir la aplicación ${APP_NAME} a su inquilino`,
					grant: `Conceder a la aplicación ${APP_NAME} sus seis permisos para todas las cuentas de su inquilino`,
					invitation: `Invitar una cuenta de invitado para cada persona de la lista de permitidos`,
					assignment: `Asignar la aplicación a las cuentas de las personas de la lista de permitidos`,
					deletion: `Eliminar las cuentas de invitado de las personas que se han ido`,
					requirement: `Exigir la asignación para iniciar sesión en la aplicación`,
					cleanup: `Eliminar de su inquilino la aplicación de incorporación`
				},
				states: {
					waiting: `En espera`,
					running: `En curso`,
					done: `Hecho`,
					nobody: `Nadie por ahora`,
					left: `Pendiente`
				},
				invited: (count) => `Cuentas de invitado invitadas: ${count}.`,
				assigned: (count, named) => `Cuentas asignadas: ${count} de ${named}.`,
				unassigned: (count) => `Asignaciones quitadas a las personas que se han ido: ${count}.`,
				kept: (count) =>
					`Cuentas de personas que se han ido y que siguen asignadas por ahora: ${count}. O bien la lista de permitidos de otra organización aún las nombra, o bien la cuenta de la misma persona con su nueva dirección aún no está lista.`,
				deleted: (count) => `Cuentas de invitado eliminadas: ${count}.`,
				guestsKept: (count) =>
					`Cuentas de invitado conservadas: ${count}. O bien la lista de permitidos de otra organización aún las nombra, o bien su persona ha vuelto, o bien su asignación no se quitó.`,
				optionalHeld: (list) =>
					`Permisos opcionales que la aplicación tiene en su inquilino: ${list}.`,
				optionalMissing: (list) =>
					`Permisos opcionales que la aplicación no tiene, según el último registro de la plataforma: ${list}. El puente funciona sin ellos; podrá darlos más tarde, con una URL de actualización que la organización le enviará.`,
				peopleTitle: `Personas a las que la plataforma no pudo asignar`,
				peopleIntro: `La plataforma no encontró ninguna cuenta, o encontró varias, en la dirección de correo electrónico de estas personas de la lista de permitidos, y no les asignó ninguna. Corrija la dirección en la lista de permitidos o la cuenta, y asigne después la cuenta usted mismo, como dicen los pasos de abajo.`,
				peopleReasons: {
					'no account': `ninguna cuenta en esta dirección`,
					'several accounts': `varias cuentas en esta dirección`,
					'own domain': `ninguna cuenta en esta dirección, que es de uno de los dominios propios de su inquilino: no se crea ninguna cuenta de invitado para ella`,
					'invalid address': `Microsoft no acepta esta dirección para una cuenta de invitado (un signo más, por ejemplo): no se crea ninguna cuenta de invitado para ella`
				},
				nextTitle: `Qué viene después`,
				nobody: {
					home: `Todavía ninguna persona de la lista de permitidos de la organización está vinculada a su inquilino: por ahora no tiene nada que hacer. Cuando la organización haya añadido personas, le enviará una URL de actualización. Ábrala e inicie sesión con la misma cuenta: la sesión asignará las cuentas de esas personas a la aplicación.`,
					partner: `Todavía ninguna persona de la lista de permitidos de la organización está vinculada a su inquilino: por ahora no tiene nada que hacer. Cuando la organización haya añadido personas, le enviará una URL de actualización. Ábrala e inicie sesión con la misma cuenta: la sesión invitará una cuenta de invitado para cada una de esas personas y la asignará a la aplicación.`
				},
				nobodyUntilThen: `Hasta entonces, solo puede iniciar sesión en la aplicación una cuenta que ya tenga asignada, o un Global Administrator.`,
				nextByHandTitle: `O añadirlas a mano`,
				nextByHandIntro: `Sin una URL de actualización, siga estos pasos para cada persona que la organización añada:`,
				refusals: {
					'guest invite settings': `Microsoft rechazó invitar las cuentas de invitado: la configuración de la invitación de usuarios (Guest invite settings) de su inquilino, o los roles de la cuenta con la que inició sesión, no lo permiten. En el centro de administración de Microsoft Entra, en Entra ID, External Identities, Configuración de colaboración externa (External collaboration settings), «Configuración de la invitación de usuarios» decide quién puede invitar a invitados: debe permitirlo a su cuenta, o su cuenta debe tener el rol Invitador de invitados (Guest Inviter) o Administrador de usuarios (User Administrator). Un cambio de esta configuración puede tardar de 15 a 60 minutos en aplicarse.`,
					'cross-tenant access settings': `Microsoft rechazó invitar una cuenta de invitado por la configuración de acceso entre inquilinos (Cross-tenant access settings) de su inquilino: debe permitir la colaboración B2B con la organización de la persona invitada, y el administrador de esa organización también debe permitirla. En el centro de administración de Microsoft Entra, en Entra ID, External Identities, revise la configuración de acceso entre inquilinos.`,
					other: `Microsoft rechazó invitar una cuenta de invitado y no dijo por qué. Suele deberse a un valor de su inquilino. En el centro de administración de Microsoft Entra, en Entra ID, External Identities, revise la configuración de colaboración externa (External collaboration settings: «Configuración de la invitación de usuarios» (Guest invite settings) decide quién puede invitar a invitados, y «Restricciones de colaboración» (Collaboration restrictions) permite o deniega invitaciones a dominios) y la configuración de acceso entre inquilinos (Cross-tenant access settings). Su cuenta también puede necesitar el rol Invitador de invitados (Guest Inviter) o Administrador de usuarios (User Administrator).`
				},
				roleNames: {
					'Cloud Application Administrator':
						'Administrador de aplicaciones en la nube (Cloud Application Administrator)',
					'Application Administrator': 'Administrador de aplicaciones (Application Administrator)',
					'Privileged Role Administrator': 'Privileged Role Administrator',
					'User Administrator': 'Administrador de usuarios (User Administrator)',
					'Privileged Authentication Administrator': 'Privileged Authentication Administrator',
					'Guest Inviter': 'Invitador de invitados (Guest Inviter)'
				},
				rolesTitle: `Roles que necesitan estos pasos`,
				rolesIntro: `Microsoft rechazó estos pasos, como lo hace cuando falta un rol a la cuenta con la que inició sesión.`,
				rolesWhere: `En el centro de administración de Microsoft Entra, en Usuarios (Users), abra esa cuenta y luego Roles asignados (Assigned roles). Un Privileged Role Administrator o un Global Administrator puede añadir ahí uno de los roles indicados para cada paso:`,
				finishTitle: `Para terminar`,
				finishWait: `Espere unos minutos, hasta que Microsoft aplique el rol.`,
				finishOpen: `Abra esta URL de actualización e inicie sesión con la misma cuenta:`,
				finishOnceMended: `Una vez resuelto lo que detuvo los pasos, abra esta URL de actualización:`,
				finishTerms: (expiresAt, formats) =>
					`Esta URL solo puede utilizarse una vez y caduca el ${formats.date(expiresAt)}, y su sesión solo hace los pasos que quedan. Guárdela para usted.`,
				finishWho: `Un administrador de su inquilino que tenga ese rol y el rol Administrador de aplicaciones en la nube (Cloud Application Administrator) o Administrador de aplicaciones (Application Administrator), o un Global Administrator, puede abrirla en su lugar: ese rol no basta por sí solo para que su titular dé su consentimiento a la aplicación de incorporación.`,
				finishByHandTitle: `O terminar a mano`,
				interrupted: `La plataforma se detuvo mientras preparaba su inquilino. Los pasos de arriba muestran lo que hizo antes: haga usted mismo los demás, como dicen los pasos de abajo, y elimine la aplicación de incorporación si aún está en su inquilino.`,
				bridgeRemoved: `La organización eliminó su puente mientras la plataforma preparaba su inquilino, así que la plataforma se detuvo. Los pasos de arriba muestran lo que hizo antes: eso sigue en su inquilino hasta que usted lo quite, como dice la guía.`,
				elsewhereTitle: `Página no disponible`,
				elsewhereMessage: `Esta página es para el navegador que inició la preparación, y solo durante poco tiempo. Ábrala en ese navegador; si ese tiempo ha pasado, pregunte a la persona que le envió la URL de conexión.`
			}
		},
		update: {
			title: 'Actualizar su inquilino de Microsoft 365',
			intro: (organization, rolePhrase) =>
				`${organization} le pide que aplique los cambios pendientes en su inquilino de Microsoft 365, que está conectado al Twake Chat de la organización, ${rolePhrase}.`,
			changesTitle: 'Cambios pendientes en su inquilino',
			changesIntro: {
				home: `Desde la preparación de su inquilino, la organización ha añadido a estas personas a su lista de permitidos. La sesión busca la cuenta de cada una con la dirección de correo electrónico indicada y la asigna a la aplicación ${APP_NAME}, para que la persona pueda iniciar sesión en ella:`,
				partner: `Desde la preparación de su inquilino, la organización ha añadido a estas personas a su lista de permitidos. La sesión busca la cuenta de invitado de cada una con la dirección de correo electrónico indicada, invita una donde su inquilino no tiene ninguna, y la asigna a la aplicación ${APP_NAME}, para que la persona pueda iniciar sesión en ella. Si su inquilino limita quién puede invitar a invitados, su cuenta necesita además el rol Invitador de invitados (Guest Inviter) o Administrador de usuarios (User Administrator) de Microsoft Entra:`
			},
			leftIntro: `Desde la preparación de su inquilino, la organización ha quitado a estas personas de su lista de permitidos, o su entrada ya no nombra su inquilino, o su dirección ha cambiado. La sesión quita la asignación a la aplicación ${APP_NAME} de la cuenta de cada dirección de correo electrónico indicada, para que esa cuenta ya no abra el puente. Deja una cuenta asignada donde la cuenta de la misma persona con su nueva dirección aún no está lista:`,
			deleteTitle: 'Cuentas de invitado de las personas que se han ido',
			deleteIntro:
				'La preparación creó estas cuentas de invitado en su inquilino para personas que la lista de permitidos de la organización ya no nombra para él en estas direcciones:',
			deleteLabel: 'Eliminar también estas cuentas de invitado en esta sesión',
			deleteNote:
				'Teams muestra entonces «Unknown User» (usuario desconocido) en lugar de su nombre en los chats anteriores, de forma definitiva. La persona también pierde cualquier otro acceso que su inquilino diera a esta cuenta, por ejemplo a equipos y a archivos. Microsoft conserva una cuenta eliminada durante 30 días, y en ese plazo su inquilino puede restaurarla. Eliminar una cuenta requiere el rol Administrador de usuarios (User Administrator) o Privileged Authentication Administrator de Microsoft Entra. Si marca la casilla, la sesión también pide a Microsoft el permiso User.DeleteRestore.All, que muestra su página de consentimiento.',
			deleteUnticked:
				'Si la deja sin marcar, la casilla no elimina nada: estas cuentas de invitado siguen en su inquilino, y una URL de actualización vuelve a ofrecerlas.',
			deleteOthers: 'La sesión no elimina ninguna de las demás cuentas indicadas arriba.',
			deleteChanged:
				'Esta lista cambió mientras la página estaba abierta. Vuelva a leerla antes de marcar la casilla.',
			deleteGone:
				'Ya no queda ninguna cuenta de invitado que eliminar: la lista cambió mientras la página estaba abierta.',
			ticksCleared: 'Ya no hay ninguna casilla marcada: marque de nuevo las que quiera.',
			noChanges:
				'No hay ningún cambio pendiente: la sesión solo comprueba que su inquilino está como lo pide la lista de permitidos de la organización, y después elimina de su inquilino su aplicación de incorporación.',
			againTitle: 'Por qué Microsoft le vuelve a pedir su consentimiento',
			again:
				'Cada sesión elimina de su inquilino la aplicación de incorporación al terminar, para que no quede nada de ella. Por eso Microsoft vuelve a mostrar su página de consentimiento, que usted acepta solo para su propia cuenta. Solo pide los permisos que necesitan los cambios de arriba.',
			apply:
				'La plataforma aplica los cambios de arriba a su inquilino, elimina de su inquilino la aplicación de incorporación y no conserva ningún token.',
			validity: (expiresAt, formats) =>
				`Esta URL de actualización solo puede utilizarse una vez y caduca el ${formats.date(expiresAt)}.`,
			done: `La plataforma aplicó los cambios pendientes en su inquilino. Luego eliminó de su inquilino su aplicación de incorporación y no conservó ningún token.`
		},
		failures: {
			unknown: {
				title: 'URL de conexión desconocida',
				message:
					'Esta URL de conexión no corresponde a ninguna conexión en curso. Pida una nueva a la persona que se la envió.'
			},
			used: {
				title: 'URL de conexión ya utilizada',
				message:
					'Esta URL de conexión ya se ha utilizado: solo puede utilizarse una vez. Si la utilizó usted, su inquilino está conectado; de lo contrario, pida una nueva a la persona que se la envió.'
			},
			expired: {
				title: 'URL de conexión caducada',
				message: 'Esta URL de conexión ha caducado. Pida una nueva a la persona que se la envió.'
			},
			revoked: {
				title: 'URL de conexión revocada',
				message:
					'Esta URL de conexión ha sido revocada: ya no puede conectar ningún inquilino. Pida una nueva a la persona que se la envió.'
			},
			'step expired': {
				title: 'Paso caducado',
				message:
					'Este paso de la conexión ha caducado o ya se ha utilizado. Vuelva a abrir la URL de conexión: le dirá si su inquilino está conectado, o le dejará empezar de nuevo.'
			},
			'other browser': {
				title: 'Otro navegador',
				message:
					'Esta respuesta de Microsoft ha llegado a un navegador distinto del que inició la conexión: no hay ningún inquilino conectado. Vuelva a abrir la URL de conexión, en un solo navegador, y recorra todas las páginas de principio a fin.'
			},
			'bridge unavailable': {
				title: 'Conexión no disponible por el momento',
				message:
					'El puente de la organización no puede recibir un inquilino por el momento. Vuelva a abrir la URL de conexión dentro de unos minutos, o pregunte a la persona que se la envió.'
			},
			'home tenant exists': {
				title: 'Inquilino de origen ya conectado',
				message:
					'La organización ya tiene un inquilino de origen: esta URL de conexión ya no puede conectar el suyo. Pregunte a la persona que se la envió.'
			},
			'consent refused': {
				title: 'Consentimiento no dado',
				message:
					'Microsoft no ha dado el consentimiento: no hay ningún inquilino conectado. Vuelva a abrir la URL de conexión para empezar de nuevo, con una cuenta de administrador de su inquilino.'
			},
			'sign-in refused': {
				title: 'Inicio de sesión interrumpido',
				message:
					'El inicio de sesión en su inquilino no se completó: no hay ningún inquilino conectado. Vuelva a abrir la URL de conexión para empezar de nuevo.'
			},
			'other tenant': {
				title: 'Inquilino distinto del que dio su consentimiento',
				message:
					'La cuenta que inició sesión no pertenece al inquilino que dio su consentimiento: no hay ningún inquilino conectado. Vuelva a abrir la URL de conexión para empezar de nuevo, con la misma cuenta de administrador.'
			},
			'unusable organization': {
				title: 'Inquilino ilegible',
				message:
					'Microsoft no ha dado ningún nombre ni dominio que el puente pueda usar para su inquilino: no hay ningún inquilino conectado. Pregunte a la persona que le envió esta URL de conexión.'
			},
			'already connected': {
				title: 'Inquilino ya conectado',
				message:
					'Su inquilino ya está conectado a la organización: no ha cambiado nada. Pregunte a la persona que le envió esta URL de conexión.'
			},
			'name taken': {
				title: 'Nombre ya en uso',
				message:
					'Otro inquilino de la organización tiene el nombre de su inquilino: no hay ningún inquilino conectado. Pregunte a la persona que le envió esta URL de conexión.'
			},
			'credentials rejected': {
				title: 'Conexión no posible por el momento',
				message:
					'No se pudo realizar la conexión: el problema es nuestro, y se nos ha avisado. Vuelva a abrir la URL de conexión dentro de unas horas.'
			},
			'microsoft unavailable': {
				title: 'Microsoft no responde',
				message:
					'Microsoft no ha respondido como se esperaba, o no a tiempo: no hay ningún inquilino conectado. Vuelva a abrir la URL de conexión dentro de unos minutos.'
			},
			'not connected': {
				title: 'Inquilino no conectado',
				message:
					'El puente no pudo recibir su inquilino: no hay ningún inquilino conectado. Vuelva a abrir la URL de conexión dentro de unos minutos, o pregunte a la persona que se la envió.'
			},
			'setup running': {
				title: 'Preparación en curso',
				message:
					'Se está ejecutando una preparación de su inquilino: no ha cambiado nada y la URL de actualización sigue funcionando. Espere a que termine la preparación y vuelva a abrir la URL.'
			},
			'no tenant setup': {
				title: 'Nada que actualizar',
				message:
					'La plataforma ya no prepara el inquilino al que corresponde esta URL: se desconectó o se volvió a conectar a mano. No ha cambiado nada. Pregunte a la persona que le envió esta URL.'
			}
		},
		updateFailures: {
			used: {
				title: 'URL de actualización ya utilizada',
				message:
					'Esta URL de actualización ya se ha utilizado: solo puede utilizarse una vez. Si aún hay cambios pendientes en su inquilino, pida una nueva a la persona que se la envió.'
			},
			expired: {
				title: 'URL de actualización caducada',
				message:
					'Esta URL de actualización ha caducado. Pida una nueva a la persona que se la envió.'
			},
			revoked: {
				title: 'URL de actualización revocada',
				message:
					'Esta URL de actualización ha sido revocada, así que la plataforma no ha cambiado nada en su inquilino. Pida una nueva a la persona que se la envió.'
			},
			'other browser': {
				title: 'Otro navegador',
				message:
					'Esta respuesta de Microsoft ha llegado a un navegador distinto del que inició la actualización, así que la plataforma no ha cambiado nada en su inquilino. Vuelva a abrir la URL de actualización, en un solo navegador, y recorra todas las páginas de principio a fin.'
			},
			'bridge unavailable': {
				title: 'Actualización no disponible por el momento',
				message:
					'El puente de la organización no está disponible por el momento, así que la plataforma no ha cambiado nada en su inquilino. Vuelva a abrir la URL de actualización dentro de unos minutos, o pregunte a la persona que se la envió.'
			},
			'consent refused': {
				title: 'Consentimiento no dado',
				message:
					'Microsoft no ha dado el consentimiento, así que la plataforma no ha cambiado nada en su inquilino. Vuelva a abrir la URL de actualización para empezar de nuevo, con una cuenta de administrador de su inquilino.'
			},
			'sign-in refused': {
				title: 'Inicio de sesión interrumpido',
				message:
					'El inicio de sesión en su inquilino no se completó, así que la plataforma no ha cambiado nada en él. Vuelva a abrir la URL de actualización para empezar de nuevo.'
			},
			'other tenant': {
				title: 'Inquilino distinto del de esta URL',
				message:
					'La cuenta que inició sesión no pertenece al inquilino al que corresponde esta URL, así que la plataforma no ha cambiado nada. Vuelva a abrir la URL de actualización e inicie sesión con una cuenta de administrador del inquilino correspondiente.'
			},
			'credentials rejected': {
				title: 'Actualización no posible por el momento',
				message:
					'No se pudo realizar la actualización: el problema es nuestro, y se nos ha avisado. La plataforma no ha cambiado nada en su inquilino. Vuelva a abrir la URL de actualización dentro de unas horas.'
			},
			'microsoft unavailable': {
				title: 'Microsoft no responde',
				message:
					'Microsoft no ha respondido como se esperaba, o no a tiempo, así que la plataforma no ha cambiado nada en su inquilino. Vuelva a abrir la URL de actualización dentro de unos minutos.'
			}
		}
	},
	signIn: {
		unknownUrl: {
			title: 'Dirección de inicio de sesión desconocida',
			message:
				'Esta dirección de inicio de sesión no es válida. Envíe «link» al bot del puente para recibir las que le corresponden.'
		},
		failed: {
			title: 'Inicio de sesión no posible por el momento',
			message:
				'El puente no pudo procesar su inicio de sesión. Vuelva a abrir la dirección de inicio de sesión dentro de unos minutos.'
		},
		noDoublePuppet: {
			title: 'Vinculación todavía no posible',
			message:
				'El puente debe poder publicar en Twake Chat, con su cuenta, los mensajes que usted escribe en Teams, y su cuenta todavía no se lo permite: el administrador del puente debe terminar la configuración. Vuelva a abrir esta dirección de inicio de sesión cuando haya terminado.'
		},
		linkedUrl: (tenant) => ({
			title: 'Cuenta ya vinculada',
			message: `Su cuenta de Teams en ${tenant} ya está vinculada: esta dirección ya no sirve para iniciar sesión.`
		}),
		otherAccount: (accountEmail) => ({
			title: 'Cuenta rechazada',
			message: `Inició sesión con la cuenta ${accountEmail}, pero la dirección de correo electrónico de su entrada en la lista de permitidos del puente es otra: no se ha hecho ninguna vinculación. Si esta cuenta es suya, pida al administrador de su organización que sustituya esa dirección por la de esta cuenta. Después, vuelva a abrir ${SIGN_IN_URL_SENT}: se vinculará esta cuenta. De lo contrario, vuelva a abrir ${SIGN_IN_URL_SENT} e inicie sesión con la dirección de correo electrónico que propone la página.`
		}),
		linked: (tenant) => ({
			title: 'Cuenta vinculada',
			message: `Su cuenta de Teams en ${tenant} está vinculada. El bot del puente se lo confirma en Twake Chat.`
		}),
		expired: {
			title: 'Inicio de sesión caducado',
			message: `Este inicio de sesión ha caducado o ya se ha utilizado. ${RETRY}`
		},
		notCompleted: (tenant) => ({
			title: 'Inicio de sesión interrumpido',
			message: `El inicio de sesión en ${tenant} no se completó. ${RETRY}`
		}),
		notOnAllowlist: {
			title: 'Vinculación no posible',
			message:
				'Su cuenta ya no está en la lista de permitidos del puente: pida al administrador del puente que la agregue.'
		},
		notConfirmed: (tenant) => ({
			title: 'Inicio de sesión no confirmado',
			message: `Microsoft no ha confirmado el inicio de sesión en ${tenant}. ${RETRY}`
		}),
		otherTenant: (tenant) => ({
			title: 'Cuenta rechazada',
			message: `Inició sesión con una cuenta de un inquilino distinto de ${tenant}: no se ha hecho ninguna vinculación. ${RETRY} Inicie sesión con la dirección de correo electrónico que propone la página.`
		}),
		alreadyLinked: (tenant) => ({
			title: 'Cuenta ya vinculada',
			message: `Su cuenta de Teams en ${tenant} ya está vinculada: no ha cambiado nada.`
		})
	},
	fileUrl: {
		noFile: {
			title: 'Archivo no encontrado',
			message:
				'No hay ningún archivo disponible en esta dirección, que puede haber caducado. Pida a la persona que le envió el archivo que se lo envíe de nuevo.'
		},
		unavailable: {
			title: 'Archivo no disponible por el momento',
			message:
				'Este archivo no está disponible por el momento. Inténtelo de nuevo dentro de unos minutos.'
		},
		fileDetails: (size, expiresAt, formats) => {
			const until = `disponible hasta el ${formats.day(expiresAt)}`;
			return size === null ? until : `${formats.size(size)}, ${until}`;
		}
	},
	poll: {
		label: 'Encuesta',
		howToAnswer: 'Para responder, escriba aquí su elección.'
	},
	platform: {
		unknownCallback: {
			title: 'Inicio de sesión desconocido',
			message:
				'Este inicio de sesión no corresponde a ningún puente. Vuelva a abrir la dirección de inicio de sesión que el bot del puente le envió.'
		},
		bridgeUnavailable: {
			title: 'Puente no disponible por el momento',
			message:
				'El puente no responde por el momento. Vuelva a abrir esta dirección dentro de unos minutos.'
		}
	},
	statements: {
		month: 'Mes',
		previousMonth: 'Mes anterior',
		noPreviousMonth: 'ninguno (primer mes)',
		organizationId: 'Identificador de la organización',
		domain: 'Dominio',
		billedInternalUsers: 'Usuarios internos facturados',
		previousBilledInternalUsers: 'Usuarios internos facturados el mes anterior',
		matrixAccount: 'Cuenta de Matrix',
		name: 'Nombre',
		hasJoined: 'Alta desde el mes anterior',
		joined: 'Altas desde el mes anterior',
		left: 'Bajas desde el mes anterior',
		yes: 'sí',
		no: 'no',
		notOver: 'Este mes no ha terminado: las cifras aún pueden cambiar.',
		noDomains: 'No se pudieron leer los dominios: su columna queda vacía.',
		noNames: 'No se pudieron leer los nombres del directorio: su columna queda vacía.'
	},
	bot: {
		portalRoomTopic:
			'Conectada a un chat de Microsoft Teams. Esta sala no está cifrada de extremo a extremo: sus mensajes salen de Twake Chat hacia Teams.',
		help: [
			'Comandos del puente de Teams:',
			'• link: envía sus direcciones de inicio de sesión, para cada inquilino sin vinculación activa',
			'• unlink [<inquilino>]: elimina su vinculación con ese inquilino, o todas sus vinculaciones',
			'• status: muestra el estado de sus vinculaciones, inquilino por inquilino',
			'• chat <correo> [<correo> ...]: abre un chat de Microsoft Teams con estas personas',
			'• add <correo>: añade a esta persona a uno de sus grupos conectados a Microsoft Teams',
			'• reopen: reabre con sus cuentas de invitado los chats de su cuenta con licencia',
			'• help: muestra esta ayuda'
		],
		unknownCommand: 'Comando desconocido. Envíe «help» para ver los comandos.',
		unencryptedDirectChat:
			'El bot del puente no puede leer los mensajes del chat directo cifrado de extremo a extremo al que lo invitó: aquí lee sus comandos. Envíe «help» para verlos.',
		linking: {
			notOnAllowlist:
				'Su cuenta no está en la lista de permitidos del puente: pida al administrador del puente que la añada.',
			signInLine: (tenant, url) => `• ${tenant}: ${url}`,
			signInOffer: {
				one: 'Para vincular su cuenta de Teams, abra la dirección de inicio de sesión del inquilino e inicie sesión:',
				several:
					'Para vincular sus cuentas de Teams, abra la dirección de inicio de sesión de cada inquilino e inicie sesión:'
			},
			microsoftAsks:
				'Microsoft le pide que inicie sesión con la cuenta de Microsoft de su organización, si tiene una, y, si no, le envía un código a su dirección de correo electrónico, que debe poder recibir correo. Si Microsoft muestra después una página en la que una organización asociada pide leer su nombre y su dirección de correo electrónico, acéptela.',
			firstSignInUrls: {
				introduction:
					'Hola, soy el bot del puente de Teams, que conecta Twake Chat con sus cuentas de Teams. Usted está en la lista de permitidos del puente: puede vincular sus cuentas. Una vez vinculada una cuenta, el puente actúa en Teams en su nombre: lee sus chats de Teams para mostrarlos aquí, envía sus mensajes a esos chats y abre otros nuevos cuando usted lo pide. Puede poner fin a una vinculación en cualquier momento enviándome «unlink».',
				validity: {
					one: 'Esta dirección de inicio de sesión sigue siendo válida mientras la cuenta no esté vinculada. Envíe «help» para ver los comandos.',
					several:
						'Estas direcciones de inicio de sesión siguen siendo válidas mientras la cuenta del inquilino no esté vinculada. Envíe «help» para ver los comandos.'
				},
				help: 'Envíe «help» para ver los comandos.'
			},
			addedSignInUrls: {
				one: 'Su acceso al puente de Teams ha cambiado. Para vincular su cuenta de Teams en el siguiente inquilino, abra su dirección de inicio de sesión e inicie sesión:',
				several:
					'Su acceso al puente de Teams ha cambiado. Para vincular sus cuentas de Teams en los siguientes inquilinos, abra la dirección de inicio de sesión de cada uno e inicie sesión:'
			},
			readySignInUrls: {
				one: 'Su acceso al siguiente inquilino está listo. Para vincular su cuenta de Teams, abra su dirección de inicio de sesión e inicie sesión:',
				several:
					'Su acceso a los siguientes inquilinos está listo. Para vincular sus cuentas de Teams, abra la dirección de inicio de sesión de cada uno e inicie sesión:'
			},
			beingPrepared: {
				announced: (tenants, formats) =>
					tenants.length > 1
						? `Su acceso a los inquilinos ${formats.list(tenants)} se está preparando: le escribiré de nuevo, con sus direcciones de inicio de sesión, en cuanto cada uno esté listo.`
						: `Su acceso al inquilino ${formats.list(tenants)} se está preparando: le escribiré de nuevo, con su dirección de inicio de sesión, en cuanto esté listo.`,
				unavailable: (tenants, formats) =>
					tenants.length > 1
						? `Su acceso a los inquilinos ${formats.list(tenants)} se está preparando: sus direcciones de inicio de sesión aún no están disponibles.`
						: `Su acceso al inquilino ${formats.list(tenants)} se está preparando: su dirección de inicio de sesión aún no está disponible.`
			},
			allLinked:
				'Cada uno de sus inquilinos ya tiene una vinculación activa: envíe «status» para verlas.',
			linkStatus: {
				title: 'Estado de sus vinculaciones:',
				none: (tenant) => `• ${tenant}: ninguna`,
				preparing: (tenant) => `• ${tenant}: ninguna por ahora, su acceso se está preparando`,
				broken: (tenant, linkKind) =>
					`• ${tenant}: rota (${ACCOUNT_KINDS[linkKind]}), envíe «link» para restablecerla`,
				active: (tenant, linkKind, { receivesEvents, otherAddress }) =>
					[
						`• ${tenant}: activa (${ACCOUNT_KINDS[linkKind]})`,
						...(otherAddress === null
							? []
							: [
									`mediante ${otherAddress}, que no es la dirección de correo electrónico de su entrada en la lista de permitidos`
								]),
						...(receivesEvents ? [] : ['sin recepción de mensajes de Teams'])
					].join(', ')
			},
			unlinked: (tenants) =>
				tenants.length > 1
					? `Vinculaciones eliminadas: ${tenants.join(', ')}. Usted sale de las salas de esos inquilinos.`
					: `Vinculación eliminada: ${tenants.join(', ')}. Usted sale de las salas de ese inquilino.`,
			linkHasOtherAddress: (tenant, accountEmail, entryEmail) =>
				`Su vinculación con ${tenant} usa la cuenta ${accountEmail}, mientras que su entrada en la lista de permitidos del puente tiene ahora la dirección de correo electrónico ${entryEmail}. Sus conversaciones continúan mediante esa cuenta: si es la correcta en ese inquilino, no tiene que hacer nada. Para pasar a la cuenta ${entryEmail}, envíe «unlink ${tenant}» y después «link»: saldrá de las salas de ese inquilino y volverá a abrir sus chats con «chat».`,
			linksEndedByAllowlist: ({ named, removed, several }, formats) => {
				const removedLabel = formats.plural(removed, {
					one: 'un inquilino retirado del puente',
					other: `${formats.count(removed)} inquilinos retirados del puente`
				});
				const list = formats.list(removed === 0 ? named : [...named, removedLabel]);
				return [
					`La lista de permitidos del puente ya no permite ${several ? 'sus vinculaciones' : 'su vinculación'} con ${list}:`,
					`${several ? 'han terminado' : 'ha terminado'}, y el puente ya no actúa en Teams en su nombre ${several ? 'en esos inquilinos' : 'en ese inquilino'}.`,
					`Usted sale de las salas de ${several ? 'esos inquilinos' : 'ese inquilino'}.`,
					'Si se trata de un error, póngase en contacto con el administrador del puente.'
				].join(' ');
			},
			bridgeRemoved:
				'El puente entre Twake Chat y Microsoft Teams se ha eliminado: ya no es posible ninguna vinculación con Teams, y el puente ya no actúa en Teams en su nombre. Sus salas conectadas a chats de Teams permanecen aquí con su historial, pero lo que se escriba en ellas ya no llega a Teams. Abandono este chat: ya no responderé a sus comandos.',
			noLink: {
				any: 'No tiene ninguna vinculación.',
				tenant: (tenant) => `No tiene ninguna vinculación con ${tenant}.`
			},
			unknownTenant: (tenants) =>
				`Ninguno de sus inquilinos tiene ese nombre. Sus inquilinos: ${tenants.join(', ')}.`,
			linked: (tenant, linkKind, email) =>
				`Vinculación establecida con ${tenant}: el puente actúa en Teams mediante su ${ACCOUNT_KINDS[linkKind]} ${email}.`,
			cannotReceiveEvents: (tenant) =>
				`${tenant}: esta cuenta de Teams no permite recibir mensajes de Teams; no llegarán a Twake Chat.`,
			linkBroken: {
				SIGN_IN_REQUIRED: (tenant) =>
					`Su vinculación con ${tenant} está rota: Microsoft ya no permite que el puente actúe mediante su cuenta de Teams. Para restablecerla, abra esta dirección de inicio de sesión e inicie sesión; los mensajes de Teams recibidos entretanto llegarán después:`,
				QUOTA_REACHED: (tenant) =>
					`Su vinculación con ${tenant} está rota: Teams se niega a enviar al puente los mensajes de sus chats de Teams, como hace cuando se alcanza una cuota de Microsoft, para su cuenta o para ${tenant}. Avise al administrador del inquilino ${tenant}; una vez liberada la cuota, abra esta dirección de inicio de sesión e inicie sesión, y los mensajes de Teams recibidos entretanto llegarán después:`,
				ACCOUNT_REFUSED: (tenant) =>
					`Su vinculación con ${tenant} está rota: Teams deniega al puente todos los chats de su cuenta, como hace con una cuenta sin licencia de Teams. Si su organización ha retirado esa licencia, envíe «reopen»: sus chats con las organizaciones asociadas continúan mediante sus cuentas de invitado en sus inquilinos. Si no, avise al administrador del inquilino ${tenant}; una vez restablecido el acceso, abra esta dirección de inicio de sesión e inicie sesión, y los mensajes de Teams recibidos entretanto llegarán después:`
			}
		},
		chats: {
			usage:
				'Indique la dirección de correo electrónico de una persona o de varias: «chat <correo> [<correo> ...]».',
			groupOpened: (emails) =>
				`El chat de grupo de Teams con ${emails} está listo: escríbales en la sala que lleva sus nombres.`,
			groupUnsupported: (emails) =>
				`El puente no puede abrir un chat de grupo de Teams con ${emails} desde Twake Chat: Teams no encuentra a una de estas personas, o no se lo permite a su cuenta. Cree el chat desde Teams y aparecerá aquí con su primer mensaje.`,
			groupUnknown: (emails) =>
				`Teams no ha confirmado la creación del chat de grupo con ${emails}: compruebe en Teams si existe. El puente no lo crea una segunda vez, para no duplicarlo.`,
			groupNoLink:
				'Ninguna de sus vinculaciones llega a todas estas personas: el puente crea un chat de grupo de Teams a través de una sola vinculación, con personas a las que esta llega. No se ha creado ningún chat. Cree el chat desde Teams y aparecerá aquí con su primer mensaje.',
			groupAllLinked: (emails) =>
				`Todas estas personas están en Twake Chat: ${emails}. Allí pueden escribirse entre sí, por lo que el puente no ha creado ningún chat de grupo de Teams.`,
			groupOpenedNoRoom: (emails) =>
				`Teams ha abierto el chat de grupo con ${emails}, pero ninguna sala está conectada a él: estas personas están todas en Twake Chat, donde pueden escribirse entre sí.`,
			opened: (email) =>
				`El chat de Teams con ${email} está listo: escríbale en la sala que lleva su nombre.`,
			unsupported: (email) =>
				`El puente no puede abrir un chat de Teams con ${email} desde Twake Chat: pida a esa persona que le escriba desde Teams y el chat aparecerá entonces aquí.`,
			failed: (email) =>
				`El puente no ha podido abrir el chat de Teams con ${email}: inténtelo de nuevo más tarde.`,
			linkBroken: (email, tenant) =>
				`El puente no ha podido abrir el chat de Teams con ${email}: su vinculación con ${tenant} está rota. Para restablecerla, abra la dirección de inicio de sesión enviada más arriba, o envíe «link» para recibir una; después, solicite de nuevo este chat.`,
			beingPrepared: (email, tenant) =>
				`El puente aún no puede abrir un chat de Teams con ${email}: su acceso al inquilino ${tenant}, al que pertenece esta dirección, se está preparando.`,
			encrypted: (email) =>
				`La sala de su chat de Teams con ${email} está cifrada de extremo a extremo: el puente ya no la retransmite.`,
			guestAccountRoom: (tenant, url) =>
				[
					`Otro chat de Teams con esta persona pasa por su cuenta de invitado en ${tenant}, en esta sala: ${url}`,
					'La sala actual sigue conectada al chat anterior, el de su cuenta con licencia.'
				].join('\n'),
			ghostInviteDeclined:
				'No se puede invitar a una persona de Microsoft Teams: para escribirle, envíe aquí «chat <correo>».'
		},
		adds: {
			usage: 'Indique la dirección de correo electrónico de una persona: «add <correo>».',
			noGroup:
				'No está en ningún grupo conectado a un chat de Microsoft Teams, así que no hay ningún grupo al que añadir a esta persona. Para crear uno, envíe «chat <correo> <correo> ...» con varias direcciones.',
			whichGroup: (email, minutes, formats) =>
				`¿A qué grupo hay que añadir a ${email}? Responda con su número en un plazo de ${formats.count(minutes)} ${formats.plural(minutes, { one: 'minuto', other: 'minutos' })}:`,
			unnamedGroup: 'un grupo sin nombre',
			openedOn: (day) => `abierto el ${day}`,
			wrongNumber: (count, formats) =>
				`Ningún grupo tiene este número: responda con un número del 1 al ${formats.count(count)}, o envíe otro comando.`,
			groupGone:
				'Este grupo ya no está conectado a un chat de Microsoft Teams. Responda con el número de otro grupo, o envíe «add <correo>» de nuevo.',
			added: (email, group) =>
				`${email} forma ahora parte del grupo${group === null ? '' : ` «${group}»`}: la persona ve los mensajes enviados a partir de ahora, no los anteriores.`,
			already: (email, group) =>
				`${email} ya forma parte del grupo${group === null ? '' : ` «${group}»`}: no hay nada que añadir.`,
			unreachable: (email) =>
				`El puente no puede añadir a ${email}: la cuenta de Teams que lo añadiría no encuentra a nadie con esta dirección. Añada a esa persona desde Teams.`,
			unsupported: (email) =>
				`Teams no ha añadido a ${email} al grupo, o no lo permite a su cuenta. Añada a esa persona desde Teams.`,
			failed: (email) =>
				`El puente no ha podido añadir a ${email} al grupo: inténtelo de nuevo más tarde.`,
			linkBroken: (email) =>
				`El puente no ha podido añadir a ${email} al grupo: su vinculación está rota. Para restablecerla, abra la dirección de inicio de sesión enviada más arriba, o envíe «link» para recibir una; después, solicite de nuevo esta incorporación.`
		},
		reopenings: {
			usage: (maxLength, formats) =>
				`Envíe «reopen» para ver los chats que sus cuentas de invitado pueden retomar. Responda después con «reopen yes», con «reopen» seguido de números o, para cambiar un mensaje, con «reopen new <texto>» o «reopen old <texto>», con un máximo de ${formats.count(maxLength)} caracteres.`,
			nothing: 'No tiene ningún chat que reabrir con una cuenta de invitado.',
			offer: {
				chats: (count, formats) =>
					count === 1
						? 'El puente puede reabrir este chat con su cuenta de invitado:'
						: `El puente puede reabrir estos ${formats.count(count)} chats con sus cuentas de invitado:`,
				later: (count, formats) =>
					`${count === 1 ? 'Queda otro' : `Quedan otros ${formats.count(count)}`}: envíe de nuevo «reopen» cuando estos estén abiertos.`,
				newMessage: (message) => `En el chat nuevo, escribirá en su nombre: «${message}»`,
				oldMessage: (message) => `Después, en el antiguo: «${message}»`,
				noOldMessage:
					'No escribirá nada en el antiguo: la vinculación de su cuenta con licencia está rota.',
				nothingSent: (minutes, formats) =>
					`Todavía no se ha enviado nada. Responda en un plazo de ${formats.count(minutes)} ${formats.plural(minutes, { one: 'minuto', other: 'minutos' })}:`,
				yes: {
					one: '• reopen yes: reabre este chat',
					several: '• reopen yes: reabre todos estos chats'
				},
				some: '• reopen 1 2: reabre solo los chats con estos números',
				newWords: '• reopen new <texto>: sustituye el mensaje del chat nuevo',
				oldWords: '• reopen old <texto>: sustituye el del antiguo',
				groups:
					'Sus chats de grupo no se retoman: pida a alguien de la organización asociada que añada a ellos su cuenta de invitado.'
			},
			lost: (chats, formats) =>
				`Ninguna de sus cuentas de invitado puede retomar: ${formats.list(chats)}.`,
			wrongNumber: (count, formats) =>
				`Uno de estos números no está en la lista: responda con números del 1 al ${formats.count(count)}, o con «reopen yes».`,
			started: (count, formats) =>
				count === 1
					? 'El puente está reabriendo este chat: le responderé cuando haya terminado.'
					: `El puente está reabriendo ${formats.count(count)} chats: le responderé cuando haya terminado.`,
			running: (left, formats) =>
				`El puente ya está reabriendo sus chats, quedan ${formats.count(left)}: le responderé cuando haya terminado.`,
			done: {
				reopened: (count, formats) =>
					count === 1
						? 'Un chat continúa con su cuenta de invitado, en su nueva sala.'
						: `${formats.count(count)} chats continúan con sus cuentas de invitado, cada uno en su nueva sala.`,
				none: 'No se ha reabierto ningún chat.',
				notTold: (chats, formats) =>
					`Reabiertos, pero su primer mensaje no ha llegado a Teams, o Teams no lo ha confirmado: ${formats.list(chats)}. Escriba en su nueva sala: nada ha avisado aún a estas personas de que el chat continúa allí.`,
				notOpened: (chats, formats) =>
					`Sin reabrir: ${formats.list(chats)}. Envíe de nuevo «reopen» para volver a intentarlo.`
			},
			unnamedChat: 'un chat sin nombre',
			others: (count, formats) => (count === 1 ? 'otro más' : `otros ${formats.count(count)}`),
			messages: {
				inNewChat:
					'Hola, a partir de ahora le escribo desde este chat: le ruego que me responda aquí.',
				inOldChat:
					'Hola, pronto dejaré de leer este chat. Acabo de escribirle en uno nuevo: le ruego que me responda allí.'
			}
		},
		messages: {
			failed: 'Este mensaje no se ha podido enviar a Teams.',
			unsupported:
				'Este mensaje no se ha enviado: su cuenta de Teams no permite que el puente envíe mensajes.',
			unknown:
				'Teams no ha confirmado este mensaje: compruebe en Teams si ha llegado. El puente no lo reenvía, para no duplicarlo.',
			linkBroken:
				'Este mensaje no se ha enviado a Teams: su vinculación está rota. Para restablecerla, abra la dirección de inicio de sesión que el bot del puente le envió, o envíele «link»; después, vuelva a enviar este mensaje.',
			linkBrokenBesideGuest: (url) =>
				[
					`Este mensaje no se ha enviado a Teams: la vinculación de su cuenta con licencia está rota. Escriba más bien a esta persona en la sala que pasa por su cuenta de invitado: ${url}`,
					'Para restablecer su vinculación, abra la dirección de inicio de sesión que el bot del puente le envió, o envíele «link».'
				].join('\n'),
			imageTooLarge: (maxMegabytes) =>
				`Esta imagen no se ha enviado a Teams: supera ${maxMegabytes} MB, el tamaño máximo que el puente puede enviar allí.`,
			fileNotSent: 'Este archivo no se ha enviado a Teams: el puente no envía archivos allí.',
			reactionNotSent: 'Su reacción a este mensaje no se ha podido transmitir a Teams.',
			reactionNotTakenBack:
				'Su reacción a este mensaje no se ha podido quitar en Teams: quítela desde Teams.',
			imagesNotShown: (count, formats) =>
				count === 1
					? 'Una imagen enviada en Teams no se ha podido transmitir: abra Teams para verla.'
					: `${formats.count(count)} imágenes enviadas en Teams no se han podido transmitir: abra Teams para verlas.`,
			filesNotShown: (names, formats) =>
				names.length === 1
					? `El archivo ${formats.list(names.map((name) => `«${name}»`))}, enviado en Teams, no se ha podido transmitir: abra Teams para verlo.`
					: `Los archivos ${formats.list(names.map((name) => `«${name}»`))}, enviados en Teams, no se han podido transmitir: abra Teams para verlos.`,
			attachmentsNotShown:
				'Un elemento de un mensaje enviado en Teams, por ejemplo una tarjeta, no se puede mostrar aquí: abra Teams para verlo.',
			textCut:
				'Un mensaje enviado en Teams es demasiado largo para mostrarse aquí entero: abra Teams para leer el final.',
			editNotSent:
				'Su modificación no se ha transmitido a Teams: sus interlocutores de Teams ven este mensaje tal como lo envió.',
			deletionNotSent:
				'Este mensaje no se ha eliminado en Teams: sus interlocutores de Teams lo siguen viendo.',
			changeTooOld:
				'Este mensaje es demasiado antiguo para que el puente lo modifique o lo elimine en Teams: si llegó a Teams, sus interlocutores de Teams lo siguen viendo tal como estaba.',
			notSent:
				'Este mensaje no se ha enviado a Teams: el puente no transmite este tipo de mensaje.',
			roomForgotten:
				'Este mensaje no se ha enviado a Teams: esta sala ya no está conectada a su chat de Teams. Escriba en la sala más reciente de este chat; si aún no existe, se abrirá con el próximo mensaje de Teams.',
			editNotShown:
				'Este mensaje se ha modificado en Teams, pero la modificación no se puede mostrar aquí: abra Teams para verla.',
			inviteRevokedGroup:
				'Invitación retirada: a esta sala solo se puede invitar a personas de Microsoft Teams o a personas vinculadas a Teams, como usted, ya que todos sus miembros participan en el chat de Teams al que está conectada. Para añadir a una persona de Teams por su dirección de correo electrónico, envíe «add <correo>» en su chat directo con el bot del puente.',
			memberAdditionUnsupported:
				'Invitación retirada: Teams no ha añadido a esta persona al chat, o no lo permite a su cuenta. Añádala desde Teams.',
			memberAdditionFailed:
				'Invitación retirada: el puente no ha podido añadir a esta persona al chat de Teams. Inténtelo de nuevo más tarde; si su vinculación está rota, restablézcala primero: abra la dirección de inicio de sesión que el bot del puente le envió, o envíele «link».',
			memberRemovalUnsupported:
				'Teams no ha quitado a esta persona del chat, o no lo permite a su cuenta: vuelve a esta sala. Quítela desde Teams.',
			memberRemovalFailed:
				'El puente no ha podido quitar a esta persona del chat de Teams: vuelve a esta sala. Inténtelo de nuevo más tarde; si su vinculación está rota, restablézcala primero: abra la dirección de inicio de sesión que el bot del puente le envió, o envíele «link».'
		},
		rooms: {
			openingNotice:
				'Esta sala está conectada a un chat de Microsoft Teams. No pasan de un lado a otro: el formato del texto, los mensajes anteriores del chat de Teams, las modificaciones y eliminaciones hechas aquí, los votos de las encuestas, los stickers y las ubicaciones, ni las tarjetas y otros elementos propios de Teams.',
			openingNoticeEditsCross:
				'Esta sala está conectada a un chat de Microsoft Teams. No pasan de un lado a otro: el formato del texto, los mensajes anteriores del chat de Teams, los votos de las encuestas, los stickers y las ubicaciones, ni las tarjetas y otros elementos propios de Teams.',
			inviteRevoked:
				'Invitación retirada: solo el puente invita a esta sala, y solo a las personas del chat de Teams al que está conectada.',
			encrypted:
				'Esta sala está ahora cifrada de extremo a extremo: el puente ya no puede leer sus mensajes y ya no retransmite este chat con Microsoft Teams, en ninguno de los dos sentidos.',
			unbridged:
				'El puente entre Twake Chat y Microsoft Teams se ha eliminado: esta sala ya no está conectada a su chat de Teams. Lo que se escriba aquí ya no llega a Teams, y los mensajes de Teams ya no llegan aquí. La sala y su historial permanecen aquí; las personas de Teams y el bot del puente la abandonan.',
			closed:
				'Esta sala ya no está conectada a su chat de Microsoft Teams: nadie de Twake Chat participa ya en ese chat mediante una vinculación con Teams. Lo que se escriba aquí ya no llega a Teams, y los mensajes de Teams ya no llegan aquí. Las personas de Teams y el bot del puente la abandonan, igual que las personas cuya vinculación ha terminado. Para retomar este chat en Twake Chat, vincule de nuevo su cuenta de Teams enviando «link» al bot del puente: se abrirá en una sala nueva.',
			closedAfterRemoval:
				'Esta sala ya no está conectada a su chat de Microsoft Teams: nadie de Twake Chat forma ya parte de ese chat en Teams. Lo que se escriba aquí ya no llega a Teams, y los mensajes de Teams ya no llegan aquí. Las personas de Teams y el bot del puente la abandonan; la sala y su historial permanecen aquí. Para retomar este chat, pida a alguien del chat de Teams que le vuelva a añadir: se abrirá en una sala nueva con su próximo mensaje. También puede abrir otro chat enviando «chat <correo>» al bot del puente.'
		}
	}
};
