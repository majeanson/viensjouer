# Voice and copy rules

How Viens jouer's text is checked so it doesn't read as AI-written. Most of it
is drafted with Claude; readers notice the tells (em dashes, "X, never Y",
"seamless", "au cœur de") within a sentence. The house style (French first,
"tu", plain words, icons instead of emoji) is in CLAUDE.md; this file is the
lint.

## Two checks

- `functions/_lib/copyRules.test.ts` (in `npm test`): the dictionaries have no
  dead key, no em dash, no emoji.
- `npm run lint:copy` runs [Vale](https://vale.sh) over every reader string and
  reports file, line and key. CI runs it in `ci.yml` and fails on any error or
  warning. Besides the dictionaries (`FR` / `EN`, `FR_MORE` / `EN_MORE`,
  `PRIVACY_*`, `WHY_*`), it reads the emails (`pick(lang, fr, en)` in
  `functions/_lib/mailCopy.ts`) and every `lang === 'fr' ? … : …` ternary.

Text in any other shape (a bare string in a component or a server error) isn't
checked by either: put it in a dictionary, or keep it to the same rules by hand.

## Setup

- **Vale 3.28.1** (same as CI): `winget install --id errata-ai.Vale --version
  3.28.1 --exact`, then `winget pin add --id errata-ai.Vale --version 3.28.1`.
  Or point `VALE_BIN` at a Vale binary.
- **Parser:** the script needs the TypeScript 5 API and this repo is on
  TypeScript 7, so it pins `typescript-api` (an alias of `typescript@5`).
- `node scripts/copy-lint.mjs --only mailCopy,FR.home` checks some files or
  keys; `--json` for tooling. Suggestions print but never fail.
- `scripts/copy-lint.mjs` and `.vale/styles` come from marc-portal and are
  shared by Marc's apps: change only `DIRS`, `SKIP` and `VERBATIM` at the top
  of the script.

## The rules in one table

| Rule | Level | Example | Instead |
|---|---|---|---|
| `Portal.Dash` | error | `Pas d’envoi en mode essai — copie le lien.` | `Pas d’envoi en mode essai : copie le lien.` Ranges like `1–4` pass. |
| `AiTells.NeverTag` | warning | `a reminder, never a nag` | `a reminder, not a nag` |
| `PortalEN.*` | error / warning | `seamless`, `when it comes to` | Say the plain thing |
| `PortalFR.Tics` | warning | `au cœur de`, `sans effort` | Dis la chose simplement |
| `PortalFR.OQLF` | warning | `checklist`, `bug`, `meeting` | `liste`, `bogue`, `réunion` |

## Conventions

- **No em dashes** in anything a person reads, emails and server messages
  included. A label and its value take a colon; an aside takes parentheses.
  Emails sign off with the name alone (`Viens jouer`, or the host's name).
- **Every English revision gets a French one** that follows the same rules.

## Status

- 2026-12-06: every reader string passes with 0 errors and 0 warnings; the CI
  gate is on.
