# Microsoft Teams dans Twake Chat : le guide de l’administrateur de l’organisation

Ce guide s’adresse à l’administrateur d’une organisation Twake Workplace qui met en place le lien entre Twake Chat et Microsoft Teams. Il suit tout le processus dans l’ordre, de la demande de l’intégration à la première discussion, et dit quoi faire dans chaque tenant Microsoft 365, qui le fait et quoi envoyer à qui. Il existe aussi [en anglais](../en/README.md).

L’administrateur d’un tenant Microsoft 365 n’est souvent pas vous : ce peut être l’informatique de votre propre entreprise, ou celle d’un partenaire. Deux pages sont écrites pour leur être transmises, et chacune se suffit à elle-même :

- [Connecter votre tenant d’accueil](home-tenant.md), pour l’administrateur du tenant Microsoft 365 de votre organisation.
- [Connecter un tenant partenaire](partner-tenant.md), pour l’administrateur du tenant Microsoft 365 d’un partenaire, où vos collaborateurs reçoivent des comptes invités.

## Ce que fait l’intégration

Vos collaborateurs passent sur Twake Chat, et les personnes avec qui ils travaillent peuvent rester sur Microsoft Teams sans rien installer. Deux cas sont couverts, et votre organisation peut en utiliser un seul ou les deux.

**Cas 1 : discuter depuis Twake Chat avec des utilisateurs de Microsoft Teams.** Un collaborateur, c’est-à-dire une personne de votre organisation passée sur Twake Chat, garde ses discussions de texte, à deux ou en groupe, avec des utilisateurs de Microsoft Teams : des collègues de votre propre tenant Microsoft 365, qui est le tenant d’accueil, et des personnes de partenaires dans d’autres tenants, les tenants partenaires. Chaque discussion Microsoft Teams apparaît dans Twake Chat sous la forme d’un salon. Ce que le collaborateur écrit dans le salon arrive dans la discussion Microsoft Teams, et ce que les autres y écrivent arrive dans le salon.

Pour cela, l’intégration, appelée la passerelle, agit dans Microsoft Teams au nom de chaque collaborateur qui l’accepte, par un compte Microsoft Teams qu’il détient dans chaque tenant. Dans un tenant partenaire, c’est un compte invité, créé avec l’accord de l’administrateur du tenant du partenaire, sans qu’une licence Microsoft lui soit attribuée. Dans votre tenant d’accueil, c’est le compte qu’il y a déjà, sous une licence qui comprend Microsoft Teams. Les utilisateurs de Microsoft Teams ne changent rien : ils écrivent au collaborateur comme à n’importe quel invité, dont Microsoft Teams fait suivre le nom de (Invité).

Ce qui passe et ce qui ne passe pas :

