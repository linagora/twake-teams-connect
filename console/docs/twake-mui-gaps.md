# What twake-mui, twake-icons and twake-oidc lack, and what the console does meanwhile

Each gap names what the console needs, what it uses meanwhile and where, and what the library would have to change. Read on 2026-12-20, at `@linagora/twake-mui` 23.5.1, `@linagora/twake-icons` 3.5.0 and `@linagora/twake-oidc` 1.4.2.

## The primary and error colors fail WCAG 2.1 AA

- **Need**: text and buttons in the primary color that axe's `color-contrast` accepts (4.5:1 for text, WCAG 2.1 level AA, RGAA 3.2).
- **Found**: `primary.main` is `Primary[600]`, `#0a84ff`, which makes 3.4:1 on the page's `#f3f6f9` and 3.7:1 on white. The outlined button of the sign-out failed axe on the first run.
- **Meanwhile**: `src/ds/ThemeProvider/ThemeProvider.tsx` passes twake-mui's `palette` option, which sets `Primary[600]` to the ramp's next step, `Primary[700]`, `#006bd8`: 4.7:1 on the page, 5.1:1 on white, and 5.1:1 for white text on it.
- **Found, as well**: `error.main` is `Error[600]`, `#ff3347`, which makes 3.3:1 on the page and 3.6:1 on white. The label and the message of a field with a problem failed axe in the Organizations journey.
- **Meanwhile, as well**: the same option sets `Error[600]` to `Error[700]`, `#d32c3c`: 4.6:1 on the page and 5.0:1 on white.
- **Upstream**: twake-ui moves its `primary.main` and `error.main` to steps that pass, or offers a theme that does.

## The secondary text color fails WCAG 2.1 AA

- **Need**: the column headings of a table and the secondary lines of a screen in a color that axe's `color-contrast` accepts (4.5:1 for text).
- **Found**: `text.secondary` is the ink `Grey[900]`, `#424244`, at 64 % of its opacity (`lib/makePalette.js`), and the table's heading and body cells take it (`lib/overrides.js`): 3.5:1 on the page's `#f3f6f9` and 3.6:1 on white. The Organizations table's headings failed axe on the first run.
- **Meanwhile**: `src/ds/ThemeProvider/ThemeProvider.tsx` passes twake-mui's `themeOptions`, which set the light scheme's `text.secondary` to the same ink at 76 %: 4.8:1 on the page and 5.0:1 on white.
- **Upstream**: twake-ui raises its `text.secondary`, or offers a theme that does.

## The colored chips fail WCAG 2.1 AA

- **Need**: a label that says a state in words, in a color that backs it up, whose text axe's `color-contrast` accepts.
- **Found**: an outlined `Chip` of `color="success"` writes its text in `success.main`, `#00c853`, which makes 2.1:1 on the page's `#f3f6f9`; the warning's `#ff8f00` makes 2.1:1 too. The first run of the Organizations journey failed on them.
- **Meanwhile**: `src/ds/StatusChip/StatusChip.tsx` writes the text in a dark step of the ramp (`Success[800]`, `Warning[900]`, `Error[800]`) on a pale step of it: 8.1:1, 6.6:1 and 5.5:1 on their own background.
- **Upstream**: twake-ui's colored chips take a text color that passes, or offer a status chip.

## twake-icons adds a style element with no nonce

- **Need**: icons under a content security policy that lets styles in by nonce alone (`style-src 'self' 'nonce-…'`).
- **Found**: importing `Icon` runs `dist/Icon/styles.js`, which creates a `<style>` element with the icons' rules and appends it to the head, with no nonce. The browser blocks it ("Applying inline style violates the following Content Security Policy directive"), and twake-mui's own theme imports `Icon` (`lib/overrides.js`), so that no application of twake-mui avoids it.
- **Meanwhile**: `rsbuild.config.ts` gives that one module no content (`build/empty-loader.mjs`), and `src/app/twake-icons.css` holds its four rules.
- **Upstream**: `Icon` brings its rules as a stylesheet, or takes a nonce.

## No link that skips to the content

- **Need**: a link, hidden until the keyboard reaches it, that goes to the main content (WCAG 2.4.1, RGAA 12.7).
- **Meanwhile**: `src/ds/SkipLink/SkipLink.tsx`.
- **Upstream**: a `SkipLink` in twake-mui, or one in `Layout`.

## Two main landmarks in `Layout`

- **Need**: one `main` landmark in a page (WCAG 1.3.1).
- **Found**: `Main` renders a `<main>`, and `Content` a `<div role="main">`, so that the two together, as the standard's layout asks, hold two (`dist/components/Layout/Main.js` and `Content.js`).
- **Meanwhile**: `src/ds/AppShell/AppShell.tsx` holds a `<header>`, a `<nav>` and one `<main>`, which takes the focus when the route changes.
- **Upstream**: `Content` renders a plain `div`.

## A navigation link that is not a link

