# AI Agent Guidelines — dashboard-frontend

Guidelines for AI coding assistants working in this package. Repo-wide rules (commits, pre-commit
checks, license regeneration, git workflow, error handling, TypeScript rules, import aliases,
copyright headers) live in the root `AGENTS.md` — they apply here too and are not repeated.

## Package facts

- React 18, TypeScript strict mode, Redux Toolkit (wired with `connect` HOCs, not RTK hooks),
  PatternFly React **6.4** (`@patternfly/react-core`, `-icons`, `-table`, all `^6.4.0`).
- The code is fully on v6 token names (no `--pf-v5-*` anywhere).
- **Version caveat:** patternfly.org documents release 6.7.0. Features shown on the site may not
  exist in our installed 6.4.0 — verify against `node_modules/@patternfly/react-*` before using.
  Example: the `RhUiAi*` AI icon set documented at
  <https://www.patternfly.org/ai/guidelines/iconography> is **not present in 6.4.0** (verified
  2026-12-19); the installed icon package ships only legacy Font Awesome icons.

## Commands

From the package directory (or `yarn workspace @eclipse-che/dashboard-frontend <script>` from the
root):

- `yarn test` — Jest + React Testing Library; run targeted with `--testPathPatterns "<Component>"`.
- `yarn lint:check` / `lint:fix` — ESLint + `tsc --noEmit`.
- `yarn format:check` / `format:fix` — Prettier.
- `yarn stylelint` / `stylelint:fix` — lints `src/**/*.css` with `stylelint-config-standard` +
  `stylelint-config-clean-order` (see CSS section).

## Architecture

- **`src/routes/index.tsx`** — react-router route table over a `ROUTE` enum; each route maps to a
  container in `src/containers/*`.
- **`src/containers/*`** — Redux wiring (`connect`/`mapStateToProps`) and data fetching; no PF
  rendering.
- **`src/pages/*`** — PatternFly rendering only.
- **`src/Layout/index.tsx`** — the PF6 `Page` skeleton: `masthead` (`Layout/Header`), `sidebar`
  (`Layout/Sidebar`, `isManagedSidebar`), `SkipToContent` targeting `#main-content`. The sidebar
  hides on IDE/factory loader routes via `ToggleBarsContext`. New pages render inside this layout
  as `PageSection`s — do not build a second page chrome.
- **Styling:** CSS Modules colocated with components (64 `.module.css` files). Two global files:
  `src/app.css` (global styles) and `src/overrides.css` (the **designated** home for PatternFly
  overrides with `!important` and dark-theme re-tinting — do not scatter `!important` elsewhere).
- PatternFly base styles are imported exactly once, in `src/index.tsx`
  (`@patternfly/react-core/dist/styles/base.css`). Never import component CSS again — it
  duplicates stylesheets.
- URL is state where practical: list views sync view/tab selection to query params
  (see `pages/WorkspacesList`).

## Component style

- Existing code is dominated by class components with `connect` (297 files). **New code uses
  function components + hooks** (the direction of `Layout`, `ThemeContext`, status components).
  Do not rewrite existing class components as part of unrelated work.
- Prefer named imports from `@patternfly/react-core` / `-icons` / `-table`. Icons are imported
  individually (`import { CheckCircleIcon } from '@patternfly/react-icons'`).

## PatternFly 6 conventions

Verified against patternfly.org (2026-12-19). Canonical pages:
<https://www.patternfly.org/foundations-and-styles/design-tokens/overview>,
<https://www.patternfly.org/foundations-and-styles/theming>,
<https://www.patternfly.org/get-started/develop>.

### Tokens

- Three layers: palette → base → semantic. **Use semantic tokens** (`--pf-t--global--*`);
  base tokens only as fallback; **never** palette tokens (`--pf-t--color--blue--50` — values are
  not theme-consistent) and **never** hard-coded hex. Existing palette-token use is limited to
  `src/components/Workspace/Status/getStatusIcon.tsx`; do not extend that pattern.
- Naming, general-to-specific, double-hyphen segments:
  `--pf-t--[scope]--[component]--[property]--[concept]--[variant]--[state]`
  (e.g. `--pf-t--global--icon--color--status--warning--default`).
- Status colors: `--pf-t--global--color--status--{success,danger,warning,info,custom}--default`;
  for icons use the `--icon--color--status--*` variants.

### Theming