- Le texte, les réponses, les réactions, les images et les fichiers passent, ainsi que les modifications et les suppressions faites dans Microsoft Teams. Un salon qu’un message Microsoft Teams ouvre commence par les derniers messages de la discussion, vingt au plus, des trente derniers jours.
- Un fichier joint dans Microsoft Teams passe quand l’administrateur du tenant a donné un consentement facultatif, en cochant sa case dans la session ou à la main, comme les pages des tenants le décrivent. Sans lui, la personne dans Twake Chat voit le nom du fichier et une note disant qu’il n’est pas passé. Les photos de profil des personnes de Microsoft Teams s’affichent de la même façon dans Twake Chat, avec un second consentement facultatif, et peuvent mettre jusqu’à un jour à apparaître ; sans lui, une lettre s’affiche.
- Un fichier, ou une image de plus de 3 Mo, envoyé depuis Twake Chat arrive dans la discussion Microsoft Teams sous la forme d’une adresse de fichier, qui ouvre le fichier sans connexion, pendant sept jours sauf si LINAGORA a fixé une autre durée. LINAGORA peut désactiver les adresses de fichier pour une organisation qui refuse les adresses qui s’ouvrent pour quiconque les détient : un fichier ne passe alors pas, et son auteur en est informé.
- Une modification ou une suppression faite dans Twake Chat passe quand l’administrateur du tenant a donné un troisième consentement facultatif, en cochant sa case dans la session ou à la main, comme les pages des tenants le décrivent, dès le changement suivant et sans redémarrage. Une modification remplace tout le texte du message dans Microsoft Teams par ce que la personne a écrit, si bien que les mentions et la mise en forme d’un message écrit dans Microsoft Teams sont perdues. La légende d’un fichier ne se modifie pas. Sans le consentement, ou quand Microsoft Teams refuse, la personne est prévenue dans le salon que la discussion Microsoft Teams montre toujours le message tel qu’il était. Un salon ouvert avant le consentement garde ces changements parmi ce qui ne passe pas dans son premier message, et le premier message d’un salon ouvert après lui ne les cite plus.
- Ce qui ne passe pas : la mise en forme du texte, les messages plus anciens d’une discussion, les sondages, les autocollants, les positions, et les cartes ou autres éléments qui n’existent que dans Microsoft Teams. Le premier message de chaque salon le dit.
- Les discussions de groupe créées dans Microsoft Teams apparaissent dans Twake Chat. Un collaborateur en lance une depuis Twake Chat en envoyant au bot de la passerelle `chat` suivi de plusieurs adresses, toutes de personnes qu’une même liaison de sa part trouve. Dans le salon d’un groupe, il invite une personne de Microsoft Teams, ou un autre collaborateur, et retire une personne de Microsoft Teams, et la discussion Microsoft Teams suit par sa liaison ; quand Microsoft Teams refuse, la passerelle annule le changement dans le salon et le dit. Microsoft Teams laisse un compte invité ajouter une personne, pas en retirer une : un membre de la discussion qui a un compte Microsoft Teams du tenant la retire dans Microsoft Teams. La fenêtre de Twake Chat pour ajouter des personnes ne trouve aucune personne de Microsoft Teams, si bien que le collaborateur peut aussi nommer la personne par son adresse, avec `add` dans sa discussion directe avec le bot de la passerelle, comme [ce que voit un collaborateur](#ce-que-voit-un-collaborateur) le dit.

**Cas 2 : l’onglet Twake Chat dans Microsoft Teams.** Un collègue Teams, c’est-à-dire une personne de votre organisation qui reste sur Microsoft Teams, discute avec les collaborateurs depuis Microsoft Teams, dans un onglet appelé Twake Chat qui affiche Twake Chat, avec un compte Twake Chat qui lui est propre. Quand un message ou une invitation l’attend, Microsoft Teams le lui signale dans son flux d’activité, et un clic ouvre la discussion dans l’onglet. Cela demande une application Teams, que l’administrateur de votre tenant d’accueil installe, et un Twake Chat qui laisse Microsoft Teams l’afficher : demandez à LINAGORA si c’est le cas pour votre organisation.

## Qui fait quoi

| Qui | Ce qu’il fait |
| --- | --- |
| LINAGORA | Active la section Microsoft Teams de Twake Pro pour votre organisation, crée et retire sa passerelle, et la fait fonctionner. Pour le cas 2, fait fonctionner le service qui envoie les notifications d’activité. |
| L’administrateur de l’organisation, c’est-à-dire vous | Demande la passerelle, accepte pour l’organisation l’accord avec LINAGORA ou le fait accepter, choisit les personnes qui ont un compte dans chaque tenant, demande une URL de connexion pour chaque tenant et l’envoie, tient la liste d’autorisation, suit la passerelle dans Twake Pro et dit à ses collaborateurs à quoi s’attendre. |
| L’administrateur de votre tenant d’accueil | Connecte le tenant avec l’URL de connexion, dont la session attribue aussi l’application aux comptes des personnes que vous avez choisies, applique les changements suivants avec une URL de mise à jour et, pour le cas 2, met en place et installe l’application Teams. Voir [Connecter votre tenant d’accueil](home-tenant.md). |
| L’administrateur de chaque tenant partenaire | Connecte le tenant avec l’URL de connexion, dont la session crée aussi les comptes invités des personnes que vous avez choisies et leur attribue l’application, et applique les changements suivants avec une URL de mise à jour. Voir [Connecter un tenant partenaire](partner-tenant.md). |
| Les collaborateurs | Ouvrent l’adresse de connexion que le bot de la passerelle leur envoie, une fois pour chaque tenant, et se connectent à Microsoft : avec le compte Microsoft de leur organisation s’ils en ont un, et sinon avec un code envoyé à leur adresse e-mail. |
| Les collègues Teams, pour le cas 2 | Ouvrent Twake Chat dans Microsoft Teams et se connectent à Twake Chat. |

## Le processus, dans l’ordre

Là où la plateforme prépare les tenants, l’administrateur de chaque tenant intervient une fois : vous choisissez les personnes en demandant l’URL de connexion, et sa seule session connecte le tenant et prépare leurs comptes (étapes 3 et 4). Il intervient de nouveau, avec une URL de mise à jour, pour les personnes qui arrivent ou partent ensuite, et pour les premières là où l’URL de connexion ne nommait personne (étape 6).

### 1. Demander à LINAGORA d’activer Microsoft Teams

Connectez-vous à Twake Pro et ouvrez Microsoft Teams dans le menu de gauche, sous Configuration du Workplace. Si vous ne le voyez pas, ou si la page indique « Microsoft Teams n’est pas activé pour votre organisation », sélectionnez Contactez-nous et dites que vous le voulez, en précisant si c’est pour le cas 1, le cas 2 ou les deux et, si vous voulez que la langue de la passerelle soit une autre que le français, laquelle. LINAGORA active la section et crée la passerelle de votre organisation. La page affiche alors l’état de la passerelle, En attente de son tenant d’accueil. [Ce que voit un collaborateur](#ce-que-voit-un-collaborateur) dit ce que change la langue de la passerelle.

Si Twake Pro indique que votre compte ne peut pas gérer la passerelle Microsoft Teams, demandez à un propriétaire de votre organisation de vous y donner accès.

### 2. Décider qui a besoin d’un compte où

Pour chaque collaborateur, listez les tenants où il aura un compte Microsoft Teams : votre tenant d’accueil, où c’est son compte sous licence, et chaque tenant partenaire, où c’est un compte invité. Pour chaque personne, notez son nom et une adresse e-mail. Ce doit être l’adresse que portent ses comptes Microsoft Teams : pour un compte invité, l’adresse à laquelle l’invitation est envoyée, qui est son adresse Twake sauf si vous en utilisez une autre. Elle doit pouvoir recevoir du courrier, puisque Microsoft peut y envoyer un code à la personne à la connexion. Sur la liste d’autorisation, une adresse appartient à une seule personne.

Cette liste vous sert pour les étapes suivantes : vous choisissez les personnes d’un tenant en demandant son URL de connexion, la liste d’autorisation contient ces adresses, et c’est à elles que les comptes invités sont invités.

### 3. Connecter votre tenant d’accueil

**L’accord d’abord.** Avant le premier tenant, une personne qui a le pouvoir d’engager votre organisation accepte un accord avec LINAGORA. Il dit ce que votre organisation autorise, ce que deviennent les messages copiés et comment arrêter. Dans Twake Pro, sous Connecter un tenant, elle sélectionne Lire et accepter l’accord, lit le texte, saisit sa fonction dans l’organisation, coche les deux cases, puis sélectionne Accepter l’accord. Une seule fois suffit pour tous les tenants. Twake Pro montre ensuite qui l’a accepté, avec quelle fonction et quand, et Relire l’accord rouvre le texte qui a été accepté.

- Si vous n’avez pas ce pouvoir, demandez à un propriétaire de votre organisation de donner accès à la section à une personne qui l’a, ou demandez à LINAGORA l’accord à signer sur papier : LINAGORA l’enregistre une fois signé.
- Sans l’accord, Twake Pro ne donne aucune URL de connexion. Une passerelle qui fonctionnait avant qu’il soit demandé continue de fonctionner, avec ses tenants et leurs URL de mise à jour.
- Là où Twake Pro ne montre pas encore l’accord, LINAGORA vous l’envoie à signer.

La passerelle démarre dès que le tenant d’accueil est connecté. Dans Twake Pro, sous Connecter un tenant, sélectionnez Obtenir une URL pour le tenant d’accueil, et choisissez les personnes qui y ont un compte (étape 2). Une fenêtre affiche l’URL de connexion, avec un bouton Copier. Envoyez-la, par e-mail ou par messagerie, à l’administrateur de votre tenant Microsoft 365, avec la page [Connecter votre tenant d’accueil](home-tenant.md).

À propos de l’URL de connexion :

- Twake Pro ne la montre qu’une fois et n’en garde aucune copie. Si vous la perdez, révoquez-la dans la liste URL de connexion pas encore utilisées et demandez-en une autre.
- Elle ne sert qu’une fois, et elle est valable jusqu’à la date que la fenêtre affiche : sept jours après votre demande, sauf si LINAGORA a fixé un autre délai.
- Envoyez-la à la bonne personne et à personne d’autre : quiconque l’ouvre peut connecter un tenant à votre passerelle, et lit les adresses e-mail des personnes qu’elle nomme.
- La page qu’elle ouvre nomme votre organisation, le rôle du tenant, les adresses e-mail des personnes que vous avez choisies, les permissions que l’application demande et la suite, dans la langue du navigateur. L’administrateur se connecte ensuite à l’application d’onboarding de LINAGORA et accepte sa page de consentement, pour son seul compte, là où la plateforme prépare les tenants, ou consent sur la page de Microsoft à l’application de la passerelle. Aucun compte Twake n’est nécessaire.

À propos des personnes qu’une URL de connexion nomme :

- Vous les choisissez comme vous ajoutez des personnes à la liste d’autorisation ([étape 5](#5-mettre-les-personnes-sur-la-liste-dautorisation)), cent au plus pour une URL. Une personne déjà sur la liste d’autorisation garde l’adresse de son entrée.
- Elles rejoignent la liste d’autorisation pour ce tenant quand il se connecte, et pas avant : personne n’a d’accès tant que l’URL attend. Une personne que vous retirez entre-temps de la liste d’autorisation est aussi retirée de l’URL, et sa session ne lui donne aucun accès.
- Pour changer les personnes d’une URL que personne n’a encore utilisée, révoquez-la et demandez-en une autre. Les personnes que vous ajoutez ou retirez une fois le tenant connecté relèvent d’une URL de mise à jour (étape 6).
- Là où Twake Pro ne propose pas encore ce choix, demandez à LINAGORA, qui demande une telle URL sur la plateforme. Une URL qui ne nomme personne connecte quand même son tenant : mettez alors les personnes sur la liste d’autorisation (étape 5), et faites préparer leurs comptes avec une URL de mise à jour (étape 6).

Une fois le tenant connecté, il apparaît dans Twake Pro sous Tenants Microsoft, avec le nom et les domaines de messagerie que Microsoft a donnés, et la passerelle passe à Démarrage, puis à En marche après quelques minutes. Si une connexion n’aboutit pas, la liste URL de connexion pas encore utilisées montre, sous l’URL, la raison de la dernière tentative et ce que l’administrateur doit faire, le plus souvent rouvrir l’URL.

La page qui termine la session de l’administrateur compte les comptes qu’elle a attribués parmi les personnes que vous avez choisies, et nomme celles dont elle n’a pas pu attribuer le compte. Là où l’URL ne nommait personne, elle affiche Personne pour l’instant à l’étape qui attribue les comptes et dit à l’administrateur, sous La suite, d’attendre l’URL de mise à jour de l’étape 6 : il n’y a rien à faire avant.

### 4. Connecter chaque tenant partenaire

L’administrateur du tenant d’un partenaire décide d’inviter vos collaborateurs comme invités et de consentir : demandez-le-lui d’abord. Pour chaque tenant partenaire, dans Twake Pro, sous Connecter un tenant, sélectionnez Obtenir une URL pour un tenant partenaire, choisissez les personnes qui y ont un compte invité, comme pour le tenant d’accueil, et envoyez à l’administrateur du tenant du partenaire :

- l’URL de connexion, avec les mêmes règles que ci-dessus ;
- la page [Connecter un tenant partenaire](partner-tenant.md) ;
- la liste de vos collaborateurs pour ce tenant, avec leur nom et leur adresse : une ligne par personne, dans un fichier CSV avec les colonnes Name et Email s’il utilise le script ;
- s’il utilise le script, [setup-partner-tenant.ps1](https://github.com/linagora/twake-teams-connect/blob/main/scripts/setup-partner-tenant.ps1). Sous Ce qu’il reste à faire dans ce tenant, Twake Pro donne l’ID d’application que le script demande.

La page du partenaire dit aussi à l’administrateur du tenant du partenaire ce qu’il doit transmettre aux personnes de son tenant qui discutent avec vos collaborateurs : chercher un compte invité par son adresse e-mail, et choisir l’entrée marquée Invité.

L’administrateur accepte la page de consentement de l’application d’onboarding : la session connecte le tenant, invite un compte invité pour chaque personne que vous avez choisie et qui n’y a pas de compte, et attribue l’application au compte de chacune. Ou bien il consent à l’application de la passerelle, ce qui connecte seulement le tenant, et fait le reste à la main ou avec le script. Le tenant apparaît dans Twake Pro comme tenant partenaire. Son nom est ce que vos collaborateurs lisent dans le message du bot de la passerelle et ce que la liste d’autorisation appelle le tenant : corrigez-le dans Twake Pro, avec Corriger, s’il n’est pas clair. Ses domaines de messagerie comptent aussi : quand un collaborateur demande au bot de la passerelle d’ouvrir une discussion avec une adresse, la passerelle cherche la personne parmi celles qu’elle a déjà vues, puis dans les tenants partenaires dont les domaines de messagerie comprennent le domaine de cette adresse. Corrigez-les si les personnes d’un partenaire utilisent un autre domaine que ceux que Microsoft a donnés.

### 5. Mettre les personnes sur la liste d’autorisation

La liste d’autorisation contient les personnes qui peuvent lier leurs comptes Microsoft Teams. Les personnes que vous avez choisies avec une URL de connexion y sont dès que leur tenant est connecté : vérifiez leurs entrées, et ajoutez ici les personnes qu’aucune URL n’a nommées. Dans Twake Pro, ouvrez Microsoft Teams, puis Liste d’autorisation, puis Ajouter une personne :

1. Cherchez dans l’annuaire de votre organisation, par nom ou par adresse. Saisissez au moins deux caractères : la recherche démarre pendant la saisie, ou quand vous sélectionnez Rechercher, et Afficher plus de personnes liste les suivantes.
2. Choisissez la personne. Vérifiez l’Adresse e-mail que Twake Pro propose : ce doit être l’adresse que portent ses comptes Microsoft Teams (étape 2), qui, pour un compte invité, est celle à laquelle l’invitation est allée.
3. Sous Tenants où cette personne a un compte Microsoft Teams, cochez les tenants, et décochez ceux où elle n’en a pas.
4. Sélectionnez Ajouter.

La passerelle redémarre pour appliquer la modification, ce qui prend quelques secondes, et les messages écrits entre-temps passent dès qu’elle refonctionne. Le bot de la passerelle écrit ensuite en premier à la personne, avec ses adresses de connexion, ou avec un mot disant que l’accès à un tenant est en cours de préparation quand son compte n’y est pas prêt ([ce que voit un collaborateur](#ce-que-voit-un-collaborateur) le détaille), dès que son compte Twake Chat existe : tout de suite si elle s’est déjà connectée à Twake Chat, sinon dans l’heure qui suit sa première connexion. Pour corriger une entrée plus tard, sélectionnez Modifier sur elle : l’adresse et les tenants peuvent changer. Retirer enlève la personne de la liste d’autorisation et met fin à ses liaisons.

Une personne qui a quitté votre organisation porte la pastille Plus dans l’annuaire, et celle dont le compte est désactivé porte Compte désactivé. Chaque entrée montre aussi l’état de sa liaison : Liaison faite, Liaison non faite, Liaison rompue depuis une date, ou État de la liaison inconnu.

### 6. Préparer les comptes avec l’URL de mise à jour

Les personnes qu’une URL de connexion a nommées n’ont besoin de rien de plus : sa session a préparé leurs comptes. Cette étape est pour les personnes que vous avez mises vous-même sur la liste d’autorisation. Dans un tenant que la plateforme a préparé, elles n’ont pas encore de compte prêt : l’application exige l’attribution, Microsoft refuserait donc leur connexion, et le bot de la passerelle leur dit que leur accès est en cours de préparation. Pour chaque tenant que leurs entrées nomment, demandez une URL de mise à jour et envoyez-la à l’administrateur du tenant avec la même page qu’avant, [Connecter votre tenant d’accueil](home-tenant.md) ou [Connecter un tenant partenaire](partner-tenant.md), qui disent ce que fait sa session : dans votre tenant d’accueil, elle attribue l’application aux comptes des personnes ; dans un tenant partenaire, elle invite d’abord les comptes invités qui manquent. Le bot de la passerelle envoie alors à chaque personne son adresse de connexion.

L’URL fonctionne comme une URL de connexion : une seule fois, jusqu’à la date qu’elle montre, et vous pouvez la révoquer. Là où Twake Pro ne la propose pas encore, demandez à LINAGORA, qui la demande sur la plateforme.

Un tenant préparé à la main ou avec le script n’a pas d’URL de mise à jour : son administrateur invite, attribue et retire les comptes lui-même, et le bot de la passerelle donne l’adresse de connexion sans attendre qu’il l’ait fait.

**Quand la liste d’autorisation change ensuite.** Le tenant a de nouveau des changements en attente, et une nouvelle URL de mise à jour les applique :

- Une personne que vous ajoutez attend que la session ait préparé son compte.
- Une personne que vous retirez de la liste d’autorisation, ou dont l’entrée ne nomme plus le tenant, perd ses liaisons tout de suite, mais son compte reste attribué à l’application tant que la session n’a pas retiré son attribution.
- Une personne dont vous changez l’adresse est les deux : le compte de l’ancienne adresse part, et celui de la nouvelle est ajouté.

La session ne supprime un compte invité que la préparation a créé que là où l’administrateur du tenant coche la case que la page propose pour cela, comme le dit [Connecter un tenant partenaire](partner-tenant.md#supprimer-les-comptes-invités-des-personnes-parties). Elle laisse un compte attribué là où elle a une raison de le faire, que sa dernière page dit à l’administrateur : le changement reste en attente, et la session suivante réessaie.

### 7. Prévenir les personnes

Chaque collaborateur reçoit, dans Twake Chat, une discussion directe du bot de la passerelle. Un compte invité qu’une session a invité ne s’accompagne d’aucun e-mail. Celui que l’administrateur du partenaire a invité à la main ou avec le script s’accompagne d’un e-mail d’invitation de son tenant, que la personne n’a pas besoin d’accepter d’abord : ouvrir l’adresse de connexion du bot de la passerelle suffit à accepter l’invitation. [Ce que voit un collaborateur](#ce-que-voit-un-collaborateur) dit ce qui leur arrive. Prévenez-les avant que cela arrive. Vous pouvez adapter ce message :

> Microsoft Teams est maintenant relié à Twake Chat. Un bot appelé le bot de la passerelle va vous écrire dans une discussion directe de Twake Chat, avec une adresse de connexion pour chaque compte Microsoft Teams que vous avez. Ouvrez chaque adresse de connexion : Microsoft vous demande de vous connecter avec le compte Microsoft de votre organisation si vous en avez un, et sinon vous envoie un code à votre adresse e-mail, qui doit pouvoir recevoir du courrier. Là où un partenaire vous a invité en tant qu’invité, Microsoft peut ensuite afficher une page où l’organisation partenaire demande à lire votre nom et votre adresse e-mail : acceptez-la. Il faut une connexion pour chaque compte, une seule fois. Après cela, vos discussions Microsoft Teams apparaissent dans Twake Chat sous forme de salons, et ce que vous y écrivez arrive dans Microsoft Teams. Le bot vous écrit dans la langue que vous avez choisie dans les paramètres communs de Twake Workplace. Envoyez-lui help pour voir ses commandes, et unlink pour mettre fin à une liaison quand vous le voulez.

### 8. Cas 2 : mettre en place l’onglet Twake Chat

L’administrateur de votre tenant d’accueil met en place l’application Teams de l’onglet et l’installe pour vos collègues Teams, comme le dit la page [Connecter votre tenant d’accueil](home-tenant.md#cas-2-lapplication-teams-de-longlet-twake-chat). LINAGORA fait sa part : demandez-lui comment remettre ce que la page liste. Chaque collègue Teams a aussi besoin d’un compte Twake Chat de votre organisation, que vous créez comme pour toute personne de votre organisation.

Dites aux collègues Teams que Twake Chat figure maintenant parmi leurs applications dans Microsoft Teams, qu’ils devront peut-être redémarrer Microsoft Teams pour la voir, et qu’à la première ouverture Twake Chat leur demande de se connecter avec leur compte Twake Chat, dans une fenêtre que Microsoft Teams ouvre. Ils restent connectés ensuite, et Microsoft Teams les prévient dans son flux d’activité de chaque nouveau message ou invitation que leurs réglages de notification de Twake Chat laissent passer. Un clic dessus ouvre la discussion dans l’onglet. Il n’y a rien à saisir pour que les notifications leur parviennent : l’onglet apparie lui-même les deux comptes à la première connexion.

### 9. Vérifier avec une première discussion

Le test le plus sûr : demandez à un utilisateur de Microsoft Teams d’un tenant où un collaborateur a un compte d’écrire à ce compte. Dans un tenant partenaire, il cherche le compte invité par son adresse e-mail, car une recherche par nom peut ne rien trouver, et choisit l’entrée marquée Invité, pas l’entrée Search the address externally (en anglais) que Teams montre en dessous, comme le dit [la page du partenaire](partner-tenant.md#comment-vos-utilisateurs-trouvent-un-compte-invité). Le salon apparaît dans Twake Chat, où le collaborateur répond. Un collaborateur peut aussi ouvrir une discussion : dans sa discussion directe avec le bot de la passerelle, il envoie chat suivi de l’adresse de la personne. Si la passerelle ne trouve pas la personne ainsi, le bot le dit et lui demande d’écrire d’abord depuis Microsoft Teams.

## Quoi envoyer à qui

| Quand | Vous envoyez | À qui |
| --- | --- | --- |
| Étape 3 | L’URL de connexion du tenant d’accueil, et la page [Connecter votre tenant d’accueil](home-tenant.md) | L’administrateur de votre tenant d’accueil, et, pour le cas 2, la liste des collègues Teams |
| Étape 4 | L’URL de connexion du tenant partenaire, la page [Connecter un tenant partenaire](partner-tenant.md), la liste de vos collaborateurs avec leurs adresses, et le script s’il l’utilise | L’administrateur de ce tenant partenaire |
| Étape 6, à chaque changement de la liste d’autorisation pour un tenant que la plateforme a préparé | Une URL de mise à jour pour ce tenant, et la page de ce tenant | L’administrateur de ce tenant |
| Étape 7 | Le message ci-dessus | Les collaborateurs |
| Étape 8 | Un mot disant que Twake Chat figure parmi leurs applications Microsoft Teams | Les collègues Teams |

## Dans Twake Pro, au quotidien

Tout se trouve sous Microsoft Teams dans le menu de gauche. La page renvoie vers trois autres : Liste d’autorisation, Trace et Relevés. Pendant que la passerelle est supprimée, elle ne liste aucun tenant ni aucune personne, et ne renvoie que vers Trace et Relevés.

### L’état de la passerelle

| État | Ce que cela veut dire | Quoi faire |
| --- | --- | --- |
| En création | LINAGORA crée la passerelle | Rien |
| Création interrompue | La création s’est arrêtée à une étape que la page nomme | Contactez-nous |
| En attente de son tenant d’accueil | La passerelle démarre dès que le tenant d’accueil est connecté | Obtenir une URL de connexion pour le tenant d’accueil (étape 3) |
| Démarrage | Le tenant d’accueil est connecté et la passerelle démarre, ce qui prend quelques minutes | Rien |
| Démarrage en échec | La passerelle n’a pas démarré, à une étape que la page nomme | Contactez-nous |
| En marche | Les personnes de la liste d’autorisation peuvent lier leurs comptes Microsoft Teams | Rien |
| En panne | La passerelle s’arrête sans cesse | Contactez-nous |
| En suppression | La passerelle est en cours de suppression et ses liaisons prennent fin | Rien |
| Suppression interrompue | La suppression s’est arrêtée à une étape que la page nomme | Contactez-nous |
| Dans un autre état | Un état que la page ne connaît pas | Contactez-nous si quelque chose vous semble anormal |

Si le service qui fait fonctionner la passerelle ne répond pas, la page dit que ce qu’elle montre peut ne plus être à jour, et propose Réessayer. Si l’annuaire de votre organisation ne répond pas, Twake Pro ne peut ni vérifier votre accès ni montrer les noms des personnes, et le dit : réessayez dans un instant.

### Tenants et URL de connexion

Tenants Microsoft liste le tenant d’accueil et les tenants partenaires, chacun avec son nom et ses domaines de messagerie. Chacun a un volet repliable Ce qu’il reste à faire dans ce tenant, qui liste ce que son administrateur fait dans Microsoft et, pour un tenant partenaire, nomme le script et donne son ID d’application.

- Corriger change à la main le nom ou les domaines de messagerie d’un tenant, là où ceux de Microsoft sont faux. L’administrateur du tenant ne consent pas de nouveau. Corriger et Déconnecter attendent que la passerelle ait démarré, ce qui prend quelques minutes, et sont proposés de nouveau une fois qu’elle a démarré.
- Déconnecter retire un tenant de la passerelle. Pour un tenant partenaire, les liaisons faites dans ce tenant prennent fin, le bot de la passerelle prévient les personnes concernées, et une entrée de la liste d’autorisation qui ne nomme que ce tenant est retirée. Pour le tenant d’accueil, toutes les liaisons de l’organisation prennent fin, quel que soit le tenant où elles sont faites, la passerelle s’arrête et attend qu’un tenant d’accueil soit de nouveau connecté. Les tenants partenaires restent connectés. Pour connecter de nouveau un tenant, obtenez une nouvelle URL de connexion. Le consentement reste donné dans le tenant jusqu’à ce que son administrateur le reprenne, ce que les pages des tenants expliquent. La réponse à une déconnexion, que la console montre et que Twake Pro reçoit, dit ce qui reste dans le tenant : l’application LINAGORA et, dans un tenant partenaire, les comptes invités que ses sessions ont créés, comptés. L’administrateur du tenant les retire comme la page du tenant le dit ([Connecter un tenant partenaire](partner-tenant.md#mettre-fin-à-laccès), [Connecter votre tenant d’accueil](home-tenant.md#mettre-fin-à-laccès)).
- Un tenant dont la préparation est incomplète liste les étapes laissées, chacune avec les rôles Entra qui permettent de la faire ; un seul suffit. Microsoft a refusé l’étape, comme il le fait quand le compte de l’administrateur de tenant n’a aucun de ces rôles. La plateforme ne sait pas si c’est bien la cause : un paramètre du tenant peut produire le même refus. La page de son administrateur de tenant lui a donné une URL de mise à jour pour terminer, une fois que son compte a l’un des rôles ou entre les mains d’un administrateur qui a tous les rôles, et cette URL figure sous URL de connexion pas encore utilisées, où vous pouvez la révoquer ou la remplacer par une autre. Une étape qui ne nomme aucun rôle a été laissée pour une raison qu’aucun rôle ne règle : Microsoft n’a pas répondu, les paramètres d’accès inter-abonnés du tenant refusent les invitations, ou l’adresse d’une personne est de celles qu’aucun compte invité ne peut prendre.
- URL de connexion pas encore utilisées liste chaque URL que personne n’a utilisée, avec son rôle, le jour de la demande et son dernier jour de validité, et la raison de la dernière tentative si l’une a échoué. Les URL de mise à jour y figurent aussi, et nomment le tenant pour lequel elles sont faites. Révoquer en arrête une, pour une URL envoyée à la mauvaise personne.

### Liste d’autorisation

[L’étape 5](#5-mettre-les-personnes-sur-la-liste-dautorisation) dit comment ajouter une personne et ce que les entrées montrent, et [l’étape 6](#6-préparer-les-comptes-avec-lurl-de-mise-à-jour) ce qu’il faut demander après un changement. Modifier corrige l’adresse ou les tenants d’une entrée. Retirer enlève la personne : Twake Pro prévient que ses liaisons prennent fin et que la passerelle redémarre, ce qui prend quelques secondes, et le bot de la passerelle la prévient.

### Trace

Trace liste les changements faits à votre passerelle, le plus récent d’abord : qui les a faits, quand et s’ils ont abouti. Vous pouvez filtrer par Auteur, Action, Du et Au, et la trace garde douze mois. Elle enregistre la création et la suppression de la passerelle, l’acceptation de l’accord, les changements de tenants, de liste d’autorisation et de langue de la passerelle, ainsi que les demandes, les révocations et les utilisations d’URL de connexion et d’URL de mise à jour. Les personnes de LINAGORA apparaissent sous le nom LINAGORA, et un échec est dit sans sa raison technique.

### Relevés

Relevés liste les collaborateurs facturés à votre organisation, mois par mois, à partir du premier mois où votre organisation a eu une passerelle ou une liaison. Un collaborateur est facturé pour un mois quand il a eu une liaison un jour au moins de ce mois, même rompue, et il compte une seule fois, quel que soit le nombre de ses liaisons et de ses tenants. Les mois courent en UTC. Ouvrez un mois pour lire le nombre de collaborateurs facturés, celui du mois précédent, qui est arrivé et qui est parti depuis, et pour Télécharger en CSV. Le mois en cours porte Non terminé, puisque ses chiffres peuvent encore changer. Aucun prix n’apparaît : le relevé compte des personnes.

## Ce que voit un collaborateur

**Le premier message du bot de la passerelle.** Le bot de la passerelle écrit à chaque personne de la liste d’autorisation dans Twake Chat, dans sa dernière discussion directe avec lui ou dans une nouvelle qu’il ouvre, dès que son compte Twake Chat existe. Le message dit qu’elle est sur la liste d’autorisation et peut lier ses comptes, ce qu’une liaison permet à la passerelle de faire, à savoir lire ses discussions Microsoft Teams pour les montrer dans Twake Chat, y envoyer ses messages et ouvrir de nouvelles discussions quand elle le demande, et qu’elle peut mettre fin à une liaison à tout moment en envoyant unlink. Il donne ensuite une adresse de connexion pour chaque tenant de son entrée dont le compte est prêt, dit ce que Microsoft demande à ces adresses (voir **La connexion**, plus bas), et précise que chacune reste valable jusqu’à ce que le compte de ce tenant soit lié. Si vous ajoutez plus tard un tenant à son entrée, le bot écrit de nouveau, avec l’adresse de ce tenant. Chacun de ses messages qui donne une adresse de connexion, y compris sa réponse à link et son message quand une liaison se rompt, dit aussi ce que Microsoft demande.

**Quand l’accès à un tenant est en cours de préparation.** Dans un tenant que la plateforme prépare dans la session de son administrateur, Microsoft refuse la connexion d’une personne tant que la préparation n’a pas attribué son compte à l’application et, pour un compte invité, ne l’a pas invité. Jusque-là, le bot de la passerelle ne donne aucune adresse de connexion pour ce tenant. Il dit une fois à la personne, dans le premier message ou dans un message à part, que son accès au tenant est en cours de préparation et qu’il lui écrira de nouveau.

Quand la session a rendu le compte prêt, le bot écrit un message à part qui dit que l’accès est prêt et donne l’adresse de connexion du tenant, avec ce que Microsoft demande. C’est la session de l’URL de connexion, pour les personnes qu’elle nommait, et celle d’une URL de mise à jour pour les autres ([étape 6](#6-préparer-les-comptes-avec-lurl-de-mise-à-jour)).

Les réponses du bot à link, status et chat disent aussi que l’accès est en cours de préparation. Un tenant que son administrateur a préparé à la main n’est pas concerné : le bot donne son adresse tout de suite.

**La connexion.** La personne ouvre l’adresse de connexion, ce qui ouvre la connexion propre à Microsoft. Microsoft lui demande de se connecter avec le compte Microsoft de son organisation si elle en a un pour son adresse, et sinon lui envoie un code à son adresse e-mail, qui doit pouvoir recevoir du courrier. Pour un compte invité, la connexion accepte l’invitation du partenaire : la personne n’a pas besoin d’avoir accepté l’e-mail d’invitation, et Microsoft peut alors afficher une page où l’organisation partenaire demande à lire son nom et son adresse e-mail, qu’elle accepte. Cette page n’apparaît qu’à une première connexion. L’authentification multifacteur et les règles d’accès conditionnel du tenant restent en vigueur, si bien que Microsoft peut aussi demander à la personne d’enregistrer une méthode multifacteur, comme le dit [la page du partenaire](partner-tenant.md#authentification-multifacteur). Une page dit ensuite que le compte est lié, et le bot de la passerelle le confirme dans la discussion en nommant le tenant. Il faut une connexion par tenant, une seule fois. Les pages sont dans la langue de son navigateur.

**Après la liaison.** Les discussions Microsoft Teams que le compte avait dans les trente derniers jours apparaissent comme salons dans Twake Chat, avec leurs derniers messages, et les nouveaux messages passent dans les deux sens. Pour lancer une discussion, la personne envoie au bot chat suivi de l’adresse d’un interlocuteur, ou de plusieurs, et le bot ouvre une discussion Microsoft Teams avec cet interlocuteur, ou une discussion de groupe avec ces personnes ; ou bien l’autre écrit d’abord. Une discussion de groupe s’ouvre par l’un des comptes Teams de la personne, qui doit atteindre toutes les adresses : sinon le bot le dit, et ne crée rien. Il ne crée rien non plus quand ce compte a vu chacune de ces personnes dans ses discussions et que chacune a une liaison, puisqu’elles sont toutes sur Twake Chat et peuvent s’y écrire, ce que le bot dit. S’il ne l’apprend qu’une fois la discussion ouverte par Teams, il dit que la discussion existe et qu’aucun salon n’y est relié. Pour ajouter une personne de Microsoft Teams à un groupe, le collaborateur envoie au bot add suivi de l’adresse de la personne, dans sa discussion directe avec lui. Le bot l’ajoute à un groupe, c’est-à-dire à une discussion de groupe où se trouve le collaborateur, et le confirme en nommant ce groupe. La personne voit les messages envoyés à partir de ce moment, pas les précédents, et son fantôme rejoint le salon du groupe, ou, pour une personne qui a une liaison, son compte Twake Chat y est invité. Quand le collaborateur est dans plusieurs groupes, le bot les liste, chacun avec un numéro et, pour les groupes qui portent le même nom, le jour où leur salon s’est ouvert, et demande lequel. Le collaborateur répond par le numéro seul, dans les 15 minutes, et toute autre commande annule la question. La passerelle ajoute la personne par le compte Microsoft Teams du collaborateur qui se trouve dans la discussion du groupe, et la trouve donc comme `chat` le fait, parmi les personnes que ce compte a vues dans ses discussions, ou, pour un compte invité, parmi toutes celles dont l’adresse est dans le tenant du partenaire. Là où elle ne trouve personne à cette adresse, où Microsoft Teams refuse, ou où la personne est déjà dans le groupe, le bot le dit, et propose de l’ajouter depuis Microsoft Teams quand c’est possible. La commande ne marche que dans la discussion directe avec le bot. Tapée dans un salon, elle est un message qui part dans Microsoft Teams. Les commandes du bot sont link, unlink, status, chat, add et help : link envoie les adresses de connexion des tenants sans liaison active, status montre chaque liaison comme active, aucune ou rompue, unlink suivi du nom d’un tenant met fin à une liaison, et unlink seul les arrête toutes. Quand une liaison prend fin, la personne quitte les salons des discussions de cette liaison. Un salon auquel plus personne de Twake Chat n’est relié se ferme, de sorte que plus rien n’y passe, et la discussion s’ouvre de nouveau dans un nouveau salon quand un compte est relié de nouveau.

**Ce que la passerelle dit dans les salons.** Le premier message de chaque salon liste ce qui ne passe pas. Quand un message ne peut pas être envoyé ni montré, le bot de la passerelle le dit dans le salon, par exemple quand une modification faite dans Twake Chat n’est pas arrivée dans Microsoft Teams.

**La langue.** Le bot de la passerelle écrit à chaque personne dans la langue qu’elle a choisie dans les paramètres communs de Twake Workplace, l’une des sept langues de Twake (allemand, anglais, espagnol, français, italien, russe ou vietnamien), pour son aide, ses réponses aux commandes, ses messages sur les liaisons et les adresses de connexion, et ses avis en réponse à un message de la personne. La passerelle demande cette langue au serveur Twake Chat de votre organisation à chaque message du bot, et ne lit rien d’autre de la personne : une personne qui change de langue lit donc le message suivant dans la nouvelle. Le serveur ne répond que tant que ses paramètres communs sont activés. S’ils sont désactivés, ou tant qu’il ne répond pas, le bot écrit dans la dernière langue qu’il connaissait pour la personne, que la passerelle garde pour les personnes de votre liste d’autorisation et oublie pour une personne dès que la liste cesse de la nommer. Là où il n’en a jamais connu, et pour une personne qui a choisi une langue qui n’est aucune des sept, le bot écrit dans la langue de la passerelle, que LINAGORA fixe quand il crée la passerelle, le français sauf demande contraire, et peut changer ensuite : demandez-le à LINAGORA. Ce qui s’adresse à tout un salon, dont les membres peuvent lire chacun une autre langue, est dans la langue de la passerelle, soit le sujet de chaque salon, l’avis qui l’ouvre, les avis qui disent qu’un salon est chiffré, qu’une invitation est retirée et que la passerelle est supprimée, le renvoi d’un salon vers celui de la discussion de la même personne par un compte invité, et ce qu’un message Teams n’a pas pu apporter. Un changement de la langue de la passerelle ne réécrit pas le sujet des salons déjà créés. Quand une personne envoie un fichier depuis Twake Chat, les détails du fichier qui suivent son nom dans la discussion Teams, sa taille et le jour où son adresse expire, sont aussi dans la langue de la passerelle, puisque les personnes de Teams de la discussion les lisent. Les pages de connexion suivent la langue du navigateur.

**Une liaison rompue.** Une liaison se rompt quand Microsoft ne laisse plus la passerelle agir par un compte, par exemple parce que l’administrateur du tenant l’a désactivé, ou quand Microsoft Teams cesse d’envoyer à la passerelle les messages des discussions du compte, comme il le fait quand un quota de Microsoft est atteint pour le compte ou pour son tenant. Le bot dit lequel des deux, et envoie une nouvelle adresse de connexion. Dans le second cas, il dit à la personne de prévenir l’administrateur du tenant. La personne ouvre l’adresse une fois la cause disparue, et les messages Microsoft Teams envoyés entre-temps arrivent ensuite.

Si une personne ne peut pas se lier :

| Ce qu’elle voit | Ce que cela veut dire | Quoi faire |
| --- | --- | --- |
| Compte refusé, avec le compte avec lequel elle s’est connectée | L’adresse de son entrée de la liste d’autorisation n’est pas celle de ce compte | Si le compte est le sien, vous changez dans Twake Pro l’adresse de son entrée pour celle de ce compte, puis elle rouvre la même adresse de connexion. Sinon, elle se connecte avec l’adresse que la page propose. |
| Compte refusé, à propos d’un autre tenant | Elle a utilisé un compte d’un autre tenant que celui de l’adresse | Elle rouvre l’adresse de connexion et utilise l’adresse que la page propose |
| Connexion expirée, Connexion interrompue, Connexion impossible pour l’instant ou Connexion non confirmée | La connexion n’a pas abouti ou a déjà servi | Elle rouvre l’adresse de connexion, ou envoie link au bot de la passerelle pour en recevoir une nouvelle |
| Adresse de connexion inconnue | L’adresse n’est pas valable | Elle envoie link au bot de la passerelle |
| Le bot dit que son accès à un tenant est en cours de préparation | Son compte dans ce tenant n’est pas encore prêt : pas attribué à l’application et, pour un compte invité, pas invité | Elle attend le message du bot qui dit qu’il est prêt. S’il ne vient pas, demandez à l’administrateur du tenant, avec la page du tenant |
| Compte déjà lié | Son compte dans ce tenant est déjà lié : l’adresse n’ouvre plus de connexion, ou rien ne change | Rien : elle envoie status pour voir ses liaisons |
| Liaison impossible | Elle n’est plus sur la liste d’autorisation | Ajoutez-la de nouveau si c’est une erreur |
| Liaison pas encore possible | La passerelle doit encore être mise en place pour publier ses messages sous son compte Twake Chat | Contactez-nous |
| Passerelle indisponible pour l’instant, ou Connexion inconnue | La passerelle ne répond pas, ou la connexion ne correspond à aucune passerelle | Elle rouvre l’adresse de connexion du bot de la passerelle dans quelques minutes |
| Microsoft refuse la connexion elle-même | Le tenant exige l’attribution et le compte n’est pas attribué à l’application, ou le tenant n’a pas consenti | Demandez à l’administrateur du tenant, en lui envoyant la page qui le concerne |
| Microsoft lui demande d’enregistrer une méthode multifacteur, ou d’installer Microsoft Authenticator | Le tenant exige l’authentification multifacteur | Elle suit la page de Microsoft, une seule fois. Voir [la page du partenaire](partner-tenant.md#authentification-multifacteur) |

## Comment une liaison prend fin

| Qui | Comment | Ce qui se passe |
| --- | --- | --- |
| Le collaborateur | Envoie unlink au bot de la passerelle | La liaison prend fin, et il quitte les salons de ses discussions. Il peut se lier de nouveau avec link. |
| Vous | Retirez la personne de la liste d’autorisation | Ses liaisons prennent fin quand la passerelle redémarre, quelques secondes plus tard, et le bot de la passerelle la prévient. Elle quitte les salons des discussions de ces liaisons. |
| Vous | Décochez un tenant dans son entrée avec Modifier | Sa liaison dans ce tenant prend fin, et le bot de la passerelle la prévient. Elle quitte les salons de ses discussions. |
| Vous | Déconnectez un tenant | Voir Tenants et URL de connexion ci-dessus. |
| L’administrateur de votre tenant d’accueil | Retire la licence Teams de la personne | La liaison de son compte sous licence se rompt en moins d’une heure, et le bot de la passerelle l’en prévient. Ses salons restent, sans que rien n’y passe, et ses autres liaisons continuent. Si la licence revient, Microsoft met quelques minutes à la reconnaître partout : la personne attend un peu avant de se lier de nouveau, et recommence si la liaison se rompt encore. Voir [Rendre une licence Teams](#rendre-une-licence-teams) avant de la retirer. |
| L’administrateur du tenant | Désactive le compte de la personne dans Microsoft Entra | La liaison se rompt la prochaine fois que la passerelle la rafraîchit, c’est-à-dire à chaque message et au moins toutes les 45 minutes. Réactiver le compte permet à la personne de se lier de nouveau. |
| LINAGORA | Retire la passerelle, à votre demande | Toutes les liaisons prennent fin, et le bot prévient chaque personne. Leurs salons restent avec leur historique, mais plus rien ne passe, et le bot et les personnes de Microsoft Teams les quittent. |

Révoquer les sessions de connexion d’un compte invité dans Microsoft Entra ne met pas fin à sa liaison : Microsoft documente que les jetons d’actualisation ne sont pas révoqués pour les utilisateurs invités B2B dans le tenant qui les a invités. Désactivez plutôt le compte.

Pour cesser d’utiliser l’intégration, demandez à LINAGORA de retirer la passerelle avec Contactez-nous. Twake Pro refuse de désactiver l’une ou l’autre des applications de discussion de votre organisation, ou de supprimer l’organisation, tant qu’elle a une passerelle.

### Rendre une licence Teams

Voyez d’abord avec LINAGORA si vous pouvez rendre des licences : un juriste doit encore confirmer qu’un compte invité suffit à la place d’une licence. Ce passage a été essayé avec une personne, entre deux tenants d’essai : commencez vous aussi par une seule personne.

Le passage vaut pour une personne qui ne se sert de Teams que pour ses partenaires, et qui a un compte invité chez chacun d’eux. Une discussion ouverte avec son compte sous licence ne se transfère pas vers un compte invité : la personne en ouvre une nouvelle depuis Twake Chat, où ses partenaires lui écrivent ensuite. Suivez cet ordre :

1. Connectez le tenant de chaque partenaire à qui la personne écrit, et ajoutez ce tenant à son entrée de la liste d’autorisation.
2. La personne lie son compte invité dans chacun d’eux, avec les adresses de connexion que le bot lui envoie. Quand elle lui envoie status, chaque tenant partenaire doit y figurer avec une liaison active.
3. La personne rouvre chaque discussion : elle envoie au bot chat suivi de l’adresse du partenaire, ou de plusieurs adresses d’un même tenant pour un groupe, puis écrit dans le nouveau salon. Le partenaire reçoit le message dans une nouvelle discussion Teams, où la personne est marquée Invité. Pour une discussion à deux, le bot indique le nouveau salon dans l’ancien. Un groupe qui réunit plusieurs tenants se crée dans Teams, par un partenaire.
4. La personne demande à ses partenaires de lui écrire désormais dans la nouvelle discussion. Dans l’ancienne, Teams continuera d’afficher leurs messages comme envoyés, et personne ne les lira.
5. Retirez la licence Teams dans votre tenant d’accueil. Les anciens salons restent lisibles, mais plus rien n’y passe.
6. Décochez votre tenant d’accueil dans l’entrée de la personne quand elle n’a plus besoin de ces salons : elle les quitte alors.

Gardez la licence d’une personne qui se sert encore de Teams pour autre chose, comme les réunions qu’elle organise ou les canaux de votre organisation.

## Ce que la passerelle conserve

La passerelle ne conserve ni texte, ni image, ni fichier d’un message : ils restent dans Twake Chat et dans Microsoft Teams. Sa base de données, que LINAGORA exploite, conserve ce qui lui dit qui est lié et quels messages sont passés.

| Quoi | Combien de temps |
| --- | --- |
| Une liaison : le compte Twake Chat de la personne, son compte Microsoft et le jeton que Microsoft a donné pour lui, chiffré, avec les adresses des personnes vues dans ses discussions, dont se sert la commande chat | Jusqu’à la fin de la liaison |
| Quel salon montre quelle discussion | Jusqu’à la fermeture du salon, quand plus aucun collaborateur lié ne participe à la discussion |
| Les identifiants d’un message passé d’un côté à l’autre, de ses images, de ses fichiers et des réactions à ce message, avec sa date et, pour un message écrit dans Twake Chat, son expéditeur | Jusqu’à la fermeture du salon, ou trente jours après la suppression du message ; moins longtemps si LINAGORA a fixé une durée |
| L’adresse d’un fichier envoyé vers Microsoft Teams | Sept jours, sauf si LINAGORA a fixé une autre durée |
| Les identifiants du travail accompli, comme les notifications envoyées par Microsoft et les appels à Twake Chat | Trente jours |
| Les périodes pendant lesquelles chaque personne avait une liaison, que comptent les relevés | Après la fin de la liaison aussi, et après le retrait de la passerelle |

Une sauvegarde de la base contient ce que la passerelle a effacé jusqu’à l’expiration de la sauvegarde. Les journaux de LINAGORA nomment aussi les messages par leurs identifiants, jamais par leur texte, et ont leur propre durée de conservation.

Un message supprimé dans Microsoft Teams disparaît ainsi de Twake Chat, quel que soit son âge, tant que son salon est ouvert. Si LINAGORA a fixé une durée, une modification, une suppression ou une réaction ne passe plus au-delà : l’autre côté garde le message tel qu’il était, et le bot de la passerelle le dit à la personne qui le modifie ou le supprime dans Twake Chat. Une personne dont la liaison est restée rompue plus longtemps que cette durée ne retrouve pas dans Twake Chat les messages les plus anciens de cette période quand elle se lie de nouveau.

## L’application d’onboarding de LINAGORA

LINAGORA inscrit, dans son propre tenant Microsoft, une seconde application à côté de celle par laquelle la passerelle agit : l’application d’onboarding. Elle existe pour que la plateforme puisse préparer un tenant pour son administrateur, dans la session de cet administrateur. Là où la page d’une URL de connexion l’offre, l’administrateur du tenant se connecte à l’application d’onboarding et accepte sa page de consentement pour son seul compte. La plateforme ajoute alors l’application de la passerelle au tenant, lui accorde ses six permissions pour tous les comptes du tenant, ce que la page de Microsoft ne montre pas, invite les comptes invités qui manquent dans un tenant partenaire, attribue l’application aux comptes des personnes que la liste d’autorisation nomme pour le tenant, exige l’attribution, supprime l’application d’onboarding du tenant et ne garde aucun jeton. Ce qu’une session laisse, l’administrateur du tenant le fait à la main ou avec un script, comme le disent les pages des tenants. L’application d’onboarding est à part exprès : un consentement à une application couvre toutes les permissions inscrites sur elle, de sorte que le consentement à l’application de la passerelle n’accorde jamais rien de la préparation.

La session d’une URL de mise à jour se connecte de nouveau à l’application d’onboarding, pour les changements en attente d’un tenant préparé : la page de consentement s’affiche de nouveau, puisque chaque session supprime l’application à sa fin, et la session demande les permissions dont ses changements ont besoin, comme le dit la liste ci-dessous. Elle refuse le compte d’un autre tenant que celui de l’URL avant d’écrire quoi que ce soit.

La page d’une URL de connexion dit si la plateforme prépare aussi le tenant, ce qu’elle fait là où les paramètres de LINAGORA nomment l’application d’onboarding. La page de consentement de Microsoft nomme alors l’application d’onboarding et ses permissions, et un administrateur de tenant qui la refuse connecte le tenant comme avant, avec le consentement propre de Microsoft à l’application de la passerelle et la préparation faite à la main. Si une étape de la session échoue, le tenant reste connecté, l’API d’administration de la plateforme et sa réponse pour Twake Pro disent que sa préparation est incomplète, et la page que lit l’administrateur du tenant dit ce qu’il fait. Si cette page ne vient jamais, parce que la plateforme s’est arrêtée pendant la session, l’application d’entreprise de l’application d’onboarding peut rester dans votre tenant : là où Twake Pro montre le tenant, une URL de mise à jour termine la préparation et supprime cette application ; là où il ne le montre pas, une URL de connexion recommence. Vous pouvez aussi supprimer l’application dans Applications d’entreprise (Enterprise apps) du centre d’administration Microsoft Entra, puis faire la préparation à la main.

Ce que l’application d’onboarding peut faire est ce que son inscription liste, et rien de plus :

- Elle ne détient que des permissions déléguées de Microsoft Graph : elle n’agit qu’en tant qu’administrateur du tenant connecté, avec les droits que cet administrateur a dans son tenant. Elle ne détient aucune permission d’application, de sorte qu’elle ne peut rien faire dans un tenant tant qu’aucun administrateur du tenant n’est connecté.
- Elle ne détient pas l’accès hors connexion (offline access), de sorte que Microsoft ne donne à la plateforme aucun jeton d’actualisation pour elle. Par conception, la plateforme garde son jeton en mémoire pour la seule préparation et l’abandonne quand elle se termine.
- Elle ne détient aucune permission de lire une discussion, un message ou un fichier.
- Elle détient `DelegatedPermissionGrant.ReadWrite.All`, pour qu’une session puisse accorder un consentement délégué pour tout le tenant : les six permissions de la passerelle, et les consentements facultatifs que l’administrateur du tenant coche. Microsoft dit qu’elle permet à l’application de gérer les octrois de permissions pour les permissions déléguées exposées par n’importe quelle API, Microsoft Graph compris, au nom de l’utilisateur connecté, et sa page de consentement la nomme « Manage all delegated permission grants ». Son `AppRoleAssignment.ReadWrite.All` est un autre pouvoir. Microsoft dit qu’elle gère les octrois de permissions d’application pour n’importe quelle API et les attributions d’application pour n’importe quelle application, et avertit qu’une telle permission permet à une application de s’accorder des privilèges supplémentaires, d’en accorder à d’autres applications ou à n’importe quel utilisateur. La plateforme s’en sert pour attribuer les utilisateurs de la passerelle à l’application d’entreprise de la passerelle.
- Par conception, une session ne demande que les permissions dont ses changements ont besoin : `User.Read`, `User.ReadBasic.All`, `Application.Read.All`, `Application.ReadWrite.All` et `AppRoleAssignment.ReadWrite.All` à chaque fois, `DelegatedPermissionGrant.ReadWrite.All` dans la première session d’un tenant, dans une session ultérieure d’un tenant dont la dernière session n’a pas fait l’octroi, et quand un consentement facultatif est coché plus tard, `User.Invite.All` quand un compte invité doit être invité, et `User.DeleteRestore.All` quand l’administrateur du tenant coche la suppression des comptes invités.
- Une session lit ce que l’octroi de l’application contient avec `Application.Read.All`, et ne demande pas `Directory.Read.All`. La page de Microsoft [List a service principal's oauth2PermissionGrants](https://learn.microsoft.com/en-us/graph/api/serviceprincipal-list-oauth2permissiongrants) (mise à jour le 2025-07-23, lue le 2026-12-25) nomme `Directory.Read.All` comme la permission la moins privilégiée pour cette lecture, et une exécution du 2026-12-23 a lu les octrois dans une session dont les permissions ne comprenaient ni celle-là ni `DelegatedPermissionGrant.ReadWrite.All`. Là où Microsoft refuse la lecture, la session ne note rien des permissions facultatives et ne laisse aucune étape : la page continue de proposer les cases comme avant.

Ses huit permissions, avec ce que la préparation en fait et ce que Microsoft dit qu’elles permettent ([Référence des permissions Microsoft Graph](https://learn.microsoft.com/fr-fr/graph/permissions-reference), lue le 22 décembre 2026, et le 24 décembre 2026 pour `DelegatedPermissionGrant.ReadWrite.All` et `User.DeleteRestore.All`) :

| Permission | La préparation s’en sert pour | Microsoft dit qu’elle permet de |
| --- | --- | --- |
| `User.Read` | Lire le nom et les domaines du tenant | Lire le profil de l’utilisateur connecté et des informations de base sur son entreprise |
| `User.ReadBasic.All` | Trouver un compte par son adresse | Lire un profil de base des autres utilisateurs : nom affiché, prénom et nom, adresse e-mail et photo |
| `Application.Read.All` | Trouver l’application d’entreprise de la passerelle, et lire les permissions que son octroi contient | Lire les applications et les principaux de service |
| `Application.ReadWrite.All` | Exiger l’attribution sur l’application d’entreprise de la passerelle, et la créer là où le tenant n’en a pas | Créer, lire, modifier et supprimer les applications et les principaux de service, et gérer les attributions de rôles d’application sauf celles que Microsoft Graph expose, mais pas les octrois de permissions déléguées |
| `AppRoleAssignment.ReadWrite.All` | Attribuer un compte à l’application d’entreprise de la passerelle | Gérer les octrois de permissions d’application pour n’importe quelle API, et les attributions d’application pour n’importe quelle application. Microsoft avertit qu’elle permet à une application de s’accorder des privilèges supplémentaires, d’en accorder à d’autres applications ou à n’importe quel utilisateur |
| `DelegatedPermissionGrant.ReadWrite.All` | Accorder à l’application de la passerelle ses six permissions pour tous les comptes du tenant, et les permissions facultatives que l’administrateur du tenant coche | Gérer les octrois de permissions pour les permissions déléguées exposées par n’importe quelle API, Microsoft Graph compris |
| `User.Invite.All` | Inviter un compte invité | Inviter des utilisateurs invités dans l’organisation |
| `User.DeleteRestore.All` | Supprimer un compte invité | Supprimer et restaurer des utilisateurs. La page « Delete a user » de Microsoft nomme `User.ReadWrite.All` seule pour supprimer un utilisateur, et un essai a montré le 23 décembre 2026 que `User.DeleteRestore.All` suffit à supprimer un compte invité : l’inscription ne détient donc pas `User.ReadWrite.All`, qui lit et écrit tout le profil de chaque utilisateur |

Les permissions sont inscrites pour ces étapes, et elles permettent ce que dit la dernière colonne : trois d’entre elles sont larges, `Application.ReadWrite.All`, `AppRoleAssignment.ReadWrite.All` et `DelegatedPermissionGrant.ReadWrite.All`. Un administrateur de tenant qui ne veut pas les donner refuse l’application d’onboarding et fait la préparation à la main, comme le disent les pages [Connecter votre tenant d’accueil](home-tenant.md) et [Connecter un tenant partenaire](partner-tenant.md).

## À propos de ce guide

Les pages Microsoft liées dans ce guide ont été lues pour la dernière fois le 22 décembre 2026. Microsoft renomme de temps à autre les menus de ses centres d’administration : là où une étape ne correspond pas à ce que vous voyez, la page liée dit où se trouve le réglage aujourd’hui.

Ce guide vit avec le code de l’intégration, [en anglais](../en/README.md) et [en français](README.md), et change dans la même modification que le processus qu’il décrit.
