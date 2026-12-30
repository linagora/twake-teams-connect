# PRD technique — twake-teams-connect

**Nom du projet :** `twake-teams-connect`  
**Dépôt GitHub cible (proposé, existence à vérifier) :** `linagora/twake-teams-connect`  
**Description :** Open Source bridge connecting Twake Chat (Matrix) and Microsoft Teams.  
**Licence cible envisagée :** AGPL-3.0, sous réserve de compatibilité des dépendances et de validation juridique.  
**Packaging cible :** service autonome, conteneurisé et configurable, compatible avec un homeserver Matrix standard.


**Version :** 0.2 — 4 décembre 2026  
**Destinataire :** agent de développement Claude Code  
**Statut :** cadrage de réalisation, avec jalon de faisabilité obligatoire avant implémentation complète ; révisé le 4 décembre 2026 pour viser la réduction maximale des licences Teams, puis le 30 décembre 2026 pour en faire un objectif à confirmer, et non une promesse (§1)

## 1. Mission

Dans le projet **`twake-teams-connect`**, permettre à des personnes qui passent sur Twake Chat (Matrix) de **garder leurs échanges avec celles qui restent sur Microsoft Teams**, **sans que ces dernières aient rien à installer**. L'objectif est la **réduction maximale des licences Teams**, et une licence n'est qu'un dernier recours. L'essai d'une licence rendue a réussi entre deux tenants d'essai le 2026-12-30 (T11) ; il reste l'avis d'un juriste : d'ici là, rien ne le promet, ni une offre ni ce dépôt.

Deux cas :

- **Cas 1, partenaires externes.** Environ **200 collaborateurs** du commanditaire passent sur Twake Chat et gardent des échanges **1:1 et en groupe** avec environ **600 partenaires** qui restent sur Teams, dans plusieurs tenants Microsoft 365. Le partenaire écrit à la personne elle-même, pas à un bot. Pour chaque tenant partenaire, au moment où le commanditaire y bascule ses échanges, il propose dans cet ordre : un compte invité par collaborateur dans ce tenant ; à défaut, Twake Chat par un lien, une fois que Twake Chat saura accueillir des personnes extérieures à l'organisation ; en dernier recours, une licence Teams pour les collaborateurs concernés.
- **Cas 2, échanges internes.** Un grand groupe fait passer son personnel de terrain, plusieurs dizaines de milliers de personnes, sur Twake Chat ; les managers, la direction et les fonctions support restent sur Teams. Les collègues Teams écrivent au terrain depuis Teams, dans l'onglet Twake Chat, et gardent leurs échanges Teams entre eux. Une licence Teams reste un dernier recours pour quelques personnes du terrain.

Aucun transfert de fichier, canal Teams, réunion ou visioconférence n'est demandé.

**Environnement de test disponible :** un tenant Microsoft 365 Business avec Teams, contrôlé par le commanditaire. Ne pas supposer qu'il comprend plusieurs utilisateurs licenciés, un second tenant, ou des droits administrateur globaux : vérifier.

**Règle de conduite :** ne jamais annoncer une interopérabilité inter-tenants comme acquise sans test réel. Le POC doit distinguer la démonstration intra-tenant, puis la démonstration inter-tenant.

## 2. Résultat attendu

- Une analyse documentée des voies d'intégration réellement autorisées et praticables, et des licences Teams que chacune laisse.
- Pour le cas 1, un bridge minimal qui agit par le compte invité de chaque collaborateur dans chaque tenant partenaire, si l'essai du compte invité réussit ; il accepte aussi un compte sous licence, en dernier recours ([ADR 0006](adr/0006-act-through-a-guest-account-in-each-partner-tenant.md)).
- Pour le cas 2, une application Teams qui affiche Twake Chat dans un onglet et envoie des notifications d'activité, après un prototype jetable ([ADR 0007](adr/0007-teams-colleagues-chat-in-a-twake-chat-tab.md)).
- Des tests automatisés, un protocole de tests manuels sur le tenant de test, et des résultats observables.
- Un déploiement local par Docker Compose, sans secret commité.
- Une synthèse **Go / No-Go** pour le 1:1, les groupes et les tenants partenaires, séparément, avec les licences Teams qui restent, et une autre pour le cas 2.

## 3. Contraintes et hypothèses à vérifier