- Light/dark swap via `.pf-v6-theme-dark` on `<html>`; both token sets ship, standard components
  adapt automatically. Test custom components in **both** themes.
- This package uses two complementary mechanisms: CSS `html.pf-v6-theme-dark` selectors
  (`overrides.css`, `app.css`) and JS `useTheme()` from `src/contexts/ThemeContext`
  (`isDarkTheme`, localStorage-backed LIGHT/DARK/AUTO). Use the JS hook when a value must reach
  inline styles; prefer CSS selectors otherwise.
- Override PatternFly styling by setting **component variables**
  (e.g. `--pf-v6-c-button--m-primary--BackgroundColor`), not `background-color` directly.

### Typography, spacing, icons

- Fonts are Red Hat Display/Text/Mono; scale via `--pf-t--global--font--size--{heading--h1..|
body--{lg,default,sm}}`. Components handle their own text (`Content`, `Title` with `size`
  decoupled from heading level); don't restyle what a component already sizes.
- Spacing via `--pf-t--global--spacer--{xs,sm,md,lg,xl,2xl,3xl,4xl}` (0.25–5rem) or
  `.pf-v6-u-{m,p}{t,r,b,x,y}-<size>` utilities; prefer a component's built-in padding first.
- v5→v6 renames to not reintroduce: `Text` → `Content`, `Chip` → `Label`, `Tile` → `Card`.

### Components to reach for

- Page skeleton and section props: see Architecture above; `PageSection` supports `variant`,
  `isWidthLimited`, `hasOverflowScroll` (requires `aria-label`).
- **Tables:** only the composable API from `@patternfly/react-table`
  (`Table > Thead/Tr/Th > Tbody/Tr/Td`). The config-based Table is deprecated. Every `Td` needs
  `dataLabel` (mobile view); sorting via `sort` prop + `ISortBy`; row kebab actions via
  `ActionsColumn` with `menuAppendTo`; filtering/pagination are composed around the table with
  `Toolbar`/`ToolbarFilter`/`Pagination`, not part of it. Reference implementations in this
  package: `pages/UserPreferences/ContainerRegistriesTab`, `BackupsTable`.
- **States:** loading → `Skeleton`; empty → `EmptyState` + `EmptyStateBody` +
  `EmptyStateFooter` ("no results" pattern includes a clear-filters action); errors → `Alert`
  (`variant`, `isInline`; `AlertGroup isToast` **requires** `isLiveRegion`).
- **Modals:** drive with `isOpen`, never conditional rendering (breaks animation). Dropdowns
  inside modals need `popperProps appendTo` set to the modal's `focusTrapId`.
- **Selects:** composable `Select` + `MenuToggle`; single-select is `role="listbox"`, checkbox
  multi-select is `role="menu"` + `hasCheckbox` (this package adds explicit `onKeyDown` per
  option — see Accessibility).
- **Reusable wrappers exist — use before inventing:** `CheTooltip` (`components/CheTooltip`,
  wraps PF `Tooltip`), `TagLabel`, `BackupStatusBadge`, `BulkSelector`, `MemoryLimitField`/
  `CpuLimitField`, `AiSelector`, `EditorSelector`.
- **Status → color mapping:** follow `BackupStatusBadge` — `Record<Status, LabelProps['color']>`
  plus a `Record<Status, string>` label map; render with PF `Label` + `Icon` + `CheTooltip`
  (reference: `components/Workspace/Status`, `components/BackupStatusBadge`).

### Content and terminology

