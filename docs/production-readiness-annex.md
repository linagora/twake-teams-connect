# Bilan avant le pilote : annexe

État au 2026-12-30. Cette annexe porte les preuves et le détail du [bilan](production-readiness.md), le livrable du Lot 5 du [PRD](prd.md) : pour chaque condition, qui la lève et comment on la vérifie ; puis les jugements, les menaces, l'exploitation, les coûts et les limites. Le verdict du cas 2, l'onglet Twake Chat dans Teams, est dans l'[étude de faisabilité](feasibility.md) (§10).

## 1. Les conditions, et comment on les vérifie

Les quatre premières valent pour les trois Conditional Gos.

| Périmètre | Condition | Qui la lève | Comment on la vérifie |
|---|---|---|---|
| Tous | L'accord du commanditaire au titre de la clause 3(b)(3) des conditions d'utilisation des API Microsoft, puisque le bridge accompagne le passage de ses collaborateurs à Twake Chat ([étude](feasibility.md), §4.13) : une clause du contrat de service, que l'administrateur de l'organisation confirme en ligne dans Twake Pro ; sans elle, la plateforme ne connecte aucun tenant (#578) | Le commanditaire, en signant le contrat que LINAGORA rédige, puis par son administrateur | Le contrat signé, sa date consignée dans `docs/decisions.md`, et l'accord que la plateforme garde (`bridges agreement`) |
| Tous | L'annexe RGPD du même contrat. Elle dit que les messages des partenaires sont copiés dans Twake Chat, dont rien ne les avertit dans Teams, quels identifiants le bridge garde et combien de temps (§4.3) | Le commanditaire, par la même signature | Le même contrat |
| Tous | La lecture par un juriste de ce contrat, de la copie des messages dans Twake Chat (clauses 3(b)(4), 3(b)(14) et 5(b)) et du paragraphe 14(b) des engagements européens de Microsoft ([étude](feasibility.md), §4.13 et §11, action 3) | LINAGORA | Sa conclusion, consignée. Un avis contraire sur la copie arrête le pilote |
| Tous | La plateforme prête en production ([#248](https://github.com/linagora/twake-teams-connect/issues/248), puis [#249](https://github.com/linagora/twake-teams-connect/issues/249)) | L'équipe de déploiement, qui merge ; le mainteneur | En staging, le bridge d'une organisation de test, de sa création à un message échangé dans les deux sens, les métriques et les alertes activées, et la base restaurée depuis une copie de l'hébergeur ; puis la même vérification en production |
| 1:1 | Le compte Twake Chat d'un inconnu, invité dans un salon portail, n'y entre pas (T07). **Levée le 2026-12-30** | LINAGORA, avec un second compte dans l'organisation du bridge | T07 à PASS dans le [rapport de tests](test-report.md) |
| Groupes | Créer un groupe, y ajouter et en retirer des personnes depuis Twake Chat, avec un compte sous licence et des membres d'un autre tenant ([#18](https://github.com/linagora/twake-teams-connect/issues/18), [#20](https://github.com/linagora/twake-teams-connect/issues/20)) | LINAGORA, avec un compte sous licence et un autre tenant | Les critères ouverts des deux tickets ; à défaut, la limite est annoncée aux personnes du pilote (§11) |
| Inter-tenants | Un même collaborateur lié par un compte invité dans deux tenants à la fois ([#24](https://github.com/linagora/twake-teams-connect/issues/24)). **Levée les 2026-12-25 et 2026-12-26** | LINAGORA, avec le tenant de test et un tenant d'essai, indépendants | Ses messages ont traversé dans les deux tenants pendant que les deux liaisons tenaient ([rapport de tests](test-report.md#tenant-setup)) |
| Inter-tenants | Les politiques du tenant du commanditaire (accès conditionnel, consentement, appareils conformes) laissent le bridge agir ([#25](https://github.com/linagora/twake-teams-connect/issues/25)) | L'administrateur de ce tenant, qui ouvre l'URL de connexion ; LINAGORA fait l'essai | Une liaison qui tient et un message dans chaque sens, dans ce tenant |

## 2. Quatre jugements par périmètre

Le PRD (§10) demande de juger à part la faisabilité, la conformité, les licences qui restent et l'exploitabilité. Les essais cités sont ceux du [rapport de tests](test-report.md), sur de vrais tenants.

### 2.1 Chats 1:1

1. **Faisabilité : établie.** Les messages passent dans les deux sens (T01, T02, 2026-12-06). Après un redémarrage, les six messages envoyés pendant l'arrêt arrivent une fois chacun, 39 secondes après la reprise (T04, 2026-12-16). Le bridge attend puis reprend quand Graph le ralentit (T06, 2026-12-15) et prévient la personne quand Microsoft refuse son compte (T05, 2026-12-13). Une liaison a tenu trois jours sans se rompre, avec 52 renouvellements journalisés (T12, 2026-12-15 au 2026-12-18). Réponses, réactions, images, fichiers, historique récent, modifications et suppressions passent aussi ([#98](https://github.com/linagora/twake-teams-connect/issues/98)).
2. **Conformité : acquise sous les conditions communes.** Le bridge n'utilise que des API documentées de Graph v1.0, après un consentement, avec six permissions déléguées, trois autres que l'administrateur du tenant coche s'il le veut, et aucune permission d'application (T09). Ses journaux ne portent que des identifiants (T10). Aucun texte de message n'est gardé, et les identifiants d'un message partent avec son salon, ou trente jours après sa suppression (§4.3).
3. **Licences qui restent : aucune avec un compte invité**, une par collaborateur avec un compte sous licence, réservé au dernier recours ([ADR 0006](adr/0006-act-through-a-guest-account-in-each-partner-tenant.md)).
4. **Exploitabilité : acquise pour un pilote**, une fois la plateforme en production et ses métriques collectées (§5).

### 2.2 Chats de groupe

1. **Faisabilité : établie pour les groupes créés dans Teams**, partenaires d'un autre tenant compris (T03, T13, 2026-12-12). Le salon suit les membres et le nom du groupe ([#16](https://github.com/linagora/twake-teams-connect/issues/16), [#403](https://github.com/linagora/twake-teams-connect/issues/403)), et un collaborateur ajoute ou retire une personne depuis Twake Chat ([#15](https://github.com/linagora/twake-teams-connect/issues/15)). **À confirmer** pour un groupe créé depuis Twake Chat avec des personnes de plusieurs tenants (§1).
2. **Conformité : comme en 1:1, avec une fragilité.** Graph donne au bridge la liste des membres d'un groupe créé par un partenaire, alors que sa documentation la refuse ([étude](feasibility.md), §4.5 et §10). Si Microsoft applique un jour sa règle, le salon l'annonce et les messages continuent.
3. **Licences qui restent : comme en 1:1.**
4. **Exploitabilité : comme en 1:1.** Seul le bridge invite dans un salon portail, et le salon se ferme quand plus aucune liaison ne lit la discussion ([#17](https://github.com/linagora/twake-teams-connect/issues/17)).

### 2.3 Inter-tenants

1. **Faisabilité : établie entre deux tenants indépendants**, en groupe (T08, T13, 2026-12-12) puis en 1:1 dans le tenant partenaire (T08, 2026-12-25). Un même collaborateur a tenu un compte invité dans chacun des deux à la fois, et ses messages y ont traversé (2026-12-25 et 2026-12-26). Le tenant du commanditaire n'a pas été essayé, ni un groupe qui mêle des membres des deux tenants depuis cette double liaison.
2. **Conformité : elle dépend aussi de chaque partenaire.** Son administrateur consent au bridge et invite les comptes ; ses politiques peuvent le refuser. Microsoft peut lire les clauses 3(b)(13) et 3(b)(14) contre un relais par compte invité : le mainteneur a pris ce risque le 2026-12-04 pour construire et essayer le bridge, et l'avis d'un juriste est attendu (§12).
3. **Licences qui restent : aucune chez un partenaire qui accepte les comptes invités.** Ils entrent dans la facturation d'External ID du partenaire, gratuite jusqu'à 50 000 utilisateurs actifs par mois ([étude](feasibility.md), synthèse).
4. **Exploitabilité : acquise pour un pilote.** Un partenaire se relie par une URL de connexion que son administrateur ouvre une fois ([ADR 0013](adr/0013-the-platform-sets-up-a-tenant-in-its-tenant-admins-session.md)). Plus il y a de partenaires, plus le temps passé avec chaque administrateur pèse : le pilote le mesure.

### 2.4 Suppression des licences Microsoft

1. **Faisabilité : établie entre deux tenants d'essai** (T11, 2026-12-30). Une personne est passée d'un compte sous licence à un compte invité, puis sa licence Teams lui a été retirée : Microsoft a refusé son ancien compte en un peu plus de deux minutes, et ses échanges ont continué par le compte invité, à deux et en groupe. Ses partenaires doivent alors lui écrire dans la nouvelle discussion : dans l'ancienne, Teams leur montre leurs messages comme envoyés, et personne ne les lit. Le tenant du commanditaire n'a pas été essayé ([#25](https://github.com/linagora/twake-teams-connect/issues/25)).
2. **Conformité : non établie.** L'accord que porte le contrat couvre le départ de Teams (clause 3(b)(3), §1). Qu'un compte invité discute à deux et en groupe sans licence est notre lecture de la page de Microsoft sur l'accès invité ; ses conditions de licence ne le disent que des canaux et des réunions. L'avis d'un juriste est attendu avant de rendre la première licence.
3. **Licences qui restent : inconnues.** Le pilote montre quels tenants partenaires acceptent les comptes invités, et combien de collaborateurs parlent à ceux qui les refusent. Le commanditaire donne les deux réponses qu'il est seul à avoir : qui se sert encore de Teams pour autre chose que ces chats (réunions qu'il organise, équipes, canaux, applications), et quel contrat porte ses licences, avec sa date de renouvellement.
4. **Exploitabilité : à juger après le pilote**, sur ses mesures.

## 3. Architecture

LINAGORA fait tourner une plateforme, qui donne à chaque organisation Twake Workplace son bridge : un processus, une base et des jetons à lui ([ADR 0009](adr/0009-run-each-sponsors-bridge-as-a-process-of-the-platform.md)). Le bridge parle à Twake Chat par les API standard de Matrix, et à Teams par Microsoft Graph, au nom de chaque collaborateur lié ([ADR 0001](adr/0001-act-through-each-internal-users-teams-account.md)). Tous les bridges passent par une application Entra de LINAGORA, à laquelle chaque tenant consent ([ADR 0010](adr/0010-one-verified-linagora-entra-app-for-every-sponsor.md)). Le bridge ne garde aucun texte de message : les messages vivent dans Teams et dans la Synapse de l'organisation, en salons non chiffrés ([ADR 0003](adr/0003-unencrypted-portal-rooms-created-by-the-bridge.md)). Le détail est dans [architecture.md](architecture.md).

## 4. Menaces et sécurité

### 4.1 Ce qu'il faut protéger

| Bien | Où il est | Ce qu'il ouvre |
|---|---|---|
| Les jetons d'actualisation des liaisons | La base de chaque bridge, scellés (AES-256-GCM) | Les chats Teams de chaque personne liée |
| Le certificat de l'application de LINAGORA | OpenBao, puis la mémoire de la plateforme | Rien à lui seul : il faut aussi le jeton d'une personne |
| Le jeton qui écrit au nom des collaborateurs | La base de la plateforme, scellé | N'importe quel compte Twake Chat de l'organisation |
| La clé qui scelle les secrets des bridges | OpenBao, puis la mémoire de la plateforme | Tous les secrets des bridges, avec leur base |
| Les jetons du control plane, de l'annuaire, de Twake Pro et du tableau de bord | OpenBao, puis la mémoire de la plateforme | L'enregistrement d'un bridge sur une organisation, l'annuaire, les réglages des bridges |
| Les identifiants de personnes, de discussions et de messages, les adresses électroniques des comptes liés et des personnes vues dans leurs discussions | La base de chaque bridge | Qui parle à qui, et quand |

### 4.2 Les frontières

- **Internet vers la plateforme.** Un port public ne sert que les pages de connexion des personnes et des tenants, les adresses de fichiers, la console et les notifications de Graph. Tout le reste répond `404`.
- **Le cluster vers la plateforme.** Un port interne reçoit les homeservers, l'API d'administration, Twake Pro et le tableau de bord, chacun avec son jeton. Les sondes et les métriques y répondent sans jeton, avec des compteurs et aucun identifiant de personne.
- **La plateforme vers ses bridges.** Un processus par bridge, avec ses seuls réglages, dans le même conteneur et sous le même utilisateur. Linux y ferme chaque processus aux autres ([ADR 0015](adr/0015-close-each-process-of-the-platforms-container-to-the-others.md)).
- **La plateforme vers le cluster.** Aucun droit depuis le 2026-12-23 : elle passe par le control plane.
- **Le bridge vers Microsoft.** Seulement avec les droits que la personne a dans Teams, dans un tenant qui a consenti.

### 4.3 Menaces, protections et ce qui reste

| Menace | Ce qui la contient | Ce qui reste | Suite |
|---|---|---|---|
| Un bridge compromis atteint les autres | Aucun processus ne lit les réglages, la mémoire ni les fichiers ouverts d'un autre : vérifié sur chaque image avant sa publication ([ADR 0015](adr/0015-close-each-process-of-the-platforms-container-to-the-others.md)). Une base et un rôle Postgres par bridge. Conteneur sans privilège ni droit sur le cluster, système de fichiers en lecture seule | Il garde le certificat de l'application de LINAGORA, commun à tous les bridges, qui n'ouvre aucune discussion à lui seul. Il peut arrêter les autres processus, que la plateforme relance, et recevoir ce qu'elle leur envoie à cet instant | L'audit externe. Un commanditaire qui l'exige a un bridge à lui seul, que le chart déploie déjà |
| Une personne agit au nom d'une autre | Liste d'autorisation, liaison faite par la personne, tenant et adresse vérifiés, salons fermés : une personne non autorisée est restée dehors (T07, 2026-12-30) | Une personne invitée dans un groupe par un membre, puis écartée par le bridge, garde le nom du salon et de ses membres, sans aucun message | Aucune |
| Le jeton qui écrit au nom des collaborateurs est volé | Scellé, jamais journalisé ; le bridge ne s'en sert que pour une personne liée | Il vaut pour tous les comptes de l'organisation, choix du 2026-12-17 | Aucune : les autres bridges ne peuvent pas le lire (première ligne) |
| Les jetons Microsoft d'une liaison sont volés | Scellés avec la personne et le tenant qu'ils servent, jamais journalisés | Révoquer les sessions d'un compte invité ne coupe pas son jeton : seule la désactivation du compte le fait ([setup-m365.md](setup-m365.md)) | Aucune |
| Une fausse notification de Graph | Une valeur secrète par abonnement, comparée en temps constant ; le message est relu dans Graph | Le service ne limite pas le débit de son port public ; la protection de l'Ingress de production n'est pas vérifiée | À vérifier avec [#249](https://github.com/linagora/twake-teams-connect/issues/249) |
| Un fichier joint dans Teams est montré à qui n'y a pas droit | Un fichier que l'auteur du message n'a pas créé ne passe que si chaque personne reliée de la discussion peut l'ouvrir dans Teams | Vérifié sur le simulateur seulement : aucun essai n'a lu, chez Microsoft, qui a créé un fichier joint | Le prochain essai dans un groupe de deux personnes reliées |
| Une adresse de fichier circule | Adresse impossible à deviner, sept jours, que LINAGORA peut couper pour une seule organisation | Qui la reçoit ouvre le fichier, choix du 2026-12-12 ([ADR 0008](adr/0008-serve-files-sent-from-twake-chat-at-file-urls.md)) | Aucune |
| Les identifiants des messages s'accumulent | Aucun texte de message n'est gardé. Ils vivent aussi longtemps que le salon, qui contient les messages eux-mêmes et se ferme quand plus aucune liaison ne lit la discussion : un message supprimé dans Teams disparaît ainsi de Twake Chat quel que soit son âge. Une relecture quotidienne de chaque salon rattrape une suppression dont Microsoft n'a pas prévenu le bridge, sous réserve d'un essai : aucune page de Microsoft ne dit que ses listes donnent les messages supprimés. Ceux d'un message supprimé partent trente jours après, comme la trace du travail fait ([#552](https://github.com/linagora/twake-teams-connect/issues/552)). Supprimer un bridge supprime sa base | Une sauvegarde garde ce qui est effacé jusqu'à ce qu'elle expire, et les journaux ont leur propre durée | L'annexe RGPD du contrat donne ces durées (§1) |
| La base ou la clé qui scelle est perdue | Les sauvegardes du Postgres de production, gardées trois mois ; OpenBao pour la clé, que deux redémarrages changent ; une [restauration](deploy.md#a-restore-from-a-backup) décrite, et essayée sur le simulateur ([compte rendu](research/2026-12-29-restore-run.md)) | La copie de la base chez l'hébergeur n'a pas été essayée. Ce qui a changé depuis la sauvegarde est à refaire : liaisons terminées, listes d'autorisation, bridges créés ou supprimés | En staging, avant le pilote : [#248](https://github.com/linagora/twake-teams-connect/issues/248) |
| Un certificat ou un secret expire | Trente jours avant, la plateforme et le service de notification le disent chaque jour dans leurs journaux, une alerte part et la console montre la date. `scripts/setup-linagora-app.ps1` fait alors le successeur, ou le jour même après une fuite | Personne n'a encore suivi un renouvellement jusqu'au bout. Les certificats durent un an | Avant la généralisation, un renouvellement essayé une fois sur la plateforme de développement : [#553](https://github.com/linagora/twake-teams-connect/issues/553) |
| La plateforme a trop de droits sur l'annuaire | Elle n'y fait que deux lectures | Son accès les ouvre tous, tant que le déploiement de l'annuaire ne limite pas chaque service à ses routes, ce que son code permet | L'équipe de l'annuaire, avant la généralisation ([déploiement](deploy.md#the-console), étape 3) |
| Une dépendance vulnérable | `npm audit` bloque la CI ; l'image est analysée à chaque construction, puis chaque semaine ([#555](https://github.com/linagora/twake-teams-connect/issues/555)) ; peu de dépendances | Une faille sans correctif ne bloque rien. Deux failles d'une bibliothèque sont tolérées jusqu'au 2027-03-31, parce que le bridge n'appelle pas le code touché | Tenir la liste des versions que la production fait tourner, dès [#249](https://github.com/linagora/twake-teams-connect/issues/249) |

Un audit externe est une condition de la généralisation, pas du pilote ([décisions](decisions.md), 2026-12-17). Une revue de tout le code, faite par des agents le 2026-12-31, le prépare sans le remplacer : son [compte rendu](research/2026-12-31-code-review.md) dit ce qui tient, ce qu'elle a corrigé et ce qu'elle lui laisse.

## 5. Supervision

**Ce qui existe.** La plateforme et chaque bridge disent s'ils sont prêts et vivants. Ils comptent les messages par sens et par résultat, le temps que chacun met à traverser, les notifications, les liaisons actives ou rompues, les files d'attente, les ralentissements de Microsoft et les redémarrages. Prometheus lit le tout à une seule adresse, et le chart déclare les alertes, avec ce que chacune demande de faire ([deploy.md](deploy.md#the-metrics-and-the-alerts)). Un identifiant suit chaque message dans les journaux, et chaque changement garde son auteur. Sentry, quand son adresse est donnée, reçoit les erreurs, sans contenu ni donnée personnelle.

**Ce qui manque.** La collecte et les alertes sont éteintes tant que les réglages d'un environnement ne les demandent pas : à activer en staging, puis en production, avec la personne que chaque alerte prévient. Le temps de traversée, que le Lot 4 demande de mesurer ([#24](https://github.com/linagora/twake-teams-connect/issues/24)), n'a été relevé que sur le simulateur.

**Cibles à mesurer pendant le pilote.** L'agent les propose ; ce ne sont pas des engagements.

| Mesure | Cible |
|---|---|
| Temps de traversée d'un message, dans chaque sens | Moins de 5 secondes pour 95 % des messages |
| Messages en échec, limites annoncées exclues | Moins de 1 pour 1 000 |
| Messages perdus sans que personne ne soit prévenu | Aucun |
| Plateforme prête, en heures ouvrées | 99,5 % |
| Liaisons rompues, hors changement voulu par une politique | Moins d'une pour vingt personnes et par mois |
| Réponse à un incident, en heures ouvrées | Moins de quatre heures |
| Temps passé avec l'administrateur d'un tenant | Moins de trente minutes |

## 6. Exploitation

- **Qui.** Le mainteneur administre la plateforme, en heures ouvrées, sans astreinte. C'est une limite du pilote.
- **Mettre en service une organisation.** [deploy.md](deploy.md) décrit la première journée. L'administrateur de l'organisation gère ensuite sa liste et ses tenants dans Twake Pro, avec un [guide](admin-guide/fr/README.md) en français et en anglais.
- **Mettre à jour.** L'équipe de déploiement applique chaque version. La plateforme s'arrête puis repart, et avec elle tous les bridges ; les messages de l'intervalle passent à la reprise (T04).
- **Se relever.** Un bridge qui s'arrête, se bloque ou manque son démarrage repart seul. La panne de la plateforme arrête tous les bridges ([ADR 0009](adr/0009-run-each-sponsors-bridge-as-a-process-of-the-platform.md)). Une base perdue se restaure en cinq étapes ([deploy.md](deploy.md#a-restore-from-a-backup)).
- **Mettre fin.** Retirer une personne de la liste termine ses liaisons. Supprimer un bridge termine toutes les liaisons, retire ses enregistrements et supprime sa base, sans retour possible. Les messages copiés dans Twake Chat restent aux collaborateurs, ou sont supprimés si le commanditaire le demande ([déploiement](deploy.md#the-end-of-a-contract)).

**Capacité.** Mesuré sur la plateforme de dev le 2026-12-29 : la plateforme occupe 142 Mio, un bridge de deux liaisons 219 Mio, et sept connexions à Postgres à eux deux. La limite du chart, 4 Gio, laisse place à une douzaine de bridges.

**Un bridge de 200 liaisons**, la taille du cas 1, a été mesuré le 2026-12-30 sur le simulateur, avec un vrai Synapse et un vrai Postgres, sur un poste de travail. Il a occupé au plus 209 Mio, moins qu'un bridge qui vient de démarrer (269 Mio), et 29 connexions à Postgres.

| 200 messages, un par personne | Tous passés |
|---|---|
| Quatre par seconde, dans un sens puis dans l'autre | En moins d'une seconde chacun |
| Tous à la fois, de Teams vers Twake Chat | En 6 secondes |
| Tous à la fois, de Twake Chat vers Teams | En 14 secondes : le bridge espace ses envois pour rester sous les limites de Microsoft |
| Tous à la fois, juste après un redémarrage de 2 secondes | En 10 secondes |
| Tous à la fois, le premier jour : chacun ouvre un salon | En 40 secondes |

**Vingt personnes qui rouvrent dix discussions chacune au même moment**, avant de rendre leur licence, ont été mesurées de même le 2026-12-31. Les 200 discussions ont continué par les comptes invités en un peu plus de quatre minutes, sans arrêter les échanges des autres : la moitié de leurs messages sont passés en moins d'une seconde dans chaque sens, le plus lent en 17 secondes. Le bridge a occupé 133 Mio à la fin et 23 connexions à Postgres au plus.

**Postgres limite avant la mémoire.** OVHcloud accepte une centaine de connexions pour 4 Go de mémoire ([deploy.md](deploy.md#a-managed-postgres)) : trois bridges aussi chargés à la fois les prennent presque toutes. Le pilote n'en a qu'un ; prendre un plus gros serveur avant d'en réunir une dizaine.

Ces temps ne comptent ni ceux de Microsoft ni ceux du réseau : le pilote les mesure. Côté Microsoft, une application envoie 20 messages par seconde dans un tenant et un par seconde et par personne ([étude](feasibility.md), §4.10), loin de ce qu'écrivent 200 personnes.

## 7. Dépendances envers Microsoft

| Dépendance | Si elle change | Comment on le voit |
|---|---|---|
| Graph v1.0, sans aucune API bêta | Une version de l'adaptateur | La suite de contrat, lancée à la main par le mainteneur ([#493](https://github.com/linagora/twake-teams-connect/issues/493)) ; les échecs comptés |
| Des comportements observés contre la documentation : la liste des membres d'un groupe créé par un partenaire | Le salon annonce la limite, les messages continuent | Les refus comptés |
| Les limites de débit ([étude](feasibility.md), §4.10) | Des messages en retard, puis en échec après huit essais | Les ralentissements comptés |
| Les conditions d'utilisation des API et la gratuité des API Teams depuis le 2025-08-25 ([étude](feasibility.md), §4.11 et §4.13) | Le modèle entier à revoir | Une relecture à chaque trimestre, à prévoir |
| L'application Entra de LINAGORA et la vérification de son éditeur | Sans vérification, l'administrateur consent malgré un avertissement ; le pilote peut démarrer ainsi ([ADR 0010](adr/0010-one-verified-linagora-entra-app-for-every-sponsor.md)) | La page de consentement |
| Les politiques de chaque tenant | Des liaisons rompues ou impossibles | Les liaisons rompues, comptées ; l'avis reçu par la personne |

## 8. Licences évitées

Prix publics de Microsoft en France, hors taxes, par utilisateur et par mois, en paiement annuel. Un prix négocié change ces calculs.

**Cas 1, pour 200 collaborateurs.**

| Situation | Licences Teams | Coût public par an |
|---|---|---|
| Aujourd'hui : chacun garde un compte sous licence | 200 | 17 784 € HT |
| Dernier recours : N collaborateurs parlent à un partenaire qui refuse les comptes invités, ou se servent de Teams pour autre chose | N | 88,92 € HT chacun |
| Cible : tous les partenaires acceptent les comptes invités | 0 | 0 € |

Teams coûte 7,41 €, seul ([Microsoft Teams pour les grandes entreprises](https://www.microsoft.com/fr-fr/microsoft-teams/compare-microsoft-teams-enterprise-options), lue le 2026-12-29) comme dans une suite : Microsoft 365 E3 vaut 37,78 € avec Teams et 30,36 € sans, et E5 58,13 € et 50,71 € ([offres Microsoft 365 Entreprise](https://www.microsoft.com/fr-fr/microsoft-365/enterprise/microsoft-365-plans-and-pricing), lues le 2026-12-30).

**Cas 2, pour le personnel de terrain.** L'offre la moins chère qui lui donne Teams est Microsoft 365 F1, à 2,60 €, contre 2,16 € sans Teams ([offres pour le personnel de terrain](https://www.microsoft.com/fr-fr/microsoft-365/enterprise/frontline-plans-and-pricing), lues le 2026-12-30) : 31 200 € par an pour 1 000 personnes. Une personne qui garde F1 sans Teams, parce qu'elle se sert du reste de l'offre, n'évite que 0,44 € par mois, soit 5 280 € par an pour 1 000 personnes.

La trajectoire du cas 1 :

1. **Pilote.** Chacun garde sa licence. Les personnes du pilote se lient avec un compte invité partout où un partenaire l'accepte.
2. **Recensement.** Le pilote et les deux réponses du commanditaire disent combien de licences restent (§2.4).
3. **Bascule.** Les comptes invités remplacent les comptes sous licence, partenaire par partenaire. Chaque personne prévient ses partenaires de lui écrire dans la nouvelle discussion avant que sa licence parte.
4. **Retrait.** Les licences partent au renouvellement. Pour un contrat de type MCA, Microsoft ne laisse retirer des licences que dans les sept jours qui suivent un achat ou un renouvellement ([Buy or remove licenses](https://learn.microsoft.com/en-us/microsoft-365/commerce/buy-licenses), mise à jour le 2026-12-15, lue le 2026-12-29).

## 9. Coûts d'exploitation

Prix publics d'OVHcloud, hors taxes, lus le 2026-12-29 dans son [catalogue](https://api.ovh.com/1.0/order/catalog/public/cloud?ovhSubsidiary=FR) et sur sa page [PostgreSQL](https://www.ovhcloud.com/fr/public-cloud/postgresql/) : une instance `b3-8` (8 Go) à 0,0512 € l'heure, soit 37,38 € pour 730 heures ; un PostgreSQL de production à 69,28 € par nœud et par mois, avec deux nœuds et quatorze jours de sauvegardes.

| Hypothèse | Par mois | Par collaborateur, à 200 | Par collaborateur, à 20 |
|---|---|---|---|
| Une instance et un PostgreSQL pour la plateforme seule | 175,94 € | 0,88 € | 8,80 € |
| La part qu'elle réserve dans des serveurs partagés, comme prévu : 512 Mio de mémoire et sept connexions sur cent | environ 12 € | 0,06 € | 0,60 € |

À comparer aux 7,41 € d'une licence Teams. Le service de notification du cas 2 et son onglet réservent ensemble 288 Mio de mémoire : avec autant de connexions, leur part est du même ordre, environ 11 € par mois quel que soit le nombre de personnes. L'hébergement de Twake Chat lui-même n'est pas compté ici. Le Postgres de production est partagé : son offre exacte reste à confirmer par l'équipe de déploiement, avec la façon dont ses sauvegardes sont gardées trois mois, plus que les quatorze jours de cette offre.

Ce calcul laisse de côté la première dépense, le temps des personnes : exploitation, assistance, maintenance, et accompagnement de chaque administrateur de tenant. Le pilote le mesure. Aucun prix de vente n'entre dans ce dépôt ([décisions](decisions.md), 2026-12-17).

## 10. Maintenance

- **Le code.** Environ 52 000 lignes de TypeScript hors simulateur, 176 fichiers de tests, douze dépendances d'exécution pour le serveur. La CI rejoue les scénarios sur un vrai Synapse et un Microsoft simulé, en une demi-heure environ.
- **Ce que la CI ne voit pas.** Un changement chez Microsoft : seule la suite de contrat, lancée à la main sur de vrais tenants, le montre. À lancer avant chaque version de production.
- **Les dépendances sensibles.** Le SDK Matrix est le fork d'Element, choisi parce que l'original portait des failles ; huit avis d'`npm audit` sont tolérés, avec leur raison, dans `.github/tolerated-advisories`.
- **Les personnes.** Un seul mainteneur, aidé d'un agent. Une seconde personne qui sait exploiter et corriger est une condition de la généralisation ; [une page](second-operator.md) l'y prépare en une journée environ.
- **La licence du code.** Le dépôt n'a pas de fichier `LICENSE` : il attend la vérification des dépendances face à l'AGPL-3.0 et la validation de LINAGORA. À régler avant de livrer le bridge hors de LINAGORA.

## 11. Limites que le pilote accepte

- Un premier 1:1 avec une personne d'un autre tenant, vue seulement par un compte sous licence, ne s'ouvre pas depuis Twake Chat ([#76](https://github.com/linagora/twake-teams-connect/issues/76)).
- Un groupe créé depuis Twake Chat avec des personnes de plusieurs tenants n'est pas garanti tant que [#18](https://github.com/linagora/twake-teams-connect/issues/18) et [#20](https://github.com/linagora/twake-teams-connect/issues/20) ne l'ont pas essayé ; le créer dans Teams fonctionne.
- Un fichier GIF passe comme une image, ou comme une adresse au-delà de 3 Mo vers Teams ; aucun essai n'a montré s'il s'y anime, ni ce que devient un GIF choisi dans Teams ([#80](https://github.com/linagora/twake-teams-connect/issues/80)). Un sondage de Twake Chat arrive dans Teams sous forme de texte, avec sa question et ses choix, sans les votes ([#120](https://github.com/linagora/twake-teams-connect/issues/120)). Un texte et sa pièce jointe, envoyés ensemble dans Teams, arrivent en deux messages ([#121](https://github.com/linagora/twake-teams-connect/issues/121)).
- La mise en forme du texte, les autocollants, les localisations, les cartes de Teams et les messages antérieurs à l'historique récent ne passent pas : le bot le dit à l'ouverture de chaque salon.
- Les salons portail ne sont pas chiffrés de bout en bout ([ADR 0003](adr/0003-unencrypted-portal-rooms-created-by-the-bridge.md)).
- Pas d'astreinte (§6).

Des limites listées le 2026-12-17, [#98](https://github.com/linagora/twake-teams-connect/issues/98) et [#213](https://github.com/linagora/twake-teams-connect/issues/213) sont levées. Des tickets prévus avant le pilote, [#37](https://github.com/linagora/twake-teams-connect/issues/37), [#73](https://github.com/linagora/twake-teams-connect/issues/73) et [#15](https://github.com/linagora/twake-teams-connect/issues/15) sont faits.

## 12. Risques contractuels

| Risque | Position |
|---|---|
| Faire quitter une offre de Microsoft avec ses API, sans l'accord du client (clause 3(b)(3)) | Condition commune : l'accord du commanditaire, dans le contrat de service (§1) |
| Redistribuer ou copier des données de Graph (clauses 3(b)(4) et 3(b)(14)) | Ouvert : un juriste le lit avant le pilote (§1). Le risque pris le 2026-12-04 valait pour construire et essayer le bridge |
| Contourner le besoin d'une licence (clause 3(b)(13)) | Ouvert, sans arrêter le pilote, où chacun garde sa licence. L'avis d'un juriste vient avant de rendre la première, et aucune offre ne promet d'ici là d'en supprimer |
| Garder des données sans politique de conservation (clauses 5(a) à 5(d)) | Les durées sont fixées, et dites dans le guide des administrateurs (§4.3) |
| La portée des engagements européens pour des lectures en parallèle d'une messagerie concurrente (paragraphe 14(b)) | Condition commune : la lecture d'un juriste, à la charge de LINAGORA (§1) |
| Microsoft change ses conditions, ou retire une API | Non maîtrisable. LINAGORA arrête de facturer le jour même, et [rend les messages copiés](deploy.md#when-microsoft-cuts-the-access). Le commanditaire peut revenir à ses licences tant qu'il ne les a pas rendues : raison de plus pour attendre la fin du pilote |
| Un partenaire refuse que ses messages soient copiés dans Twake Chat | Son administrateur consent, ou non. Le bot annonce le bridge dans chaque salon de Twake Chat ; dans Teams, rien ne l'annonce |

## 13. Ce qui décidera la généralisation

1. Les mesures du pilote, face aux cibles du §5.
2. Le quatrième verdict, avec l'avis du juriste et les réponses du commanditaire (§2.4).
3. Un audit externe, et l'écart [#553](https://github.com/linagora/twake-teams-connect/issues/553) fermé.
4. Une seconde personne capable d'exploiter la plateforme, et la décision d'une astreinte ou non.
