# PRD technique — twake-teams-connect

**Nom du projet :** `twake-teams-connect`  
**Dépôt GitHub cible (proposé, existence à vérifier) :** `linagora/twake-teams-connect`  
**Description :** Open Source bridge connecting Twake Chat (Matrix) and Microsoft Teams.  
**Licence cible envisagée :** AGPL-3.0, sous réserve de compatibilité des dépendances et de validation juridique.  
**Packaging cible :** service autonome, conteneurisé et configurable, compatible avec un homeserver Matrix standard.


**Version :** 0.1 — 13 novembre 2026  
**Destinataire :** agent de développement Claude Code  
**Statut :** cadrage de réalisation, avec jalon de faisabilité obligatoire avant implémentation complète

## 1. Mission

Dans le projet **`twake-teams-connect`**, construire un **POC exécutable, testé et documenté** permettant à des utilisateurs Twake Chat (Matrix) de communiquer avec des utilisateurs Microsoft Teams professionnels, **sans imposer à ces derniers l'installation de Twake Chat**.

Contexte métier : environ **200 utilisateurs internes** migrent vers Twake Chat ; ils doivent conserver des échanges **1:1 et en groupe** avec environ **600 partenaires externes** qui restent sur Teams, potentiellement dans plusieurs tenants Microsoft 365. Aucun transfert de fichier, canal Teams, réunion ou visioconférence n'est demandé.

**Environnement de test disponible :** un tenant Microsoft 365 Business avec Teams, contrôlé par le commanditaire. Ne pas supposer qu'il comprend plusieurs utilisateurs licenciés, un second tenant, ou des droits administrateur globaux : vérifier.

**Règle de conduite :** ne jamais annoncer une interopérabilité inter-tenants comme acquise sans test réel. Le POC doit distinguer la démonstration intra-tenant, puis la démonstration inter-tenant.

## 2. Résultat attendu

- Une analyse documentée des voies d'intégration réellement autorisées et praticables.
- Un bridge minimal entre Matrix et Teams, si une voie d'accès viable est démontrée.
- Des tests automatisés, un protocole de tests manuels sur le tenant Business, et des résultats observables.
- Un déploiement local par Docker Compose, sans secret commité.
- Une synthèse **Go / No-Go** pour le 1:1, les groupes et la fédération inter-tenants, séparément.

## 3. Contraintes et hypothèses à vérifier

1. **Microsoft Graph n'offre pas nécessairement une API de messagerie interactive générale.** Les permissions de lecture et d'export ne doivent pas être confondues avec la possibilité d'envoyer des messages normaux en temps réel ; vérifier les endpoints, permissions, limitations et conditions d'usage dans la documentation Microsoft actuelle.
2. Les bots Teams peuvent être une voie supportée, mais ne doivent pas être supposés capables d'écrire dans toutes les conversations fédérées existantes ou de représenter arbitrairement les utilisateurs.
3. Évaluer les projets Matrix ↔ Teams existants (dont `mautrix-teams`) : activité du dépôt, licence, compatibilité avec Teams professionnel, authentification, messages 1:1, groupes, inter-tenants et conformité. Ne pas les sélectionner sur la seule base d'une fiche README.
4. Le maintien de quelques licences Microsoft ne garantit pas la représentation de 200 identités. Mesurer le coût et les limites de chaque architecture.
5. Respecter les conditions d'utilisation Microsoft, les politiques de sécurité du tenant, la protection des données et les consentements nécessaires. **Ne pas contourner MFA, Conditional Access, CAPTCHA, ni utiliser des sessions volées.** Les interfaces non documentées sont une piste de recherche à risque, pas un socle de production validé.
6. L'authentification Matrix et le bridge doivent respecter les ACL et l'isolation entre utilisateurs et conversations.

## 4. Architecture de référence (à valider)

```text
Twake Chat (client Matrix)
         |
         v
Homeserver Matrix (Synapse / serveur existant)
         |
         v
Application Service Matrix / adaptateur de bridge
         |
         v
Connecteur Teams (stratégie choisie après étude)
         |
         v
Tenant Microsoft 365 Business de test
         |
         v
Teams : utilisateur / conversation externe
```

Privilégier un **adaptateur Teams interchangeable** pour isoler les contraintes Microsoft : `TeamsAdapter` avec opérations `connect`, `list_capabilities`, `send_message`, `receive_events`, `resolve_identity`, `healthcheck`. Toute fonction non disponible doit retourner explicitement `UNSUPPORTED`, et non simuler un succès.

### Principes de conception

- **Matrix Application Service** ou approche de bridge reconnue dans l'écosystème Matrix ; ne pas créer un protocole Matrix propriétaire.
- Identifiants stables : correspondance `matrix_user_id ↔ teams_identity`, `matrix_room_id ↔ teams_conversation_id`, `matrix_event_id ↔ teams_message_id`.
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

**Acceptance :** `docs/feasibility.md` contient les sources et leur date de consultation, la matrice, les tests requis et une recommandation argumentée. **Ne pas passer au Lot 1 si aucune voie bidirectionnelle crédible n'est identifiée.**

### Lot 1 — Environnement de test et squelette

