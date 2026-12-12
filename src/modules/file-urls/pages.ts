import type { Page, PageInEnglish } from '../../infra/pages.js';

// The pages a reader of a file URL sees, in French, then in English, since a reader may belong to
// any tenant. One page answers every URL that serves nothing, so that it does not tell whether the
// URL existed.
export const NO_FILE: Page = {
	status: 404,
	title: 'Fichier introuvable',
	message:
		'Aucun fichier n’est disponible à cette adresse, qui a pu expirer. Demandez à la personne qui vous a envoyé le fichier de vous le renvoyer.',
	backTo: null
};

export const NO_FILE_IN_ENGLISH: PageInEnglish = {
	title: 'File not found',
	message:
		'No file is available at this address, which may have expired. Ask the person who sent you the file to send it again.'
};

export const FILE_UNAVAILABLE: Page = {
	status: 503,
	title: 'Fichier momentanément indisponible',
	message: 'Ce fichier est momentanément indisponible. Réessayez dans quelques minutes.',
	backTo: null
};

export const FILE_UNAVAILABLE_IN_ENGLISH: PageInEnglish = {
	title: 'File unavailable for now',
	message: 'This file is unavailable for now. Try again in a few minutes.'
};