- **Need**: the entries of a navigation announced as links, the current one marked `aria-current="page"`.
- **Found**: `NavLink` and `NavLinkBase` render a `<div role="button" tabindex="0">`, and `ListItemButton` is not typed as an overridable component, so that `component={NavLink}` of react-router does not type-check.
- **Meanwhile**: `src/ds/NavigationLink/NavigationLink.tsx` renders MUI's `ListItemButton` as an `<a>`, with the address and the click its caller's router gives.
- **Upstream**: a navigation item that renders a link, and a `ListItemButton` that takes a `component`.

## No table of records that scrolls where the keyboard reaches

- **Need**: a data table that keeps its columns on a screen too narrow for them, where the person scrolls the table and not the page (WCAG 1.4.10 lets a data table scroll in two dimensions), and where the keyboard reaches what scrolls (WCAG 2.1.1, axe's `scrollable-region-focusable`), on a surface of its own with a line between its rows.
- **Found**: MUI's `TableContainer`, which twake-mui re-exports, scrolls sideways but takes no focus and has no label; twake-mui's table cells (`lib/overrides.js`) have no line and take the page's background, so that a list sits on the page with nothing between its rows.
- **Meanwhile**: `src/ds/DataTable/DataTable.tsx`: a white surface, a labelled region that takes the focus, the cells' padding, line and text, and a last column for the rows' actions that keeps to one line.
- **Upstream**: a table of records with a surface, a heading row, a column of actions and a region that scrolls and takes the focus.

## The shared sign-in does not refresh its tokens

- **Need**: a session that outlives the access token's hour without the person signing in again (the standard's section 8 asks for a refresh before expiry and on 401, shared by concurrent calls).
- **Found**: `@linagora/twake-oidc` keeps the access token in memory and has no refresh: no call of `dist/` names one. A page that stays open past the token's end gets 401 from the platform.
- **Meanwhile**: the console answers a 401 with the page that says the session ended and offers to sign in again (`src/ui/screens/SessionEndedScreen.tsx`), which the SSO answers at once while its session lasts. It does not send the person to the SSO by itself, as the package's `redirectOnUnauthorized` would: a platform that refuses a token the SSO still gives would loop. A section that holds a form a person fills over an hour will lose it, until the package refreshes.
- **Upstream**: a refresh in the package, shared by concurrent calls and falling back to the SSO only when it fails.

## The shared sign-out goes to `/` when the SSO does not answer

- **Need**: a sign-out that ends in the console's own page when the SSO is down.
- **Found**: `logOut()` discovers the SSO's end-session endpoint first. When that fails, it logs the error, drops the tokens and goes to `/` (`dist/oidc.js`), where the platform's public listener answers not found.
- **Meanwhile**: nothing: the person is signed out of the console in every tab and their access token is revoked at the platform, while their session at the SSO lasts until it ends. The console's `signOut` use case cannot see the failure, since the package does not throw it.
- **Upstream**: `logOut()` goes to the post-logout redirect URI whatever the discovery says, or throws.

## A checkbox's input takes no `data-testid` as a literal

- **Need**: a `data-testid` on a checkbox's `<input>`, which the journeys read, with a ref and a click handler, through the slot MUI 9 gives for it.
- **Found**: `Checkbox`'s `slotProps.input` is typed as the input's HTML attributes, which have no `data-*` keys, so that an object literal with `'data-testid'` is an excess property and does not type-check, where a JSX attribute of the same name does.
- **Meanwhile**: `makeInputProps` in `src/ui/sections/allowlist/EntryFormFields.tsx` builds the object with a type that holds the key.
- **Upstream**: the slot props take `data-*` attributes, as JSX attributes do.

## No titled block, and a list row that cuts its text

- **Need**: a framed block with a heading and a line that says what it shows, as a region named by its heading, and a list row that holds a name, a line of details and labels at its end, whose text wraps where it must instead of being cut.
- **Found**: twake-mui has no such block. Its `ListItemText` cuts its lines with an ellipsis by default (`ellipsis`), which hides a long address on a narrow screen, and a label beside it drops under the text as soon as the text is long.
- **Meanwhile**: `src/ds/Panel/Panel.tsx` and `src/ds/DetailRow/DetailRow.tsx`.
- **Upstream**: a `Panel`, or `Card` with a titled header and a region role, and a list row with an aside, in twake-mui.

## No plain block that opens, and a row with a block under it

- **Need**: a line in a list row that opens a few paragraphs under it, on the row's whole width and with no frame of its own, which the keyboard and assistive technology know as a button that expands a region.
- **Found**: twake-mui re-exports MUI's `Accordion` and gives it a card of its own: a shadow and a border, a margin of 16 px below, a summary 56 px high in bold capitals on the page's background (`dist/lib/overrides.js` of 23.5.1, `MuiAccordion` and `MuiAccordionSummary`). A row of a list that holds one would hold a card in a card, and the theme leaves no prop that takes the frame off. `DetailRow` has no place under its text for a block of the row's whole width.
- **Meanwhile**: `src/ds/Disclosure/Disclosure.tsx`, the browser's own details and summary, and a `footer` of `src/ds/DetailRow/DetailRow.tsx`, which puts a block under the row's text on its whole width.
- **Upstream**: a flat variant of `Accordion`, with no shadow, border or margin and a summary in the text's size, and a list row with a footer.