PatternFly content design (<https://www.patternfly.org/content-design/grammar/terminology>):
**Add** (into a container) vs **Create** (new thing); **Remove** vs **Delete** (destructive);
**Edit** (never Modify/Change); **Log in** (verb) vs **login** (noun); never "Please"; write out
"e.g./i.e./etc."; `--` for unavailable data. Error messages follow Description (what happened) +
Reason (why) + Resolution (how to fix), never blame the user, always give a next step
(<https://www.patternfly.org/content-design/writing-guides/error-messages>).

## Accessibility

Rules moved here from the repo's Claude rules (kept verbatim) plus PatternFly's consumer duties
(<https://www.patternfly.org/accessibility/develop>):

- Icon hover color: `var(--pf-t--global--icon--color--subtle)` default,
  `var(--pf-t--global--text--color--link--default)` on hover.
- Tooltip `<a>` link colors: inverse background — use dark tokens in light theme, light tokens in
  dark theme (see the tooltip CSS module).
- Keyboard toggle for `Switch`: wrap in `<div onKeyDown>` and handle Enter (and Space).
- Keyboard selection in `Select`/`SelectOption` with `hasCheckbox`: add explicit `onKeyDown` on
  each `SelectOption`.
- `ErrorReporter` overlay: `position: fixed; inset: 0; z-index: 9999`.
- Error `<pre>` blocks: `max-width: 100%; overflow-x: auto`.
- PatternFly components are accessible but do not guarantee an accessible product. Our duties,
  already in place — keep them: skip-to-content (in `Layout`), unique `aria-label` per nav
  region/`Tabs` set, `aria-hidden="true"` on decorative icons, `aria-label` on icon-only buttons,
  labels on every form field, focus kept in modals/popovers.
- Announce dynamic status changes through the `useAnnounceOnChange` hook
  (`components/WorkspaceProgress/StepTitle/useAnnounceOnChange.ts`) — it feeds an aria-live
  queue and skips mount/empty announcements; used by status labels today.
- Tests: colocated `__tests__/*.spec.tsx` using the shared `getComponentRenderer` mock helper
  (`src/services/__mocks__/getComponentRenderer`).

## CSS conventions

Moved from the repo's Claude rules — also enforced by `stylelint-config-clean-order`:

- Property groups in order: **Layout** (`position`, `z-index`, `overflow*`, `display`, `flex-*`,
  `grid-*`) → **Box/Size** (`box-sizing`, `width`/`min-*`/`max-*`, `height`, `margin`, `padding`)
  → **Typography** (`font-*`, `color`, `text-*`, `word-break`, `white-space`, `line-height`) →
  **Visual** (`background*`, `border*`, `border-radius`, `box-shadow`) → **Animation**
  (`transition`, `animation`).
- Empty lines **between groups** when a rule has ≥5 properties; **no** empty lines within a group.
- Escaping a CSS module to style PatternFly internals: `:global(.pf-v6-c-label__content)::before`
  pattern (see `components/TagLabel/index.module.css`); `:global` is allowlisted in
  `.stylelintrc.js` (package root).

## AI features

From <https://www.patternfly.org/ai/overview> and its guidelines pages (fetched 2026-12-19):

- **No AI-specific colors or tokens.** AI features use the standard status palette; do not
  color-code AI, do not use gradients to signal AI.
- **Transparency is mandatory for AI-generated content:** one visual indicator (icon) **plus** one
  verbal indicator ("with AI" text or a disclosure). Wording and Alert variants are specified at
  <https://www.patternfly.org/ai/guidelines/transparency-notices>. Raw terminal/TUI output of an
  agent is tool output, closer to logs — the transparency notice applies to any agent-produced
  _summary_ we render, not to the terminal stream itself.
- **Icons:** the `RhUiAi*` set is the only sanctioned AI iconography, and it is **not available at
  our installed 6.4.0** (verified). Until `@patternfly/react-icons` is upgraded, do not fake AI
  icons; never invent sparkle/brain/robot imagery (robots are chatbot-only), never use sparkle to
  mean "new".
- **Streaming:** never silently delete partial output; replace it with an explicit message and show
  a system message when generation is blocked
  (<https://www.patternfly.org/ai/guidelines/conversation-design>) — applies directly to terminal
  stream failure handling.
- Adding an AI feature triggers Red Hat internal reviews (AI Assessment, PIA) — see
  <https://www.patternfly.org/ai/guidelines/legal-requirements>; design guidance does not replace
  them.

## Tooling for agents

- PatternFly MCP server (docs search + context): `claude mcp add patternfly-mcp -s user --
npx -y @patternfly/patternfly-mcp@latest`
- AI Helpers plugins (PatternFly-aware review for Claude Code):
  `claude plugins marketplace add rh-uxd/ai-helpers` then
  `claude plugins install patternfly@uxd-ai-helpers`.

## References

- PatternFly get started / develop: <https://www.patternfly.org/get-started/develop>
- Design tokens: <https://www.patternfly.org/foundations-and-styles/design-tokens/overview>
- Theming / dark theme: <https://www.patternfly.org/foundations-and-styles/theming>
- Colors, typography, spacers, iconography: under <https://www.patternfly.org/foundations-and-styles/>
- Components: <https://www.patternfly.org/components/overview>
- Accessibility: <https://www.patternfly.org/accessibility/develop>
- AI guidelines: <https://www.patternfly.org/ai/overview>