1. **Microsoft Graph n'offre pas nécessairement une API de messagerie interactive générale.** Les permissions de lecture et d'export ne doivent pas être confondues avec la possibilité d'envoyer des messages normaux en temps réel ; vérifier les endpoints, permissions, limitations et conditions d'usage dans la documentation Microsoft actuelle.
2. Les bots Teams peuvent être une voie supportée, mais ne doivent pas être supposés capables d'écrire dans toutes les conversations fédérées existantes ou de représenter arbitrairement les utilisateurs.
3. Évaluer les projets Matrix ↔ Teams existants (dont `mautrix-teams`) : activité du dépôt, licence, compatibilité avec Teams professionnel, authentification, messages 1:1, groupes, inter-tenants et conformité. Ne pas les sélectionner sur la seule base d'une fiche README.
4. Chaque licence Microsoft conservée doit se justifier : une voie qui garde une licence Teams par collaborateur ne répond pas à l'objectif. Mesurer, pour chaque architecture, les licences qui restent, leur coût et leurs limites.
5. Respecter les conditions d'utilisation Microsoft, les politiques de sécurité du tenant, la protection des données et les consentements nécessaires. **Ne pas contourner MFA, Conditional Access, CAPTCHA, ni utiliser des sessions volées.** Les interfaces non documentées sont une piste de recherche à risque, pas un socle de production validé.
6. L'authentification Matrix et le bridge doivent respecter les ACL et l'isolation entre utilisateurs et conversations.
7. Un compte invité appartient au tenant qui l'invite : il en faut un par collaborateur et par tenant partenaire, que l'administrateur de ce tenant invite, ajoute à une équipe et autorise à utiliser le bridge. Microsoft ne documente pas qu'un invité se serve des API de chat de Graph : l'essai du Lot 0 le vérifie.
8. Relayer dans Matrix les messages d'un compte invité peut se lire comme une redistribution au sens de la clause 3(b)(14) des conditions d'utilisation des API Microsoft. Le mainteneur a pris ce risque le 2026-12-04, pour construire et essayer le bridge : c'est un choix technique, pas une lecture validée par un juriste. Un avis est attendu, avant le pilote, sur la copie des messages, et avant de rendre une licence, sur les comptes invités qui n'en ont pas ([décisions](decisions.md), 2026-12-30). L'annexe RGPD du contrat de service porte la copie des messages des partenaires dans Twake Chat.
9. Teams n'invite comme invités que des personnes extérieures à l'organisation. Dans le cas 2, un chat Teams avec le terrain demanderait donc une licence par personne, d'où l'onglet Twake Chat.

## 4. Architecture de référence (à valider)

Cas 1, partenaires externes :

```text
Twake Chat (client Matrix)
         |
         v
Homeserver Matrix du commanditaire (Synapse / serveur existant)
         |
         v
Application Service Matrix / adaptateur de bridge
         |
         v
Connecteur Teams (stratégie choisie après étude)
         |
         v
Tenant partenaire : compte invité du collaborateur
(tenant d'accueil : compte sous licence, en dernier recours)
         |
         v
Teams : partenaire, en 1:1 ou en groupe
```

Cas 2, échanges internes :

```text
Collègue Teams, dans Teams
         |
         v
Onglet Twake Chat (application Teams) : client web Twake Chat
         |
         v
Homeserver Matrix du commanditaire  ---->  Service de notifications
                                                     |
                                                     v
                                    Microsoft Graph : notification d'activité
                                                     |
                                                     v
                                    Fil d'activité Teams du collègue Teams
```

Pour le bridge, privilégier un **adaptateur Teams interchangeable** pour isoler les contraintes Microsoft : `TeamsAdapter` avec opérations `connect`, `list_capabilities`, `send_message`, `receive_events`, `resolve_identity`, `healthcheck`. Toute fonction non disponible doit retourner explicitement `UNSUPPORTED`, et non simuler un succès.

### Principes de conception

- **Matrix Application Service** ou approche de bridge reconnue dans l'écosystème Matrix ; ne pas créer un protocole Matrix propriétaire.
- Identifiants stables : correspondance `matrix_user_id ↔ teams_identity`, avec au plus une identité Teams par tenant pour un même utilisateur Matrix, `matrix_room_id ↔ teams_conversation_id`, `matrix_event_id ↔ teams_message_id`.
- Prévention des boucles et doublons, traitement idempotent, journal d'événements minimal.
- Stockage de mapping persistant (PostgreSQL ou SQLite pour POC, choix justifié).
- Files/retry avec backoff pour `429`, erreurs temporaires et reconnexions.
- Journalisation structurée **sans contenu des messages ni jetons** ; traces corrélées et métriques.
- Périmètre initial : **texte brut**, sans pièce jointe, édition, suppression, réaction ou historique complet ; les limitations sont visibles.

