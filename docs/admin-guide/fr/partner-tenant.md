# Microsoft Teams dans Twake Chat : connecter un tenant partenaire

Cette page s’adresse à l’administrateur d’un tenant Microsoft 365 dont les utilisateurs discutent dans Microsoft Teams avec une organisation qui utilise Twake Chat : un partenaire de cette organisation. L’administrateur de l’organisation vous l’a envoyée avec une URL de connexion et une liste de personnes. Elle se suffit à elle-même : vous n’avez besoin d’aucun compte Twake, et vos propres utilisateurs n’installent ni ne changent rien. Tout le processus, que suit l’administrateur de l’organisation, est décrit dans [le guide de l’administrateur de l’organisation](README.md). Cette page existe aussi [en anglais](../en/partner-tenant.md).

## À quoi cela sert

Les collaborateurs de l’organisation sont passés sur Twake Chat. Ils gardent leurs discussions avec vos utilisateurs dans Microsoft Teams, et pour cela votre tenant crée un compte invité pour chacun d’eux, dont l’administrateur de l’organisation vous donne la liste. Vos utilisateurs discutent avec le compte invité comme avec n’importe quel invité : Microsoft Teams fait suivre son nom de (Invité). L’intégration, appelée la passerelle, agit dans Microsoft Teams au nom de chacun de ces comptes invités, avec l’accord de la personne, pour que celle-ci lise et écrive la discussion depuis Twake Chat.