**Actions :**

- Préparer `docker-compose.yml`, `.env.example`, guide d'installation, tests unitaires et commandes `make` ou scripts équivalents.
- Configurer un homeserver Matrix de développement si aucun n'est fourni.
- Créer l'application de bridge, le stockage de mappings et l'interface `TeamsAdapter`.
- Documenter l'enregistrement Entra / Teams éventuellement requis et les permissions **minimales**.
- Prévoir une simulation Teams pour tester le routage sans dépendre du tenant.

**Acceptance :** démarrage reproductible, healthchecks OK, aucun secret dans Git, tests locaux verts, mapping persistant et simulateur bidirectionnel fonctionnel.

### Lot 2 — Messages 1:1 bidirectionnels

**Actions :**

- Lier explicitement une identité Matrix à une identité Teams autorisée.
- Acheminer `Matrix → Teams` et `Teams → Matrix` avec préservation de l'expéditeur.
- Gérer les erreurs, limites de débit, messages en doublon et redémarrages.
- Valider d'abord sur le tenant Business disponible.

**Acceptance :** deux utilisateurs de test échangent au moins 20 messages texte dans les deux sens, sans boucle ni perte observée, avec journaux de corrélation et identité affichée correctement. Documenter toute contrainte d'interface ou de licence.

### Lot 3 — Groupes

**Actions :**

- Tester des groupes comprenant plusieurs utilisateurs Teams et Matrix.
- Définir la création/association d'une conversation Matrix à un chat Teams et les règles d'ajout/retrait des participants.
- Vérifier l'isolation et l'identité des participants.

**Acceptance :** scénario documenté avec au moins trois participants, dont un utilisateur Matrix et deux utilisateurs Teams, échange bidirectionnel, aucun accès indu aux messages. Si la création ou l'accès aux groupes n'est pas supporté, déclarer le lot **bloqué**, sans contournement silencieux.

### Lot 4 — Inter-tenants et robustesse

**Prérequis :** obtenir un second tenant Microsoft 365 indépendant et les comptes/licences nécessaires ; **le tenant Business unique ne suffit pas à démontrer la fédération externe**.

**Actions :**

- Vérifier la configuration de fédération/external access des deux tenants.
- Rejouer les scénarios 1:1 et groupe avec des comptes appartenant à deux organisations.
- Tester expiration de session, redémarrage, perte réseau, `429`, erreurs d'autorisation et politiques restrictives.
- Mesurer latence, fiabilité, contraintes d'administration et consommation de licences.

**Acceptance :** résultats réels consignés dans `docs/test-report.md`, distinguant **PASS / FAIL / BLOCKED** pour chaque scénario. Aucun « succès inter-tenant » ne peut être déclaré à partir d'une simulation ou de deux comptes du même tenant.

### Lot 5 — Bilan d'industrialisation

Produire `docs/production-readiness.md` : architecture, menace/sécurité, supervision, exploitation, dépendances Microsoft, licences pour 200 utilisateurs, maintenance, risques contractuels, coûts estimés, limites et trajectoire de réduction des licences.

**Acceptance :** décision Go / Conditional Go / No-Go distincte pour 1:1, groupes, inter-tenants et suppression future des licences Microsoft.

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

**Ne jamais demander de mot de passe, token ou secret dans un prompt ou un fichier commité.** Utiliser un gestionnaire de secrets ou des variables d'environnement locales.

## 9. Instructions de démarrage pour Claude Code

> Tu es chargé de réaliser le projet `twake-teams-connect`, en autonomie contrôlée. Utilise ce nom pour le répertoire, le README, la documentation et les noms de services pertinents. Conçois un service autonome et déployable par Docker, sans couplage propriétaire à Twake Chat, afin de rester compatible avec Matrix. Ne crée pas de dépôt distant sans autorisation.  Commence par inspecter le dépôt et produire `docs/feasibility.md` avec une matrice factuelle des capacités Microsoft Teams ↔ Matrix. Vérifie les limitations des API officielles et des bridges existants avant de choisir une implémentation. Ne suppose pas que Graph permet d'envoyer des messages conversationnels interactifs ou que les groupes fédérés sont accessibles. Implémente ensuite, uniquement si le Lot 0 est positif, le squelette testable et un premier flux 1:1. Utilise le tenant Microsoft 365 Business disponible pour les tests réels, après avoir demandé les accès et consentements nécessaires. Ne contourne aucune mesure d'authentification ou de sécurité. Exécute les tests, documente les résultats et bloque explicitement les scénarios non vérifiables. Arrête-toi aux jalons exigeant un accès administrateur, une licence ou un second tenant, et présente les actions exactes attendues. Ne présente jamais une simulation comme une preuve d'interopérabilité réelle.

## 10. Définition du succès métier

Le succès final ne se résume pas à envoyer un message entre deux comptes de démonstration. Il faut établir si **200 collaborateurs peuvent utiliser Twake Chat comme outil quotidien** tout en conservant des conversations individuelles et collectives avec **600 partenaires Teams externes**, sans intervention lourde chez ces partenaires. La faisabilité technique, la conformité, les coûts de licences et l'exploitabilité doivent être démontrés séparément.