## 5. Plan d'exécution et critères d'acceptation

### Lot 0 — Reconnaissance et décision d'architecture (bloquant)

**Actions :**

1. Inspecter le dépôt Twake Chat/Matrix fourni, sa stack, ses interfaces et ses contraintes de déploiement ; ne pas présumer de son organisation.
2. Vérifier la documentation Microsoft actuelle pour Graph, bots/Teams SDK, federation/external access, licences et permissions.
3. Auditer les bridges Open Source disponibles, avec liens, licences, état de maintenance, méthodes d'authentification et limites.
4. Établir une **matrice de capacités** : 1:1, groupe, réception, émission, identité, inter-tenant, création/reprise de conversation, droits admin, nombre de licences, conformité.
5. Produire une décision motivée : **A** API/bot officiellement supporté ; **B** bridge existant audité ; **C** aucune voie fiable démontrée → No-Go et alternatives explicites.

**Prolongation du 4 décembre 2026.** Avec l'objectif de réduction maximale des licences (§1), deux travaux menés en parallèle terminent le Lot 0 :

6. **Essai du compte invité** (`docs/feasibility.md`, §8.5), scripté pour que l'utilisateur n'ait qu'à se connecter, consentir et vérifier. L'essai réussit si le compte invité envoie, lit et reçoit les notifications des messages, dans un 1:1 et dans un groupe créé par le partenaire. Points secondaires : créer un premier chat à partir de l'adresse du partenaire, lister les membres d'un chat, partager un groupe avec un partenaire d'un autre tenant ; un échec y donne `UNSUPPORTED`, sans condamner la voie. Un test de trois jours, avec une petite application enregistrée dans le tenant de test, renouvelle chaque jour le jeton du compte invité et son abonnement.
7. **Prototype jetable de l'onglet Twake Chat**, dans le tenant de test : Twake Chat dans un onglet personnel de Teams, la connexion, une notification d'activité. Il tourne sur une pile Twake Chat locale exposée en HTTPS, sans toucher une plateforme partagée, et dit d'abord si la connexion tient dans Teams.

**Acceptance :** `docs/feasibility.md` contient les sources et leur date de consultation, la matrice, les tests requis et une recommandation argumentée, puis le résultat de l'essai du compte invité, test de trois jours compris, et la conclusion du prototype. **Ne pas passer au Lot 1 si l'essai du compte invité échoue** : le bridge ne servirait plus qu'aux comptes sous licence, dont les titulaires peuvent continuer d'écrire à leurs partenaires depuis Teams.

### Lot 1 — Environnement de test et squelette

**Prérequis :** l'essai du compte invité réussit (Lot 0, action 6). Il a passé tous ses points le 2026-12-05, sauf la tenue sur trois jours, et le Lot 1 démarre le même jour sans l'attendre (`docs/feasibility.md`, §10). Les Lots 1 à 4 construisent le bridge du cas 1 ([ADR 0006](adr/0006-act-through-a-guest-account-in-each-partner-tenant.md)).

**Actions :**

- Préparer `docker-compose.yml`, `.env.example`, guide d'installation, tests unitaires et commandes `make` ou scripts équivalents.
- Configurer un homeserver Matrix de développement si aucun n'est fourni.
- Créer l'application de bridge, le stockage de mappings et l'interface `TeamsAdapter`.
- Documenter l'enregistrement Entra / Teams éventuellement requis et les permissions **minimales**, dans le tenant d'accueil et dans chaque tenant partenaire : invitation des comptes invités, ajout à une équipe, consentement.
- Prévoir une simulation Teams pour tester le routage sans dépendre du tenant.

**Acceptance :** démarrage reproductible, healthchecks OK, aucun secret dans Git, tests locaux verts, mapping persistant et simulateur bidirectionnel fonctionnel.

### Lot 2 — Messages 1:1 bidirectionnels

**Actions :**

- Lier explicitement une identité Matrix à un compte Teams autorisé par tenant : un compte invité dans un tenant partenaire, ou le compte sous licence, en dernier recours.
- Acheminer `Matrix → Teams` et `Teams → Matrix` avec préservation de l'expéditeur.
- Gérer les erreurs, limites de débit, messages en doublon et redémarrages.
- Valider d'abord dans le tenant de test, qui tient le rôle d'un tenant partenaire.

