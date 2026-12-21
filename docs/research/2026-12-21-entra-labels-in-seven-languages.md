# The names of the Microsoft Entra admin center's pages and buttons, in seven languages

The connection page of the platform sends a tenant admin through the Microsoft Entra admin center (require the assignment, assign accounts, invite guest accounts). What does Microsoft call each page and button in German, Spanish, Italian, Russian and Vietnamese, so that the page names what the admin sees (#351)? Read on 2026-12-21 on learn.microsoft.com, in each language's pages, with `curl` and the page's own metadata (`updated_at`, `ms.date`).

## What was read

Each page was read in `en-us`, `fr-fr`, `de-de`, `es-es`, `it-it`, `ru-ru` and `vi-vn`, at `https://learn.microsoft.com/<locale>/<path>`. All answered 200.

| Path | English title | `ms.date` | English `updated_at` | Other languages `updated_at` |
| ---- | ------------- | --------- | -------------------- | ---------------------------- |
| `entra/identity/enterprise-apps/assign-user-or-group-access-portal` | Manage users and groups assignment to an application | 2026-04-01 | 2026-12-07 | 2026-12-09 |
| `entra/identity/enterprise-apps/application-properties` | Properties of an enterprise application | 2026-10-20 | 2026-12-07 | 2026-12-09 |
| `entra/identity/enterprise-apps/add-application-portal-assign-users` | Quickstart: Create and assign a user account | 2025-03-21 | 2026-02-19 | 2026-12-08 |
| `entra/identity/enterprise-apps/grant-admin-consent` | Grant tenant-wide admin consent to an application | 2025-03-25 | 2026-12-07 | 2026-12-09 |
| `entra/identity/enterprise-apps/what-is-access-management` | Manage access to apps | 2024-08-25 | 2026-12-07 | 2026-12-09 |
| `entra/external-id/add-users-administrator` | Add B2B collaboration users | 2026-03-20 | 2026-12-08 | 2026-12-09 |
| `entra/external-id/what-is-b2b` | What is Microsoft Entra B2B collaboration? | 2026-04-24 | 2026-04-25 | 2026-12-08 |
| `entra/external-id/allow-deny-list` | Allow or block invitations | 2026-04-24 | 2026-08-14 | 2026-12-08 (not read in Vietnamese) |
| `entra/fundamentals/how-to-find-tenant` | How to find your tenant ID | 2025-01-14 | 2026-04-09 | 2026-12-08 |
| `microsoftteams/guest-access` | Guest access in Microsoft Teams | 2026-07-16 | 2026-12-09 | 2026-12-10 |

## Vietnamese: no source, so English

The Vietnamese pages (`vi-vn`) answer 200 with Vietnamese navigation around an English article: every title is the English one, and the steps name the pages and buttons in English ("Users and groups", "Add user/group"). Microsoft gives no Vietnamese name for them, so the Vietnamese texts name them in English alone, as the decision of 2026-12-21 has it where no source gives them (docs/decisions.md). The word tenant stays tenant for the same reason.

## What the other languages call them

The labels are those of the steps the pages give, in bold. "Assignment required?" is the property's heading on the Properties page, and the portal's own option ends with a question mark in English, as the French text of the platform already writes it.

| English | German | Spanish | Italian | Russian | French (docs) |
| ------- | ------ | ------- | ------- | ------- | ------------- |
| Microsoft Entra admin center | Microsoft Entra Admin Center | Centro de administración de Microsoft Entra | interfaccia di amministrazione di Microsoft Entra | Центр администрирования Microsoft Entra | Centre d’administration Microsoft Entra |
| Enterprise applications | Unternehmensanwendungen | Aplicaciones empresariales | Applicazioni aziendali | Корпоративные приложения | Applications d’entreprise |
| Properties | Eigenschaften | Propiedades | Proprietà | Свойства | Propriétés |
| Assignment required | Zuweisung erforderlich | Asignación necesaria | Assegnazione richiesta | Требуется задание | Affectation requise |
| Users and groups | Benutzer und Gruppen | Usuarios y grupos | Utenti e gruppi | Пользователи и группы | Utilisateurs et groupes |
| Add user/group | Benutzer/Gruppe hinzufügen | Agregar usuario o grupo | Aggiungi utente/gruppo | Добавить пользователя или группу | Ajouter un utilisateur/groupe |
| Assign | Zuweisen | Asignar | Assegna | Назначить | Attribuer |
| Users | Benutzer | Usuarios | Utenti | Пользователи | Utilisateurs |
| New user | Neuer Benutzer | Nuevo usuario | Nuovo utente | Новый пользователь | Nouvel utilisateur |
| Invite external user | Externe Benutzer einladen | Invitar usuario externo | Invitare utente esterno | Пригласить внешнего пользователя | Inviter un utilisateur externe |

Where the pages of a language disagree with themselves:

- Italian: the admin center is "interfaccia di amministrazione di Microsoft Entra" in 13 of the 14 mentions read and "centro amministrativo di Microsoft Entra" in one, and the assignment pane is "Aggiungi utenti/gruppo" on the assign page and "Aggiungi utente/gruppo" on the quickstart. The texts use the first name and the singular, which is the English button's.
- Russian: the property is "Требуется задание" on the Properties page, which is the heading Microsoft gives; the texts quote it, with the English label in brackets, so that an admin whose portal says otherwise still finds the option.
- German and French, for Enterprise applications: the pages keep the English path "Enterprise apps" in some steps and give "Unternehmensanwendungen" and "Applications d’entreprise" in others.

## What they call the words around them

| English | German | Spanish | Italian | Russian | Source page |
| ------- | ------ | ------- | ------- | ------- | ----------- |
| tenant | Mandant | inquilino | tenant | арендатор | `how-to-find-tenant` titles |
| home tenant | Heimatmandant | inquilino de origen | tenant di origine | домашний арендатор | `what-is-b2b` |
| guest account | Gastkonto | cuenta de invitado | account guest | гостевая учетная запись | `guest-access` |
| allow list | Zulassungsliste | lista de permitidos | elenco di elementi consentiti | список разрешений | `allow-deny-list` |
| admin consent | Administratoreinwilligung | consentimiento del administrador | consenso amministratore | согласие администратора | `grant-admin-consent` |
| team (in Teams) | Team | equipo | team | команда | `guest-access` |

Findings that are not changes:

- Russian says tenant two ways. The titles of the find-tenant and grant-consent pages say "арендатор", their text and the portal's field say "клиент" ("Идентификатор клиента"), and the Properties page says "домашний клиент" for the home tenant. The texts use "арендатор", which Microsoft also uses and which does not read as the client of an application.
- French documentation says "locataire" for tenant and "tenant d’accueil" is the platform's own term. The French texts keep "tenant", as before.
- Current English documentation writes "Enterprise apps" in the navigation path of the assign page and "Enterprise applications" for the pane; the existing English and French texts of the platform say "Enterprise applications". The texts do not change.
- The statement of the existing texts that a guest may wait up to 12 hours before Teams works for them is in `microsoftteams/guest-access` in every language read: "it can take up to 12 hours for them to have access" (English), "jusqu’à 12 heures" (French), "bis zu 12 Stunden" (German), "hasta 12 horas" (Spanish), "fino a 12 ore" (Italian), "до 12 часов" (Russian). The new languages translate it.
