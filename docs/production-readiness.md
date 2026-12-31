# Bilan avant le pilote

État au 2026-12-30. Ce bilan dit si un pilote du bridge peut ouvrir, ce qui reste à faire avant, et ce que le service rapporte. Le **commanditaire** est l'organisation à qui LINAGORA vend le service. Les preuves et le détail technique sont dans l'[annexe](production-readiness-annex.md) : on peut décider sans la lire.

## 1. Quatre décisions

| Périmètre | Décision proposée | Ce qui manque encore |
|---|---|---|
| Discussions à deux | **Ouvrir le pilote** (Conditional Go) | Rien de plus : une personne non autorisée, même invitée, est restée hors des salons |
| Discussions de groupe | **Ouvrir le pilote** (Conditional Go) | Créer depuis Twake Chat un groupe de plusieurs tenants |
| Échanges entre tenants | **Ouvrir le pilote** (Conditional Go) | Rien de plus : une même personne a échangé dans deux tenants à la fois |
| Retrait des licences Teams | **Attendre** la fin du pilote | L'avis d'un juriste sur les comptes invités, les mesures du pilote et deux réponses du commanditaire (§5). L'essai est fait : sans sa licence, une personne a gardé ses échanges |

Le mainteneur a accepté les trois premières le 2026-12-30. Le pilote compte quelques collaborateurs, qui gardent leur licence Teams jusqu'à la quatrième.

## 2. Ce qui reste à faire avant d'ouvrir

Le commanditaire achète un service : il signe une fois et fait un geste. Le reste revient à LINAGORA.

| Qui | Quoi |
|---|---|
| Le commanditaire | Signer le contrat de service. Il contient son accord pour passer de Teams à Twake Chat, que Microsoft exige, et l'annexe RGPD |
| Le commanditaire | Faire ouvrir une URL de connexion par l'administrateur de son tenant Microsoft. Chaque partenaire en fait autant |
| LINAGORA | Faire relire par un juriste ce contrat et, face aux conditions de Microsoft, la copie des messages dans Twake Chat |
| LINAGORA | Faire l'essai du §1 |
| LINAGORA | Mettre la plateforme en production, après un essai complet en préproduction |

## 3. Ce que le service rapporte

Prix publics de Microsoft en France, hors taxes, lus le 2026-12-30.

| | Cas 1 : des collaborateurs quittent Teams et gardent leurs partenaires | Cas 2 : le personnel de terrain passe sur Twake Chat, les managers restent sur Teams |
|---|---|---|
| Licence Teams évitée | 7,41 € par personne et par mois | 2,60 € par personne et par mois, ou 0,44 € si elle garde le reste de son offre Microsoft |
| Sur un an | 17 784 € pour 200 personnes | 31 200 € pour 1 000 personnes, ou 5 280 € |
| À partir de quand | Le renouvellement des licences, après le pilote | Le renouvellement des licences, ou l'ouverture du service si elles ne sont pas encore achetées |
| Ce que le commanditaire paie à la place | Twake, et le bridge pour chaque collaborateur lié | Twake pour chaque personne, managers compris |

Pour LINAGORA, héberger le bridge ou l'onglet coûte une douzaine d'euros par mois et par service ; la dépense est le temps des personnes. L'hébergement de Twake Chat n'est pas compté ici. Le gain net du commanditaire et celui de LINAGORA dépendent du prix de vente, qui n'entre pas dans ce dépôt.

## 4. Ce que le pilote accepte

- **Des limites.** La mise en forme, les votes des sondages et les autocollants ne passent pas. Tant que son essai n'est pas fait, un groupe de plusieurs tenants se crée dans Teams. Les salons reliés à Teams ne sont pas chiffrés de bout en bout.
- **Une dépendance à Microsoft**, qui peut changer ses API ou ses conditions, ou juger qu'un compte invité sert à éviter une licence. Les licences Teams restent donc en place pendant le pilote.
- **Un conteneur partagé.** Un bridge piraté ne lit pas les secrets des autres ([ADR 0015](adr/0015-close-each-process-of-the-platforms-container-to-the-others.md)), mais il peut les arrêter : le pilote en réunit très peu.
- **Une seule personne** pour exploiter et corriger, en heures ouvrées.

## 5. Ce qui décidera de la suite

1. **Généraliser**, si les mesures du pilote atteignent leurs [cibles](production-readiness-annex.md#5-supervision), si un audit externe, isolation des bridges comprise, est passé et si une seconde personne sait exploiter la plateforme.
2. **Rendre les licences Teams**, partenaire par partenaire, une fois qu'un juriste a confirmé qu'un compte invité suffit ; d'ici là, aucune offre ne promet d'en supprimer. Le pilote montre quels partenaires acceptent les comptes invités. Le commanditaire dit qui se sert encore de Teams pour autre chose, et quand son contrat se renouvelle.