**Acceptance :** deux utilisateurs de test échangent au moins 20 messages texte dans les deux sens, sans boucle ni perte observée, avec journaux de corrélation et identité affichée correctement. Documenter toute contrainte d'interface ou de licence.

### Lot 3 — Groupes

**Actions :**

- Tester des groupes comprenant plusieurs utilisateurs Teams et Matrix.
- Définir la création/association d'une conversation Matrix à un chat Teams et les règles d'ajout/retrait des participants.
- Tester un groupe qui réunit un compte invité et un partenaire d'un autre tenant ; s'il échoue, renvoyer `UNSUPPORTED`.
- Vérifier l'isolation et l'identité des participants.

**Acceptance :** scénario documenté avec au moins trois participants, dont un utilisateur Matrix et deux utilisateurs Teams, échange bidirectionnel, aucun accès indu aux messages. Si la création ou l'accès aux groupes n'est pas supporté, déclarer le lot **bloqué**, sans contournement silencieux.

### Lot 4 — Inter-tenants et robustesse

**Prérequis :** obtenir un second tenant Microsoft 365 indépendant et les comptes nécessaires ; **un seul tenant ne suffit pas à démontrer les échanges entre tenants**.

**Actions :**

- Vérifier la configuration d'accès externe et d'accès invité des tenants.
- Rejouer les scénarios 1:1 et groupe avec les comptes invités d'un même collaborateur dans deux tenants partenaires indépendants, puis avec un compte sous licence, par l'accès externe.
- Tester le passage d'un compte sous licence à un compte invité : le partenaire écrit dans un nouveau chat, le bridge ouvre un nouveau salon portail et laisse dans l'ancien un avis qui y renvoie.
- Tester expiration de session, redémarrage, perte réseau, `429`, erreurs d'autorisation et politiques restrictives.
- Mesurer latence, fiabilité, contraintes d'administration dans chaque tenant partenaire et licences restantes.

**Acceptance :** résultats réels consignés dans `docs/test-report.md`, distinguant **PASS / FAIL / BLOCKED** pour chaque scénario. Aucun « succès inter-tenant » ne peut être déclaré à partir d'une simulation ou de deux comptes du même tenant.

### Lot 5 — Bilan d'industrialisation

Produire `docs/production-readiness.md`, en français, une page qui porte les décisions, et son annexe `docs/production-readiness-annex.md`, qui porte les preuves : architecture, menace/sécurité, supervision, exploitation, dépendances Microsoft, licences pour 200 utilisateurs, maintenance, risques contractuels, coûts estimés, limites et trajectoire de réduction des licences.

Un **verdict** ouvre un **pilote**, au retour du commanditaire début janvier 2027 ; la généralisation se décide après le pilote. Pour chaque périmètre, le bilan juge séparément la faisabilité, la conformité, les licences restantes et l'exploitabilité (§10), avec leurs preuves, et nomme chaque condition d'un Conditional Go, qui la lève et comment on le vérifie ; ce qui attend le commanditaire tient en une signature et un geste (`docs/decisions.md`, 2026-12-30). Le bilan porte aussi le modèle de menace de la plateforme (Lot 7), les cibles de supervision à mesurer pendant le pilote, le coût par collaborateur facturé et les limites que le pilote accepte (`docs/decisions.md`, 2026-12-17).

**Acceptance :** décision Go / Conditional Go / No-Go distincte pour 1:1, groupes, inter-tenants et suppression future des licences Microsoft. Le mainteneur accepte les trois premières en mergeant le bilan ; la quatrième attend les mesures du pilote et deux réponses du commanditaire, et le Lot 5 se ferme avec elle.

### Lot 6 — Application Teams pour les collègues Teams (cas 2)

**Prérequis :** le prototype de l'onglet (Lot 0, action 7) montre que la connexion tient dans Teams. Ce lot ne dépend pas des Lots 1 à 4 ([ADR 0007](adr/0007-teams-colleagues-chat-in-a-twake-chat-tab.md)).

**Actions :**

- Créer l'application Teams : un onglet personnel qui affiche Twake Chat, avec son manifeste. L'administrateur Teams du commanditaire l'approuve et l'installe pour tous les collègues Teams.
- Créer le service de notifications : il suit sur le homeserver les messages adressés à chaque collègue Teams et lui envoie une notification d'activité par Microsoft Graph.
- Relier le compte Teams de chaque collègue Teams à son compte Twake Chat, sur le homeserver du commanditaire.
- Demander à l'équipe Twake Chat les adaptations du client web : se laisser afficher par Teams, appeler `app.initialize()`, se connecter sans redirection. Elles vivent dans le client Twake Chat, pas dans ce dépôt.

