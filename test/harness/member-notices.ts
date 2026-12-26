// What the bridge bot says, in French, the bridge's language by default, of the invites and the
// removals of a group's portal room.

export const INVITE_REVOKED_GROUP =
	'Invitation retirée : on ne peut inviter dans ce salon que des personnes de Microsoft Teams, ou des personnes reliées à Teams comme vous, puisque tous les membres de ce salon participent à la discussion Teams à laquelle il est relié. Pour ajouter une personne de Teams par son adresse e-mail, envoyez add <email> dans votre discussion directe avec le bot de la passerelle.';

export const MEMBER_ADDITION_UNSUPPORTED =
	'Invitation retirée : Teams n’a pas ajouté cette personne à la discussion, ou ne le permet pas à votre compte. Ajoutez-la depuis Teams.';

export const MEMBER_REMOVAL_UNSUPPORTED =
	'Teams n’a pas retiré cette personne de la discussion, ou ne le permet pas à votre compte : elle revient dans le salon. Retirez-la depuis Teams.';

export const MEMBER_REMOVAL_FAILED =
	'La passerelle n’a pas pu retirer cette personne de la discussion Teams : elle revient dans le salon. Réessayez plus tard ; si votre liaison est rompue, rétablissez-la d’abord : ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link.';
