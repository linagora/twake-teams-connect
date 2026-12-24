# Microsoft Teams dans Twake Chat : connecter votre tenant d’accueil

Cette page s’adresse à l’administrateur du tenant Microsoft 365 d’une organisation, que l’intégration appelle le tenant d’accueil. L’administrateur de l’organisation qui utilise Twake Chat vous l’a envoyée avec une URL de connexion. Elle se suffit à elle-même : vous n’avez besoin d’aucun compte Twake, et vous n’installez rien, sauf l’application Teams de l’onglet Twake Chat si l’organisation l’utilise. Tout le processus, que suit l’administrateur de l’organisation, est décrit dans [le guide de l’administrateur de l’organisation](README.md). Cette page existe aussi [en anglais](../en/home-tenant.md).

## À quoi cela sert

L’organisation fait passer ses collaborateurs sur Twake Chat. Les collaborateurs passés sur Twake Chat gardent leurs discussions de texte avec leurs collègues qui restent sur Microsoft Teams, et avec des partenaires d’autres tenants. Deux cas sont couverts, et l’organisation en utilise un seul ou les deux :

- **Cas 1, la passerelle.** L’intégration, appelée la passerelle, lit et écrit dans Microsoft Teams au nom de chaque collaborateur qui l’accepte, par le compte qu’il a déjà dans votre tenant, sous une licence qui comprend Microsoft Teams. Leurs discussions Microsoft Teams apparaissent dans Twake Chat sous forme de salons. Vos collègues qui restent sur Microsoft Teams ne changent rien.
- **Cas 2, l’onglet Twake Chat.** Vos collègues qui restent sur Microsoft Teams, les collègues Teams, discutent avec les collaborateurs depuis un onglet appelé Twake Chat dans Microsoft Teams, et Microsoft Teams les prévient des nouveaux messages dans son flux d’activité. Cela demande une application Teams que vous chargez et installez, décrite [à la fin de cette page](#cas-2-lapplication-teams-de-longlet-twake-chat).

Pour le cas 1, cette page vous demande deux choses dans votre tenant : consentir à l’application, puis la limiter aux comptes concernés. Deux autres consentements sont facultatifs.

## Ce que l’application peut faire dans votre tenant

L’application s’appelle Twake Teams Connect, et LINAGORA la publie. Vous consentez à ces six permissions, toutes déléguées : l’application n’agit qu’au nom d’un compte qui s’y connecte, et elle ne demande aucune permission qui fonctionnerait sans lui, comme lire toutes les discussions de votre tenant.

| Permission | Ce qu’elle permet à l’application |
| --- | --- |
| User.Read | Lire le profil du compte qui se connecte : son identifiant, son type, son adresse e-mail et son organisation. |
| offline_access | Rester connecté, pour que la liaison d’un compte survive à sa première connexion. |
| Chat.Read | Lire les messages et les membres des discussions Microsoft Teams des comptes liés, et s’abonner à leurs notifications de changement. |
| ChatMessage.Send | Envoyer dans Microsoft Teams les messages que les comptes liés écrivent dans Twake Chat. |
| Chat.Create | Ouvrir des discussions Microsoft Teams pour les comptes liés. |
| ChatMember.ReadWrite | Ajouter et retirer les membres des discussions de groupe des comptes liés. |

La connexion de Microsoft, l’authentification multifacteur et l’accès conditionnel restent en vigueur pour ces comptes. Si la page de consentement de Microsoft avertit que l’éditeur de l’application n’est pas vérifié, vérifiez auprès de l’administrateur de l’organisation avant de continuer.

## Avant de commencer

Il vous faut :

- l’URL de connexion, qui ne sert qu’une fois et jusqu’à la date que l’administrateur de l’organisation vous a donnée ;
- un compte de votre tenant avec un rôle qui peut consentir et, pour l’étape suivante, un rôle qui peut gérer l’application d’entreprise Twake Teams Connect, comme le tableau le dit ;
- la liste des comptes de votre tenant que l’organisation veut faire utiliser par la passerelle : les collaborateurs passés sur Twake Chat qui gardent un compte dans votre tenant. L’administrateur de l’organisation vous la donne.

| Ce que vous faites | Le rôle que Microsoft demande |
| --- | --- |
| La session, et consentir pour le tenant ([étape 1](#1-connecter-le-tenant-avec-lurl-de-connexion)) | Administrateur d’application cloud (Cloud Application Administrator) ou Administrateur d’application (Application Administrator) pour la session. Pour le consentement à l’application à la main : Administrateur de rôle privilégié (Privileged Role Administrator) ou, pour des permissions toutes déléguées comme celles-ci, Administrateur d’application cloud (Cloud Application Administrator), Administrateur d’IA (AI Administrator) ou Administrateur d’application (Application Administrator). Voir [Accorder le consentement administrateur au niveau locataire à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/grant-admin-consent). |
| Exiger l’attribution ([étape 2](#2-limiter-lapplication-aux-comptes-concernés)) | Administrateur d’application cloud ou Administrateur d’application, ou le propriétaire de l’application d’entreprise. Voir [Configurer les propriétés d’une application d’entreprise](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/add-application-portal-configure). |
| Attribuer les comptes (étape 2) | Administrateur d’application cloud, Administrateur d’application, Administrateur d’utilisateurs (User Administrator), ou le propriétaire de l’application d’entreprise. Voir [Gérer l’attribution d’utilisateurs et de groupes à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/assign-user-or-group-access-portal). |

## 1. Connecter le tenant avec l’URL de connexion

1. Ouvrez l’URL de connexion. La page nomme l’organisation, dit que votre tenant se connecte comme son tenant d’accueil, liste les permissions ci-dessus et dit ce qui se passe ensuite. Elle est dans la langue de votre navigateur.
2. Sélectionnez Continuer vers Microsoft et connectez-vous en tant qu’administrateur de votre tenant qui a le rôle Administrateur d’application cloud (Cloud Application Administrator) ou Administrateur d’application (Application Administrator) : aucune licence Teams n’est nécessaire. Microsoft affiche la page de consentement de l’application d’onboarding : acceptez-la pour votre seul compte, et laissez décochée la case pour toute votre organisation si Microsoft la montre, car la session fonctionne dans les deux cas. Là où la plateforme ne prépare pas les tenants, ce que dit la page, vous consentez à la place sur la page de Microsoft à l’application Twake Teams Connect, pour tout le tenant.
3. La plateforme lit le nom et les domaines de messagerie de votre tenant, ajoute l’application Twake Teams Connect à votre tenant, lui accorde les six permissions ci-dessus pour tous les comptes de votre tenant, ce que Microsoft ne vous montre pas puisque la plateforme les accorde elle-même, et supprime l’application d’onboarding de votre tenant. Elle ne garde aucun jeton. Là où la plateforme ne prépare pas les tenants, vous vous connectez une fois de plus, avec le même compte, et cette connexion ne demande que la lecture de votre profil.
4. La page dit ensuite que le tenant est connecté, que la passerelle de l’organisation est en cours de démarrage, ce qui prend quelques minutes, ce que la plateforme a fait, et ce qu’il reste à faire dans votre tenant : l’étape suivante.

Si vous refusez l’application d’onboarding, sur la page de Microsoft ou avec Connecter sans la préparation, vous connectez le tenant comme avant : la page vous envoie chez Microsoft, où vous consentez à l’application pour tout le tenant, en administrateur qui le peut, comme le dit le tableau, puis vous vous connectez une fois de plus avec le même compte, pour que la plateforme lise le nom et les domaines de messagerie de votre tenant. Vous faites alors l’étape suivante à la main. Si une étape de la session échoue, la page dit laquelle : si l’application ou ses permissions n’ont pas pu être données, consentez à l’application sur la page de Microsoft comme ci-dessus ; si l’application d’onboarding n’a pas pu être supprimée, supprimez vous-même l’application d’entreprise nommée Twake Teams Connect onboarding, dans le centre d’administration Microsoft Entra, sous Applications d’entreprise (Enterprise apps).

Si votre tenant utilise déjà l’application pour une autre organisation et exige l’attribution, la seconde connexion doit être celle d’un administrateur général (Global Administrator) ou d’un compte attribué à l’application : Microsoft laisse un administrateur général se connecter à une application quel que soit son réglage d’attribution. Voir [Propriétés d’une application d’entreprise](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/application-properties).

Microsoft peut vous demander, quand vous vous connectez en tant qu’administrateur, d’installer Microsoft Authenticator et de l’enregistrer. C’est l’authentification multifacteur propre à Microsoft, que décident vos paramètres de sécurité par défaut ou vos règles d’accès conditionnel ([Security defaults in Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/fundamentals/security-defaults), en anglais, mise à jour le 16 octobre 2026, lue le 24 décembre 2026) : le 24 décembre 2026, dans un tenant d’essai Microsoft 365 sous les paramètres de sécurité par défaut, elle l’a demandé à deux comptes d’administrateur et à un membre du tenant. Les personnes qui lient leurs comptes rencontrent les mêmes règles.

Ouvrez l’URL de connexion et passez par toutes les pages dans un seul navigateur, du début à la fin : la plateforme lie chaque étape au navigateur qui l’a commencée, de sorte qu’une réponse de Microsoft qui arrive dans un autre navigateur est refusée, avec une page qui dit de rouvrir l’URL, dans un seul navigateur. L’URL reste valable.

Si quelque chose se passe mal, la page dit pourquoi, le plus souvent qu’il faut rouvrir l’URL. Si elle dit que l’URL a servi, a expiré ou a été révoquée, demandez-en une nouvelle à l’administrateur de l’organisation. L’administrateur de l’organisation voit dans Twake Pro la raison de votre dernière tentative.

## 2. Limiter l’application aux comptes concernés

Le consentement seul laisse tous les comptes de votre tenant utiliser l’application : « Par défaut, l’octroi d’un consentement administrateur à l’échelle du locataire à une application permet à tous les utilisateurs d’accéder à l’application, sauf restriction contraire » ([Accorder le consentement administrateur au niveau locataire à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/grant-admin-consent)). Faites maintenant les deux étapes ci-dessous. Toutes deux se font dans le [Centre d’administration Microsoft Entra](https://entra.microsoft.com), où vous allez dans Entra ID, puis Applications d’entreprise (Enterprise apps), puis Toutes les applications (All applications), et ouvrez Twake Teams Connect.

1. **Exiger l’attribution.** Ouvrez Propriétés (Properties), mettez l’option « Affectation requise ? » (« Assignment required? ») sur Oui, et enregistrez. Les utilisateurs et les autres applications doivent alors être attribués à l’application avant de pouvoir s’en servir ([Propriétés d’une application d’entreprise](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/application-properties)).
2. **Attribuer les comptes concernés, et eux seuls.** Ouvrez Utilisateurs et groupes (Users and groups), sélectionnez Ajouter un utilisateur/groupe (Add user/group), choisissez chaque compte de la liste et confirmez avec Sélectionner (Select), puis sélectionnez Attribuer (Assign). Vous pouvez attribuer un groupe à la place, ce qui demande Microsoft Entra ID P1 ou P2, et Microsoft précise que « L’affectation n’est pas en cascade vers les groupes imbriqués » ([Gérer l’attribution d’utilisateurs et de groupes à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/assign-user-or-group-access-portal)).

Quand l’attribution est exigée, une personne qui n’est pas attribuée ne peut pas se connecter à l’application, et la connexion de Microsoft la refuse.

L’administrateur de l’organisation met ensuite ces personnes sur la liste d’autorisation de la passerelle. Chacune reçoit, dans Twake Chat, un message du bot de la passerelle avec une adresse de connexion, qu’elle ouvre une seule fois : Microsoft lui demande de se connecter avec son compte de votre tenant.

## 3. Fichiers et photos, si l’organisation les veut

Deux autres permissions sont facultatives. La connexion ne les demande jamais, et sans elles tout le reste fonctionne :

- **Files.Read.All**, pour que les fichiers que les personnes joignent dans les discussions Microsoft Teams passent dans Twake Chat. Sans elle, la personne dans Twake Chat voit le nom du fichier et une note disant qu’il n’est pas passé. Microsoft décrit cette permission comme permettant à l’application « de lire tous les fichiers auxquels l’utilisateur connecté peut accéder », ce qui est plus large que les discussions ([Référence des autorisations de Microsoft Graph](https://learn.microsoft.com/fr-fr/graph/permissions-reference)) : tenez-en compte dans votre décision.
- **User.ReadBasic.All**, pour que les personnes de Microsoft Teams aient leur photo de profil dans Twake Chat. Sans elle, une lettre s’affiche à la place. Microsoft la décrit comme permettant à l’application « de lire un ensemble de base de propriétés de profil d’autres utilisateurs de votre organisation au nom de l’utilisateur connecté », ce qui comprend le nom d’affichage, le prénom et le nom, l’adresse e-mail et la photo (même page).

Pour en donner une ou les deux, dites-le à l’administrateur de l’organisation : LINAGORA vous dit comment faire pour votre tenant. Microsoft prévient que l’octroi d’un consentement administrateur à l’échelle du locataire « peut révoquer les autorisations précédemment accordées à l’échelle du locataire pour cette application » : si vous consentez de nouveau plus tard, avec une nouvelle URL de connexion, redonnez les permissions facultatives.

## Cas 2, l’application Teams de l’onglet Twake Chat

Faites cette partie seulement si l’organisation utilise l’onglet Twake Chat pour ses collègues Teams. L’onglet demande que le Twake Chat de l’organisation laisse Microsoft Teams l’afficher, et un service qui envoie les notifications d’activité : LINAGORA fournit les deux, donc demandez-lui si votre organisation est prête pour l’onglet avant de commencer. Vous faites ensuite la partie Microsoft, une seule fois, en quatre étapes. L’application que vous inscrivez à la première n’est pas Twake Teams Connect : c’est l’inscription Microsoft Entra de l’application Teams elle-même, faite dans votre tenant et pour lui seul.

### 1. Inscrire l’application dans Microsoft Entra

Dans le Centre d’administration Microsoft Entra, en tant que développeur d’applications (Application Developer) au moins ([Inscrire une application dans Microsoft Entra ID](https://learn.microsoft.com/fr-fr/entra/identity-platform/quickstart-register-app)) :

1. Allez dans Entra ID, puis Inscriptions d’applications (App registrations), et sélectionnez Nouvelle inscription (New registration). Donnez-lui un nom, par exemple Onglet Twake Chat. Sous Types de comptes pris en charge (Supported account types), choisissez Locataire unique uniquement (Single tenant only), que certaines pages de Microsoft appellent Comptes dans cet annuaire organisationnel uniquement (Accounts in this organizational directory only). Laissez l’URI de redirection (Redirect URI) vide : l’authentification unique d’un onglet n’en demande pas ([Configurer votre application d’onglet dans Microsoft Entra ID](https://learn.microsoft.com/fr-fr/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad)). Sélectionnez Inscrire (Register), et notez l’ID d’application (client), Application (client) ID en anglais.
2. Sous Autorisations d’API (API permissions), retirez l’autorisation User.Read qu’une nouvelle inscription reçoit : cette application n’a aucune autorisation Microsoft Graph.
3. Sous Gérer (Manage), puis Manifeste (Manifest), mettez requestedAccessTokenVersion à 2 et enregistrez. Dans le manifeste Microsoft Graph que le centre d’administration affiche maintenant, la propriété se trouve sous api. Faites-le avant que quiconque utilise l’application : Microsoft Teams continue de donner un jeton qu’il détient déjà jusqu’à son expiration.
4. Sous Gérer, puis Exposer une API (Expose an API), définissez l’URI d’ID d’application (Application ID URI) à `api://<domaine>/<ID client>`, où le domaine est celui qui sert l’onglet Twake Chat, c’est-à-dire l’adresse du Twake Chat de votre organisation sans `https://`, en minuscules (en cas de doute, demandez la valeur exacte à LINAGORA), et l’ID client est celui que vous avez noté. Sélectionnez ensuite Ajouter une étendue (Add a scope) et nommez-la `access_as_user`. Laissez le réglage qui dit qui peut donner son consentement (Who can consent) sur sa valeur par défaut, Admins uniquement (Admins only), et renseignez le nom d’affichage et la description du consentement de l’administrateur, que Microsoft exige ([Configurer votre application d’onglet dans Microsoft Entra ID](https://learn.microsoft.com/fr-fr/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad)). Sous Application cliente autorisée (Authorized client applications), sélectionnez Ajouter une application cliente (Add a client application) deux fois, une fois pour chacune de ces applications, avec cette étendue : `1fec8e78-bce4-4aaf-ab1b-5451cc387264`, qui est Microsoft Teams sur ordinateur et sur mobile, et `5e3ce6c0-2b1f-4285-8d4b-75ee78787346`, qui est Microsoft Teams sur le web.
5. Sous Certificats et secrets (Certificates & secrets), sélectionnez Nouveau secret client (New client secret), donnez-lui une description et une expiration. Copiez sa Valeur (Value) aussitôt : Microsoft ne la montre qu’une fois ([Ajouter et gérer des informations d’identification d’application dans Microsoft Entra ID](https://learn.microsoft.com/fr-fr/entra/identity-platform/how-to-add-credentials)). Un secret dure 24 mois au plus, et Microsoft recommande moins de 12. Le service qui envoie les notifications d’activité a besoin d’un secret que Microsoft accepte : notez sa date d’expiration, puis créez un autre secret et donnez-le à LINAGORA avant cette date.

### 2. Obtenir le package de l’application Teams

Le package est un fichier zip qui contient l’application Teams : une application nommée Twake Chat, avec un onglet personnel nommé Discussions qui affiche le Twake Chat de votre organisation, publiée par LINAGORA, avec ses textes en français. À l’installation, elle demande une seule permission, celle d’envoyer des notifications d’activité aux personnes pour qui elle est installée. Une commande de l’intégration le génère à partir de quelques réglages : l’ID client que vous avez noté, et les autres, qui sont ceux de LINAGORA. Demandez à LINAGORA le package, ou les réglages si vous le générez vous-même, comme le décrit [la page d’installation Microsoft 365 de l’intégration](https://github.com/linagora/twake-teams-connect/blob/main/docs/setup-m365.md#its-package) (en anglais).

### 3. Le charger dans le catalogue de votre organisation

Dans le [Centre d’administration Microsoft Teams](https://admin.teams.microsoft.com), en tant qu’administrateur Teams (Teams Administrator) : allez dans Applications Teams (Teams apps), puis Gérer les applications (Manage apps), sélectionnez Charger une nouvelle application (Upload new app), puis Charger (Upload), et choisissez le fichier zip. Microsoft dit que l’application chargée est disponible pour vos utilisateurs après quelques heures ([Gérer les applications personnalisées dans le Centre d’administration Microsoft Teams](https://learn.microsoft.com/fr-fr/microsoftteams/teams-custom-app-policies-and-settings)).

Une fois l’application chargée, notez l’ID que le Centre d’administration Teams affiche pour elle dans votre catalogue. Ce n’est pas l’ID écrit dans le package : Microsoft dit « Cet ID généré par catalogue diffère de l’ID de manifeste de l’application » ([Préinstaller des applications pour vos utilisateurs](https://learn.microsoft.com/fr-fr/microsoftteams/install-teams-apps)). Les liens des notifications d’activité l’utilisent.

### 4. L’installer pour les collègues Teams

Dans le Centre d’administration Teams, vérifiez que vos paramètres d’application à l’échelle de l’organisation et vos stratégies d’autorisation d’application permettent l’application à ces personnes ([Préinstaller des applications pour vos utilisateurs](https://learn.microsoft.com/fr-fr/microsoftteams/install-teams-apps)). Installez-la ensuite pour elles, de l’une de ces deux façons :

- **Avec la gestion centrée sur l’application :** sous Applications Teams, puis Gérer les applications, sélectionnez l’application et sélectionnez Modifier les installations (Edit installs), ou ouvrez l’application et sélectionnez Utilisateurs et groupes (Users and groups), puis Installations (Installs), puis Installer l’application (Install app). Choisissez les collègues Teams, comme utilisateurs ou comme groupes, et sélectionnez Appliquer (Apply).
- **Avec une stratégie de configuration**, dans un tenant sans gestion centrée sur l’application : sous Applications Teams, puis Stratégies de configuration (Setup policies), ajoutez l’application à Applications installées (Installed apps) dans une stratégie attribuée aux collègues Teams. Les changements peuvent mettre quelques heures à prendre effet ([Utiliser des stratégies d’installation pour gérer, installer et épingler des agents et des applications pour les utilisateurs](https://learn.microsoft.com/fr-fr/microsoftteams/teams-app-setup-policies)).

Une personne devra peut-être redémarrer Microsoft Teams pour voir l’application. Si la page de l’application demande un consentement, seul un administrateur général (Global Administrator) peut le donner : sur la page de l’application, sous Autorisations (Permissions), sélectionnez Accepter (Accept) ([Accorder et gérer le consentement aux autorisations d’application Teams](https://learn.microsoft.com/fr-fr/microsoftteams/manage-consent-app-permissions)).

### Remettre à LINAGORA

LINAGORA a besoin de trois choses de votre tenant pour le service qui envoie les notifications : l’ID client de l’application Entra, son secret client, et l’ID de l’application dans votre catalogue. Le secret ouvre votre application : LINAGORA vous dit comment l’envoyer, jamais par un simple e-mail.

### Mettre l’application à jour plus tard

Pour la mettre à jour, chargez un package dont la version est plus élevée, depuis la page de détails de l’application avec Télécharger le fichier (Upload file). Les stratégies qui s’appliquaient à la version précédente restent en vigueur ([Gérer les applications personnalisées dans le Centre d’administration Microsoft Teams](https://learn.microsoft.com/fr-fr/microsoftteams/teams-custom-app-policies-and-settings)). L’application Entra et son ID client restent les mêmes.

## Mettre fin à l’accès

- L’administrateur de l’organisation peut retirer une personne de la liste d’autorisation, décocher votre tenant dans son entrée, ou déconnecter votre tenant dans Twake Pro. Déconnecter le tenant d’accueil met fin à toutes les liaisons de l’organisation et arrête sa passerelle.
- Vous pouvez mettre fin vous-même à la liaison d’une personne en désactivant son compte dans le Centre d’administration Microsoft Entra : sous Utilisateurs (Users), ouvrez le compte et désactivez l’option Compte activé (Account enabled) ([Comment créer, inviter et supprimer des utilisateurs](https://learn.microsoft.com/fr-fr/entra/fundamentals/how-to-create-delete-users)). La prochaine fois que la passerelle rafraîchit la liaison, ce qu’elle fait à chaque message et au moins toutes les 45 minutes, Microsoft la refuse et la liaison se rompt. Réactiver le compte permet à la personne de se lier de nouveau.
- Vous pouvez reprendre votre consentement. Déconnecter le tenant dans Twake Pro ne le retire pas. Dans le Centre d’administration Microsoft Entra, sous Applications d’entreprise, ouvrez Twake Teams Connect, puis Autorisations (Permissions), puis l’onglet Consentement administrateur (Admin consent). Pour chaque permission, sélectionnez les trois points, puis Révoquer l’autorisation (Revoke permission). Il faut être administrateur d’application cloud ou administrateur d’application ([Passer en revue les autorisations accordées aux applications](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/manage-application-permissions)).

## À propos de cette page

Les pages Microsoft liées ici ont été lues pour la dernière fois le 22 décembre 2026, sauf celles que le texte cite avec une date postérieure. Microsoft renomme de temps à autre les menus de ses centres d’administration : là où une étape ne correspond pas à ce que vous voyez, la page liée dit où se trouve le réglage aujourd’hui. Cette page change dans la même modification que le processus qu’elle décrit.