**Acceptance :** dans le tenant de test, un collègue Teams ouvre l'onglet, se connecte, écrit à un collaborateur qui n'a pas de licence Teams et reçoit une notification d'activité pour sa réponse ; les journaux ne portent ni corps de message ni jeton. Décision Go / Conditional Go / No-Go distincte pour le cas 2.

**Verdict proposé le 2026-12-19 :** Conditional Go, dont les conditions se lèvent avant un pilote ([étude de faisabilité](feasibility.md), §10, « Cas 2 : verdict proposé »). T14 et T15 passent le 2026-12-19. Le mainteneur l'accepte le 2026-12-30 (`docs/decisions.md`).

### Lot 7 — Plateforme SaaS (cas 1)

**Prérequis :** les Lots 1 à 4. Le pilote du cas 1 (Lot 5) ne démarre pas sans elle ; échéance le lundi 4 janvier 2027.

À partir du pilote, LINAGORA exploite le bridge de chaque commanditaire sur une **plateforme** : un bridge par organisation Twake Workplace B2B, qui sert tous ses tenants partenaires, dans un processus de la plateforme ([ADR 0009](adr/0009-run-each-sponsors-bridge-as-a-process-of-the-platform.md)).

**Actions :**

- Créer le bridge d'une organisation : son processus, sa base, ses deux enregistrements auprès de la Synapse de l'organisation, par l'API actuelle du control plane de Twake Chat. L'enregistrement de double puppeting couvre tous les comptes de l'organisation, pour que l'allowlist change sans redémarrer sa Synapse.
- Tenir l'allowlist et les tenants de chaque bridge depuis la plateforme ; retirer un collaborateur de l'allowlist met fin à ses liaisons.
- Supprimer un bridge : fin de toutes ses liaisons, retrait de ses enregistrements, suppression de sa base.
- Compter chaque mois les collaborateurs facturés de chaque commanditaire et en donner le relevé ; LINAGORA facture.
- Agir sur Teams par une seule app Entra multi-tenant de LINAGORA, à l'éditeur vérifié, authentifiée par certificat ([ADR 0010](adr/0010-one-verified-linagora-entra-app-for-every-sponsor.md)).
- Administrer la plateforme par une API et une ligne de commande, réservées aux administrateurs de la plateforme ; la console web vient plus tard, avec celle de l'administrateur de l'organisation.
- Déployer la plateforme sur la plateforme de développement, en préproduction avec une organisation de test, puis en production B2B, où l'organisation du commanditaire doit exister. L'équipe qui tient la production applique.

**Acceptance :** en préproduction, la plateforme crée le bridge d'une organisation de test ; un collaborateur de son allowlist se lie au tenant de test et échange dans les deux sens ; son retrait de l'allowlist met fin à sa liaison ; le relevé du mois le compte ; la suppression du bridge efface sa base et ses enregistrements. Les journaux ne portent ni corps de message ni jeton. En production B2B, la plateforme est prête à créer le bridge du commanditaire.

## 6. Scénarios de test minimum

| ID | Scénario | Résultat attendu |
|---|---|---|
| T01 | Matrix → Teams en 1:1 | Message texte reçu une seule fois, bon auteur |
| T02 | Teams → Matrix en 1:1 | Message texte reçu une seule fois, bon auteur |
| T03 | Groupe multi-participants | Distribution et auteurs corrects |
| T04 | Redémarrage bridge | Pas de boucle ni duplication après reprise |
| T05 | Erreur d'authentification | Échec explicite, aucun message perdu silencieusement |
| T06 | Limite API / réseau | Retry borné et observable |
| T07 | Utilisateur non autorisé | Aucun accès à une conversation tierce |
| T08 | Deux tenants distincts | Test réel et résultat explicite, sinon BLOCKED |
| T09 | Permissions minimales | Documentation des consentements et des droits requis |
| T10 | Confidentialité | Aucun token ni corps de message dans les logs |
| T11 | Passage d'un compte sous licence à un compte invité | Nouveau salon portail pour le nouveau chat, avis dans l'ancien, aucun message perdu |
| T12 | Compte invité sur trois jours | Le bridge garde un jeton valide et son abonnement, sinon BLOCKED avec la cause |
| T13 | Groupe avec un partenaire d'un autre tenant | Distribution correcte, sinon `UNSUPPORTED` visible du collaborateur |
| T14 | Onglet Twake Chat dans Teams | Connexion et échange depuis Teams, sans licence Teams pour le collaborateur |
| T15 | Notification d'activité | Une notification par nouveau message, une seule fois |