- Les messages d’une discussion à laquelle participe un compte invité apparaissent dans le Twake Chat de l’organisation, où la personne les lit, et ce qu’elle y écrit est envoyé dans la discussion. Un fichier ou une grande image envoyé depuis Twake Chat arrive dans la discussion sous la forme d’un lien qui ouvre le fichier sans connexion, pendant sept jours. Les journaux de la passerelle contiennent des identifiants, jamais un message ni un jeton.
- Un compte invité n’a besoin d’aucune licence Microsoft 365 supplémentaire. Microsoft facture les invités par utilisateur actif mensuel dans ID externe Microsoft Entra (Microsoft Entra External ID), qui a un niveau gratuit : voir [Accès invité dans Microsoft Teams](https://learn.microsoft.com/fr-fr/microsoftteams/guest-access) et [Vue d’ensemble des tarifs et de la facturation ID externe Microsoft Entra](https://learn.microsoft.com/fr-fr/entra/external-id/external-identities-pricing).
- L’application n’agit qu’au nom des comptes invités que vous lui attribuez, et voit ce que voit un tel compte : les discussions auxquelles il participe. La connexion de Microsoft, l’authentification multifacteur et les règles d’accès conditionnel restent en vigueur pour ces comptes.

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

Deux autres permissions sont facultatives, et la connexion ne les demande jamais. Files.Read.All permet aux fichiers que vos utilisateurs joignent dans une discussion de passer dans Twake Chat : sans elle, la personne du compte invité voit le nom du fichier et une note disant qu’il n’est pas passé. User.ReadBasic.All permet aux photos de profil de vos utilisateurs de s’afficher dans Twake Chat : sans elle, une lettre s’affiche. Microsoft décrit Files.Read.All comme permettant à l’application « de lire tous les fichiers auxquels l’utilisateur connecté peut accéder », ce qui est plus large que les discussions ([Référence des autorisations de Microsoft Graph](https://learn.microsoft.com/fr-fr/graph/permissions-reference)) : tenez-en compte dans votre décision. Voir [les permissions facultatives](#en-option-les-fichiers-et-les-photos).

Si la page de consentement de Microsoft avertit que l’éditeur de l’application n’est pas vérifié, vérifiez auprès de l’administrateur de l’organisation avant de continuer.

## Avant de commencer

Il vous faut :

- l’URL de connexion, qui ne sert qu’une fois et jusqu’à la date que l’administrateur de l’organisation vous a donnée ;
- la liste des personnes à inviter : leur nom et l’adresse e-mail à laquelle les inviter, une par personne. Chaque adresse doit être celle que l’organisation a donnée, et extérieure aux domaines propres de votre tenant ;
- un compte de votre tenant avec les rôles du tableau ci-dessous et, pour lancer le script, un ordinateur avec PowerShell 7.

| Ce que vous faites | Le rôle que Microsoft demande |
| --- | --- |
| Consentir pour le tenant ([étape 1](#1-connecter-le-tenant-avec-lurl-de-connexion)) | Administrateur de rôle privilégié (Privileged Role Administrator) ou, pour des permissions toutes déléguées comme celles-ci, Administrateur d’application cloud (Cloud Application Administrator), Administrateur d’IA (AI Administrator) ou Administrateur d’application (Application Administrator). Voir [Accorder le consentement administrateur au niveau locataire à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/grant-admin-consent). |
| Inviter les comptes invités ([étape 2](#2-créer-les-comptes-invités-et-limiter-lapplication)) | Administrateur d’utilisateurs (User Administrator) au moins. Voir [Ajouter et gérer des utilisateurs B2B Collaboration dans le Centre d’administration Microsoft Entra](https://learn.microsoft.com/fr-fr/entra/external-id/add-users-administrator). |
| Les ajouter à une équipe | Un propriétaire de l’équipe, ou un administrateur Teams (Teams Administrator) dans le Centre d’administration Microsoft Teams. Voir [Accès invité dans Microsoft Teams](https://learn.microsoft.com/fr-fr/microsoftteams/guest-access). |
| Exiger l’attribution | Administrateur d’application cloud ou Administrateur d’application, ou le propriétaire de l’application d’entreprise. Voir [Configurer les propriétés d’une application d’entreprise](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/add-application-portal-configure). |
| Attribuer les comptes invités | Administrateur d’application cloud, Administrateur d’application, Administrateur d’utilisateurs, ou le propriétaire de l’application d’entreprise. Voir [Gérer l’attribution d’utilisateurs et de groupes à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/assign-user-or-group-access-portal). |

Vérifiez que votre tenant laisse entrer les invités. Microsoft demande ceci :

- L’accès invité dans Microsoft Teams est activé, et la conversation (Chat) est permise aux invités : dans le [Centre d’administration Microsoft Teams](https://admin.teams.microsoft.com), ouvrez Accès invité (Guest access), que la page de Microsoft situe sous Utilisateurs (Users) et qui peut se trouver sous Collaboration externe (External collaboration) dans votre version. Voir [Activer ou désactiver l’accès invité dans Microsoft Teams](https://learn.microsoft.com/fr-fr/microsoftteams/set-up-guests).
- Vos paramètres d’invitation d’invités (Guest invite settings) vous laissent inviter des invités, et vos restrictions de collaboration (Collaboration restrictions) ne bloquent pas le domaine des adresses : dans le [Centre d’administration Microsoft Entra](https://entra.microsoft.com), sous Entra ID, Identités externes (External Identities), Paramètres de collaboration externe (External collaboration settings). Voir [Configurer les paramètres de collaboration externe pour B2B dans ID externe Microsoft Entra](https://learn.microsoft.com/fr-fr/entra/external-id/external-collaboration-settings-configure).
- Le code secret à usage unique par e-mail (Email one-time passcode) est activé, ce qui est le réglage par défaut de Microsoft : une personne sans compte Microsoft accepte alors l’invitation avec un code envoyé à son adresse ; sans lui, Microsoft lui demande de créer un compte. Voir [Authentification par envoi d’un code secret à usage unique par e-mail pour les utilisateurs invités B2B](https://learn.microsoft.com/fr-fr/entra/external-id/one-time-passcode).

## 1. Connecter le tenant avec l’URL de connexion

1. Ouvrez l’URL de connexion. La page nomme l’organisation, dit que votre tenant se connecte comme tenant partenaire, liste les permissions ci-dessus et dit ce qui se passe ensuite. Elle est dans la langue de votre navigateur.
2. Sélectionnez Continuer vers Microsoft, connectez-vous en tant qu’administrateur de votre tenant, et consentez sur la page de Microsoft, pour tout le tenant.
3. Vous vous connectez une fois de plus, avec le même compte, pour que la plateforme lise le nom et les domaines de messagerie de votre tenant. Cette connexion ne demande que la lecture de votre profil, et aucun jeton n’en est gardé.
4. La page dit ensuite que le tenant est connecté et que la passerelle de l’organisation redémarre avec lui, ce qui prend quelques secondes, et liste ce qu’il reste à faire dans votre tenant : l’étape suivante, et l’ID d’application du script.

Si votre tenant utilise déjà l’application pour une autre organisation et exige l’attribution, la seconde connexion doit être celle d’un administrateur général (Global Administrator) ou d’un compte attribué à l’application : Microsoft laisse un administrateur général se connecter à une application quel que soit son réglage d’attribution. Voir [Propriétés d’une application d’entreprise](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/application-properties).

Si quelque chose se passe mal, la page dit pourquoi, le plus souvent qu’il faut rouvrir l’URL. Si elle dit que l’URL a servi, a expiré ou a été révoquée, demandez-en une nouvelle à l’administrateur de l’organisation. L’administrateur de l’organisation voit dans Twake Pro la raison de votre dernière tentative.

Le consentement seul laisse tous les comptes de votre tenant utiliser l’application : « Par défaut, l’octroi d’un consentement administrateur à l’échelle du locataire à une application permet à tous les utilisateurs d’accéder à l’application, sauf restriction contraire » ([Accorder le consentement administrateur au niveau locataire à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/grant-admin-consent)). Faites l’étape suivante tout de suite.

## 2. Créer les comptes invités et limiter l’application

Cette étape fait quatre choses : inviter chaque personne comme compte invité, ajouter les comptes invités à une équipe, exiger l’attribution sur l’application, et la leur attribuer. Un script fait tout cela en une commande, et vous pouvez aussi le faire à la main.

### Le script

[setup-partner-tenant.ps1](https://github.com/linagora/twake-teams-connect/blob/main/scripts/setup-partner-tenant.ps1) fait ces quatre choses dans cet ordre : il exige l’attribution sur l’application, qu’il crée dans votre tenant si elle n’y est pas encore ; il consent aux six permissions, à celles qui manquent seulement ; puis, pour chaque personne de votre liste, il l’invite comme compte invité sous son nom, sauf si un compte porte déjà son adresse, ajoute le compte invité à l’équipe et l’attribue à l’application. Il lit d’abord votre tenant et ne fait que les changements qui restent à faire : une seconde exécution ne change rien de ce qui est fait, et il ne retire jamais une permission, un membre ni une attribution. Ses messages sont en anglais.

Ce qu’il vous faut :

- PowerShell 7, et le module Microsoft Graph que le script utilise, installé pour vous seul : `Install-Module Microsoft.Graph.Authentication -Scope CurrentUser` ([Install the Microsoft Graph PowerShell SDK](https://learn.microsoft.com/en-us/powershell/microsoftgraph/installation), en anglais). Sous Windows, débloquez le fichier téléchargé avec `Unblock-File` ([à_propos_des_politiques_d’exécution](https://learn.microsoft.com/fr-fr/powershell/module/microsoft.powershell.core/about/about_execution_policies)).
- Un fichier CSV en UTF-8 avec les colonnes Name et Email, une personne par ligne, avec des virgules ou des points-virgules entre les colonnes : un tableur réglé sur le français enregistre des points-virgules.

  ```csv
  Name,Email
  Alice Martin,alice.martin@example.com
  ```

- L’ID de l’équipe, qui est l’ID de son groupe. Choisissez l’équipe avec soin : Microsoft dit qu’un invité peut participer aux canaux de l’équipe et ouvrir ses fichiers, donc utilisez une équipe faite pour ces invités, pas une qui contient vos propres canaux et fichiers. Le [Centre d’administration Microsoft Teams](https://admin.teams.microsoft.com) montre l’ID sous Équipes (Teams), puis Gérer les équipes (Manage teams), dans la colonne GroupID ([Gérer les équipes dans le Centre d’administration Microsoft Teams](https://learn.microsoft.com/fr-fr/microsoftteams/manage-teams-in-modern-portal)).
- L’ID de l’application, que la page de l’étape 1 et l’administrateur de l’organisation vous donnent.

Lancez-le d’abord à blanc, avec `-WhatIf` : il se connecte en lecture seule, liste chaque changement et n’en fait aucun. Lancez-le ensuite sans `-WhatIf` :

```powershell
./setup-partner-tenant.ps1 -AppId <id-application> -InternalUsers internal-users.csv -TeamId <id-équipe> -WhatIf
./setup-partner-tenant.ps1 -AppId <id-application> -InternalUsers internal-users.csv -TeamId <id-équipe>
```

Quatre autres options existent : `-TenantId`, quand votre compte peut se connecter à plusieurs tenants ; `-UseDeviceCode`, qui se connecte avec un code à saisir dans un navigateur ailleurs, pour un interpréteur de commandes qui ne peut ouvrir aucun navigateur, comme Azure Cloud Shell ; et `-Files` et `-Photos`, qui ajoutent les permissions facultatives, [plus bas](#en-option-les-fichiers-et-les-photos).

Le script se connecte par la connexion propre à Microsoft, avec l’application Microsoft Graph Command Line Tools. La première fois, il vous demande de consentir aux permissions dont il a besoin, ce qui demande en général un administrateur de rôle privilégié ([Get started with the Microsoft Graph PowerShell SDK](https://learn.microsoft.com/en-us/powershell/microsoftgraph/get-started), en anglais). Une exécution à blanc n’en demande que deux, Directory.Read.All et TeamMember.Read.All, qui lisent votre tenant, l’application, son consentement et ses attributions, les comptes et les membres de l’équipe. Une exécution réelle en demande cinq de plus :

- User.Invite.All, pour inviter les comptes invités ;
- TeamMember.ReadWriteNonOwnerRole.All, pour les ajouter à l’équipe ;
- Application.ReadWrite.All, pour créer l’application dans votre tenant et exiger l’attribution ;
- DelegatedPermissionGrant.ReadWrite.All, pour consentir pour le tenant ;
- AppRoleAssignment.ReadWrite.All, pour attribuer les comptes invités.

Ce consentement reste après l’exécution. Vous pouvez le passer en revue dans le Centre d’administration Microsoft Entra, sous Applications d’entreprise (Enterprise apps), Toutes les applications (All applications), Microsoft Graph Command Line Tools, Autorisations (Permissions). L’exécution à blanc est votre revue de ce que fait le script : Microsoft prévient que « Les autorisations accordées programmatiquement ne font pas l’objet d’une révision ou d’une confirmation. Elles prennent effet immédiatement » ([Accorder le consentement administrateur au niveau locataire à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/grant-admin-consent)).

Bon à savoir :

- Microsoft Graph peut mettre un peu de temps à trouver un compte que le script vient d’inviter : le script réessaie jusqu’à une minute. Si un changement échoue encore, le script s’arrête et affiche la réponse de Graph, et vous le relancez : il ne fait que les changements qui restent à faire.
- Il s’arrête devant une adresse d’un des domaines propres à votre tenant, puisqu’un compte invité est destiné à une adresse extérieure à ces domaines. Microsoft Graph a aussi refusé d’inviter une adresse contenant un signe plus, avec la réponse « The Primary SMTP Address is an invalid value » : utilisez une autre adresse pour la personne.
- Ses dernières lignes, écrites pour la personne qui fait fonctionner la passerelle, donnent l’ID, le nom et les domaines de messagerie de votre tenant et les adresses qu’il a traitées. Twake Pro a déjà le nom et les domaines de messagerie de votre tenant dès que vous avez consenti avec l’URL de connexion : il n’y a donc rien à en recopier. Gardez-les au cas où l’administrateur de l’organisation les demanderait.

### À la main

Faites ces quatre étapes dans cet ordre, pour qu’aucun autre compte de votre tenant ne puisse utiliser l’application pendant que vous travaillez.

1. **Exiger l’attribution.** Dans le [Centre d’administration Microsoft Entra](https://entra.microsoft.com), allez dans Entra ID, Applications d’entreprise (Enterprise apps), Toutes les applications (All applications), et ouvrez Twake Teams Connect. Sous Propriétés (Properties), mettez l’option « Affectation requise ? » (« Assignment required? ») sur Oui, et enregistrez ([Propriétés d’une application d’entreprise](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/application-properties)).
2. **Inviter chaque personne.** Sous Entra ID, puis Utilisateurs (Users), sélectionnez Nouvel utilisateur (New user), puis Inviter un utilisateur externe (Invite external user). Saisissez l’adresse que l’organisation a donnée et le nom de la personne, puis sélectionnez Vérifier + inviter (Review + invite) et Inviter (Invite). Microsoft envoie l’invitation par e-mail ([Ajouter et gérer des utilisateurs B2B Collaboration dans le Centre d’administration Microsoft Entra](https://learn.microsoft.com/fr-fr/entra/external-id/add-users-administrator)). Évitez une adresse contenant un signe plus : Microsoft Graph en a refusé une quand le script l’a invitée.
3. **Ajouter chaque compte invité à une équipe.** Un invité doit être dans au moins une équipe pour que les fonctionnalités d’accès invité de Microsoft Teams soient disponibles pour lui, et l’accès peut prendre jusqu’à 12 heures ([Accès invité dans Microsoft Teams](https://learn.microsoft.com/fr-fr/microsoftteams/guest-access)). Un propriétaire de l’équipe l’ajoute avec Autres options d’équipe (More team options), puis Ajouter un membre (Add member) : il saisit l’adresse, la sélectionne de nouveau pour confirmer, et sélectionne Ajouter (nom) en tant qu’invité (Add (name) as a guest). Si Teams répond « nous n’avons trouvé aucune correspondance », votre tenant n’accepte pas les invités ([Ajouter des invités à une équipe dans Microsoft Teams](https://support.microsoft.com/fr-fr/office/fccb4fa6-f864-4508-bdde-256e7384a14f)). Utilisez une équipe faite pour ces invités, comme plus haut.
4. **Attribuer chaque compte invité à l’application.** Dans Twake Teams Connect, sous Utilisateurs et groupes (Users and groups), sélectionnez Ajouter un utilisateur/groupe (Add user/group), choisissez les comptes invités et confirmez avec Sélectionner (Select), puis sélectionnez Attribuer (Assign) ([Gérer l’attribution d’utilisateurs et de groupes à une application](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/assign-user-or-group-access-portal)). Vous pouvez attribuer un groupe à la place, ce qui demande Microsoft Entra ID P1 ou P2. Si Microsoft refuse une attribution juste après une invitation, réessayez une minute plus tard.

### En option, les fichiers et les photos

Avec le script, ajoutez `-Files` pour Files.Read.All et `-Photos` pour User.ReadBasic.All à une exécution : il ajoute le consentement manquant et ne change rien d’autre. Sans le script, demandez à l’administrateur de l’organisation : LINAGORA vous dit comment les donner pour votre tenant. Microsoft prévient que l’octroi d’un consentement administrateur à l’échelle du locataire « peut révoquer les autorisations précédemment accordées à l’échelle du locataire pour cette application » : si vous consentez de nouveau plus tard, avec une nouvelle URL de connexion, redonnez les permissions facultatives.

## Ce que chaque personne invitée reçoit et fait

Prévenez les personnes qu’elles vont recevoir une invitation : l’e-mail de Microsoft commence par un avertissement d’hameçonnage, et Microsoft conseille de faire savoir à l’avance aux partenaires qu’ils recevront une invitation ([Paramètres de mise en page et de langue de l’e-mail d’invitation B2B](https://learn.microsoft.com/fr-fr/entra/external-id/invitation-email-elements)).

1. La personne reçoit un e-mail d’Invitations Microsoft au nom du domaine principal de votre tenant, dont l’objet nomme la personne qui invite et ce domaine, par exemple « Megan Bowen vous a invité à collaborer avec Contoso ». S’il n’arrive pas, elle regarde dans ses courriers indésirables. Si elle l’a perdu, vous pouvez le renvoyer : sous Utilisateurs, ouvrez le compte invité et sélectionnez Renvoyer l’invitation (Resend invitation) tant que l’état de son invitation est En attente d’acceptation (Pending acceptance). Une invitation n’expire pas.
2. Elle sélectionne Accepter l’invitation (Accept invitation) et se connecte. Si son adresse a déjà un compte Microsoft, professionnel, scolaire ou personnel, elle se connecte avec lui. Sinon, Microsoft envoie un code secret à usage unique à l’adresse, qu’elle saisit sur la page ([Acceptation d’une invitation de collaboration B2B](https://learn.microsoft.com/fr-fr/entra/external-id/redemption-experience)).
3. Elle passe en revue la déclaration de confidentialité de votre organisation, sur une page nommée Vérifier les autorisations (Review permissions), et l’accepte. Si votre tenant n’en donne aucune, cette page dit que votre organisation n’a pas fourni de liens vers ses conditions : vous pouvez ajouter le lien de votre déclaration sous Entra ID, Vue d’ensemble (Overview), Propriétés (Properties), en tant qu’administrateur de facturation (Billing Administrator) au moins ([Ajouter les informations de confidentialité de votre organisation à Microsoft Entra](https://learn.microsoft.com/fr-fr/entra/fundamentals/properties-area)).
4. Elle arrive sur le panneau d’accès des applications (My Apps) de votre tenant, `https://myapps.microsoft.com/?tenantid=<ID de votre tenant>`, et n’a rien à y faire.
5. Dans Twake Chat, le bot de la passerelle lui envoie une adresse de connexion pour votre tenant. Elle l’ouvre et se connecte une fois avec le compte invité. L’administrateur de l’organisation l’en informe.

Un compte invité peut mettre jusqu’à 12 heures à atteindre Microsoft Teams après son ajout à une équipe, comme Microsoft le dit. Prévoyez ce délai avant que les personnes invitées se lient.

## Mettre fin à l’accès

- Pour mettre fin à la liaison d’une personne, désactivez son compte invité dans le Centre d’administration Microsoft Entra : sous Utilisateurs, ouvrez le compte et désactivez l’option Compte activé (Account enabled) ([Comment créer, inviter et supprimer des utilisateurs](https://learn.microsoft.com/fr-fr/entra/fundamentals/how-to-create-delete-users)). La prochaine fois que la passerelle rafraîchit la liaison, ce qu’elle fait à chaque message et au moins toutes les 45 minutes, Microsoft la refuse et la liaison se rompt. Réactiver le compte permet à la personne de se lier de nouveau.
- Révoquer les sessions de connexion d’un compte invité ne met pas fin à sa liaison : Microsoft documente que « Les jetons d’actualisation ne sont pas révoqués pour les utilisateurs B2B dans leur locataire de ressources » ([Jetons d’actualisation dans la plateforme d’identité Microsoft](https://learn.microsoft.com/fr-fr/entra/identity-platform/refresh-tokens)). Désactivez plutôt le compte.
- L’administrateur de l’organisation peut retirer une personne de la liste d’autorisation, décocher votre tenant dans son entrée, ou déconnecter votre tenant dans Twake Pro, ce qui met fin aux liaisons faites dans votre tenant.
- Vous pouvez reprendre votre consentement. Déconnecter le tenant dans Twake Pro ne le retire pas. Dans le Centre d’administration Microsoft Entra, sous Applications d’entreprise, ouvrez Twake Teams Connect, puis Autorisations (Permissions), puis l’onglet Consentement administrateur (Admin consent). Pour chaque permission, sélectionnez les trois points, puis Révoquer l’autorisation (Revoke permission). Il faut être administrateur d’application cloud ou administrateur d’application ([Passer en revue les autorisations accordées aux applications](https://learn.microsoft.com/fr-fr/entra/identity/enterprise-apps/manage-application-permissions)).

## À propos de cette page

Les pages Microsoft liées ici ont été lues pour la dernière fois le 22 décembre 2026. Microsoft renomme de temps à autre les menus de ses centres d’administration : là où une étape ne correspond pas à ce que vous voyez, la page liée dit où se trouve le réglage aujourd’hui. Cette page change dans la même modification que le processus qu’elle décrit.
