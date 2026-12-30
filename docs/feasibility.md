# Étude de faisabilité (Lot 0)

**Statut : essai d'un compte invité passé le 2026-12-05, et le 2026-12-08 pour le test de trois jours ; Lot 1 ouvert le 2026-12-05 ; prototype de l'onglet Twake Chat essayé le 2026-12-15 dans Teams sur le web ; T14 et T15 passés le 2026-12-19 et verdict du cas 2 proposé (§10).** L'essai manuel sur deux tenants (§8) a eu lieu le 2026-11-14 ; ses résultats sont au §8.4. Le même jour, l'utilisateur a accepté la recommandation finale (§10) pour la phase de migration et retenu pour l'après-licence l'essai d'un compte invité (§4.14), dont le protocole est au §8.5. Le 2026-12-04, il a fixé l'objectif à la réduction maximale des licences Teams, gelé le Lot 1 jusqu'au résultat de cet essai et lancé en parallèle un prototype de l'onglet Twake Chat (§10). Le 2026-12-05, l'essai a passé tous ses points sauf I8, les trois jours, et l'utilisateur a ouvert le Lot 1 sans attendre I8 (§8.5, §10). I8 a passé : le jeton de G a tenu 190 heures sans nouveau code, jusqu'à l'arrêt du script le 2026-12-13 (§8.5). Ticket : [#2](https://github.com/linagora/twake-teams-connect/issues/2).

**Sources.** Toutes ont été consultées le 2026-11-13, sauf mention d'une lecture le 2026-11-14. Un fait observé pendant l'essai renvoie au §8.4. La date entre parenthèses après un lien est celle de la dernière mise à jour de la page ; pour une page Microsoft Learn, c'est sa métadonnée `updated_at`. « Inférence » marque une lecture qu'aucune source n'énonce ; « non trouvé », un fait cherché sans succès. Le détail des recherches est dans [docs/research/](research/), et l'annexe A reprend toutes les sources.

**Vocabulaire.** Celui de [GLOSSARY.md](../GLOSSARY.md). Le glossaire donne lui-même collaborateur, collègue Teams, partenaire, commanditaire, compte invité, compte sous licence, liaison, liste d'autorisation, fantôme, onglet Twake Chat et notification d'activité ; ce document traduit les autres termes : administrateur du bridge (bridge admin), administrateur du tenant (tenant admin), tenant d'accueil (home tenant), tenant partenaire (partner tenant), tenant de test (test tenant), salon portail (portal room), chat Teams (Teams chat).

## 1. Synthèse

- **Objectif révisé le 2026-12-04 : réduire au maximum les licences Teams**, sans quoi passer à Twake Chat n'a pas d'intérêt (§10). Pour les partenaires, le bridge agit par un compte invité de chaque collaborateur dans chaque tenant partenaire ([ADR 0006](adr/0006-act-through-a-guest-account-in-each-partner-tenant.md), acceptée le 2026-12-05) : l'essai du §8.5 a montré qu'un tel compte envoie, lit et reçoit les notifications des messages, en 1:1 et en groupe, y compris avec un partenaire d'un autre tenant, et son jeton a tenu 190 heures sans nouvelle connexion, du 2026-12-05 au 2026-12-13 (I8). Pour les collègues restés sur Teams dans la même organisation, Twake Chat s'afficherait dans un onglet Teams ([ADR 0007](adr/0007-teams-colleagues-chat-in-a-twake-chat-tab.md), proposée). Le Lot 1 démarre le 2026-12-05 (§10).
- **A1, Microsoft Graph en délégué, est vérifiée**, et acceptée le 2026-11-14 pour la phase de migration : le bridge agit avec le compte Teams de chaque collaborateur lié ([ADR 0001](adr/0001-act-through-each-internal-users-teams-account.md)). C'est la seule voie documentée qui envoie un message au nom de la personne, en 1:1 comme en groupe, et l'essai du 2026-11-14 l'a vérifiée entre deux tenants indépendants (§8.4). Elle garde une licence par collaborateur lié : depuis le 2026-12-04, elle n'est plus que le dernier recours.
- **La réception doit passer par des notifications de changement, pas par une interrogation périodique.** Microsoft limite le polling à une fois par jour, et le classe au-delà comme une violation des conditions d'utilisation de ses API (§4.3). L'[ADR 0005](adr/0005-subscribe-to-each-linked-users-chat-messages.md), acceptée le 2026-11-14, remplace donc l'[ADR 0002](adr/0002-poll-each-linked-users-chats.md), qui interrogeait chaque liaison toutes les quelques secondes. La spec [#1](https://github.com/linagora/twake-teams-connect/issues/1) est révisée en ce sens le 2026-12-05, et ses tickets le même jour (§10).
- **L'essai a tranché ce que la documentation taisait** sur l'envoi, la lecture et les notifications en délégué dans un chat avec un partenaire (§8.4). Depuis le tenant de test, X a créé le 1:1 et un groupe avec P, y a envoyé et lu des messages, et son abonnement a signalé chaque message en moins d'une seconde, y compris dans un groupe créé par P.
- **La limite documentée des groupes créés par un partenaire ne s'est pas vérifiée.** Selon Microsoft, Graph ne liste les membres d'un chat de groupe que depuis le tenant de l'utilisateur qui l'a créé ; X a pourtant listé ceux du groupe créé par P (§4.5). Ce résultat, contraire à la documentation, peut changer : si Graph refuse un jour cette liste, elle devient `UNSUPPORTED` sans arrêter les messages (§10).
- **Get user ne trouve pas un partenaire par son adresse e-mail** : `404` depuis le tenant de test (E7), et aucune autre recherche n'est documentée (§4.6). Le bridge atteint un partenaire par les identifiants lus dans un chat existant, comme le prévoit le ticket [#13](https://github.com/linagora/twake-teams-connect/issues/13).
- **Les autres voies sont écartées.** Un bot Teams (A2) ne peut pas entrer dans un 1:1 avec un partenaire et parle en son propre nom. Graph sans utilisateur (A3) n'envoie de message que pour une migration. Le seul bridge existant qui traite les comptes professionnels (B) repose sur des interfaces Teams non documentées et sur l'identifiant client de Microsoft.
- **Les engagements européens de Microsoft n'ouvrent pas les chats Teams à un concurrent** : la Commission a refusé une interopérabilité de message à message. Ils garantissent en revanche l'export des données Teams d'un client de l'EEE, dont la portée pour le bridge demande une lecture juridique (§4.13).
- **Après le retrait de sa licence, un collaborateur n'a plus de voie documentée sans action du partenaire** (§4.14). Azure Communication Services se limite aux réunions, le chat par simple adresse e-mail n'est pas sorti, Teams Free exige un compte Microsoft personnel, et un bot installé chez le partenaire lui fait écrire au bot, pas à la personne. La voie la plus proche est un compte invité dans chaque tenant partenaire, sans licence, où le partenaire voit la personne ; Microsoft ne documente pas qu'un invité se serve des API de chat de Graph, ce que l'essai du 2026-12-05 a observé (§8.5). Le 2026-12-04, l'utilisateur retient cette voie, avec l'action de l'administrateur de chaque tenant partenaire, sous réserve de l'essai, et l'accepte le 2026-12-05 (§10).
- **Coût** : aucune licence Teams pour un collaborateur qui passe par des comptes invités, comme l'essai l'a vu (§8.5) ; les invités entrent dans la facturation d'External ID du tenant partenaire, gratuite jusqu'à 50 000 utilisateurs actifs par mois (§8.5, point 5). Une licence Teams par collaborateur qui garde un compte sous licence, en dernier recours. Les API Teams ne sont plus facturées à l'appel depuis le 25 août 2025 (§4.11).
- **Cas 2 : Conditional Go proposé le 2026-12-19** (§10). L'onglet Twake Chat et ses notifications d'activité marchent dans Teams sur le web, dans Teams pour Mac et dans Teams pour Android ; les collaborateurs n'ont pas besoin de licence Teams pour échanger avec les collègues Teams. Les conditions, à lever avant un pilote, sont au §10.
- **Décisions et actions attendues de l'utilisateur** : §11.

| Périmètre | Recommandation | Essai du 2026-11-14 (§8.4) |
|---|---|---|
| Chats 1:1 avec un partenaire | A (A1) | E1, E2, E3 et E6 passent |
| Chats de groupe créés par un collaborateur | A (A1) | E4 et E6 passent |
| Chats de groupe créés par un partenaire | A (A1) | E5 passe, liste des membres comprise, contre la documentation |
| Premier chat avec un partenaire jamais vu | Par son UPN depuis un compte invité dans son tenant (I3, §8.5) ; sinon `UNSUPPORTED` (ticket [#13](https://github.com/linagora/twake-teams-connect/issues/13)) | E7 échoue : Get user ne trouve pas son adresse |
| Tenants partenaires | A (A1) | Passe entre deux tenants indépendants ; à confirmer au Lot 4 avec le tenant du commanditaire |
| Sans licence Teams, objectif du 2026-12-04 | Compte invité par collaborateur et par tenant partenaire (ADR 0006, acceptée le 2026-12-05) ; sinon Twake Chat par lien, puis une licence | Hors de cet essai ; essai d'un compte invité du 2026-12-05 : tout passe, I8 compris (§8.5) |
| Collègues Teams de la même organisation | Onglet Twake Chat dans Teams (ADR 0007) : Conditional Go proposé le 2026-12-19 (§10) | Hors de cet essai ; T14 et T15 passent le 2026-12-19 sur la plateforme de dev (§10) |

## 2. Périmètre et méthode

- **Besoin** ([PRD](prd.md)) : environ 200 collaborateurs passent à Twake Chat et gardent leurs chats Teams 1:1 et de groupe avec environ 600 partenaires d'autres tenants Microsoft 365, en texte brut, sans que les partenaires installent quoi que ce soit. Fichiers, canaux, réunions et appels sont hors périmètre.
- **Méthode** : lecture de la documentation Microsoft actuelle (Microsoft Learn, conditions d'utilisation des API), du code des bridges existants et des dépôts Twake publics. Les seuls appels à de vrais tenants sont ceux de l'essai du §8, fait le 2026-11-14 avec Graph Explorer et le client Teams. Un fait Microsoft vient de la documentation ou d'un essai daté ; un README est une affirmation à tester.
- **Règles du projet qui filtrent les voies** ([AGENTS.md](../AGENTS.md), section Security) : le bridge se connecte uniquement par des flux Microsoft documentés, auxquels l'administrateur du tenant et l'utilisateur ont consenti ; MFA, accès conditionnel et CAPTCHA restent actifs ; une interface Teams non documentée reste une piste de recherche, jamais la base du bridge ; un collaborateur n'atteint un chat Teams qu'à travers une liaison qu'il a faite lui-même.

## 3. Voies étudiées

| Voie | Principe | Statut |
|---|---|---|
| A1 | Graph délégué : le bridge agit avec le jeton de chaque collaborateur lié | Acceptée le 2026-11-14 pour la migration ; essai passé le même jour (§8.4) |
| A2 | Bot Teams : une application Teams installée dans les chats | Écartée comme base (§4.7) |
| A3 | Graph sans utilisateur : permissions d'application | Écartée (§4.8) |
| B | Bridge Matrix–Teams existant | Écartée (§6) |
| Recherche | Interfaces internes des clients Teams | Hors socle (§12) |
| Après-licence | Sans compte Microsoft ni licence : ACS, chat par adresse e-mail, Teams Free, bot chez le partenaire, compte invité | Aucune sans action du partenaire ; compte invité, voie la plus proche, retenu le 2026-12-05 après son essai (§4.14, §8.5, §10) |

## 4. Faits Microsoft

### 4.1 Envoyer un message

- [Send chatMessage in a chat](https://learn.microsoft.com/en-us/graph/api/chat-post-messages) (2026-05-19) : permission déléguée `ChatMessage.Send`, la moins privilégiée, ou `Chat.ReadWrite`, `Group.ReadWrite.All`. La seule permission d'application est `Teamwork.Migrate.All`, qui sert à importer des messages (« Example 2: Import a message »). Comptes Microsoft personnels : « Not supported. »
- Corps minimal `{"body":{"content":"Hello world"}}`, réponse `201 Created` (même page, Example 1).
- La page avertit : « It's a violation of the terms of use to use Microsoft Teams as a log file. »
- Non trouvé : une phrase de cette page sur l'envoi dans un chat dont un membre appartient à un autre tenant.

### 4.2 Créer ou reprendre un chat

- [Create chat](https://learn.microsoft.com/en-us/graph/api/chat-post) (2025-12-03) : `Chat.Create`, en délégué et en application ; réponse `201 Created`. « Only one one-on-one chat can exist between two members. If a one-on-one chat already exists, this operation returns the existing chat and doesn't create a new one. » À l'essai, la reprise a répondu `201`, pas `200`, avec le chat existant (E3, §8.4).
- Membres, même page : « Every user who will participate in the chat, including the user who initiates the create request, must be specified in this list. » et « Out-of-tenant external users must be assigned with `owner` role. »
- Example 7, « Create a one-on-one chat with a federated user (outside of own organization) », désigne le partenaire par son identifiant et son `tenantId`. Example 2 crée un groupe de trois membres. Non trouvé : un nombre minimal de membres pour un groupe. À l'essai, Graph a accepté un groupe de deux membres, et refusé un deux-points dans `topic` : `400`, « Chat topic contains invalid Character: ':'. » ; un corps de message l'accepte (E4, §8.4).
- [Add member to a chat](https://learn.microsoft.com/en-us/graph/api/chat-post-members) (2025-07-23) : permission déléguée `ChatMember.ReadWrite`. Example 6, « Add an out-of-tenant external user to a chat, sharing no chat history », passe l'identifiant, le `tenantId` et le rôle `owner`.
- [Permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference) (2026-11-07), en délégué : consentement administrateur requis pour `ChatMember.ReadWrite` et `CrossTenantInformation.ReadBasic.All` ; non requis pour `ChatMessage.Send`, `Chat.ReadWrite`, `Chat.Read` et `Chat.Create`.
- `Chat.ReadWrite` figure parmi les permissions plus privilégiées acceptées pour lister, lire et envoyer des messages, créer un chat, ajouter un membre et s'abonner (pages citées aux §4.1, §4.2 et §4.4), au prix d'un droit plus large que la somme des permissions minimales.
- Qu'une permission n'exige pas de consentement administrateur ne veut pas dire qu'un utilisateur peut y consentir seul. Le réglage « Let Microsoft manage your consent settings » : « This is also the default for a new tenant. » Les utilisateurs y consentent à toute permission déléguée qui leur est ouverte, sauf une liste où figurent `Chat.Read` et `Chat.ReadWrite`, mais ni `ChatMessage.Send`, ni `Chat.Create`, ni `Chat.ReadBasic` ([Manage app consent policies](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies), 2026-08-28, lue le 2026-11-14). Or lire un message demande au moins `Chat.Read` ([Get chatMessage](https://learn.microsoft.com/en-us/graph/api/chatmessage-get), 2025-07-23), comme lister les messages d'un chat et s'abonner à `/users/{id}/chats/getAllMessages` (§4.4). Inférence : dans un tenant à ce réglage, un collaborateur consent seul à l'envoi et à la création de chats, mais la lecture et la réception de A1 demandent un consentement administrateur.

### 4.3 Recevoir : le polling est limité à une fois par jour

- [Use the Microsoft Graph API to work with Microsoft Teams](https://learn.microsoft.com/en-us/graph/api/resources/teams-api-overview), section « Polling requirements » (2024-11-21) : « If your app polls to see whether a resource has changed, you can only do that once per day. […] If you need to hear about changes more frequently than that, you should create a subscription to that resource and receive change notifications (webhooks). »
- Même section : « Polling is doing a GET operation on a resource over and over again to see if that resource has changed. You're allowed to GET the same resource multiple times a day, as long as it's not polling. » Puis : « Apps that don't follow these polling requirements will be considered in violation of the Microsoft APIs Terms of Use. This may result in additional throttling or the suspension or termination of your use of the Microsoft APIs. »
- Même section : « When polling for new messages, you must specify a date range where supported. »
- En délégué, `delta` et `getAllMessages` ne sont pas disponibles pour les messages de chat ([chatMessage: delta](https://learn.microsoft.com/en-us/graph/api/chatmessage-delta), 2025-11-01 ; [chats: getAllMessages](https://learn.microsoft.com/en-us/graph/api/chats-getallmessages), 2026-11-07).
- **Conséquence.** L'ADR 0002 lisait les chats de chaque liaison « every few seconds » : c'est un polling au sens de cette page. La réception passe donc par les notifications de changement (§4.4), avec une réconciliation au plus une fois par jour ([ADR 0005](adr/0005-subscribe-to-each-linked-users-chat-messages.md)). Inférence : un GET déclenché par une notification, ou par la reprise du bridge après une interruption, n'est pas un polling, puisque la page vise la répétition en boucle.

### 4.4 Recevoir : notifications de changement

- [Create subscription](https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions) (2026-04-07), permissions pour `chatMessage` :
  - `/users/{id}/chats/getAllMessages`, « chat messages for all chats a particular user is part of » : délégué `Chat.Read`, `Chat.ReadWrite` ;
  - `/chats/{id}/messages` : délégué `Chat.Read`, `Chat.ReadWrite` ;
  - `/chats/getAllMessages`, toute l'organisation : délégué « Not supported », application `Chat.Read.All`.
- Contradiction : [Delete subscription](https://learn.microsoft.com/en-us/graph/api/subscription-delete) (2026-04-07) et [Update subscription](https://learn.microsoft.com/en-us/graph/api/subscription-update) (2026-08-04) donnent « Not supported » en délégué pour `/chats/{id}/messages`, alors que Delete accepte `Chat.Read` pour `/users/{id}/chats/getAllMessages`. La page [Chat message notifications](https://learn.microsoft.com/en-us/graph/teams-changenotifications-chatmessage) (2026-04-03) donne son exemple au niveau utilisateur sur `/beta/subscriptions`. Inférence : l'abonnement au niveau utilisateur est le seul cohérent en délégué. L'essai l'a créé sur `v1.0`, renouvelé et supprimé en délégué (E6, §8.4).
- Sans données de ressource, la notification ne porte que des identifiants et aucun certificat n'est nécessaire ; « GET calls always return the current state of the message. » (même page). Avec données de ressource, `encryptionCertificate` est « required when includeResourceData is true » ([Resource data](https://learn.microsoft.com/en-us/graph/change-notifications-with-resource-data), 2026-04-17).
- [Subscription resource](https://learn.microsoft.com/en-us/graph/api/resources/subscription) (2026-09-17) : durée maximale « 4,320 minutes (three days) » pour Teams `chatMessage` ; toute expiration à moins de 45 minutes est portée à 45 minutes ; `lifecycleNotificationUrl` est « Required for Teams resources if the `expirationDateTime` value is more than 1 hour from now » ; latence pour `chatMessage` : « Less than 10 seconds » en moyenne, « 1 minute » au plus.
- [Change notifications overview](https://learn.microsoft.com/en-us/graph/change-notifications-overview) (2026-04-07), quotas pour `chatMessage` : « Per app and channel or chat combination: 1 subscription », « Per user (for subscriptions tracking chat messages in all chats the user is part of): 10 subscriptions », « Per organization: 10,000 total subscriptions ». Ce plafond est « shared cumulatively across **all Teams change notification subscriptions** in the tenant » ; au-delà, la création échoue en `403 Forbidden`.
- [Webhook delivery](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks) (2026-04-22) : un point de terminaison « publicly accessible, HTTPS-secured » ; la validation répond « HTTP 200 OK », en « text/plain », avec le `validationToken` décodé, « within 10 seconds » ; chaque notification attend un 2xx « within 3 seconds » ; les nouvelles tentatives durent « up to 4 hours » ; un jeton d'accès expiré arrête la livraison. La page Overview cite aussi Event Hubs et Event Grid ; leur prise en charge de `chatMessage` : non trouvée. À l'essai, chacun des deux renouvellements valides a aussi déclenché une validation au récepteur (E6, §8.4). Inférence : le bridge répond à la validation pendant toute la vie d'un abonnement, pas seulement à sa création.
- [Lifecycle events](https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events) (2026-04-07) : `reauthorizationRequired` arrive notamment « When the access token is about to expire » ; `subscriptionRemoved` couvre Teams `chatMessage` ; `missed` n'existe que pour Outlook. Après un `subscriptionRemoved`, « The app needs to fetch those changes on its own. »
- Non trouvé : le comportement d'un abonnement délégué pour un message écrit par un partenaire. L'essai l'a observé : l'abonnement de X a signalé chaque message de P, en 1:1 comme en groupe, en moins d'une seconde (E6, §8.4).
- ADR 068 prévoit ce cas. Un service annexe apprend l'activité du produit « from the product's webhooks, from a plugin in the product that publishes to RabbitMQ, or by polling the admin API when the product offers neither », et son entrée HTTP comprend « the product's webhooks » ([ADR 068](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-068.md)). Inférence : `clientState`, renvoyé dans chaque notification, tient lieu de la signature que l'ADR 068 vérifie.
- Inférence, dimensionnement : un abonnement par collaborateur lié, soit environ 200 pour le commanditaire, renouvelés au plus tous les trois jours. La part du quota de 10 000 déjà prise par d'autres applications du tenant d'accueil reste à mesurer.

### 4.5 Chats avec des partenaires

- [List members of a chat](https://learn.microsoft.com/en-us/graph/api/chat-list-members) (2026-06-19) : « This method supports federation. For one-on-one chats, at least one chat member must belong to the tenant the request initiates from. For group chats, the chat must be initiated by a user in the tenant the request initiates from. »
- [Get chat](https://learn.microsoft.com/en-us/graph/api/chat-get) (2026-06-19) : « This method supports federation. To access a chat, at least one chat member must belong to the tenant the request initiated from. »
- [List chats](https://learn.microsoft.com/en-us/graph/api/chat-list) (2026-04-13) : « This method supports federation. » ; `$orderby` n'accepte que `lastMessagePreview/createdDateTime` décroissant ; `$top` vaut au plus 50 ; avec `$expand=members`, la réponse s'arrête à « a maximum of **25 member items** ».
- [List messages in a chat](https://learn.microsoft.com/en-us/graph/api/chat-list-messages) (2025-07-23) : sa phrase sur la fédération ne vise que le contexte applicatif. `$filter` porte sur `lastModifiedDateTime` (`gt`, `lt`) ou `createdDateTime` (`lt`), et « the `$filter` query option is ignored » si `$orderby` ne porte pas sur la même propriété.
- [External access](https://learn.microsoft.com/en-us/microsoftteams/communicate-with-users-from-other-organizations) (2026-08-07) : un utilisateur en accès externe peut « Be added to a group chat | Yes ».
- Un [aadUserConversationMember](https://learn.microsoft.com/en-us/graph/api/resources/aaduserconversationmember) expose `userId`, `email` et `tenantId` (2025-11-04). L'expéditeur d'un message est un [teamworkUserIdentity](https://learn.microsoft.com/en-us/graph/api/resources/teamworkuseridentity), avec un `tenantId` facultatif et le type `federatedUser` (2025-12-03). À l'essai, les messages de P portaient `userIdentityType` à `aadUser`, comme ceux de X : seul `tenantId` distingue le partenaire (§8.4).
- **Essai du 2026-11-14, contre la phrase de List members citée plus haut** : depuis le tenant de test, X a listé les membres d'un groupe créé par P, que Graph rattache au tenant partenaire (`tenantId`) : `200`, trois membres. X y a aussi lu et envoyé des messages (E5, §8.4). Inférence : un comportement contraire à la documentation peut changer sans préavis ; le bridge garde un repli `UNSUPPORTED` pour cette liste (§10).
- Non trouvé : une phrase qui garantit l'envoi ou les notifications en délégué dans un chat avec un membre d'un autre tenant. L'essai les a observés dans les trois chats (§8.4).

### 4.6 Identité : d'une adresse e-mail à un partenaire

- Non trouvé : une recherche Graph documentée qui mène d'une adresse e-mail à l'identifiant et au `tenantId` d'un utilisateur d'un autre tenant. Example 7 de Create chat utilise des GUID. Un modérateur de Microsoft Q&A a écrit le 2025-07-08 : « Microsoft does not currently provide official documentation on this issue » ([question 2285616](https://learn.microsoft.com/en-us/answers/questions/2285616/how-to-create-a-one-on-one-chat-with-an-external-u)).
- D'un domaine à un tenant seulement : [findTenantInformationByDomainName](https://learn.microsoft.com/en-us/graph/api/tenantrelationship-findtenantinformationbydomainname) (2025-11-13) prend le « Primary domain name of a Microsoft Entra tenant » et renvoie son `tenantId`, avec la permission déléguée `CrossTenantInformation.ReadBasic.All`, qui demande un consentement administrateur.
- Le client Teams cherche un partenaire « Only by email or Session Initiation Protocol (SIP) address » (page External access) ; aucun équivalent Graph n'est documenté.
- Inférence : un partenaire devient joignable par Graph une fois qu'un chat existe avec lui ; ses identifiants se lisent alors dans les membres et dans les expéditeurs. L'essai la conforte : `GET /users/<adresse-de-P>` répond `404` `Request_ResourceNotFound` depuis le tenant de test (E7), et l'identifiant et le `tenantId` de P figurent dans les membres et les messages des trois chats (§8.4). C'est ce que prévoit le ticket [#13](https://github.com/linagora/twake-teams-connect/issues/13) : une adresse jamais vue reçoit `UNSUPPORTED`.

### 4.7 Bots Teams (voie A2)

- [Apps for external users](https://learn.microsoft.com/en-us/microsoftteams/apps-external-users) (2026-06-25) : « Apps in one-on-one chat with external users aren't supported. » ; « External users don't have access to the Teams app store of the host organization and can't add apps in chats. » ; « Native users can add and use apps in group chats with external users. » ; « A native user is a signed-in Teams user who creates a chat or a meeting. »
- Inférence : dans un groupe créé par un partenaire, c'est le collaborateur que Microsoft range parmi les « external users », et il ne peut pas y ajouter le bot.
- [Receive all chat messages](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/enable-receive-all-chat-messages) (2026-10-28) : sans permission RSC, un bot ne reçoit que les messages où il est mentionné ; avec `ChatMessage.Read.Chat`, il reçoit « all user messages in the group chat where the app is installed ». Non trouvé : ce comportement dans un groupe avec des utilisateurs en accès externe.
- [Send proactive messages](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages) (2026-10-13) : « For a group chat or team, the app that contains your agent must be first installed in that location. »
- [teamsAppSettings](https://learn.microsoft.com/en-us/graph/api/resources/teamsappsettings?view=graph-rest-beta) (beta, 2025-06-14) : `isChatResourceSpecificConsentEnabled` à false « blocks the installation of any Teams app that requires resource-specific permissions in a chat or a meeting ».
- [App permissions](https://learn.microsoft.com/en-us/microsoftteams/app-permissions) (2026-05-22) : « By default, bots don't have the ability to act on behalf of the user ». Un message envoyé par un bot porte l'application comme expéditeur ([chatMessageFromIdentitySet](https://learn.microsoft.com/en-us/graph/api/resources/chatmessagefromidentityset), 2024-11-21).
- Conséquence : A2 ne couvre pas le 1:1 avec un partenaire, et le partenaire lit le bot, pas la personne. Par l'inférence ci-dessus, A2 ne couvre pas non plus les groupes créés par un partenaire.

### 4.8 Graph sans utilisateur (voie A3)

- Envoi : la seule permission d'application est `Teamwork.Migrate.All`, pour l'import de messages (§4.1).
- Réception : un abonnement `/chats/getAllMessages` couvre toute l'organisation avec `Chat.Read.All` (§4.4).
- [Export Teams content](https://learn.microsoft.com/en-us/microsoftteams/export-teams-content) (2026-08-18) : « Teams APIs in Microsoft Graph that access sensitive data are considered protected APIs. You can call these APIs as long as the requirements for accessing without a user are met. » Les anciennes pages d'approbation des API protégées redirigent vers l'accueil Graph ou renvoient 404 (voir [docs/research](research/2026-11-13-graph-delegated-chats.md)).
- Conséquence, inférence : A3 n'envoie rien en temps réel, et sa réception lit tous les chats du tenant, au-delà des liaisons consenties et des permissions minimales exigées par les conditions d'utilisation (§4.13).

### 4.9 Consentement et durée de vie des jetons

- [Configure user consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent) (2026-08-04) : un tenant peut n'autoriser le consentement des utilisateurs « only for permissions that you classify as low impact ». Le réglage par défaut d'un nouveau tenant exclut déjà `Chat.Read` et `Chat.ReadWrite` du consentement des utilisateurs (§4.2).
- [Refresh tokens](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens) et [Configurable token lifetimes](https://learn.microsoft.com/en-us/entra/identity-platform/configurable-token-lifetimes) (2026-06-15) : un jeton d'actualisation dure « 90 days for all other scenarios » et se renouvelle « upon every use » ; la durée d'inactivité maximale est de 90 jours ; l'utilisateur ou un administrateur peut le révoquer ; une réinitialisation du mot de passe par un administrateur révoque les jetons des clients confidentiels, un changement de mot de passe par l'utilisateur lui-même non.
- [Session lifetime](https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-session-lifetime) (2026-11-02) : « On confidential clients, the system defers sign-in frequency enforcement on non-interactive sign-ins until the next interactive sign-in. »
- [Continuous access evaluation](https://learn.microsoft.com/en-us/entra/identity-platform/app-resilience-continuous-access-evaluation) (2026-06-15) : les jetons durent « up to 28 hours » ; un jeton révoqué reçoit « a 401 status and a WWW-Authenticate header ». Non trouvé : l'effet sur les appels Teams et sur les abonnements existants.
- Inférence : le bridge renouvelle les jetons, réautorise les abonnements à chaque `reauthorizationRequired`, et offre une reliaison quand le jeton est perdu (ticket [#10](https://github.com/linagora/twake-teams-connect/issues/10)).

### 4.10 Limites de débit

[Throttling limits](https://learn.microsoft.com/en-us/graph/throttling-limits) (2026-09-17), section Teams, par application et par tenant :

| Requête | Par application et tenant | Par ressource | Par utilisateur |
|---|---|---|---|
| `GET /me/chats` | 20 rps | – | 1 rps |
| `POST /chats` | 20 rps | – | – |
| `GET /chats/{id}/messages` | 20 rps | 1 rps par chat | – |
| `POST /chats/{id}/messages` | 20 rps | 1 rps par chat | 1 rps |
| `POST` ou `DELETE /chats/{id}/members` | 30 rps | 4 requêtes par minute et par chat | – |
| Abonnements : `POST`, `PATCH`, `DELETE` | 500 requêtes par 20 s | – | – |

- Même page : « A sustained limit of approximately 83 percent of the listed value is also evaluated over a longer window ».
- Même page, relue le 2026-12-19 dans sa version du 2026-11-19, pour les notifications d'activité du cas 2 (§4.15) : `POST /users/{user-id}/teamwork/sendActivityNotification`, 50 requêtes par seconde pour l'application, tous tenants confondus, et 5 dans un tenant, sans limite par utilisateur ; l'envoi groupé, `POST /teamwork/sendActivityNotificationToRecipients`, 20 et 2. « A request is throttled when it exceeds any limit that applies to it. »
- [Throttling](https://learn.microsoft.com/en-us/graph/throttling) (2025-08-06) : « The failed response includes the Retry-After response header » ; sans cet en-tête, recul exponentiel.

### 4.11 Licences et coûts

- [Metered APIs](https://learn.microsoft.com/en-us/graph/metered-api-list) (2026-04-03) : « Starting August 25, 2025, the Teams APIs are no longer metered, and no billing configuration is required to use these APIs. »
- [Manage user access to Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/user-access) (2026-07-02) : « Except for joining Teams meetings anonymously, each user in your organization must have a Teams license before they can use Teams. »
- Même page : depuis le 1er avril 2024, et dès le 1er octobre 2023 dans l'Espace économique européen et en Suisse, un nouveau client Enterprise achète « one E1/E3/E5 (no Teams) suite and one Teams standalone » ; les suites Business existent « in versions both with and without Teams ». Une licence dont le nom porte « (no Teams) » ne suffit donc pas à un compte de l'essai.
- A1 suppose que chaque collaborateur garde un compte Teams sous licence dans le tenant d'accueil (ADR 0001) : environ 200 licences pour le commanditaire. Les conditions d'utilisation interdisent de rendre une application disponible « in a manner that circumvents the need for users to obtain a valid license » (§4.13, clause 3(b)(13)).
- Le [PRD](prd.md) prévient que « le maintien de quelques licences Microsoft ne garantit pas la représentation de 200 identités » (§3, point 4). Inférence : aucune voie ne fait mieux qu'une licence Teams par collaborateur. Un bot (A2) n'entre dans un groupe avec des partenaires que par l'utilisateur Teams qui a créé ce groupe (§4.7) : avec quelques comptes sous licence, les partenaires ne verraient que ces comptes et le bot. Les chats avec les partenaires que lirait Graph sans utilisateur (A3) restent ceux des comptes Teams des collaborateurs, qui gardent donc leur licence.
- Tenants pour l'essai :
  - [Try or buy a Microsoft 365 for business subscription](https://learn.microsoft.com/en-us/microsoft-365/commerce/try-or-buy-microsoft-365) (2026-04-23) : un essai gratuit de 30 jours de Microsoft 365 Business Basic, Standard ou Premium ; « Trial-only tenants are limited to 30 days and 300 GB. » À la fin de l'essai, l'abonnement « renews to an annual term subscription by default, unless you turn off recurring billing » ; coupée, la facturation récurrente laisse l'essai expirer à la fin du mois, « and your credit card isn't charged ».
  - [Microsoft 365 Developer Program](https://learn.microsoft.com/en-us/office/developer-program/microsoft-365-developer-program) (2026-09-08) : un bac à sable E5 pour les abonnés Visual Studio Professional ou Enterprise, les membres d'ISV Success ou d'un niveau éligible du Microsoft AI Cloud Partner Program, et les clients d'un contrat Premier ou Unified Support. Sa [FAQ](https://learn.microsoft.com/en-us/office/developer-program/microsoft-365-developer-program-faq) (2026-11-06) : « pre-provisioned with Microsoft Teams, SharePoint, Outlook, and Office; 24 test users plus one admin », et « good for up to 90 days ».
  - Un tenant d'essai seul est coupé par défaut de l'accès externe des autres tenants (§4.12). Non trouvé : si un bac à sable compte comme tel. Inférence : il n'a pas de licence achetée, et l'essai le traite comme un tenant d'essai seul.

### 4.12 Administration des tenants

**Accès externe Teams**, d'après [Manage external meetings and chat](https://learn.microsoft.com/en-us/microsoftteams/trusted-organizations-external-meetings-chat) (2026-08-07) sauf mention contraire :

- « By default, all external domains are allowed. » La confiance est mutuelle : « the organizations that you trust must also trust your organization, and their users must be enabled for external access. » Le réglage de l'organisation et la stratégie des utilisateurs doivent tous deux l'autoriser, et « Both the organization settings and user policies are turned on by default. »
- Le réglage se trouve dans le centre d'administration Teams, sous « Users > External access », à la ligne « Teams and Skype for Business users in external organizations ». Le rôle Teams Administrator peut « Manage all org-wide settings, including federation » ([Teams admin roles](https://learn.microsoft.com/en-us/microsoftteams/using-admin-roles), 2026-07-28).
- Les « Teams trial-only tenants (that don't have any purchased licenses) » sont bloqués par défaut. Le tenant qui veut les joindre exécute `Set-CsTenantFederationConfiguration -ExternalAccessWithTrialTenants "Allowed"`, avec le module PowerShell MicrosoftTeams « at least version 6.4.0 ». « Two tenants with only trial subscriptions can federate with each other if the -ExternalAccessWithTrialTenants parameter value is Allowed by both tenants. » Revenir à `Blocked` retire aussi les utilisateurs du tenant d'essai des chats existants.
- Une liste blanche n'ouvre l'accès qu'à quelques tenants d'essai : `-AllowedTrialTenantDomains` sert à « safelist specific "trial-only" tenant domains, while keeping the `ExternalAccessWithTrialTenants` set to `Blocked` ». Elle s'étend par `@{Add=$list}`, se réduit par `@{Remove=$list}`, et n'est pas lue quand ce réglage vaut `Allowed` ([Set-CsTenantFederationConfiguration](https://learn.microsoft.com/en-us/powershell/module/microsoftteams/set-cstenantfederationconfiguration), 2026-05-11). Non trouvé : la version du module qui l'introduit.
- Le 2026-11-14, le module MicrosoftTeams 8.0.0 a refusé la forme `@{Remove=$list}` de l'exemple 16 : « Invalid input parameters ». La même page, relue ce jour-là, ajoute à l'exemple 14 : « The array of `AllowedTrialTenantDomains` can be emptied by running the following command: `Set-CsTenantFederationConfiguration -AllowedTrialTenantDomains @()`. » Cette commande a vidé la liste, qui ne contenait que le domaine du tenant partenaire (§8.4). Le 2026-12-30, le même module a refusé `@{Add=$list}` de la même façon, la liste contenant déjà un domaine. La liste entière, l'ancien domaine et le nouveau, a été acceptée (exemples 13 et 14) ; dix-neuf minutes plus tard au plus, chaque tenant trouvait les comptes de l'autre.
- Non trouvé : le délai d'application d'un changement d'accès externe. À l'essai, un ajout à la liste blanche s'appliquait 33 minutes plus tard au plus (§8.4).
- Inférence : les partenaires qui discutent déjà avec les collaborateurs n'ont rien à changer, puisque le bridge passe par les mêmes comptes ; un partenaire en accès externe peut être ajouté à un chat de groupe (§4.5). À l'essai, le tenant partenaire n'a rien changé à son accès externe (§8.4).

**Consentement et enregistrement d'une application**

- Un consentement administrateur à des permissions déléguées de Graph peut venir d'un Privileged Role Administrator, ou d'un « Cloud Application Administrator, AI Administrator, or Application Administrator », qui consentent à toute permission « except Microsoft Graph app roles (application permissions) » ([Grant tenant-wide admin consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent), 2026-08-27). Il se donne dans le centre d'administration Entra, par le bouton « Grant admin consent » de la page « Permissions » de l'application d'entreprise, ou par l'URL `https://login.microsoftonline.com/{organization}/adminconsent?client_id={client-id}`.
- « Assignment required » : « If this option is set to Yes, then users and other applications or services must first be assigned this application before being able to access it. » Un Global Administrator s'y connecte quel que soit ce réglage ([Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties), 2026-10-21). Inférence : l'administrateur du tenant d'accueil peut réserver l'application du bridge aux collaborateurs appelés à se lier.
- Par défaut, « Member users can register applications » ; régler « Register applications » sur No réserve l'enregistrement aux titulaires du rôle Application Developer ([Default user permissions](https://learn.microsoft.com/en-us/entra/fundamentals/users-default-permissions), 2026-06-23).

**Accès conditionnel**

- Microsoft recommande de s'approcher d'un « unilateral block on device code flow », par une stratégie qui coche « Device code flow » sous « Conditions > Authentication Flows » et choisit « Block access » ([Block authentication flows](https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-block-authentication-flows), 2026-04-07). La condition reste marquée « Authentication flows (preview) » ([Conditions in Conditional Access](https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-conditional-access-conditions), 2026-09-28).
- Inférence : un tenant qui suit ce conseil ferme la connexion par code d'appareil de YourSandwich/mautrix-teams (§6), mais pas la connexion par redirection que prévoit A1, dont [AGENTS.md](../AGENTS.md) cite le « Microsoft sign-in callback ».

**Graph Explorer**

- L'utilisateur ou l'administrateur consent permission par permission, par l'onglet « Modify permissions », encore en préversion, ou par « Consent to permissions » sous l'avatar ([Graph Explorer features](https://learn.microsoft.com/en-us/graph/graph-explorer/graph-explorer-features), 2025-08-06). Microsoft conseille un tenant de développement plutôt que le tenant de production et prévient : « If you choose to sign in with your organizational account, running any write request in Graph Explorer might affect the data in the tenant. » ([Graph Explorer overview](https://learn.microsoft.com/en-us/graph/graph-explorer/graph-explorer-overview), 2025-08-06).
- Retirer ces consentements, d'après deux pages lues le 2026-11-14 : « You can't revoke permissions in the **User consent** tab using the portal. You can revoke these permissions using Microsoft Graph API calls or PowerShell cmdlets. » ([Review permissions granted to enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-application-permissions), 2026-02-19). Le portail supprime en revanche l'application d'entreprise, sous « Entra ID > Enterprise apps | All applications », puis « Properties » et « Delete » ; elle « remains in a suspended state in the recycle bin for 30 days », pendant lesquels elle se restaure ([Delete an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/delete-application-portal), 2026-03-03). Inférence : la supprimer retire les consentements qui s'y rattachent ; c'est la voie suivie après l'essai (§11, action 10).

### 4.13 Conditions d'utilisation et conformité

[Microsoft APIs Terms of Use](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use) (2025-10-30, « Last Updated: October 2025 ») :

- 2(b) : « If registration is required, you must register your Application with Microsoft. » et, pour les identifiants d'accès, « Do not try to circumvent them. »
- 3(a) : « You may use the Microsoft APIs only as expressly permitted in these API Terms. »
- 3(b)(3) : ne pas utiliser les API « for the purpose of migrating Customers away from a Microsoft Offering unless approved by Customers ». « Customer(s) » désigne le titulaire de la licence du service en ligne Microsoft, y compris ses administrateurs et ses utilisateurs (1(a)).
- 3(b)(4) : pas de copie des données « except as necessary to enable an intended usage scenario for your Application ».
- 3(b)(5) : pas plus que « the minimum amount of data, or more than the minimum permissions ».
- 3(b)(7) : « Attempt to circumvent the limitations Microsoft sets on your use of the Microsoft APIs. »
- 3(b)(8) : pas d'usage qui « works around any technical limitations of the Microsoft APIs or of the accessed Microsoft Offering ».
- 3(b)(13) : ne pas rendre l'application disponible « in a manner that circumvents the need for users to obtain a valid license ».
- 3(b)(14) : pas de redistribution ni de revente des données obtenues par ces API (§4.14).
- 3(b)(15) : ne tromper personne, même par omission, sur le besoin d'une licence.
- 4 : Microsoft surveille notamment « user impersonation, application impersonation, or illicit consent grant(s) ».
- 5(a) à 5(d) : consentements préalables, données locales tenues à jour, suppressions comprises, politiques de conservation et de suppression « including deleting all data when your user abandons your Application », déclaration de confidentialité écrite.
- 11(j) : si une disposition de ces conditions, « including Microsoft Graph service-specific throttling limits », contredit les engagements pris devant la Commission européenne dans l'affaire AT.40721, « the obligations set forth in those EU Commitments will control », y compris pour les sections 3(b)(7), 6, 9 et 10.

[Engagements de Microsoft](https://ec.europa.eu/competition/antitrust/cases1/202537/AT_40721_7173.pdf) dans les affaires AT.40721 et AT.40873, rendus obligatoires par la [décision de la Commission du 2025-09-12](https://ec.europa.eu/competition/antitrust/cases1/202548/AT_40873_965.pdf) (article 1) :

- Les « Interoperability APIs » relient les concurrents de Teams aux autres produits de Microsoft : Exchange Online, SharePoint Online et OneDrive, présence, flux d'activité et notifications, Entra ID (paragraphe 8). Leur primauté sur les conditions d'utilisation, 3(b)(7) compris, vaut « with respect to Interoperability APIs » (paragraphe 10).
- La Commission a refusé d'y ajouter la « message-to-message interoperability » avec Teams : « the requested expansion would be disproportionate » (décision, considérants 207 et 208).
- Microsoft permet aux « EEA Customers (or entities acting on behalf of EEA Customers) » d'extraire « all their Teams messaging data », dont les « direct, group, and meeting chats », par des « Data Export APIs » qu'il s'engage à maintenir ; pour ces API, les engagements priment sur les conditions d'utilisation là où ils les contredisent (paragraphe 14(a)). L'export est gratuit pour quitter Teams, une fois Microsoft informé de cette intention ; « in parallel use with a communication and collaboration solution offered by a Teams Competitor », il coûte au plus « COGS », le coût de revient (paragraphe 14(b)).
- Un « EEA Customer » a son adresse de facturation dans l'EEE et achète ses suites, avec ou sans Teams, sur une liste de prix d'un pays de l'EEE (paragraphe 2(a)). Un « Teams Competitor » est un éditeur qui fournit des « communication and collaboration solutions in competition with Microsoft Teams » ; il peut porter un différend devant le mandataire chargé du contrôle, puis en arbitrage, ou directement devant la Commission (paragraphe 16).
- Ces engagements durent dix ans à compter de la notification de la décision à Microsoft (paragraphes 1(f) et 1(j)). Non trouvé : la date de cette notification.
- Non trouvé : la liste des « Data Export APIs ». Inférence : elles comprennent l'API d'export `GET /users/{id}/chats/getAllMessages`, en permissions d'application, que décrit la page [Export Teams content](https://learn.microsoft.com/en-us/microsoftteams/export-teams-content) (§4.8).

Conséquences pour A1, par inférence :

- Le commanditaire, titulaire de la licence du tenant d'accueil, donne son accord écrit au titre de 3(b)(3), puisque le bridge accompagne le passage de ses collaborateurs à Twake Chat. Depuis le 2026-12-30, c'est une clause du contrat de service, confirmée en ligne avant de connecter un premier tenant ([décisions](decisions.md)).
- Le bridge garde des identifiants, pas les corps de message ([ADR 0003](adr/0003-unencrypted-portal-rooms-created-by-the-bridge.md)), demande les permissions déléguées minimales, n'interroge pas Graph en boucle (§4.3) et efface les données d'une liaison quand elle prend fin.
- Les messages des partenaires sont copiés dans la Synapse du commanditaire. L'[ADR 039](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-039.md) dit d'un transfert comparable par la fédération Matrix : « Product and legal decision, not infra. » La question relève du délégué à la protection des données du commanditaire ; depuis le 2026-12-30, l'annexe RGPD du contrat de service la porte.
- Les engagements n'ouvrent ni l'envoi dans Teams ni un relais en temps réel. Le bridge reste soumis aux conditions ordinaires, dont la règle du polling (§4.3) ; l'ADR 0005 n'en dépend pas.
- Le paragraphe 14(b) vise l'usage des données Teams en parallèle d'une messagerie concurrente, ce que fait le bridge en lecture. Savoir si ses lectures déléguées relèvent des Data Export APIs, et ce que cela change aux limites des conditions d'utilisation, demande une lecture juridique, à mener avec l'accord du 3(b)(3).

### 4.14 Personnes sans compte Microsoft ni licence

Lu le 2026-11-14 ; détail et toutes les sources : [docs/research/2026-11-14-people-without-a-teams-licence.md](research/2026-11-14-people-without-a-teams-licence.md). La question vient de l'après-migration : un collaborateur dont la licence Teams est retirée n'a plus que Twake Chat, et ses partenaires doivent pouvoir lui écrire depuis Teams. Microsoft donne trois « Alternative Options for External Users » : la fédération entre comptes gérés, le chat avec des comptes Teams non gérés et la « B2B Guest Invitation in their tenant » ([Chat with people not using Teams](https://learn.microsoft.com/en-us/microsoftteams/chat-with-people-not-using-teams), 2025-11-14).

- **Azure Communication Services (ACS)** : ses utilisateurs « don't need to have Microsoft Entra identities or Teams licenses » ([Teams interoperability](https://learn.microsoft.com/en-us/azure/communication-services/concepts/teams-interop), 2026-10-26), mais seulement dans une réunion Teams : « Join Teams 1:1 or group chat » n'est pas pris en charge ([Teams external user](https://learn.microsoft.com/en-us/azure/communication-services/concepts/interop/guest/overview), 2026-09-23), et l'utilisateur ACS perd le chat de la réunion quand il la quitte ou qu'elle se termine ([Join a Teams meeting](https://learn.microsoft.com/en-us/azure/communication-services/concepts/join-teams-meeting), 2026-09-23). Microsoft retire en outre ACS Chat, interopérabilité Teams comprise : « On September 23, 2026, Microsoft announced the retirement of Azure Communication Services (ACS) as a standalone offering, effective September 30, 2028. » ([Retirement and breaking changes guide](https://learn.microsoft.com/en-us/azure/communication-services/acs-retirement-and-breaking-changes-guide), 2026-10-29).
- **Chat avec une simple adresse e-mail** : Microsoft le décrit en préversion ; seul l'utilisateur du tenant engage le chat, et le destinataire devient un invité B2B de ce tenant (Chat with people not using Teams). Le Message Center écrit le 2026-05-08 : « We are not releasing this feature at this time. » (MC1182004, lu sur une [archive tierce](https://mc.merill.net/message/MC1182004)). Non trouvé : une API qui engage un chat à partir d'une adresse seule.
- **Comptes Teams non gérés (Teams Free)** : l'accès externe les joint en 1:1 et en groupe ([Add or invite people outside your org to a chat](https://support.microsoft.com/en-us/office/add-or-invite-people-outside-your-org-to-a-chat-in-microsoft-teams-6897ab47-9f60-4db6-8b95-18599714fe57), 2026-10-07), mais ils reposent sur un compte Microsoft personnel ([Manage external meetings and chat](https://learn.microsoft.com/en-us/microsoftteams/trusted-organizations-external-meetings-chat), 2026-08-07), pour lequel Graph répond « Not supported » (§4.1). Non trouvé : une voie par bot ou par API.
- **Bot installé dans le tenant partenaire** : documenté de bout en bout ; le bot reçoit les messages et en envoie de lui-même ([Send proactive messages](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages), 2026-10-13). Le tenant partenaire installe l'application, et le partenaire écrit au bot, pas à la personne ; « Apps in one-on-one chat with external users aren't supported » (§4.7). Dans un groupe, le bot ne reçoit que les messages qui le mentionnent ([Channel and group conversations](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations), 2026-10-28), sauf si le propriétaire du chat consent aux permissions RSC à l'installation ([Receive all chat messages](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/enable-receive-all-chat-messages), 2026-10-28). Pour d'autres tenants, la voie documentée est le Store, qui exige notamment la vérification de l'éditeur et l'attribution de chaque message à l'utilisateur qui l'a déclenché ([Teams Store validation guidelines](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines), 2026-10-23). Non trouvé : une règle Microsoft pour diffuser un bot mono-tenant à d'autres tenants.
- **Compte invité (B2B) dans le tenant partenaire** : « Anyone with a business or consumer email account, such as Outlook, Gmail, or others, can participate as a guest in Teams. » ; qui n'a pas de compte professionnel ou scolaire dans Entra ID reçoit un code à usage unique ; « No extra Microsoft 365 license is necessary. » ([Guest access in Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access), 2026-08-07). Le partenaire voit la personne, son nom suivi de « (Guest) », et un invité participe aux chats privés ([Guest experience in Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-experience), 2026-02-04). En contrepartie, le compte invité est créé dans l'Entra ID du tenant qui invite, d'où un compte par tenant partenaire, et « All Guests must be added to at least one Team before guest access features and functionality will be available to the guest account. » (Guest experience in Teams). Non trouvé : une page Microsoft qui dise si un invité peut envoyer, lire et s'abonner par les API de chat de Graph. Seules deux réponses communautaires en parlent : l'une voit un invité envoyer des messages par `/v1.0/chats` ([Tech Community](https://techcommunity.microsoft.com/discussions/teamsdeveloper/guest-user-can-not-edit-message/4206531), 2024-07-31) ; l'autre le voit refusé, en `403`, quand il liste les membres d'un chat ([Microsoft Q&A](https://learn.microsoft.com/en-us/answers/questions/1165593/guest-users-got-403-when-fetching-chat-channel-mem), 2023-01-31).
- **Engagements européens** : aucune API de chat parmi les « Interoperability APIs » (§4.13), et leur note 11 range « chatting » parmi les fonctions que les concurrents de Teams « would and could develop themselves ».
- **Conditions d'utilisation** : outre 3(b)(13) (§4.13), 3(b)(14) interdit de « Redistribute or resell, or sublicense access to, the Microsoft APIs, any data obtained using the Microsoft APIs », et 3(b)(15) de présenter faussement le besoin d'une licence. Inférence : un compte invité ne demande pas de licence en plus, donc 3(b)(13) ne joue pas ; relayer ses messages dans Matrix peut se lire comme une redistribution au sens de 3(b)(14), ce que seul Microsoft peut trancher.
- **Compte invité et partenaire d'un autre tenant dans un même chat** (lu le 2026-12-04) : non trouvé, dans sept pages Microsoft sur l'accès invité et l'accès externe. Un invité comme un utilisateur de l'accès externe peut être ajouté à un chat de groupe, sans qu'une page dise qu'ils peuvent partager le même, et « Guest accounts aren't used as part of external chat and meetings. » ([faits du 2026-12-04](research/2026-12-04-licence-reduction-facts.md), §1).
- **Personnes d'une même organisation** (lu le 2026-12-04) : « Only people from outside your organization can be invited as guests. » ([Guest access in Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access), 2026-08-07). Un compte invité ne relie donc pas un collaborateur, sans licence, à un collègue de sa propre organisation resté sur Teams. Une application Teams peut en revanche afficher une application web dans un onglet personnel et envoyer des notifications d'activité (même note, §2).

Conséquence, par inférence : sans action du partenaire, l'après-licence relève de C. Le compte invité est la seule voie où le partenaire écrit à la personne elle-même dans un chat Teams sans qu'elle ait de licence ni de compte Microsoft personnel ; reste à savoir si Graph accepte un invité comme utilisateur délégué, ce que l'essai du §8.5 doit dire.

### 4.15 Notifications d'activité (cas 2)

D'après [Send activity feed notifications to users in Microsoft Teams](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications) (2026-11-26), lue le 2026-12-19 :

- **Sur mobile** : « To show activity feed notifications on iOS and Android clients, the app must be included in the allow list. » et « Only third-party apps are supported. » La page ne dit ni ce qu'est cette liste de Microsoft ni comment une application y entre. Les essais ont pourtant vu Teams pour Android montrer les notifications d'activité d'une application personnalisée du tenant (§10).
- **Le type `systemDefault`**, celui du service de notifications jusqu'à [#508](https://github.com/linagora/twake-teams-connect/issues/508), qui envoie depuis deux types que le package de l'application déclare ([architecture](architecture.md), « The notification service ») : on ne peut pas « Rely on sending customizable notifications with the systemDefault activity type. Users can turn off all notifications from your app with a toggle in the Microsoft Teams client settings, which can hinder communication between your app and its users. » Et : « We still recommend templated notifications for recurring and large batches of notifications because they require activity templates in the manifest. »
- **L'envoi groupé** : « notifications can be sent in bulk to up to 100 users at a time ».
- Les limites de débit sont au §4.10.

## 5. Côté Twake Chat et Matrix

Détail : [docs/research/2026-11-13-twake-matrix-side.md](research/2026-11-13-twake-matrix-side.md).

- **Une Synapse par organisation cliente** : « The control plane provisions one Synapse per tenant in our Kubernetes cluster. » ([ADR 039](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-039.md), acceptée ; « tenant » y désigne une organisation cliente de Twake). Inférence : une instance du bridge et un enregistrement d'application service par Synapse du commanditaire.
- **Enregistrement lu au démarrage** : twake-chat-side-service liste son fichier dans `app_service_config_files`, Synapse ne le lit qu'au démarrage, et le jeton reste « as secret as an admin token » (`docs/deploy.md:318-336`).
- **Comptes** : « The Synapse account is materialized by the OIDC mapping provider on first SSO connection to Twake Chat. » et « A user is not addressable in chat until they log in at least once » ([ADR 057](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-057.md), proposée, qui veut changer ce point). Inférence : un collaborateur ne peut se lier qu'après une première connexion à Twake Chat.
- **Chiffrement** : twake-on-matrix crée ses groupes sans chiffrement par défaut (`lib/pages/new_group/states/group_privacy_state.dart:12`) et ses chats directs sans `initialState` de chiffrement (`lib/data/direct_chat/datasources_impl/direct_chat_datasource_impl.dart:50-54`) ; Synapse v1.160.0 règle `encryption_enabled_by_default_for_room_type` sur `off` (`config_documentation.md:3989-4001`). Non trouvé : une configuration Linagora lisible qui change ce réglage ; une surcharge en production ne peut donc pas être exclue. D'où l'ADR 0003 : le bridge crée des salons portails non chiffrés.
- **Précédents d'application service** : twake-harness reçoit les transactions par l'`Appservice` de matrix-bot-sdk, avec une table `pendingTransactions` en mémoire (`src/matrix/pushes.ts:32, 114-119` ; inférence : les identifiants de transaction ne sont pas persistés) ; ToM-Bridge utilise `matrix-appservice-bridge` (`package.json:47`) sans relayer de messages (`onEvent: () => {}`, `src/bridge.ts:225`) ; twake-chat-side-service ne reçoit aucune transaction (`url: null`, `registration.example.yaml:2-3, 8-9`).
- **Entrées HTTP** : avec les notifications de changement, le bridge reçoit trois flux entrants (les transactions du homeserver, le retour de connexion Microsoft, les notifications Graph). `docs/architecture.md` consignera chaque écart à l'ADR 068 avant que le code ne s'en serve ([AGENTS.md](../AGENTS.md)).
- **Partenaires dans Twake Chat par un lien** (lu le 2026-12-04) : une invitation de ToM ne s'accepte qu'avec une session ouverte et envoie l'invité vers l'inscription ; Synapse n'ouvre ni inscription ni accès invité ; le modèle par client confie la connexion au fournisseur OIDC de la plateforme. Inférence : sans compte Twake, une personne extérieure ne rejoint pas une conversation ([faits du 2026-12-04](research/2026-12-04-licence-reduction-facts.md), §4).
- **Twake Chat dans un onglet Teams** (lu le 2026-12-04) : le client web de twake-space-chat n'admet comme cadre parent que Twake Space, sur ses routes `/embed/`, s'y connecte dans un cadre caché, et ne charge pas la bibliothèque JavaScript de Teams (même note, §3).

## 6. Bridges existants (voie B)

Détail : [docs/research/2026-11-13-existing-bridges.md](research/2026-11-13-existing-bridges.md). Aucun n'a été exécuté contre un tenant. Non trouvé : un audit indépendant de l'un d'eux. Aucun bridge Teams n'est publié dans les organisations GitHub mautrix, matrix-org ou element-hq.

Element documente un bridge Teams pour Element Server Suite Classic ([Setting Up the Teams Bridge](https://docs.element.io/latest/element-server-suite-classic/integrations/setting-up-the-teams-bridge/), non daté) : une application Entra enregistrée par le client, avec un secret, des permissions déléguées (dont `ChatMessage.Send` et `offline_access`) et d'application (dont `Chat.Read.All`), puis « Grant admin consent » ; un compte Teams sert de « bot » « to send messages on behalf of Matrix users » ; la configuration désigne des équipes Teams (`teams_bridged_groups`). Non trouvé : son code source et sa licence. Faute de code public, il reste hors de l'audit des bridges Open Source que demande le PRD (Lot 0, action 3).

Code lu le 2026-11-13 aux commits suivants, auxquels valent les références `fichier:ligne` : YourSandwich `d4bd9b8`, ionutrohonel `6308061`, gekiclaws `657a759`, beeper `f6007a4`, palpo-im `673adab`, neilsb `f58d76d`, matterbridge `ef72d19`.

| Bridge | Licence | Dernier push | État | Authentification | Limite pour ce projet |
|---|---|---|---|---|---|
| [YourSandwich/mautrix-teams](https://github.com/YourSandwich/mautrix-teams) | AGPL-3.0-or-later | 2026-11-13 | « Functional », 247 tests, CI verte, un seul mainteneur | Code d'appareil, avec un identifiant client de Microsoft (ci-dessous) | Interfaces internes, identifiant client de Microsoft, partenaires hors périmètre |
| [ionutrohonel/mautrix-teams](https://github.com/ionutrohonel/mautrix-teams) | AGPL-3.0 | 2026-03-18 | « # init » | `client_credentials`, avec l'application de l'exploitant (`pkg/teamsconnector/graph.go:63`, `pkg/teamsconnector/config.go:13-15`) | Graph sans utilisateur (§4.8) |
| [gekiclaws/matrix-teams](https://github.com/gekiclaws/matrix-teams) et sa copie [beeper/teams](https://github.com/beeper/teams) | AGPL-3.0 | 2026-09-02 ; copie 2026-09-16 | « experimental » | Code d'appareil seulement (`pkg/connector/connector.go:66`), avec l'identifiant de « Microsoft's native public client registration » (`internal/teams/auth/device_code.go:21-25`) ; la copie garde ces fichiers | Teams grand public (teams.live.com) seulement |
| [palpo-im/matrix-bridge-teams](https://github.com/palpo-im/matrix-bridge-teams) | Apache-2.0 | 2026-03-18 | Squelette, CI en échec | Code d'autorisation, avec l'application de l'exploitant (`src/teams/oauth.rs:73`) ; son README demande des permissions d'application et « Grant admin consent » (`README.md:125-131`) | Inachevé |
| [neilsb/mx-puppet-teams](https://github.com/neilsb/mx-puppet-teams) | Apache-2.0 | 2022-04-21 | « no longer being updated » | Code d'autorisation par redirection, avec l'application Azure de l'exploitant (`src/index.ts:115`, `src/auth/auth-provider.ts:112`) | Abandonné |
| [matterbridge](https://github.com/matterbridge-org/matterbridge) | AGPL-3.0 | 2026-10-24 | Relais maintenu | Code d'appareil, avec l'application Azure de l'exploitant (`bridge/msteams/msteams.go:46`) ; consentement administrateur selon sa documentation (`docs/protocols/msteams/account.md:75`) | Canaux d'équipe seulement |

**YourSandwich/mautrix-teams**, le seul candidat qui envoie et reçoit des chats de comptes professionnels :

- Connexion par code d'appareil (`StartDeviceCode` et `PollDeviceCode`, `pkg/msteams/auth.go:605-731`) avec l'identifiant client `1fec8e78-bce4-4aaf-ab1b-5451cc387264`, commenté « OAuth client IDs owned by Microsoft for the Teams web client » (`pkg/msteams/auth.go:31-34`) ; la page Microsoft [Register Tab with Microsoft Entra ID](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad) (2026-11-03) le range parmi les « Microsoft 365 client application », comme « Teams desktop, mobile ». Son README met en avant l'absence de « Azure app registration, tenant admin consent » (`README.md:7-8`).
- Interfaces internes de Teams pour les messages : envoi par `chatsvc` avec un jeton Skype, réception par Trouter (`pkg/msteams/client.go:31-34`), en-têtes de clients Microsoft (`SkypeOfficialClient`, `client.go:41` ; `TeamsCDL`, `pkg/msteams/trouter.go:232`). Graph n'y sert qu'à la présence, aux réponses automatiques et aux fichiers (`pkg/msteams/status.go:39, 99`, `pkg/msteams/messages.go:801`). Sa propre documentation prévient : « Any path, header or field can change or disappear without notice » (`docs/openapi/README.md:14-15`).
- « Guest / federated / external tenant access (out of scope for v1) » (`ROADMAP.md:93`).
- **Écarté.** Il contredit la section Security d'AGENTS.md : flux non consenti par l'administrateur du tenant, interfaces non documentées comme base. Inférence : il heurte aussi les clauses 2(b), 3(b)(8) et la surveillance de l'« application impersonation » (§4.13), et un tenant qui bloque le code d'appareil, comme Microsoft le recommande, lui ferme la porte (§4.12).

## 7. Matrice de capacités

« Documenté » : une page Microsoft le dit. « Observé » : l'essai du 2026-11-14 l'a vu, sans qu'une page le garantisse (§8.4). Les références en § renvoient au §4, les identifiants E1 à E7 au §8.

| Capacité | A1 Graph délégué | A2 Bot Teams | A3 Graph sans utilisateur | B YourSandwich |
|---|---|---|---|---|
| 1:1 avec un partenaire | Création documentée (§4.2) ; envoi et lecture observés (E1, E2) | Impossible : « Apps in one-on-one chat with external users aren't supported » (§4.7) | Pas d'envoi (§4.8) | Partenaires hors périmètre de sa v1 (§6) |
| Groupe | Création et ajout d'un partenaire documentés (§4.2) ; échanges observés (E4) ; dans un groupe créé par un partenaire, lecture, envoi et liste des membres observés, cette dernière contre la documentation (E5, §4.5) | Groupes créés par un collaborateur seulement ; réception complète avec RSC, non documentée en présence de partenaires (§4.7) | Lecture seulement | Selon son README ; non vérifié |
| Réception | Notifications déléguées au niveau utilisateur (§4.4) ; polling limité à une fois par jour (§4.3) ; avec un partenaire, observées en moins d'une seconde dans les trois chats de l'essai (E6) | Mentions, ou tous les messages avec RSC dans les groupes où il est installé | Abonnement sur tout le tenant, API protégée | Trouter, interface interne |
| Émission | `ChatMessage.Send` délégué (§4.1) | Au nom du bot | Import de migration seulement | `chatsvc`, interface interne |
| Identité vue par le partenaire | Le collaborateur lui-même | Le bot | Aucune | Le collaborateur |
| Inter-tenant | « supports federation » pour lister chats et membres, avec une limite documentée des groupes que l'essai n'a pas vue (§4.5) ; envoi et notifications observés entre deux tenants indépendants (E1 à E6) | Ni 1:1, ni groupes créés par un partenaire | Chats vus du tenant d'accueil, sans envoi | Hors périmètre de sa v1 |
| Création, reprise | Le 1:1 existant est renvoyé, documenté (§4.2) et observé (E3) ; il faut l'identifiant et le tenant du partenaire : aucune recherche par e-mail n'est documentée, et Get user ne trouve pas son adresse (§4.6, E7) | Pas de création au nom d'un utilisateur | `Chat.Create` en application, sans envoi | Utilisateurs déjà joignables par le tenant |
| Droits de l'administrateur du tenant | Enregistrement de l'application ; consentement administrateur à `Chat.Read` ou `Chat.ReadWrite`, sans lesquelles A1 ne lit ni ne reçoit, sauf si le tenant laisse ses utilisateurs y consentir, ce que ne fait pas le réglage par défaut, et à `ChatMember.ReadWrite` si le bridge la préfère à `Chat.ReadWrite` (§4.2) ; « Assignment required » au choix, pour réserver l'application aux collaborateurs ; accès externe des deux côtés, ouvert par défaut (§4.12) ; webhook public | Application installée dans chaque groupe ; RSC des chats autorisé par le tenant (§4.7) | Consentement administrateur pour `Chat.Read.All` sur tout le tenant | Aucun, ce que le projet refuse ; bloqué là où l'accès conditionnel interdit le code d'appareil (§4.12) |
| Nombre de licences | Une licence Teams par collaborateur lié ; API gratuites (§4.11) | Inférence : une licence Teams par collaborateur qui crée un groupe et y installe le bot ; avec quelques comptes, les partenaires ne voient qu'eux et le bot (§4.11) | Inférence : aucune pour le bridge ; les chats lus avec les partenaires restent ceux des comptes Teams des collaborateurs, sous licence (§4.11) | Une licence Teams par collaborateur |
| Conformité | Conforme sous conditions : pas de polling, permissions minimales, accord du commanditaire, question RGPD (§4.13) | Conforme ; identité non préservée | Lit tous les chats du tenant, au-delà des liaisons | Contraire aux règles du projet |

Le compte invité sans licence ([ADR 0006](adr/0006-act-through-a-guest-account-in-each-partner-tenant.md)) n'a pas de colonne : il fait en A1 ce que fait le compte d'un collaborateur. L'essai du §8.5 l'a observé, sans qu'une page Microsoft le garantisse : création d'un 1:1 par UPN, envoi, lecture, liste des membres et notifications, en 1:1 et en groupe, y compris avec un partenaire d'un autre tenant (I1 à I7, I9), et un jeton d'actualisation tenu 190 heures sans nouveau code (I8). Une exception, vue le 2026-12-24 : Graph a laissé un compte invité créer un groupe et y ajouter un membre de son tenant, mais lui a refusé d'en retirer un (`403`, code `Forbidden`) ; aucun essai n'a tenté ce retrait avec un compte licencié ([test-report.md](test-report.md), « Beyond the brief »).

## 8. Essais manuels

Les §8.1 à 8.4 portent sur l'essai sur deux tenants du 2026-11-14, qui fonde la recommandation pour la migration ; le §8.5, sur l'essai d'un compte invité, pour l'après-licence.

### 8.1 Ce que l'essai établit

Un compte X du tenant de test, qui tient le rôle d'un collaborateur, discute avec un compte P d'un tenant partenaire indépendant, créé par Linagora pour l'essai ; le tenant du commanditaire reste pour le Lot 4. X agit par Graph Explorer, P par le client Teams. Y, et Z au besoin, sont d'autres comptes du tenant de test.

| Id | Question | Documentation |
|---|---|---|
| E1 | X liste et lit le 1:1 avec P | « supports federation » pour lister ; lecture non documentée |
| E2 | X envoie dans ce 1:1, P reçoit le message sous le nom de X | Non documenté |
| E3 | X crée le 1:1 avec P, puis la même requête renvoie le même chat | Documenté (Example 7) |
| E4 | X crée un groupe avec Y, y ajoute P, et tous échangent | Documenté (Example 6) ; échanges non documentés |
| E5 | Dans un groupe créé par P, X lit, envoie et liste les membres | Liste des membres refusée ; le reste non documenté |
| E6 | Un abonnement délégué de X signale les messages de P, et se renouvelle | Renouvellement documenté ; messages de P non documentés |
| E6b | Là où E6 échoue : un abonnement sur ce seul chat | Documentation contradictoire (§4.4) |
| E7 | Facultatif : X trouve P par son adresse e-mail | Aucune recherche documentée |

Un résultat n'est PASS qu'après cet essai sur de vrais tenants, et l'inter-tenant seulement avec deux tenants indépendants ([AGENTS.md](../AGENTS.md), section Evidence). L'essai passe par Graph Explorer, une application de Microsoft, et non par l'application du bridge ; le ticket [#24](https://github.com/linagora/twake-teams-connect/issues/24) rejoue les scénarios 1:1 et de groupe avec l'application du bridge, face aux partenaires du tenant du commanditaire.

### 8.2 Prérequis : point d'arrêt

L'essai ne commence que lorsque tous ces points sont réunis. Les actions correspondantes sont au §11.

1. **Tenant de test** : deux comptes X et Y sous une licence qui inclut Teams, pas une licence « (no Teams) » (§4.11), chacun connecté une fois à Teams. Un troisième compte Z sert seulement si Graph refuse un groupe de deux membres.
2. **Tenant partenaire** : un tenant Microsoft 365 indépendant (son propre annuaire Entra), avec un compte P sous une licence qui inclut Teams, connecté une fois à Teams. Les façons de l'obtenir sont au §11, action 7.
3. **Accès externe** : chaque tenant autorise l'autre dans sa configuration d'accès externe Teams, ouverte à tous les domaines par défaut. Si l'un des deux tenants n'a que des essais, l'autre autorise les tenants d'essai, ou ce seul tenant par sa liste blanche ; si aucun des deux n'a de licence achetée, les deux autorisent les tenants d'essai (§4.12).
4. **Consentement Graph Explorer** : X consent à `Chat.ReadWrite`, qui couvre ses requêtes à partir de l'étape 2, sauf la recherche facultative de l'étape 10. Celle-ci lit un autre utilisateur que X, ce que `User.Read` ne permet pas ([Get user](https://learn.microsoft.com/en-us/graph/api/user-get), 2025-07-23) : X consent aussi à `User.ReadBasic.All`, qui ne demande pas non plus de consentement administrateur ([Permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference), 2026-11-07). Si le tenant de test ne laisse pas ses utilisateurs consentir à `Chat.ReadWrite`, ce que ne fait pas le réglage par défaut (§4.2), un administrateur du tenant qui a l'un des rôles cités au §4.12 consent pour X. X, Y et P consentent aussi à `User.Read` en se connectant, pour l'étape 1.
5. **Récepteur de notifications**, fourni hors du dépôt (§11) : une URL HTTPS publique et temporaire qui renvoie le `validationToken` en `text/plain` dans les 10 secondes, répond 2xx à chaque notification dans les 3 secondes, et ne consigne que l'heure, l'identifiant d'abonnement, le type de changement, le chemin `resource` et l'accord du `clientState` reçu avec celui de l'abonnement, jamais sa valeur.

Pendant l'essai, aucun jeton ne sort de Graph Explorer : l'onglet « Access token » ne se copie nulle part. Le rapport masque les identifiants, dont il ne garde que les quatre premiers caractères.

### 8.3 Protocole pas à pas

Graph Explorer : <https://developer.microsoft.com/graph/graph-explorer/>. Chaque compte s'y connecte dans son propre tenant. Les requêtes visent `v1.0` sauf mention contraire, et `Chat.ReadWrite` couvre toutes celles de X à partir de l'étape 2, sauf l'étape 10 (§8.2, point 4). Pour chaque requête, noter le code HTTP, et le message d'erreur s'il y en a un.

**Étape 1. Relever les identifiants.**

- X, Y et P exécutent chacun `GET https://graph.microsoft.com/v1.0/me?$select=id,userPrincipalName` ; on obtient `<id-X>`, `<id-Y>` et `<id-P>`. Y, du même tenant que X, peut rester hors de Graph Explorer : avec `User.ReadBasic.All`, X lit `<id-Y>` par `GET https://graph.microsoft.com/v1.0/users?$filter=startswith(displayName,'<début du nom de Y>')&$select=id,displayName`, comme à l'essai (§8.4).
- P exécute `GET https://graph.microsoft.com/v1.0/organization?$select=id` ; on obtient `<tenant-P>`. Avec `User.Read`, cette requête ne lit que `id`, `displayName` et `verifiedDomains` ([Get organization](https://learn.microsoft.com/en-us/graph/api/organization-get), 2026-05-19).

**Étape 2. Abonner X à ses messages (E6).** X :

```http
POST https://graph.microsoft.com/v1.0/subscriptions
Content-Type: application/json

{
  "changeType": "created",
  "notificationUrl": "<url-du-récepteur>",
  "resource": "/users/<id-X>/chats/getAllMessages",
  "expirationDateTime": "<heure UTC actuelle + 55 minutes>",
  "clientState": "<valeur aléatoire propre à l'essai>"
}
```

Avec le récepteur fourni pour l'essai, `<url-du-récepteur>` vaut `https://<tunnel>/notifications`. Attendu : `201 Created`, une fois que le récepteur a répondu à la validation. Noter `<id-abonnement>`. Si `v1.0` refuse, refaire la requête sur `https://graph.microsoft.com/beta/subscriptions` et le noter. Une expiration à moins d'une heure dispense de `lifecycleNotificationUrl` ; l'étape 6 renouvelle l'abonnement avant cette échéance.

**Étape 3. X crée le 1:1 avec P (E3) et écrit (E2).** X :

```http
POST https://graph.microsoft.com/v1.0/chats
Content-Type: application/json

{
  "chatType": "oneOnOne",
  "members": [
    {
      "@odata.type": "#microsoft.graph.aadUserConversationMember",
      "roles": ["owner"],
      "user@odata.bind": "https://graph.microsoft.com/v1.0/users('<id-X>')"
    },
    {
      "@odata.type": "#microsoft.graph.aadUserConversationMember",
      "roles": ["owner"],
      "user@odata.bind": "https://graph.microsoft.com/v1.0/users('<id-P>')",
      "tenantId": "<tenant-P>"
    }
  ]
}
```

Attendu : `201 Created` ; noter `<id-chat-1>`. Puis X :

```http
POST https://graph.microsoft.com/v1.0/chats/<id-chat-1>/messages
Content-Type: application/json

{"body": {"content": "Essai Lot 0 : 1:1, message 1 de X"}}
```

Attendu : `201 Created`. P, dans Teams : le message apparaît dans un chat avec X, sous le nom de X. Noter si Teams demande à P d'accepter ce chat. Noter si le récepteur reçoit une notification pour ce message de X.

**Étape 4. P répond, X lit (E1, E6).** P écrit dans Teams « Essai Lot 0 : 1:1, message 1 de P ».

- Récepteur : noter l'heure de la notification et `<id-message>`, lu dans `resource`. La latence maximale documentée est d'une minute.
- `GET https://graph.microsoft.com/v1.0/chats/<id-chat-1>/messages/<id-message>` ([Get chatMessage](https://learn.microsoft.com/en-us/graph/api/chatmessage-get), 2025-07-23) : attendu `200`, avec `from.user.id` égal à `<id-P>`. Noter `from.user.tenantId` et `from.user.userIdentityType`.
- `GET https://graph.microsoft.com/v1.0/me/chats?$orderby=lastMessagePreview/createdDateTime desc&$top=10` : attendu `200`, avec `<id-chat-1>` en tête et `chatType` à `oneOnOne`.
- `GET https://graph.microsoft.com/v1.0/chats/<id-chat-1>/messages?$top=10` : attendu `200`, avec les deux messages.
- `GET https://graph.microsoft.com/v1.0/chats/<id-chat-1>/members` : attendu `200`, avec P et `tenantId` égal à `<tenant-P>`. Noter si `email` est renseigné.

**Étape 5. Reprendre le 1:1 (E3).** X renvoie exactement la requête `POST /chats` de l'étape 3. Attendu : la réponse porte `<id-chat-1>`. Noter le code.

**Étape 6. Renouveler l'abonnement (E6).** X, avant l'échéance fixée à l'étape 2 :

```http
PATCH https://graph.microsoft.com/v1.0/subscriptions/<id-abonnement>
Content-Type: application/json

{"expirationDateTime": "<heure UTC actuelle + 55 minutes>"}
```

Attendu : `200 OK`, avec la nouvelle échéance. À l'essai, chaque renouvellement a aussi déclenché une validation : le récepteur reste en ligne et y répond jusqu'au nettoyage. Un `404 Not Found` signifie que l'abonnement a expiré ou a été supprimé : le noter, puis le recréer comme à l'étape 2 ([Update subscription](https://learn.microsoft.com/en-us/graph/api/subscription-update), 2026-08-04). Refaire ce renouvellement avant chaque nouvelle échéance, jusqu'au nettoyage de l'étape 11.

**Étape 7. Groupe créé par X (E4).** X :

```http
POST https://graph.microsoft.com/v1.0/chats
Content-Type: application/json

{
  "chatType": "group",
  "topic": "Essai Lot 0 - groupe de X",
  "members": [
    {
      "@odata.type": "#microsoft.graph.aadUserConversationMember",
      "roles": ["owner"],
      "user@odata.bind": "https://graph.microsoft.com/v1.0/users('<id-X>')"
    },
    {
      "@odata.type": "#microsoft.graph.aadUserConversationMember",
      "roles": ["owner"],
      "user@odata.bind": "https://graph.microsoft.com/v1.0/users('<id-Y>')"
    }
  ]
}
```

Attendu : `201 Created` ; noter `<id-groupe-X>`. Le sujet ne contient pas de deux-points : Graph le refuse dans `topic` (§4.2). Si Graph refuse un groupe de deux membres, noter le code et le message, puis recommencer avec Z comme troisième membre. X ajoute ensuite P :

```http
POST https://graph.microsoft.com/v1.0/chats/<id-groupe-X>/members
Content-Type: application/json

{
  "@odata.type": "#microsoft.graph.aadUserConversationMember",
  "user@odata.bind": "https://graph.microsoft.com/v1.0/users/<id-P>",
  "roles": ["owner"],
  "tenantId": "<tenant-P>"
}
```

Attendu : `201 Created`. Ensuite :

- X envoie « Essai Lot 0 : groupe de X, message 1 de X » (requête de l'étape 3, sur `<id-groupe-X>`) ; P et Y le voient dans Teams.
- P répond « Essai Lot 0 : groupe de X, message 1 de P » ; Y le voit ; le récepteur reçoit une notification ; X le lit par `GET /chats/<id-groupe-X>/messages/<id-message>`.
- `GET https://graph.microsoft.com/v1.0/chats/<id-groupe-X>/members` : attendu `200`, avec P.

**Étape 8. Groupe créé par P (E5).** P quitte d'abord le groupe de l'étape 7 : le client Teams rouvre un chat de groupe dont les membres sont exactement ceux demandés, et à l'essai il a rouvert ce groupe au lieu d'en créer un (§8.4). P, dans Teams, crée ensuite un chat de groupe avec X et Y en les cherchant par adresse e-mail, le nomme « Essai Lot 0 - groupe de P », puis écrit « Essai Lot 0 : groupe de P, message 1 de P ». Puis :

- Récepteur : noter si une notification arrive.
- `GET https://graph.microsoft.com/v1.0/me/chats?$orderby=lastMessagePreview/createdDateTime desc&$top=10` : le groupe apparaît-il ? Noter `<id-groupe-P>`.
- `GET https://graph.microsoft.com/v1.0/chats/<id-groupe-P>/messages?$top=10` : noter le code ; le message de P est-il lisible ?
- X envoie « Essai Lot 0 : groupe de P, message 1 de X » : noter le code ; P et Y le voient-ils ?
- `GET https://graph.microsoft.com/v1.0/chats/<id-groupe-P>/members` : la documentation annonce un refus ; noter le code et le message.

**Étape 9. Abonnement par chat (E6b), seulement dans les chats où E6 a échoué.** Pour chacun d'eux, `<id-chat-1>`, `<id-groupe-X>` ou `<id-groupe-P>`, X refait l'étape 2 avec `"resource": "/chats/<id-du-chat>/messages"`, puis P écrit un nouveau message dans ce chat. Noter si la notification arrive. Le délai d'expiration suffit à clore ces abonnements : les pages Update subscription et Delete subscription ne prévoient ni leur renouvellement ni leur suppression en délégué (§4.4).

**Étape 10. Recherche par adresse e-mail (E7), facultative.** `GET https://graph.microsoft.com/v1.0/users/<adresse-de-P>` ([Get user](https://learn.microsoft.com/en-us/graph/api/user-get), 2025-07-23), avec `User.ReadBasic.All` (§8.2, point 4) : noter le code.

**Étape 11. Nettoyage.** `DELETE https://graph.microsoft.com/v1.0/subscriptions/<id-abonnement>` : attendu `204`. Arrêter le récepteur. Retirer ensuite les consentements accordés à Graph Explorer et la liste blanche des tenants d'essai (§11, actions 10 et 11).

### 8.4 Résultats

**Conditions.** Essai du 2026-11-14, d'environ 06:00 à 07:30 UTC, sur Graph `v1.0` pour toutes les requêtes, abonnement compris.

- X et Y : comptes du tenant de test, qui a des licences achetées ; la licence de chacun n'a pas été relevée. Y s'est servi du client Teams, X des API Teams de Graph. X est aussi l'administrateur de ce tenant ; dans Graph Explorer, il a consenti pour lui seul à `Chat.ReadWrite` et `User.ReadBasic.All`.
- P : seul compte du tenant partenaire, sous un essai de Microsoft 365 Business Basic, qui inclut Teams. Le tenant de test avait mis le domaine de ce tenant d'essai dans sa liste blanche (§4.12) ; le tenant partenaire n'a rien changé.
- Récepteur : une machine de test, derrière un proxy HTTPS (§11, action 2). Il a trouvé le bon `clientState` dans chaque notification.
- Latence : de la création d'un message à sa notification, à l'horloge du récepteur. L'heure de création est celle que donne l'identifiant du message, un horodatage en millisecondes, égal à `createdDateTime` partout où les deux ont été comparés.
- Identifiants masqués à leurs quatre premiers caractères ; pour un chat, ceux qui suivent le préfixe `19:`, avec le suffixe observé, qui distingue un 1:1 d'un groupe.

Verdicts : PASS, FAIL ou BLOCKED ; « Sans objet » pour une étape conditionnelle dont la condition n'est pas réunie.

| Id | Requête ou action | Attendu | Code et observation | Verdict |
|---|---|---|---|---|
| E6 | Abonnement `/users/<id-X>/chats/getAllMessages` | `201` | `201` sur `v1.0`, après la validation du récepteur ; `<id-abonnement>` vaut `05e1…` | PASS |
| E3 | `POST /chats`, 1:1 | `201` | `201` ; identifiant de la forme `19:<id-X>_<id-P>@unq.gbl.spaces`. Teams demande à P d'accepter ce premier chat d'un compte externe et lui masque le message jusque-là ; P accepte | PASS |
| E2 | Message de X ; P le voit sous le nom de X | `201` | `201`, en texte faute de `contentType` ; le chat accepté, P le voit sous le nom de X, marqué externe | PASS |
| E6 | Notification du message de P dans le 1:1 | En moins d'une minute | 0,44 s ; le message de X a été notifié lui aussi, en 0,82 s | PASS |
| E1 | Message, liste des chats, messages et membres du 1:1 | `200` | Message de P : `200`, en HTML, `from.user.tenantId` à `<tenant-P>`, `userIdentityType` à `aadUser`. Liste des chats : reçue, code non relevé, le 1:1 en tête en `oneOnOne`. Messages : `200`, ceux de X et de P et l'événement système de la création. Membres : `200`, X et P en `owner`, `tenantId` et `email` renseignés | PASS |
| E3 | `POST /chats` répété | Même identifiant | `201`, pas `200`, avec le même identifiant et la date de création d'origine ; aucune notification | PASS |
| E6 | Renouvellement par `PATCH /subscriptions/<id-abonnement>` | `200` | `200` deux fois, chacun suivi d'une validation au récepteur ; `DELETE` final : `204` | PASS |
| E4 | `POST /chats`, groupe de X | `201` | `400` avec le sujet d'alors, « Chat topic contains invalid Character: ':'. » (request-id `3185…`) ; `201` avec « Essai Lot 0 - groupe de X » et deux membres, identifiant `19:0b05…@thread.v2`. Z n'a pas servi | PASS |
| E4 | Ajout de P au groupe de X | `201` | `201`, corps `{}`. P entre sans invitation à accepter et ne voit pas l'historique antérieur à son ajout | PASS |
| E4 | Échanges, notification et membres dans le groupe de X | `201`, notification, `200` | Message de X : `201`, vu par P et Y, notifié en 0,67 s. Réponse de P : vue par Y, notifiée en 0,72 s, lue (`200`). Membres : `200`, trois en `owner`, P avec `<tenant-P>` | PASS |
| E5 | Groupe de P : liste, lecture, envoi, notification | Non documenté | Graph rattache le groupe au tenant partenaire (`tenantId` à `<tenant-P>`), identifiant `19:7144…@thread.v2`. Notifications : trois événements système et le message de P. Liste des chats : `200`, le groupe en tête. Messages : `200`, celui de P lisible. Envoi de X : `201`, vu par P et Y sous le nom de X, notifié en 0,67 s | PASS |
| E5 | Groupe de P : membres | Refus documenté | `200`, trois membres en `owner`, P avec `<tenant-P>` : contraire à la documentation (§4.5) | PASS |
| E6b | Abonnement par chat, là où E6 a échoué | `201`, notification | Non exécuté : E6 a notifié les trois chats | Sans objet |
| E7 | Recherche de P par adresse e-mail | Non documenté | `GET /users/<adresse-de-P>` : `404` `Request_ResourceNotFound` (request-id `6a74…`) | FAIL |

**Écarts au protocole et erreurs de manipulation**

- Prérequis : la liste blanche a été posée le jour même, à 05:25 UTC, et non avant le jour de l'essai (§11, action 5) ; Y et P avaient échangé dans Teams avant 05:58 UTC.
- Étape 1 : X a lu `<id-Y>` par un `$filter` sur `displayName`, la variante qu'ajoute le §8.3, après un `400 Request_BadRequest` sur `GET /users/<adresse-de-Y>`, de cause non établie.
- Étapes 7 et 8 : sujets sans deux-points, « Essai Lot 0 - groupe de X » et « Essai Lot 0 - groupe de P », que le §8.3 reprend.
- Étape 8 : le client Teams de P a d'abord rouvert le groupe de X, qui avait les mêmes trois membres. Le nommer a renommé le groupe de X, où le message de P est arrivé ; P lui a rendu son nom. Une deuxième tentative n'a laissé de message dans aucun chat de X. P a enfin quitté le groupe de X, puis créé le groupe de P, ce que le §8.3 prescrit désormais.
- Étape 9 non exécutée : sa condition n'était pas réunie.
- Erreurs de manipulation, sans effet sur les résultats : un message envoyé sur `/members` (`400`, « 'odata.type' must be specified in the request body for each member. ») ; un `PATCH` sans corps (`400`, « Empty Payload. JSON content expected. »), qui n'a déclenché aucune validation.
- Nettoyage : abonnement supprimé (`204`), récepteur arrêté et retiré. Le module MicrosoftTeams 8.0.0 a refusé `@{Remove=$list}` ; `-AllowedTrialTenantDomains @()` a rendu au tenant de test sa configuration d'avant l'essai (§4.12). Le portail Entra ne retirant pas un consentement d'utilisateur, l'application d'entreprise Graph Explorer a été supprimée dans les deux tenants (§4.12).

**Faits observés pour le bridge**

1. **Un seul abonnement a couvert les trois chats**, dont le groupe rattaché au tenant partenaire : 17 notifications, de 0,40 à 0,84 s. Il notifie aussi les messages que X envoie par Graph. Chaque renouvellement valide a déclenché une validation au récepteur. Conséquence : le bridge reconnaît ses propres envois à l'identifiant que renvoie le `POST`, pour ne pas les renvoyer dans Matrix.
2. **Événements système.** Créer un chat, et nommer un groupe, produit des messages de `messageType` `unknownFutureValue` sur `v1.0`, sans `from`, de corps `<systemEventMessage/>`, avec un `eventDetail` : `membersAddedEventMessageDetail`, `chatRenamedEventMessageDetail`, `teamJoiningEnabledEventMessageDetail`. L'abonnement les notifie comme des messages ; l'ajout de P, ses changements de nom et son départ ont aussi été notifiés, sans que leur contenu soit lu. `teamJoiningEnabledEventMessageDetail` n'a pas de ligne dans Teams. Conséquence : le bridge reconnaît ces événements à leur `eventDetail` et ne les relaie pas comme des messages.
3. **Format.** Les messages écrits dans Teams arrivent en HTML (`<p>…</p>`) ; ceux qu'envoie Graph sans `contentType` sont en texte.
4. **Identité.** Un partenaire a `userIdentityType` à `aadUser`, comme un collaborateur ; seul `tenantId` le distingue. Ses identifiants se lisent dans les expéditeurs et les membres, `email` compris ; Get user ne le trouve pas par son adresse (E7).
5. **Rattachement.** Le `tenantId` du chat valait celui du tenant de test pour le 1:1 et le groupe de X, créés par X, et celui du tenant partenaire pour le groupe de P.
6. **Groupes.** Graph accepte un groupe de deux membres et refuse un deux-points dans son sujet. Le client Teams rouvre un groupe existant aux mêmes membres au lieu d'en créer un. Un partenaire `owner` renomme un groupe créé par un collaborateur, et ce changement est notifié.
7. **Acceptation.** Teams demande au partenaire d'accepter le premier chat d'un compte externe et lui masque le message jusque-là ; le groupe de X, ouvert ensuite, ne lui a rien demandé. Selon le texte de l'invitation, l'acceptation vaut pour les communications futures avec X et son organisation.

### 8.5 Essai d'un compte invité

**Fait le 2026-12-05, scripté ; I8, les trois jours, passé le 2026-12-08, le script tournant jusqu'au 2026-12-13.** Sources lues le 2026-11-14, et le 2026-12-04 pour l'application d'essai, la connexion par code d'appareil et l'abonnement de trois jours. L'essai dit si Graph laisse un compte invité sans licence, connecté par un code à usage unique, faire ce que fait avec A1 le compte d'un collaborateur : envoyer, lire et s'abonner en délégué, dans un 1:1 et dans un groupe (§4.14, §10), et si cela tient plusieurs jours sans nouveau code. Un compte invité appartient au tenant qui invite (§4.14) ; le tenant de test tient donc ici le rôle du tenant partenaire. X, son administrateur, a invité G, une personne sans compte Microsoft, et l'a ajouté à une équipe ; Y tient le rôle du partenaire, dans le client Teams. G agit par l'application d'essai, que X inscrit dans le tenant de test et à laquelle il consent, comme l'administrateur d'un tenant partenaire le ferait pour l'application du bridge ([ADR 0006](adr/0006-act-through-a-guest-account-in-each-partner-tenant.md)). Un script envoie les requêtes de G depuis la machine de test de l'action 2 du §11 : l'utilisateur ne fait que les connexions, le consentement de X et les gestes dans Teams.

**Déjà fait.** Les actions 12 à 14 du §11 ont eu lieu le 2026-11-15 : G a accepté l'invitation par un code reçu par e-mail, est entré dans l'équipe (I1), puis s'est connecté à Graph Explorer dans le tenant de test. Le 2026-11-18, l'essai s'est arrêté avant que X accorde `Chat.ReadWrite` à G ; le 2026-12-04, il reprend avec l'application d'essai à la place de Graph Explorer (§10, décision 11). Les observations de ces journées iront avec les résultats.

**Critère.** L'essai réussit si G, dans un 1:1 avec Y et dans un groupe créé par Y, envoie, lit et reçoit les notifications des messages, et si son jeton et son abonnement tiennent trois jours : I2, I4, I6, I7 et I8. Les points secondaires, I3, I5 et I9, ne font pas échouer l'essai : en cas d'échec, le bridge répond `UNSUPPORTED` pour ce cas (§10, décision 4).

| Id | Question | Rang | Documentation |
|---|---|---|---|
| I1 | G accepte l'invitation par un code à usage unique et entre dans l'équipe | Prérequis | Documenté ; fait le 2026-11-15 |
| I2 | G se connecte à l'application d'essai par un code d'appareil, avec un code à usage unique, et obtient `Chat.ReadWrite` par le consentement de X | Principal | Code d'appareil documenté ; connexion d'un invité par ce flux non trouvée |
| I3 | G crée le 1:1 avec Y à partir de l'UPN de Y | Secondaire | Rôle `guest` exigé pour un invité du tenant ; création par un invité non documentée |
| I4 | Dans ce 1:1, G écrit, Y répond, G liste ses chats et lit les messages | Principal | Non documenté pour un invité |
| I5 | G liste les membres du 1:1 | Secondaire | Refus `403` rapporté par la communauté en 2023 (§4.14) |
| I6 | Dans un groupe créé par Y avec G et X, G lit et écrit | Principal | Non documenté pour un invité |
| I7 | Un abonnement délégué de G signale ses messages et ceux de Y | Principal | Non documenté pour un invité |
| I8 | Pendant trois jours, le jeton d'actualisation et l'abonnement de G tiennent, sans nouveau code | Principal | Session d'un invité connecté par code : 24 heures ; effet sur un jeton d'actualisation non trouvé |
| I9 | Dans un groupe créé par Y avec G et P, d'un autre tenant, G lit et écrit | Secondaire | Un invité et un partenaire d'un autre tenant dans un même chat : non trouvé (§4.14) |

L'essai n'établit pas :

- ce qu'obtiendrait l'application du bridge, inscrite hors du tenant partenaire et consentie dans chacun, alors que l'application d'essai est inscrite dans le tenant de test lui-même. Inférence : Graph traite de la même façon le jeton délégué de G, quel que soit le tenant où l'application est inscrite ;
- si G pourrait consentir seul à `Chat.ReadWrite` : une application qui exige une attribution n'admet que le consentement d'un administrateur (point 6) ;
- un 1:1 entre G et une personne d'un troisième tenant : le bridge passerait par un compte invité dans ce tenant-là (ADR 0006).

**Prérequis : point d'arrêt.** L'essai ne commence que lorsque tous ces points sont réunis ; les points 1 à 5 le sont depuis le 2026-11-15. Les actions correspondantes sont au §11 (12 à 15, et 17).

1. **Adresse de G** : une adresse e-mail sans compte dans un tenant Entra géré ni compte Microsoft personnel. À l'acceptation, Entra cherche d'abord l'utilisateur : « Microsoft Entra ID performs user-based discovery to determine if the user already exists in a managed Microsoft Entra tenant. (Unmanaged Microsoft Entra accounts can't be used for the redemption flow.) » Il cherche ensuite une fédération configurée par l'administrateur, dont Google pour les adresses gmail.com, puis un compte personnel : « If the user already has an existing MSA, they sign in with their existing MSA. » Le code n'est envoyé qu'à défaut ([B2B collaboration invitation redemption](https://learn.microsoft.com/en-us/entra/external-id/redemption-experience), 2026-04-22). Non trouvé : ce que fait l'acceptation quand le domaine de l'adresse appartient à un tenant géré où l'utilisateur n'a pas de compte ; l'action 12 du §11 le constate.
2. **Code à usage unique** : « turned on by default for all new tenants and for any existing tenants where you haven't explicitly turned it off » ([Email one-time passcode authentication](https://learn.microsoft.com/en-us/entra/external-id/one-time-passcode), 2026-03-27). X le vérifie sous « Entra ID > External Identities > All identity providers », onglet « Built-in », ligne « Email one-time passcode ». Désactivé, il laisse place à un compte Microsoft : « the user is prompted to create a consumer MSA with the invited email » (B2B collaboration invitation redemption), ce qui fausserait l'essai.
3. **Invitations et accès des invités.** Teams demande aussi des réglages dans « Microsoft Entra ID, Microsoft 365 Groups, and SharePoint » ([Turn guest access in Microsoft Teams on or off](https://learn.microsoft.com/en-us/microsoftteams/set-up-guests), 2026-08-07), décrits dans [Collaborate with guests in a team](https://learn.microsoft.com/en-us/previous-versions/microsoft-365/solutions/collaborate-as-team) (2026-03-13), page archivée vers laquelle renvoie la précédente :
   - Entra, sous « External Identities > External collaboration settings » : l'une des options « Member users and users assigned to specific admin roles can invite guest users including guests with member permissions » ou « Anyone in the organization can invite guest users including guests and non-admins » ; « Collaboration restrictions » ne bloque pas le domaine de G.
   - Teams, centre d'administration Teams, « Users > Guest access » : « Guest access » sur « On », et « Chat – Turn this setting On to give guests the ability to use chat in Teams. » (Turn guest access in Microsoft Teams on or off). « It might take up to twenty-four hours for the Teams guest settings to become active after you turn it on. » (page archivée).
   - Microsoft 365 Groups, centre d'administration Microsoft 365, « Settings > Org settings > Microsoft 365 Groups » : « Let group owners add people outside your organization to Microsoft 365 Groups as guests » et « Let guest group members access group content » cochées (page archivée).
   - Le partage SharePoint ne sert qu'aux fichiers, hors périmètre.
4. **Niveau d'accès des invités**, à noter sans le changer, sous « Entra ID > External Identities > External collaboration settings », rubrique « Guest user access ». Par défaut, « Guest users have limited access to properties and memberships of directory objects », qui « blocks guests from certain directory tasks, like enumerating users, groups, or other directory resources » ([Configure external collaboration settings](https://learn.microsoft.com/en-us/entra/external-id/external-collaboration-settings-configure), 2026-04-25). Au niveau le plus restrictif, « Permission to view other users isn't allowed even if the guest is searching by User Principal Name or objectId. » ([Restrict guest access permissions](https://learn.microsoft.com/en-us/entra/identity/users/users-restrict-guest-permissions), 2026-03-25). Inférence : ce niveau peut expliquer un refus aux étapes 3 et 4.
5. **Équipe**, au moins la veille : X crée une équipe privée, y ajoute Y comme membre et G comme invité, puis G accepte l'invitation (I1). « After you add a guest to a team, it may take a few hours before they have access. Guests from outside your org receive an emailed invitation to join the team. They can only access the team after accepting the invitation. » ([Add guests to a team in Microsoft Teams](https://support.microsoft.com/en-us/office/add-guests-to-a-team-in-microsoft-teams-fccb4fa6-f864-4508-bdde-256e7384a14f), 2026-10-30). Facturation : « The MAU billing model for External ID applies to all guest users. » et « External ID requires an Azure subscription for billing. » ([External ID pricing and billing overview](https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing), 2026-06-19) ; « The Microsoft Entra External ID core offering is free for the first 50,000 MAUs » ([tarifs Azure](https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-external-id/), non datés). Non trouvé : si un tenant sans abonnement Azure lié peut inviter. Si l'invitation en réclame un, noter le message : l'essai s'arrête là.
6. **Consentement** : le réglage du consentement des utilisateurs ([Configure user consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent), 2026-08-04) se lit sous « Entra ID > Enterprise apps > Consent and permissions > User consent settings », chemin relevé dans le tenant de test le 2026-11-15 ; le réglage par défaut exclut `Chat.Read` et `Chat.ReadWrite` (§4.2). L'application d'essai exige en outre une attribution, qui écarte tout consentement de G : « When an application requires assignment, user consent for that application isn't allowed. This is true even if users consent for that app would have otherwise been allowed. Be sure to grant tenant-wide admin consent to apps that require assignment. » ([Restrict a Microsoft Entra app to a set of users](https://learn.microsoft.com/en-us/entra/identity-platform/howto-restrict-your-app-to-a-set-of-users), 2026-06-15). X consent donc pour le tenant, au point 7.
7. **Application d'essai**, inscrite par X, qui a au moins le rôle Cloud Application Administrator ([Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent), 2026-08-27) :
   - « Entra ID > App registrations > New registration » : nom « Essai invité », « Accounts in this organizational directory only », sans URI de redirection. Noter `<client-id>`, l'« Application (client) ID », et `<tenant-test>`, le « Directory (tenant) ID ».
   - « Authentication », « Advanced settings » : « Allow public client flows » sur « Yes », puis « Save ». Le code d'appareil ne demande pas d'URI de redirection, et l'application se déclare alors cliente publique ([Configure desktop apps that call web APIs](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration), 2026-06-15).
   - « API permissions » : les permissions déléguées Microsoft Graph sont `User.Read`, `Chat.ReadWrite` et `offline_access` ; ajouter celles qui manquent, puis « Grant admin consent ». `offline_access` donne le jeton d'actualisation : « Issued if the original `scope` parameter included `offline_access`. » ([OAuth 2.0 device authorization grant](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code), 2026-06-15).
   - « Entra ID > Enterprise apps > All applications », « Essai invité », « Properties » : « Assignment required? » sur « Yes », puis « Save » ; puis « Users and groups », « Add user/group », G, « Assign » (Restrict a Microsoft Entra app to a set of users). Sans cette attribution, le consentement de X vaudrait pour tout le tenant : « By default, granting tenant-wide admin consent to an application allows all users to access the application unless otherwise restricted. » (Grant tenant-wide admin consent to an application).
8. **Code d'appareil** : X relève sous « Entra ID > Conditional Access > Policies » les politiques qui visent ce flux (« Conditions > Authentication Flows »), dont celle que Microsoft crée lui-même, « Block device code flow ». Elle apparaît « in a Report-only state », et « Microsoft enables these policies no less than 30 days after they're introduced in your tenant if they're left in the Report-only state. » ([Microsoft-managed policies](https://learn.microsoft.com/en-us/entra/identity/conditional-access/managed-policies), 2026-11-04). Noter leur état, ou leur absence, sans le changer. Une politique active qui vise G arrête l'essai : l'utilisateur décide alors d'en exclure G le temps de l'essai, ou d'un autre mode de connexion. Une politique activée pendant les trois jours ferait aussi échouer les actualisations : « Protocol tracking state is sustained through subsequent refreshes » ([Authentication flows](https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-authentication-flows), 2026-03-25) ; X relève donc de nouveau leur état au jour 3. Microsoft recommande de bloquer ce flux : « We recommend organizations get as close as possible to a unilateral block on device code flow. » ([Block authentication flows](https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-block-authentication-flows), 2026-04-07). Inférence : la liaison du bridge passera par un autre flux ; le code d'appareil ne sert qu'à connecter G depuis le script.
9. **Récepteur et script**, sur la machine de test de l'action 2 du §11. Le récepteur est celui du §8.2, point 5 ; il répond aussi sur `/lifecycle`, car un abonnement qui expire à plus d'une heure en demande l'adresse (§4.4), et dès sa création : « you must provide a valid lifecycleNotificationUrl endpoint when creating the subscription » ; elle ne s'ajoute pas ensuite ([Lifecycle events](https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events), 2026-04-07). Le script, hors du dépôt, envoie les requêtes de G. Il garde le jeton d'actualisation de G dans un fichier que seul son compte lit, ne l'affiche ni ne le consigne, et ne consigne que l'heure, la requête, le code HTTP, le code d'erreur et les identifiants.
10. **Partenaire d'un autre tenant, pour I9 seulement** : P et le tenant partenaire de l'action 7, dont l'essai expire le 2026-12-13 (action 11), et de nouveau le domaine de ce tenant dans la liste blanche du tenant de test (action 5). La veille de l'étape 6, Y écrit à P dans Teams, et P lui répond. Si ce point n'est pas réuni le 2026-12-10, I9 est noté BLOCKED et l'essai se poursuit sans lui.

Pendant l'essai, aucun jeton ne sort du script (point 9). Le rapport masque les identifiants à leurs quatre premiers caractères et ne recopie ni l'adresse de G, ni l'UPN de Y.

**Protocole.** Requêtes sur `v1.0`, envoyées par le script avec le jeton de G ; pour chacune, il consigne le code HTTP, et le message d'erreur s'il y en a un. Y et P agissent dans Teams, chacun dans son propre profil de navigateur. G n'ouvre un navigateur que pour se connecter, dans une fenêtre privée où aucun autre compte n'est connecté. Avant le lancement, X relève sous « Entra ID > Users » l'UPN et l'« Object ID » de Y, `<upn-de-Y>` et `<id-Y>`, que le script reçoit avec `<client-id>` et `<tenant-test>`.

**Étape 1. Connexion de G (I2).** Le script demande un code d'appareil au tenant de test :

```http
POST https://login.microsoftonline.com/<tenant-test>/oauth2/v2.0/devicecode
Content-Type: application/x-www-form-urlencoded

client_id=<client-id>&scope=offline_access%20User.Read%20Chat.ReadWrite
```

Le tenant peut être « the directory tenant that you want to request permission from in GUID or friendly name format » (OAuth 2.0 device authorization grant), et un invité en a besoin : « For guest scenarios where you sign a user from one tenant into another tenant, you must provide the tenant identifier to sign them into the resource tenant. » ([OAuth 2.0 authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow), 2026-06-15). Le script affiche `user_code` et `verification_uri` : « From the moment the request is sent, the user has 15 minutes to sign in. » (OAuth 2.0 device authorization grant). G ouvre `verification_uri`, saisit le code, puis son adresse et le code à usage unique reçu par e-mail ; si la page le propose, choisir « Sign-in options », puis « Sign in to an organization » (Email one-time passcode authentication). Si elle demande un mot de passe ou propose de créer un compte Microsoft, le noter (§11, action 12). Pendant ce temps, le script interroge `https://login.microsoftonline.com/<tenant-test>/oauth2/v2.0/token` avec `grant_type=urn:ietf:params:oauth:grant-type:device_code`, toutes les `interval` secondes tant qu'il reçoit `authorization_pending` ; `authorization_declined` ou `expired_token` arrêtent l'étape. Puis `GET https://graph.microsoft.com/v1.0/me?$select=id,userType` : attendu `200`, avec `userType` à `Guest` ; on obtient `<id-G>`. Un refus porte un code `AADSTS` : le noter, puis revoir les points 7 et 8.

**Étape 2. Abonnement de G (I7).** Le script crée l'abonnement de l'étape 2 du §8.3, avec trois différences : `"resource": "/users/<id-G>/chats/getAllMessages"`, que Create subscription ouvre en délégué avec `Chat.Read` ou `Chat.ReadWrite` (§4.4) ; une échéance à 24 heures ; `"lifecycleNotificationUrl": "https://<hôte>/lifecycle"`, où `<hôte>` est celui du récepteur (point 9). Attendu : `201 Created` ; noter `<id-abonnement-G>`. Le script le renouvelle ensuite toutes les 45 minutes par le `PATCH` de l'étape 6 du §8.3, l'échéance remise à 24 heures, avec un jeton qu'il vient d'actualiser. Un jeton d'accès « generally expires within 1 hour », et une fois expiré, « notifications aren't delivered » ([Webhook delivery](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks), 2026-04-22) ; un renouvellement réautorise l'abonnement : « renewing your subscription also reauthorizes your endpoint » (Lifecycle events). Chaque actualisation remplace le jeton d'actualisation par celui que renvoie la réponse, car il se renouvelle « upon every use » (§4.9). Le récepteur consigne les événements `reauthorizationRequired`.

**Étape 3. Le 1:1 avec Y (I3, I4, I7).** Le script, pour G :

```http
POST https://graph.microsoft.com/v1.0/chats
Content-Type: application/json

{
  "chatType": "oneOnOne",
  "members": [
    {
      "@odata.type": "#microsoft.graph.aadUserConversationMember",
      "roles": ["guest"],
      "user@odata.bind": "https://graph.microsoft.com/v1.0/users('<id-G>')"
    },
    {
      "@odata.type": "#microsoft.graph.aadUserConversationMember",
      "roles": ["owner"],
      "user@odata.bind": "https://graph.microsoft.com/v1.0/users('<upn-de-Y>')"
    }
  ]
}
```

Create chat (§4.2) : « Each member must be assigned a role of owner or guest. In-tenant guest users must be assigned the guest role. » ; son exemple 5 désigne les membres par leur UPN. Un succès dirait qu'un invité ouvre un chat avec un partenaire de ce tenant à partir de son UPN, sans chat préalable, ce que E7 n'a pas trouvé entre deux tenants. Attendu : `201 Created` ; noter `<id-chat-G>` (I3). Si Graph refuse, noter le code et le message, puis refaire la requête avec `users('<id-Y>')`. S'il refuse encore, I3 échoue et l'essai continue : Y ouvre dans Teams un chat avec G, trouvé par son nom, et y écrit « Essai invité : 1:1, message 1 de Y » ; le script trouve ce chat par la liste ci-dessous. Puis :

- Le script envoie « Essai invité : 1:1, message 1 de G » par la requête de l'étape 3 du §8.3, sur `<id-chat-G>` : attendu `201 Created` (I4). Récepteur : noter si ce message est notifié, et en combien de temps (I7). Y, dans Teams : le message apparaît-il, sous quel nom, avec la mention « (Guest) » que décrit Guest access in Teams ? Teams demande-t-il d'accepter le chat ?
- Y répond dans Teams « Essai invité : 1:1, réponse de Y ». Récepteur : noter l'heure de la notification et `<id-message>`, lu dans `resource` (I7).
- `GET https://graph.microsoft.com/v1.0/me/chats?$orderby=lastMessagePreview/createdDateTime desc&$top=10` : attendu `200`, avec `<id-chat-G>` (I4).
- `GET https://graph.microsoft.com/v1.0/chats/<id-chat-G>/messages?$top=10` : attendu `200`, avec les messages de G et de Y.
- `GET https://graph.microsoft.com/v1.0/chats/<id-chat-G>/messages/<id-message>` : attendu `200`, avec `from.user.id` égal à `<id-Y>`.

**Étape 4. Membres du 1:1 (I5).** `GET https://graph.microsoft.com/v1.0/chats/<id-chat-G>/members` : noter le code et, s'il y en a, les rôles des membres.

**Étape 5. Groupe créé par Y (I6, I7).** Y, dans Teams, crée un chat de groupe avec G et X, le nomme « Essai invité - groupe de Y », sans deux-points comme au §8.3, puis écrit « Essai invité : groupe, message 1 de Y ». Puis le script :

- Récepteur : noter si une notification arrive.
- `GET https://graph.microsoft.com/v1.0/me/chats?$orderby=lastMessagePreview/createdDateTime desc&$top=10` : noter `<id-groupe-Y>`.
- `GET https://graph.microsoft.com/v1.0/chats/<id-groupe-Y>/messages?$top=10` : noter le code ; le message de Y est-il lisible ?
- G envoie « Essai invité : groupe, message 1 de G » : noter le code et la notification ; Y et X le voient-ils ?

**Étape 6. Groupe avec P (I9), si le point 10 est réuni.** Y, dans Teams, crée un chat de groupe avec G et P, le nomme « Essai invité - groupe avec P », puis écrit « Essai invité : groupe avec P, message 1 de Y ». Si Teams refuse d'ajouter G ou P, noter son message : I9 échoue. Sinon, le script refait sur ce groupe, `<id-groupe-P>`, les quatre points de l'étape 5, puis P répond dans Teams « Essai invité : groupe avec P, réponse de P » : noter sa notification et sa lecture, avec `from.user.tenantId`.

**Étape 7. Trois jours (I8).** Le script reste actif trois jours. Il garde le renouvellement de l'étape 2 et consigne chaque actualisation du jeton : heure, succès, ou code d'erreur `AADSTS`. Chaque jour, à l'heure de l'étape 1, il envoie « Essai invité : jour N, message de G » dans le 1:1, relève sa notification, puis lit les dix derniers messages du 1:1. L'essai dure trois jours parce que la session d'un invité connecté par code dure 24 heures : « User sessions expire after 24 hours. After that time, the guest user receives a new passcode when they access the resource. » (Email one-time passcode authentication), et qu'un abonnement à `chatMessage` dure au plus trois jours (§4.4). Attendu : aucune actualisation ne demande de nouveau code, et chaque message du jour est notifié en moins d'une minute. À la première actualisation refusée, noter l'heure, le code `AADSTS` et le temps écoulé depuis l'étape 1, puis arrêter : I8 échoue. Au jour 3, X relève de nouveau les politiques du point 8.

**Étape 8. Nettoyage.** `DELETE https://graph.microsoft.com/v1.0/subscriptions/<id-abonnement-G>` : attendu `204`. Arrêter le script et le récepteur, puis effacer le fichier du jeton. La suite est au §11, action 16.

**Résultats** ; verdicts PASS, FAIL ou BLOCKED, comme au §8.4. Les lignes de I8 sont remplies le 2026-12-13, d'après le journal du script, qui ne garde que des identifiants, des codes et des durées.

**Conditions.** Étapes 1 à 6 le 2026-12-05, de 06:29 à 06:56 UTC, sur Graph `v1.0`, par le script et l'application d'essai inscrite dans le tenant de test (`<client-id>` `4616…`), consentie par X et attribuée à G seul. Le tenant de test n'a aucune politique d'accès conditionnel (point 8, relevé à 06:07 UTC). Le domaine du tenant partenaire est de nouveau dans la liste blanche des tenants d'essai depuis 06:11 UTC, seul de la liste (point 10). Y, X et P agissent dans le client web de Teams, chacun dans sa propre session de navigateur. Identifiants masqués comme au §8.4.

| Id | Requête ou action | Attendu | Code et observation | Verdict |
|---|---|---|---|---|
| I1 | Acceptation de l'invitation, entrée dans l'équipe | Code reçu par e-mail, puis l'équipe | Le 2026-11-15 : invitation acceptée par un code reçu par e-mail ; G entre dans l'équipe une quinzaine de minutes après son ajout, une fois les cookies tiers permis dans sa fenêtre privée | PASS |
| I2 | Code d'appareil, connexion de G, `GET /me` | Jetons ; `200`, `userType` à `Guest` | Jetons : `200`, portée accordée `Chat.ReadWrite User.Read profile openid email`, jeton d'actualisation reçu, `expires_in` à 4594. `GET /me` : `200`, `userType` à `Guest`, `<id-G>` `0020…`. G se connecte avec son adresse et le code reçu par e-mail ; son UPN d'invité, `…#EXT#@…`, donne « We couldn't find an account with that username » | PASS |
| I7 | Abonnement `/users/<id-G>/chats/getAllMessages` | `201` | `201` en 7 s ; `<id-abonnement-G>` `7aaa…`, échéance à 24 heures | PASS |
| I3 | `POST /chats`, 1:1 par l'UPN de Y | `201` | `201` du premier coup ; identifiant de la forme `19:<id-G>_<id-Y>@unq.gbl.spaces` | PASS |
| I4 | Message de G, réponse de Y, liste des chats, lecture | `201`, puis `200` ; Y voit G avec « (Guest) » | Message de G : `201` ; Y le voit sous « Essai invité G », avec un badge « Guest », sans chat à accepter. Réponse de Y lue : `200`, `from.user.id` à `<id-Y>`, `aadUser`. Liste des chats : `200`, avec le 1:1. Messages : `200`, ceux de G et de Y et l'événement système de la création | PASS |
| I7 | Notifications du message de G et de la réponse de Y | En moins d'une minute | 0,90 s et 0,70 s | PASS |
| I5 | Membres du 1:1 | Non documenté | `200` : Y en `owner`, G en `guest`, `email` renseigné pour les deux ; pas de `403` | PASS |
| I6 | Groupe de Y avec X : lecture, envoi, notifications | Non documenté | Groupe trouvé par son sujet, `19:0b06…@thread.v2`. Message de Y : notifié en 0,56 s, lu (`200`). Envoi de G : `201`, notifié en 1,18 s, vu par Y et X sous « Essai invité G », avec une icône d'invité | PASS |
| I9 | Groupe de Y avec P : création, lecture, envoi, notifications | Non documenté | Teams crée le groupe, `19:9bf1…@thread.v2`. Message de Y : notifié en 0,74 s, lu (`200`). Envoi de G : `201`, notifié en 0,80 s, vu par Y et P. Réponse de P : notifiée en 0,65 s, lue (`200`), `from.user.tenantId` à `<tenant-P>`. Membres : `200`, Y et P en `owner`, G en `guest` | PASS |
| I8 | Jour 1 : actualisations, message, notification, lecture | Sans nouveau code ; notification en moins d'une minute | Actualisations toutes les 45 minutes, chacune en `200`, sans nouveau code. Le 2026-12-06 à 06:34 UTC : message `201`, notifié 1,28 s après le début de l'envoi, `clientState` conforme ; lecture des dix derniers messages : `200` | PASS |
| I8 | Jour 2 : actualisations, message, notification, lecture | Sans nouveau code ; notification en moins d'une minute | Actualisations chacune en `200`. Le 2026-12-07 à 06:34 UTC : message `201`, notifié en 0,92 s ; lecture : `200` | PASS |
| I8 | Jour 3 : actualisations, message, notification, lecture ; politiques du point 8 | Sans nouveau code ; notification en moins d'une minute | Actualisations chacune en `200`. Le 2026-12-08 à 06:34 UTC : message `201`, notifié en 1,01 s ; lecture : `200`. Politiques du point 8 non relevées de nouveau (écarts) | PASS |

**Écarts au protocole**

- Point 10 : Y et P ont vérifié la liste blanche le jour même, à 06:46 et 06:52 UTC, et non la veille ; l'étape 6 a suivi à 06:54 UTC.
- Étape 3 : la notification du premier message de G a montré un `clientState` qui ne correspondait pas, parce que le récepteur comparait à une valeur restée de l'essai du 2026-11-15, et non à celle de l'abonnement. Relancé à 06:36 UTC avec la bonne valeur, il l'a trouvée dans chaque notification suivante.
- Les gestes de X dans le portail Entra ont eu lieu dans une fenêtre privée : dans son profil de navigateur habituel, la connexion échouait par `AADSTS50020`, de cause non établie.
- Étape 7 : le script a continué après le jour 3, jusqu'à son arrêt le 2026-12-13 à 05:19 UTC, sans refus. Il a fait 253 actualisations du jeton, du 2026-12-05 à 07:19 UTC au 2026-12-13 à 04:57 UTC, chacune en `200`, à 45 minutes d'intervalle, et autant de renouvellements de l'abonnement, en `200`.
- Jour 3 : X n'a pas relevé de nouveau les politiques du point 8. Aucune actualisation n'a été refusée, ce qu'aurait fait une politique activée pendant l'essai (point 8).
- Étape 8 : l'abonnement n'a pas été supprimé ; il expire le 2026-12-14 à 04:57 UTC. Le récepteur a été arrêté, et son dossier effacé avec le fichier du jeton, le 2026-12-13 vers 08:50 UTC. L'action 16 du §11 attend la fin des essais du bridge, qui agit par le compte de G (décision de l'utilisateur du 2026-12-13).

**Faits observés pour le bridge**

1. **Un compte invité fait tout ce que fait A1 dans les chats de son tenant partenaire** : créer un 1:1 à partir d'un UPN, envoyer, lire, lister ses chats et les membres, s'abonner, y compris dans un groupe avec un partenaire d'un autre tenant, avec le seul consentement administrateur du tenant et une attribution.
2. **Connexion.** Un invité se connecte avec sa propre adresse et le code à usage unique reçu par e-mail, pas avec son UPN d'invité. Conséquence : la page de connexion du bridge arrive avec l'adresse du collaborateur déjà saisie.
3. **Rôles.** G a le rôle `guest`, Y et P le rôle `owner`, dans le 1:1 comme dans le groupe avec P ; `email` est renseigné pour chaque membre.
4. **Acceptation.** Y n'a aucun chat à accepter, à la différence de P devant le premier chat d'un compte externe le 2026-11-14 (§8.4, fait 7).
5. **Affichage.** Teams montre G sous le nom que X a saisi en l'ajoutant, avec un badge « Guest » dans le 1:1 et une icône d'invité dans les groupes, et non suivi de « (Guest) » comme l'annonce Guest access in Teams. Le client de P nomme G « Unknown User » dans la ligne qui annonce son ajout au groupe, mais affiche son nom sur ses messages.
6. **Notifications.** Un seul abonnement de G signale, en 0,56 à 1,18 s, ses propres envois et les messages de Y et de P dans les trois chats. Les événements système s'y lisent comme au §8.4, fait 2.
7. **Durée.** Le jeton d'actualisation de G a tenu 190 heures après sa connexion, actualisé toutes les 45 minutes, sans nouveau code, alors que la session d'un invité connecté par code dure 24 heures (étape 7). Inférence : ces 24 heures valent pour la session du navigateur, pas pour le jeton d'actualisation d'une application. L'essai n'a pas mesuré d'intervalle plus long entre deux actualisations.

## 9. Tests requis

1. **Essai manuel sur deux tenants (§8.1 à 8.4)**, au Lot 0 : fait le 2026-11-14 (§8.4), il fonde la recommandation pour la migration. L'essai d'un compte invité (§8.5), passé le 2026-12-05, et le 2026-12-08 pour I8, a ouvert les Lots 1 à 4 (§10).
2. **Suite de contrat du `TeamsAdapter`** contre le simulateur Teams, du Lot 1 au Lot 3 : elle prouve le routage seulement, jamais l'interopérabilité.
3. **Scénarios T01 à T10 du PRD sur de vrais tenants**, consignés PASS, FAIL ou BLOCKED dans `docs/test-report.md` : [#22](https://github.com/linagora/twake-teams-connect/issues/22) au Lot 2 (T01, T02, T04, T05, T06, T07, T09, T10), [#23](https://github.com/linagora/twake-teams-connect/issues/23) au Lot 3 (T03, T07 en groupe, T13), [#24](https://github.com/linagora/twake-teams-connect/issues/24) au Lot 4 (T08 avec un second tenant partenaire, T12), [#25](https://github.com/linagora/twake-teams-connect/issues/25) au Lot 4 avec le tenant du commanditaire comme tenant d'accueil (T08 avec un compte sous licence, T11). T14 et T15, ajoutés le 2026-12-04, passent le 2026-12-19 au Lot 6 ([#200](https://github.com/linagora/twake-teams-connect/issues/200)).
4. **Réception par notifications**, reprise par la spec #1 révisée le 2026-12-05 : validation du webhook, à la création comme à chaque renouvellement, contrôle du `clientState`, renouvellement avant trois jours, réponse à `reauthorizationRequired` et à `subscriptionRemoved`, rattrapage daté après une interruption, réconciliation au plus quotidienne, tri des événements système et des envois du bridge lui-même (§8.4).

## 10. Recommandation

**Objectif révisé le 2026-12-04 : réduire au maximum les licences Teams.** A1 garde une licence par collaborateur lié : elle ne répond plus à l'objectif. La recommandation qui suit, acceptée le 2026-11-14 pour la phase de migration, ne vaut plus que pour le compte sous licence de dernier recours ; les décisions du 2026-12-04, en fin de section, fixent la suite.

**Recommandation finale pour la migration : A (voie A1)**, pour chaque collaborateur lié qui garde sa licence Teams, avec une réception par notifications de changement déléguées au niveau de chacun. L'essai du 2026-11-14 remplit les conditions que posait la recommandation provisoire (§8.4). Il est passé par Graph Explorer : l'application du bridge rejoue les scénarios au Lot 4 (ticket [#24](https://github.com/linagora/twake-teams-connect/issues/24)). Par périmètre :

- **Chats 1:1 avec un partenaire.** A : E1, E2, E3 et E6 passent.
- **Chats de groupe créés par un collaborateur.** A : E4 et E6 passent.
- **Chats de groupe créés par un partenaire.** A : E5 passe, liste des membres comprise, alors que la documentation la refuse (§4.5). Ce comportement peut changer sans préavis : si Graph refuse un jour cette liste, elle devient `UNSUPPORTED` et le salon portail l'annonce, sans arrêter les messages.
- **Premier chat avec un partenaire jamais vu.** `UNSUPPORTED` : Get user ne trouve pas un partenaire par son adresse (E7), et aucune autre recherche n'est documentée (§4.6). Le bridge atteint un partenaire par les identifiants lus dans un chat existant (ticket [#13](https://github.com/linagora/twake-teams-connect/issues/13)).
- **Tenants partenaires.** A : l'essai passe entre deux tenants indépendants. À confirmer au Lot 4 avec le tenant du commanditaire, dont les politiques (accès conditionnel, consentement) peuvent différer, et face à des partenaires qui ont des licences achetées, là où celui de l'essai était un tenant d'essai mis en liste blanche.
- **Après le retrait des licences Teams.** C sans action du partenaire : A1 agit à travers le compte Teams de chaque collaborateur, la clause 3(b)(13) interdit de contourner le besoin d'une licence (§4.11), et aucune voie documentée ne relie à un chat Teams une personne sans compte Microsoft ni licence (§4.14). Deux voies demandent une action du partenaire : un bot installé dans son tenant, auquel il écrit à la place de la personne, et un compte invité par personne et par tenant partenaire, sans licence, dont l'usage par Graph n'est pas documenté. Le 2026-12-04, l'utilisateur retient le compte invité, sous réserve de l'essai, et écarte le bot (décisions ci-dessous).

**Alternatives explicites en cas de C** :

1. Le collaborateur garde le client Teams pour les chats avec les partenaires et Twake Chat pour le reste.
2. Un bot Teams (A2) dans les groupes créés par un collaborateur : il relaie, mais au nom du bot, et ne couvre ni le 1:1 ni les groupes créés par un partenaire.
3. Les partenaires rejoignent Twake Chat par un lien, dans leur navigateur. Retenu le 2026-12-04 comme deuxième choix, pour un tenant partenaire qui refuse les comptes invités, une fois que Twake Chat saura accueillir des personnes extérieures à l'organisation (§5).
4. Un bot installé dans chaque tenant partenaire : le partenaire écrit au bot, pas à la personne, et le 1:1 entre deux personnes reste hors d'atteinte (§4.14). Écarté le 2026-12-04.

Les interfaces internes de Teams ne sont pas une alternative : elles restent une piste de recherche (§12).

**Décision prise le 2026-11-13** : l'ADR 0005, proposée, remplace l'ADR 0002 par la réception par notifications ; la recommandation provisoire est acceptée le même jour.

**Décisions prises le 2026-11-14** : l'utilisateur accepte la recommandation finale pour la phase de migration, ce qui ouvre le Lot 1 sur A1 et fait passer les ADR 0001 et 0005 à « acceptée ». Pour l'après-licence, l'essai d'un compte invité dans le tenant de test est retenu : il dira si Graph laisse un invité sans licence créer un chat, y envoyer, y lire et s'y abonner en délégué (§4.14 ; protocole au §8.5).

**Décisions prises le 2026-12-04** :

1. L'objectif est la réduction maximale des licences Teams, pour le cas 1 du [PRD](prd.md), les partenaires du commanditaire, comme pour le cas 2, un grand groupe dont le personnel de terrain passe sur Twake Chat quand ses managers restent sur Teams. Le PRD est réécrit en ce sens.
2. Le Lot 1 est gelé : ses tickets perdent l'étiquette `ready-for-agent`, sans être fermés.
3. Cas 1 : le partenaire écrit à la personne, pas à un bot. Pour chaque tenant partenaire, au moment où le commanditaire y bascule ses échanges : des comptes invités, sinon Twake Chat par lien, sinon une licence ([ADR 0006](adr/0006-act-through-a-guest-account-in-each-partner-tenant.md), proposée).
4. L'essai du compte invité reprend, scripté. Il réussit si le compte invité envoie, lit et reçoit les notifications des messages, dans un 1:1 et dans un groupe créé par le partenaire. La création d'un premier chat, la liste des membres et un groupe avec un partenaire d'un autre tenant sont des points secondaires, qui donnent `UNSUPPORTED` en cas d'échec. Un test de trois jours vérifie que le jeton et l'abonnement tiennent. Le protocole du §8.5 est complété avant l'essai.
5. Le bridge n'est construit que si l'essai réussit ; il sert aussi les collaborateurs qui gardent un compte sous licence en dernier recours. L'ADR 0001 sera marquée remplacée quand l'ADR 0006 sera acceptée.
6. Le risque que la clause 3(b)(14) vise le relais par compte invité est accepté, sans relecture juridique ni question à Microsoft. La copie des messages des partenaires dans Twake Chat reste soumise au délégué à la protection des données du commanditaire. Précision du 2026-12-30 : ce choix valait pour construire et essayer le bridge, et ne dit pas que l'usage est permis. Un juriste lit la copie des messages avant le pilote, et l'usage des comptes invités sans licence avant qu'une licence soit rendue ([décisions](decisions.md)).
7. L'équipe Twake Chat reçoit une demande : qu'une personne extérieure à l'organisation rejoigne une conversation par un lien.
8. Cas 2 : les collègues Teams écrivent au terrain dans l'onglet Twake Chat, avec des notifications d'activité ; l'administrateur Teams installe l'application pour tous ; une licence reste un dernier recours pour quelques personnes du terrain ([ADR 0007](adr/0007-teams-colleagues-chat-in-a-twake-chat-tab.md), proposée). L'application Teams et son service de notifications vivent dans ce dépôt, au Lot 6 du PRD ; les adaptations du client, dans Twake Chat.
9. Un prototype jetable de l'onglet est monté dans le tenant de test, sur une pile Twake Chat locale exposée en HTTPS, en parallèle de l'essai.
10. Le dépôt ne nomme pas le groupe du cas 2.
11. L'essai du compte invité passe par une application d'essai inscrite dans le tenant de test, avec le consentement administrateur de X et une attribution réservée à G, plutôt que par Graph Explorer. Son script tourne trois jours sur la machine de test de l'action 2 du §11. Le groupe avec un partenaire d'un autre tenant a lieu au plus tard le 2026-12-10, faute de quoi il est noté BLOCKED.

**Décisions prises le 2026-12-05** :

1. L'essai du compte invité passe tous ses points, principaux et secondaires, sauf I8, qui court jusqu'au 2026-12-08 (§8.5). L'ADR 0006 passe à « acceptée », et l'ADR 0001 à « remplacée » (décision 5 du 2026-12-04).
2. Le Lot 1 démarre sans attendre I8 ni le prototype de l'onglet, dont seul dépend le Lot 6 du PRD. Le bridge fait les appels Graph de l'essai, et I8 dit seulement si la liaison d'un compte invité tient sans nouvelle connexion. Si I8 échoue, chaque actualisation refusée casse la liaison et le bridge demande une nouvelle connexion, T12 est noté BLOCKED avec sa cause, et l'utilisateur décide si les comptes invités restent la voie (PRD, Lot 0).
3. La décision 2 du 2026-12-04 est levée. La spec [#1](https://github.com/linagora/twake-teams-connect/issues/1) est révisée sur les ADR 0005 et 0006 ; les tickets du Lot 1 le sont sur la spec avant d'être pris. L'action 20 du §11 est abandonnée.

**Suite** : I8 se termine le 2026-12-08 ; son résultat et le nettoyage (§11, action 16) s'ajouteront au §8.5, la conclusion de l'essai au §7 et à cette section. Le prototype de l'onglet avance en parallèle. Les tickets #3 à #25 sont révisés sur la spec #1 le même jour, et six s'y ajoutent, #36 à #41 ; le Lot 1 commence par #3.

**Résultat d'I8, consigné le 2026-12-13** : I8 passe ; le jeton de G a tenu 190 heures sans nouveau code (§8.5). Le cas d'un échec d'I8, prévu par la décision 2 du 2026-12-05, ne se présente pas ; T12, la tenue sur trois jours d'une liaison du bridge, reste à jouer (PRD). Le nettoyage du §11, action 16, attend la fin des essais du bridge, sur décision de l'utilisateur du même jour.

**Résultat du prototype de l'onglet, consigné le 2026-12-16** ([note de l'essai](research/2026-12-15-teams-tab-prototype-run.md)) : le 2026-12-15, de 16:57 à 17:10, X, dans Teams sur le web, sous Chrome, s'est connecté à l'onglet Twake Chat et y a échangé avec deux collaborateurs sans compte Microsoft.

- La connexion passe par la fenêtre que Teams ouvre (`authentication.authenticate()`), qui rend le retour du fournisseur d'identité à l'onglet. La fenêtre que le client ouvre lui-même, comme dans Twake Space, n'atteint pas l'onglet : son jeton de connexion revient sans que l'onglet le reçoive. La session, que le client garde dans le navigateur, tient à la fermeture puis à la réouverture de Teams dans le navigateur.
- Chaque nouveau message d'un collaborateur donne une notification d'activité, une seule ; une modification, une réaction, une suppression ou la réponse de X n'en donnent pas. Le clic ouvre la conversation dans l'onglet.
- La stratégie globale de configuration des applications du tenant de test ferme le chargement d'applications personnalisées : l'application Teams est passée par le catalogue de l'organisation, réservée à X, et y est apparue 18 minutes après son chargement.
- Teams pour Mac n'a pas été essayé ce jour-là : l'application de bureau restait vide et X n'a pas pu s'y connecter. Essayé le 2026-12-16, après sa réinstallation ([note de l'essai](research/2026-12-16-teams-for-mac-run.md)) : la route B, la session, qui tient au redémarrage de Teams, le flux d'activité et le clic sur une notification y marchent comme sur le web. Un démarrage du chat a échoué après un clic sur une ancienne notification, et le redémarrage de Teams l'a réparé.

T14 et T15 sont restés BLOCKED, avec cet essai pour preuve, jusqu'à l'essai de l'application Teams du Lot 6 (décision du 2026-12-15), qui les fait passer le 2026-12-19 (ci-dessous).

**Cas 2 : verdict proposé, le 2026-12-19** ([#201](https://github.com/linagora/twake-teams-connect/issues/201)), distinct de ceux du cas 1 (PRD, §2 et §10). L'agent le rédige à partir des essais. Le mainteneur l'accepte le 2026-12-30 ([décisions](decisions.md)).

**Verdict proposé : Conditional Go.** Il ouvre un pilote du cas 2 une fois chacune de ses conditions levée.

Ce que les essais établissent :

- **Teams sur le web et Teams pour Mac.** Le 2026-12-19, sur la plateforme de dev, avec l'application Teams, le service de notifications et les changements du client faits par l'agent ([note de l'essai](research/2026-12-19-teams-tab-dev-run.md) ; [décisions](decisions.md), 2026-12-19, « The run of #200 uses the agent's changes to the Twake Chat client ») : un collègue Teams se connecte à l'onglet Twake Chat par la fenêtre que Teams ouvre, sa session tient d'un onglet de Teams à l'autre et au redémarrage de Teams pour Mac, et il échange dans les deux sens avec un collaborateur. Chaque invitation et chaque nouveau message donnent une notification d'activité, environ une seconde après le push du homeserver ; une modification, une réaction, une suppression ou ses propres messages n'en donnent pas ; le clic ouvre la conversation dans l'onglet. Avec deux sessions appairées, un message ne donne qu'une notification. T14 et T15 passent ([rapport de tests](test-report.md)).
- **Teams pour Android.** Il montre les notifications d'activité de l'application dans son flux et comme notifications Android le 2026-12-18 ([note](research/2026-12-18-teams-mobile-and-mac-run.md)), et comme notifications Android le 2026-12-19, l'une 4 minutes 22 secondes après son envoi (note du 2026-12-19, section 4), malgré la liste que Microsoft exige pour iOS et Android (§4.15). Le 2026-12-18, un toucher a ouvert l'onglet sur la page de connexion, le client de dev ne se laissant pas encore afficher par Teams. Le 2026-12-19 à 09:58, avec le client modifié, le mainteneur a écrit un message depuis l'onglet, sur le téléphone (sa réponse du 2026-12-26, même note, section 4) ; la connexion à l'onglet n'y a pas été relevée.
- **Teams pour iOS.** Essayé le 2026-12-28, sur un iPhone, avec l'application prévue pour le Teams Store et les changements du client faits par l'agent ([note](research/2026-12-28-teams-tab-one-address-dev-run.md), section 7) : la connexion à l'onglet, l'envoi d'un message, la notification d'activité, montrée par iOS et dans le flux, et le toucher qui ouvre la conversation y marchent. L'affichage de l'onglet y a deux défauts, à corriger dans le client.

Les quatre jugements du PRD (§10) :

1. **Faisabilité : établie** dans Teams sur le web, dans Teams pour Mac, dans Teams pour Android et, depuis le 2026-12-28, dans Teams pour iOS, avec les changements du client faits par l'agent. Le client de l'équipe Twake Chat reste à essayer.
2. **Conformité : acquise sous deux conditions**, l'accord du délégué à la protection des données et la lecture juridique du commanditaire. L'application est une application Teams ordinaire : un onglet personnel qui affiche une page web, et des notifications d'activité par une API documentée de Graph, avec `TeamsActivity.Send.User`, une permission spécifique à la ressource, de type Application, que l'installation accorde ([setup-m365.md](setup-m365.md)). Les collaborateurs n'utilisent ni Teams ni Graph, et chaque collègue Teams passe par sa propre licence. Chaque notification transmet à Microsoft le nom de l'expéditeur et un lien vers le salon, jamais le texte du message ; le homeserver envoie au service le contenu des messages tant que `push.include_content` reste activé, et le service ne le lit pas ([deploy.md](deploy.md)). La lecture des conditions de Microsoft (§4.13) revient au commanditaire.
3. **Licences qui restent : aucune pour échanger avec les collègues Teams.** Les collaborateurs restent dans Twake Chat, et les collègues Teams y viennent, dans l'onglet. Une licence reste un dernier recours (PRD, §1) pour un collaborateur qui doit se servir de Teams lui-même, de ce que l'onglet ne lui apporte pas : les équipes et leurs canaux, les réunions organisées dans Teams, les autres applications de Teams ; le commanditaire recense ces collaborateurs. Les collègues Teams gardent leur licence, et chacun a un compte Twake Chat ([ADR 0007](adr/0007-teams-colleagues-chat-in-a-twake-chat-tab.md)). L'application ne demande pas de licence, et Graph ne facture plus les API Teams à l'appel (§4.11).
4. **Exploitabilité : acquise pour un pilote, sous la condition du débit.** Le service tourne dans une release à lui, avec une base à lui, une adresse publique pour l'appairage et sa passerelle de push dans le cluster ; il se dit prêt quand la base et Microsoft répondent, compte ce qu'il fait et ne journalise que des identifiants ([architecture](architecture.md) ; [déploiement](deploy.md)). Le homeserver n'appelle sa passerelle qu'une fois l'adresse de son Service dans `ip_range_whitelist`, qui change si la release est réinstallée. Les essais ont buté sur trois écueils que la documentation décrit désormais : la version des jetons de l'application Entra, le jeton v1.0 que Teams garde jusqu'à son expiration ([setup-m365.md](setup-m365.md)), et une nouvelle adresse sous un enregistrement DNS générique, que les résolveurs gardent jusqu'à une heure (note du 2026-12-19, section 2).

**Le débit à l'échelle d'un grand groupe.** Microsoft sert à une application cinq notifications par seconde dans un tenant, et ralentit celle qui reste au-dessus d'environ 83 % de cette valeur (§4.10) ; le service en envoie quatre au plus, et abandonne une notification qui n'est pas partie dix minutes après son push ([architecture](architecture.md)). Pour tout le tenant, cela fait environ 14 400 notifications par heure, et 2 400 au plus en dix minutes : au-delà, les plus anciennes sont abandonnées. Chaque message d'un collaborateur donne une notification à chaque collègue Teams du salon qui l'attend. Pour plusieurs dizaines de milliers de collaborateurs (PRD, §1), ce plafond se compare au pic de messages vers les collègues Teams, que seul le commanditaire connaît. Microsoft recommande d'ailleurs des notifications à modèle pour des envois récurrents et nombreux, celles que le service envoie depuis [#508](https://github.com/linagora/twake-teams-connect/issues/508) (§4.15).

Les conditions du Conditional Go, à lever avant le pilote :

| Condition | Qui la lève | Comment on la vérifie |
|---|---|---|
| Les changements du client, dont rester dans son cadre pour le SSO Twake ([demande à l'équipe Twake Chat](twake-chat-client-changes.md)), livrés et déployés pour l'organisation du pilote | L'équipe Twake Chat | T14 et T15 rejoués avec son client dans le tenant de test, l'onglet sur Android compris |
| Teams pour iOS : les notifications d'activité et l'onglet. **Levée le 2026-12-28** | Le mainteneur, avec un iPhone connecté en collègue Teams | La [note d'essai](research/2026-12-28-teams-tab-one-address-dev-run.md), section 7 : iOS les montre |
| L'installation dans le tenant du commanditaire : l'application Entra avec des jetons v2.0, le chargement dans le catalogue de l'organisation, l'installation pour les collègues Teams du pilote et le consentement ([setup-m365.md](setup-m365.md)) | L'administrateur du tenant du commanditaire | La connexion d'un collègue Teams du pilote à l'onglet, puis une notification d'activité reçue, dans le tenant du commanditaire |
| Un compte Twake Chat pour chaque collègue Teams du pilote | Le commanditaire | Chacun se connecte à l'onglet |
| Le pic de messages vers les collègues Teams, sous le plafond de 14 400 notifications par heure et de 2 400 en dix minutes | Le commanditaire, qui donne son pic, et le mainteneur, qui le compare au plafond | La comparaison, consignée ; au-dessus du plafond, le verdict de la généralisation reste à revoir |
| Ce que Microsoft reçoit, le nom de l'expéditeur et un lien vers le salon | Le délégué à la protection des données du commanditaire | Son accord, consigné |
| La lecture des conditions de Microsoft (§4.13) | Le commanditaire | Sa conclusion, consignée |
| Les collaborateurs qui gardent une licence en dernier recours | Le commanditaire | Leur liste |

Depuis le 2026-12-30 ([décisions](decisions.md)), le commanditaire signe un contrat de service et fait un seul geste, l'installation de l'application par son administrateur Teams. Le reste de ce que le tableau lui demande revient à LINAGORA : elle fournit les comptes Twake Chat avec le service, lit les conditions de Microsoft, mesure le pic de messages pendant le pilote et dit dans l'annexe RGPD du contrat ce que Microsoft reçoit.

Pendant le pilote, on mesure les notifications abandonnées (`dropped`) ou en échec (`failed`) et les nouvelles tentatives après un `429` de Graph, que le service compte ou journalise ([architecture](architecture.md)), et le délai des notifications sur mobile, que seuls les collègues Teams voient.

Risques :

- Microsoft peut appliquer sa liste sur mobile (§4.15) : Teams pour Android cesserait de montrer les notifications, que Teams sur le web et Teams pour Mac garderaient. Il en a déjà montré une avec plus de quatre minutes de retard.
- Un collègue Teams règle les notifications de l'application dans Teams, et peut les couper : d'un seul réglage avec le type `systemDefault` du 2026-12-19, sur lequel Microsoft dit de ne pas compter ; depuis [#508](https://github.com/linagora/twake-teams-connect/issues/508), ses réglages montrent les descriptions des deux types que le package déclare (§4.15).
- L'installation : la stratégie d'un tenant peut fermer le chargement d'applications personnalisées, comme dans le tenant de test, où l'application est passée par le catalogue de l'organisation (ci-dessus) ; l'application apparaît « after a few hours » ([setup-m365.md](setup-m365.md)), 18 minutes à l'essai ; un collègue Teams pour qui elle n'est pas installée ne reçoit aucune notification, Graph répondant `403`, ce que le service journalise sans le lui dire ([architecture](architecture.md)).
- Le client dépend de la feuille de route de l'équipe Twake Chat ; le client d'essai de l'organisation de dev ne suit pas le sien et y reste jusqu'à sa livraison ([décisions](decisions.md), 2026-12-19).
- Teams ne dit pas comment il montre une notification qui en remplace une autre d'une même chaîne ; les essais l'ont vue prendre sa place sur le web, sur Mac et sur Android ([architecture](architecture.md)).
- Le service obtient son jeton de Microsoft avec un secret client, que Microsoft déconseille en production ([setup-m365.md](setup-m365.md)) : à revoir avant la généralisation.

## 11. Actions attendues de l'utilisateur

**Décisions**

1. Accepter ou amender la recommandation finale (§10). La recommandation provisoire est acceptée le 2026-11-13, la finale le 2026-11-14 pour la phase de migration.
2. Choisir où tourne le récepteur de notifications de l'essai (§8.2, point 5). Il est écrit, hors du dépôt : un script Node.js sans dépendance, `graph-receiver.mjs`, qui écoute sur `127.0.0.1`. Le lancer par `CLIENT_STATE='<clientState de l'étape 2>' PORT=8787 node graph-receiver.mjs`, l'exposer par un tunnel HTTPS temporaire vers ce port, et donner `https://<tunnel>/notifications` comme `notificationUrl` ; `https://<tunnel>/lifecycle` ne sert qu'à un abonnement de plus d'une heure. Choix du 2026-11-13 : une machine de test, derrière un proxy HTTPS, plutôt qu'un tunnel. Fait ; retiré après l'essai, le 2026-11-14.
3. Obtenir l'accord écrit du commanditaire au titre de la clause 3(b)(3) des conditions d'utilisation des API Microsoft, soumettre à son délégué à la protection des données la copie des messages des partenaires dans Twake Chat, et faire lire par un juriste la portée du paragraphe 14(b) des engagements européens pour le bridge (§4.13). Depuis le 2026-12-30, l'accord et la copie des messages tiennent dans le contrat de service, que LINAGORA rédige et que le commanditaire signe ([décisions](decisions.md)). Pour l'après-licence, le 2026-12-04, l'utilisateur renonce à demander à Microsoft si les clauses 3(b)(13) et 3(b)(14) visent un relais par compte invité, et accepte ce risque sans relecture juridique (§10). Depuis le 2026-12-30, la lecture d'un juriste est attendue sur ces deux clauses aussi.

**Tenant de test (Linagora)**

4. Fournir les comptes X et Y, sous une licence qui inclut Teams, chacun connecté une fois à Teams, et prévoir un troisième compte, Z, si Graph refuse un groupe de deux membres. Fait ; Z n'a pas servi.
5. Vérifier que l'accès externe Teams autorise le tenant partenaire : centre d'administration Teams, « Users > External access », ligne « Teams and Skype for Business users in external organizations », où « Allow all external domains » est le réglage par défaut. Le tenant partenaire n'ayant que des essais (action 7), un administrateur du tenant qui a le rôle Teams Administrator ajoute son domaine à la liste blanche des tenants d'essai, par `Set-CsTenantFederationConfiguration -AllowedTrialTenantDomains @{Add=$list}`, où `$list` ne contient que ce domaine : les autres tenants d'essai restent bloqués (§4.12). À défaut, `-ExternalAccessWithTrialTenants "Allowed"`, avec le module PowerShell MicrosoftTeams 6.4.0 ou plus, les ouvre tous. Faire ces changements avant le jour de l'essai : leur délai d'application n'est pas documenté. La veille, vérifier qu'ils s'appliquent : Y écrit à P dans Teams, et P lui répond. Pas X : un chat déjà ouvert entre X et P ferait de l'étape 3 une reprise, et E3 ne testerait plus la création. Fait le 2026-11-14 par la liste blanche, le jour même de l'essai (§8.4).
6. Faire consentir Graph Explorer, pour X, à `Chat.ReadWrite` et, pour l'étape 10, facultative, à `User.ReadBasic.All` : par X lui-même si le tenant laisse ses utilisateurs consentir à `Chat.ReadWrite`, ce que ne fait pas le réglage par défaut (§4.2), sinon par un administrateur du tenant qui a au moins le rôle Cloud Application Administrator (§4.12). Fait : X, administrateur du tenant, a consenti pour lui seul.

**Tenant partenaire (créé par Linagora)**

7. Créer le tenant, indépendant du tenant de test, et le compte P, sous une licence qui inclut Teams, connecté une fois à Teams. Trois façons de l'obtenir (§4.11) ; la deuxième est retenue le 2026-11-13, pour ne pas attendre un achat :
   - un abonnement payant d'une licence : le tenant de test n'a pas à autoriser les tenants d'essai, et le tenant ne dépend pas de la durée d'un essai ;
   - un essai gratuit de Microsoft 365 Business Basic, Standard ou Premium : il demande le réglage des tenants d'essai (action 5), expire au bout de 30 jours, et devient un abonnement annuel payant si sa facturation récurrente n'est pas coupée dès l'inscription ;
   - un bac à sable du Microsoft 365 Developer Program, si Linagora y est éligible : 25 comptes avec Teams pendant 90 jours au plus, avec le même réglage, par inférence.

   Fait : un essai de Microsoft 365 Business Basic, sa facturation récurrente coupée.
8. Vérifier que l'accès externe Teams du tenant partenaire autorise le tenant de test, par le même chemin qu'à l'action 5. Si le tenant de test n'a que des essais, un administrateur du tenant partenaire exécute aussi la commande de l'action 5. Fait : le réglage par défaut a suffi, le tenant de test ayant des licences achetées.

**Après l'essai**

9. Remplir le tableau du §8.4, ou transmettre codes et observations, identifiants masqués, pour qu'ils y soient reportés. Fait.
10. Retirer les consentements accordés à Graph Explorer dans les deux tenants. Le portail Entra ne retire pas un consentement d'utilisateur : supprimer l'application d'entreprise Graph Explorer, sous « Entra ID > Enterprise apps | All applications », puis « Properties » et « Delete » ; elle se restaure pendant 30 jours (§4.12). Fait le 2026-11-14 dans les deux tenants.
11. Retirer le domaine du tenant partenaire de la liste blanche du tenant de test. Le module MicrosoftTeams 8.0.0 refuse `@{Remove=$list}` ; `-AllowedTrialTenantDomains @()` vide la liste, ce qui revient au même quand ce domaine en est le seul (§4.12). Laisser expirer l'essai du tenant partenaire, sa facturation récurrente coupée. Liste blanche vidée le 2026-11-14 ; l'essai expire le 2026-12-13.

**Essai du compte invité (tenant de test, §8.5)**

12. Choisir l'adresse de G (§8.5, point 1) et la garder hors du dépôt. À l'acceptation de l'invitation, si la connexion demande un mot de passe au lieu d'envoyer un code, l'adresse a déjà un compte : en prendre une autre ; si elle propose de créer un compte Microsoft, le code à usage unique est désactivé (point 2).
13. X vérifie les points 2 et 3 du §8.5 (code à usage unique, invitations, accès des invités dans Teams avec le chat, réglages des groupes Microsoft 365), puis note le niveau d'accès des invités et le réglage du consentement des utilisateurs (points 4 et 6), sans les changer. Un réglage Teams changé peut mettre 24 heures à s'appliquer : le changer au moins deux jours avant l'essai, pour que l'ajout de G, la veille, le trouve en place.
14. La veille de l'essai, X crée l'équipe : dans Teams, « Join or create a team », « Create a team », « From scratch », « Private », un nom, « Create », puis « Skip » (Collaborate with guests in a team). X y ajoute Y comme membre, puis G : « More team options > Add member », l'adresse de G, « Add (name) as a guest? », puis « Add » (Add guests to a team in Microsoft Teams) ; le nom saisi est celui que Y verra. Si Teams répond « We didn't find any matches », le tenant n'autorise pas les invités : revoir l'action 13. G accepte ensuite l'invitation reçue par e-mail, avec le code envoyé à son adresse (I1).
15. Fournir, sur la machine de test de l'action 2, le récepteur et le script du §8.5, point 9, puis lancer le script, qui tourne trois jours (étape 7).
16. Après l'essai, X supprime l'application d'essai sous « Entra ID > App registrations », par « Delete », ce qui supprime aussi, par inférence, son application d'entreprise et le consentement de X ; supprime l'équipe par « More options > Delete team » ([Delete a team in Microsoft Teams](https://support.microsoft.com/en-us/teams/teams-channels/delete-a-team-in-microsoft-teams), 2026-08-25) ; supprime le compte de G sous « Entra ID > Users », par « Delete user » ([How to create, invite, and delete users](https://learn.microsoft.com/en-us/entra/fundamentals/how-to-create-delete-users), 2026-06-15) ; puis supprime l'application d'entreprise Graph Explorer comme à l'action 10. Celle-ci garde depuis le 2026-11-15 le consentement de G à la connexion et les permissions que X s'est données pour l'étape 2 du protocole abandonné ; sa suppression les retire, par la même inférence (§4.12). L'équipe et le compte se restaurent pendant 30 jours. X vide de nouveau la liste blanche des tenants d'essai, comme à l'action 11. Remplir enfin le tableau du §8.5, ou transmettre codes et observations, identifiants masqués. Reportée le 2026-12-13 à la fin des essais du bridge, qui agit par le compte de G.

**Suite du 2026-12-04 (§10)**

17. Avant l'essai du compte invité, X inscrit l'application d'essai et y consent (§8.5, point 7), relève les politiques qui visent le code d'appareil (point 8), puis l'UPN et l'« Object ID » de Y (protocole). Pour I9, il remet le domaine du tenant partenaire dans la liste blanche des tenants d'essai (action 5) au plus tard le 2026-12-10, l'essai de ce tenant expirant le 2026-12-13 (point 10). L'essai se lance ensuite par le script (action 15), qui ne demande que de se connecter, de consentir et de vérifier dans Teams.
18. Monter le prototype de l'onglet : une pile Twake Chat locale, avec le client web modifié pour que Teams l'affiche, exposée en HTTPS par la machine de test de l'action 2 ; X charge l'application Teams du prototype dans le tenant de test. Fait le 2026-12-15 : la stratégie globale fermant le chargement d'applications personnalisées, X a chargé l'application dans le catalogue de l'organisation, réservée à lui seul (§10).
19. Transmettre à l'équipe Twake Chat la demande d'accueil par un lien de personnes extérieures à l'organisation, que Claude Code rédige.
20. Retirer l'étiquette `ready-for-agent` de la spec #1 et des tickets du Lot 1, avec un commentaire qui renvoie au §10. Abandonnée le 2026-12-05 : le Lot 1 démarre (§10).

## 12. Pistes de recherche, hors socle

- **Interfaces internes des clients Teams** (`chatsvc`, Trouter, jeton Skype), celles de YourSandwich/mautrix-teams : exclues comme base par AGENTS.md et, par inférence, par les clauses 2(b) et 3(b)(8). Ni testées ni utilisées.
- **Notifications avec données de ressource** : elles évitent un GET par message, au prix d'un certificat et du déchiffrement (§4.4). À peser au Lot 5 pour 200 collaborateurs.
- **Export des données Teams** (engagements européens, paragraphe 14, §4.13) : l'historique des chats des collaborateurs, exportable sans frais si le commanditaire est un « EEA Customer » qui quitte Teams. À peser au Lot 5, avec une lecture juridique.

## Annexe A. Sources

Consultées le 2026-11-13, sauf mention d'une lecture le 2026-11-14. Date de mise à jour de la page entre parenthèses.

**Microsoft Graph**

- [Send chatMessage in a chat](https://learn.microsoft.com/en-us/graph/api/chat-post-messages) (2026-05-19)
- [Create chat](https://learn.microsoft.com/en-us/graph/api/chat-post) (2025-12-03)
- [Add member to a chat](https://learn.microsoft.com/en-us/graph/api/chat-post-members) (2025-07-23)
- [List members of a chat](https://learn.microsoft.com/en-us/graph/api/chat-list-members) (2026-06-19)
- [Get chat](https://learn.microsoft.com/en-us/graph/api/chat-get) (2026-06-19)
- [List chats](https://learn.microsoft.com/en-us/graph/api/chat-list) (2026-04-13)
- [List messages in a chat](https://learn.microsoft.com/en-us/graph/api/chat-list-messages) (2025-07-23)
- [Get chatMessage](https://learn.microsoft.com/en-us/graph/api/chatmessage-get) (2025-07-23)
- [chatMessage: delta](https://learn.microsoft.com/en-us/graph/api/chatmessage-delta) (2025-11-01)
- [chats: getAllMessages](https://learn.microsoft.com/en-us/graph/api/chats-getallmessages) (2026-11-07)
- [Get organization](https://learn.microsoft.com/en-us/graph/api/organization-get) (2026-05-19)
- [Get user](https://learn.microsoft.com/en-us/graph/api/user-get) (2025-07-23)
- [aadUserConversationMember](https://learn.microsoft.com/en-us/graph/api/resources/aaduserconversationmember) (2025-11-04)
- [teamworkUserIdentity](https://learn.microsoft.com/en-us/graph/api/resources/teamworkuseridentity) (2025-12-03)
- [chatMessageFromIdentitySet](https://learn.microsoft.com/en-us/graph/api/resources/chatmessagefromidentityset) (2024-11-21)
- [teamsAppSettings](https://learn.microsoft.com/en-us/graph/api/resources/teamsappsettings?view=graph-rest-beta), beta (2025-06-14)
- [findTenantInformationByDomainName](https://learn.microsoft.com/en-us/graph/api/tenantrelationship-findtenantinformationbydomainname) (2025-11-13)
- [Use the Microsoft Graph API to work with Microsoft Teams](https://learn.microsoft.com/en-us/graph/api/resources/teams-api-overview) (2024-11-21)
- [Create subscription](https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions) (2026-04-07)
- [Update subscription](https://learn.microsoft.com/en-us/graph/api/subscription-update) (2026-08-04)
- [Delete subscription](https://learn.microsoft.com/en-us/graph/api/subscription-delete) (2026-04-07)
- [Subscription resource](https://learn.microsoft.com/en-us/graph/api/resources/subscription) (2026-09-17)
- [Change notifications overview](https://learn.microsoft.com/en-us/graph/change-notifications-overview) (2026-04-07)
- [Chat message notifications](https://learn.microsoft.com/en-us/graph/teams-changenotifications-chatmessage) (2026-04-03)
- [Change notifications with resource data](https://learn.microsoft.com/en-us/graph/change-notifications-with-resource-data) (2026-04-17)
- [Webhook delivery](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks) (2026-04-22)
- [Lifecycle events](https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events) (2026-04-07)
- [Throttling limits](https://learn.microsoft.com/en-us/graph/throttling-limits) (2026-09-17 ; relue le 2026-12-19 dans sa version du 2026-11-19)
- [Throttling](https://learn.microsoft.com/en-us/graph/throttling) (2025-08-06)
- [Send activity feed notifications to users in Microsoft Teams](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications) (2026-11-26, lue le 2026-12-19)
- [Metered APIs](https://learn.microsoft.com/en-us/graph/metered-api-list) (2026-04-03)
- [Permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference) (2026-11-07)
- [Graph Explorer overview](https://learn.microsoft.com/en-us/graph/graph-explorer/graph-explorer-overview) (2025-08-06)
- [Graph Explorer features](https://learn.microsoft.com/en-us/graph/graph-explorer/graph-explorer-features) (2025-08-06)

**Microsoft Teams et Entra**

- [Apps for external users](https://learn.microsoft.com/en-us/microsoftteams/apps-external-users) (2026-06-25)
- [External access](https://learn.microsoft.com/en-us/microsoftteams/communicate-with-users-from-other-organizations) (2026-08-07)
- [Receive all chat messages](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/enable-receive-all-chat-messages) (2026-10-28)
- [Send proactive messages](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages) (2026-10-13)
- [App permissions](https://learn.microsoft.com/en-us/microsoftteams/app-permissions) (2026-05-22)
- [Register Tab with Microsoft Entra ID](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad) (2026-11-03)
- [Export Teams content](https://learn.microsoft.com/en-us/microsoftteams/export-teams-content) (2026-08-18)
- [Manage external meetings and chat](https://learn.microsoft.com/en-us/microsoftteams/trusted-organizations-external-meetings-chat) (2026-08-07)
- [Set-CsTenantFederationConfiguration](https://learn.microsoft.com/en-us/powershell/module/microsoftteams/set-cstenantfederationconfiguration) (2026-05-11), exemples 14 et 16 relus le 2026-11-14
- [Teams admin roles](https://learn.microsoft.com/en-us/microsoftteams/using-admin-roles) (2026-07-28)
- [Manage user access to Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/user-access) (2026-07-02)
- [Configure user consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent) (2026-08-04)
- [Grant tenant-wide admin consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent) (2026-08-27)
- [Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties) (2026-10-21)
- [Review permissions granted to enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-application-permissions) (2026-02-19), lue le 2026-11-14
- [Delete an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/delete-application-portal) (2026-03-03), lue le 2026-11-14
- [Default user permissions](https://learn.microsoft.com/en-us/entra/fundamentals/users-default-permissions) (2026-06-23)
- [Block authentication flows](https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-block-authentication-flows) (2026-04-07)
- [Conditions in Conditional Access](https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-conditional-access-conditions) (2026-09-28)
- [Refresh tokens](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens) (2026-06-15)
- [Configurable token lifetimes](https://learn.microsoft.com/en-us/entra/identity-platform/configurable-token-lifetimes) (2026-06-15)
- [Session lifetime](https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-session-lifetime) (2026-11-02)
- [Continuous access evaluation](https://learn.microsoft.com/en-us/entra/identity-platform/app-resilience-continuous-access-evaluation) (2026-06-15)
- [Microsoft Q&A, question 2285616](https://learn.microsoft.com/en-us/answers/questions/2285616/how-to-create-a-one-on-one-chat-with-an-external-u), réponse du 2025-07-08

**Personnes sans compte Microsoft ni licence** (lues le 2026-11-14)

- [Chat with people not using Teams](https://learn.microsoft.com/en-us/microsoftteams/chat-with-people-not-using-teams) (2025-11-14)
- [ACS Teams interoperability](https://learn.microsoft.com/en-us/azure/communication-services/concepts/teams-interop) (2026-10-26)
- [ACS Teams external user](https://learn.microsoft.com/en-us/azure/communication-services/concepts/interop/guest/overview) (2026-09-23)
- [ACS Join a Teams meeting](https://learn.microsoft.com/en-us/azure/communication-services/concepts/join-teams-meeting) (2026-09-23)
- [ACS Retirement and breaking changes guide](https://learn.microsoft.com/en-us/azure/communication-services/acs-retirement-and-breaking-changes-guide) (2026-10-29)
- [MC1182004, archive tierce du Message Center](https://mc.merill.net/message/MC1182004) (mise à jour du 2026-05-08)
- [Add or invite people outside your org to a chat](https://support.microsoft.com/en-us/office/add-or-invite-people-outside-your-org-to-a-chat-in-microsoft-teams-6897ab47-9f60-4db6-8b95-18599714fe57) (2026-10-07)
- [Channel and group conversations](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations) (2026-10-28)
- [Teams Store validation guidelines](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines) (2026-10-23)
- [Guest access in Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access) (2026-08-07)
- [Guest experience in Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-experience) (2026-02-04)
- [Microsoft Q&A, question 1165593](https://learn.microsoft.com/en-us/answers/questions/1165593/guest-users-got-403-when-fetching-chat-channel-mem), réponse du 2023-01-31
- [Tech Community, « guest user can not edit message »](https://techcommunity.microsoft.com/discussions/teamsdeveloper/guest-user-can-not-edit-message/4206531), fil du 2024-07-31

**Essai d'un compte invité** (lues le 2026-11-14)

- [Email one-time passcode authentication](https://learn.microsoft.com/en-us/entra/external-id/one-time-passcode) (2026-03-27)
- [B2B collaboration invitation redemption](https://learn.microsoft.com/en-us/entra/external-id/redemption-experience) (2026-04-22)
- [Configure external collaboration settings](https://learn.microsoft.com/en-us/entra/external-id/external-collaboration-settings-configure) (2026-04-25)
- [Restrict guest access permissions](https://learn.microsoft.com/en-us/entra/identity/users/users-restrict-guest-permissions) (2026-03-25)
- [Turn guest access in Microsoft Teams on or off](https://learn.microsoft.com/en-us/microsoftteams/set-up-guests) (2026-08-07)
- [Collaborate with guests in a team](https://learn.microsoft.com/en-us/previous-versions/microsoft-365/solutions/collaborate-as-team) (2026-03-13), page archivée
- [Add guests to a team in Microsoft Teams](https://support.microsoft.com/en-us/office/add-guests-to-a-team-in-microsoft-teams-fccb4fa6-f864-4508-bdde-256e7384a14f) (2026-10-30)
- [Delete a team in Microsoft Teams](https://support.microsoft.com/en-us/teams/teams-channels/delete-a-team-in-microsoft-teams) (2026-08-25)
- [How to create, invite, and delete users](https://learn.microsoft.com/en-us/entra/fundamentals/how-to-create-delete-users) (2026-06-15)
- [External ID pricing and billing overview](https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing) (2026-06-19)
- [Tarifs de Microsoft Entra External ID](https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-external-id/), non datés
- [OAuth 2.0 authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) (2026-06-15)
- [Manage app consent policies](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies) (2026-08-28)
- [Grant consent on behalf of a single user](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-consent-single-user) (2026-06-15)
- [Create oAuth2PermissionGrant](https://learn.microsoft.com/en-us/graph/api/oauth2permissiongrant-post) (2025-07-23)
- [Update an oAuth2PermissionGrant](https://learn.microsoft.com/en-us/graph/api/oauth2permissiongrant-update) (2025-07-23)
- [Delete oAuth2PermissionGrant](https://learn.microsoft.com/en-us/graph/api/oauth2permissiongrant-delete) (2025-07-23)
- [Graph Explorer, `AuthenticationWrapper.ts`](https://github.com/microsoftgraph/microsoft-graph-explorer-v4/blob/7040df7a1a1096fb2aeb2dca2e6ae1b41ad763e3/src/modules/authentication/AuthenticationWrapper.ts), au commit `7040df7`, fichier inchangé depuis le 2025-11-19
- [office365itpros, « Use Graph Explorer to Sign into Microsoft 365 Tenants as a Guest »](https://office365itpros.com/2022/08/29/graph-explorer-guest-access/), billet du 2022-08-29

**Essai d'un compte invité, application d'essai** (lues le 2026-12-04)

- [OAuth 2.0 device authorization grant](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code) (2026-06-15)
- [Configure desktop apps that call web APIs](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration) (2026-06-15)
- [Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent) (2026-08-27)
- [Restrict a Microsoft Entra app to a set of users](https://learn.microsoft.com/en-us/entra/identity-platform/howto-restrict-your-app-to-a-set-of-users) (2026-06-15)
- [Microsoft-managed policies](https://learn.microsoft.com/en-us/entra/identity/conditional-access/managed-policies) (2026-11-04)
- [Authentication flows](https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-authentication-flows) (2026-03-25)
- [Block authentication flows](https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-block-authentication-flows) (2026-04-07)
- [Lifecycle events](https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events) (2026-04-07) et [Webhook delivery](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks) (2026-04-22), relues

**Tenants pour l'essai**

- [Try or buy a Microsoft 365 for business subscription](https://learn.microsoft.com/en-us/microsoft-365/commerce/try-or-buy-microsoft-365) (2026-04-23)
- [Microsoft 365 Developer Program](https://learn.microsoft.com/en-us/office/developer-program/microsoft-365-developer-program) (2026-09-08)
- [Microsoft 365 Developer Program FAQ](https://learn.microsoft.com/en-us/office/developer-program/microsoft-365-developer-program-faq) (2026-11-06)

**Conditions et décisions**

- [Microsoft APIs Terms of Use](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use) (2025-10-30)
- [Engagements de Microsoft, affaires AT.40721 et AT.40873](https://ec.europa.eu/competition/antitrust/cases1/202537/AT_40721_7173.pdf), non datés
- [Décision de la Commission C(2025) 6031 final](https://ec.europa.eu/competition/antitrust/cases1/202548/AT_40873_965.pdf) (2025-09-12)

**Twake et Matrix**

- [ADR 039](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-039.md), [ADR 057](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-057.md), [ADR 068](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-068.md), au commit `e0eab7f`
- Dépôts lus à leur tête de branche par défaut : [twake-on-matrix](https://github.com/linagora/twake-on-matrix) `f2244d4`, [twake-chat-side-service](https://github.com/linagora/twake-chat-side-service) `a80e692`, [ToM-Bridge](https://github.com/linagora/ToM-Bridge) `7307dcc`, [twake-harness](https://github.com/linagora/twake-harness) `5908a1b`

**Bridges existants**

- Dépôts du §6, lus à leur tête de branche par défaut aux commits qu'il cite ; détail dans [docs/research/2026-11-13-existing-bridges.md](research/2026-11-13-existing-bridges.md).
- [Element, Setting Up the Teams Bridge](https://docs.element.io/latest/element-server-suite-classic/integrations/setting-up-the-teams-bridge/), non daté