## 7. Livrables attendus dans le dépôt `twake-teams-connect`

```text
twake-teams-connect/
  README.md
  .env.example
docker-compose.yml
src/                  # bridge + adaptateurs, selon stack choisie
tests/                # unitaires, intégration et simulateur
docs/
  feasibility.md      # lot 0, sources et matrice de capacités
  architecture.md
  setup-m365.md       # configuration du tenant de test
  setup-matrix.md
  test-plan.md
  test-report.md
  production-readiness.md
```

Adapter cette arborescence à la structure réelle du dépôt. Privilégier AGPL-3.0 pour le code propre au projet, mais ajouter le fichier de licence seulement après vérification de la compatibilité des dépendances et validation de la politique LINAGORA. Ne pas supposer que le dépôt GitHub cible existe déjà ou que l’agent dispose des droits pour le créer.

## 8. Informations à demander au commanditaire au démarrage

- URL du dépôt Twake Chat ou du dépôt dans lequel créer le bridge ; accès à un homeserver Matrix de test ou accord pour en lancer un local.
- Possibilité de créer une **app registration** Microsoft Entra, d'accorder des permissions et de déployer une app/bot Teams ; rôle administrateur disponible.
- Nombre de comptes Teams licenciés disponibles et autorisation de créer des comptes de test.
- Possibilité de mobiliser un second tenant indépendant pour les tests de fédération.
- Contraintes d'hébergement, politique de sécurité et règles de conservation des données.
- L'avis de son délégué à la protection des données sur la copie des messages des partenaires dans Twake Chat.

Au moment de basculer les échanges avec un tenant partenaire : l'accord de l'administrateur de ce tenant pour inviter les comptes invités, les ajouter à une équipe et consentir au bridge, ou, à défaut, pour que ses partenaires rejoignent Twake Chat par un lien. Pour le cas 2 : l'accord de l'administrateur Teams pour approuver et installer l'application Teams.

**Ne jamais demander de mot de passe, token ou secret dans un prompt ou un fichier commité.** Utiliser un gestionnaire de secrets ou des variables d'environnement locales.

## 9. Instructions de démarrage pour Claude Code

> Tu es chargé de réaliser le projet `twake-teams-connect`, en autonomie contrôlée. Utilise ce nom pour le répertoire, le README, la documentation et les noms de services pertinents. Conçois un service autonome et déployable par Docker, sans couplage propriétaire à Twake Chat, afin de rester compatible avec Matrix. Ne crée pas de dépôt distant sans autorisation.  Commence par inspecter le dépôt et produire `docs/feasibility.md` avec une matrice factuelle des capacités Microsoft Teams ↔ Matrix. Vérifie les limitations des API officielles et des bridges existants avant de choisir une implémentation. Ne suppose pas que Graph permet d'envoyer des messages conversationnels interactifs ou que les groupes fédérés sont accessibles. L'objectif est la réduction maximale des licences Teams : une voie qui garde une licence Teams par collaborateur n'y répond pas. Implémente ensuite, uniquement si le Lot 0 est positif, le squelette testable et un premier flux 1:1. Utilise le tenant Microsoft 365 Business disponible pour les tests réels, après avoir demandé les accès et consentements nécessaires. Ne contourne aucune mesure d'authentification ou de sécurité. Exécute les tests, documente les résultats et bloque explicitement les scénarios non vérifiables. Arrête-toi aux jalons exigeant un accès administrateur, une licence ou un second tenant, et présente les actions exactes attendues. Ne présente jamais une simulation comme une preuve d'interopérabilité réelle.

## 10. Définition du succès métier

Le succès final ne se résume pas à envoyer un message entre deux comptes de démonstration. Pour le cas 1, il faut établir si **200 collaborateurs peuvent utiliser Twake Chat comme outil quotidien et abandonner leur licence Teams**, tout en conservant des conversations individuelles et collectives avec **600 partenaires Teams externes** ; chez chaque tenant partenaire, l'action se limite à inviter des comptes invités, les ajouter à une équipe et consentir au bridge, et les partenaires n'installent rien. Pour le cas 2, il faut établir si le personnel de terrain peut se passer de licence Teams tout en échangeant avec les collègues restés sur Teams, depuis Teams. La faisabilité technique, la conformité, les licences qui restent et l'exploitabilité doivent être démontrées séparément.
