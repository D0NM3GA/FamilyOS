<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Privacy and naming

This repository must be safe to publish as open source at any time: nothing in it may teach a
stranger about the family that runs it.

- **The app is FamilyOS, and each family makes its copy its own** (Settings → Make it yours:
  the name, colors, reward word, mascot and icon, on `Household`). Never write a product or
  family name, or the reward word, into UI copy: server code uses `getFamilyLook`,
  `getAppName` and `getRewardWords` (`lib/household-settings.ts`); client components
  `useAppName()`, `useRewardWords()`, `<RewardWord>` and `<Wordmark>`
  (`components/family-look.tsx`). Help text can just say "the app". Anything that leaves the
  server for an outside service (User-Agent headers, Sentry, ids inside files, the icon
  renderer's fonts) uses `PRODUCT_NAME` from `lib/app-name.ts`, never the family's choices.
- **No real personal details anywhere**: code, comments, tests, fixtures, seeds, docs, commit
  messages, branch names, PR titles and bodies. That means no real names (family, friends,
  teachers, doctors), emails, domains, phone numbers, street, town or region, schools,
  employers, banks, utilities or local businesses tied to the family, account numbers, health
  details, or amounts from real accounts.
- **Use the made-up family** for examples, fixtures and demo data: Dad, Mom, Grandma, Grandpa,
  kids Ivy and Max, contacts with the surname Parker (or Example), `example.com` / `.example` /
  `.test` addresses, `(555) 010-xxxx` phone numbers. Credit decisions to "the owner" ("owner's
  call, Phase 12"), not to a person.
- **Real values live in `.env` or the database only**: the first admin comes from
  `SEED_ADMIN_*`, outside-service contacts from `CONTACT_EMAIL`, the app name from Settings.
- **Run `npm run privacy:check` before every commit and pull request** and fix every hit. It
  checks files, the branch name, unpushed commits and the git identity against
  `.git/info/privacy-terms`, the family's own term list, which is never committed. Never
  copy a term from that list into the repo, a commit or a PR. Commit with the GitHub noreply
  address, not a personal one.
- **No hidden characters in source.** Zero-width, soft-hyphen, bidi and byte-order-mark
  characters go in as backslash-u escapes, never raw; `privacy:check` flags raw ones. File
  tools can turn a typed escape into the raw character, so check after writing one.

# Pull requests

- **Every PR against `main` opens with auto-merge on, and with Auto-fix on** (the owner's standing
  instruction): `main`'s required checks are the gate, so a green PR merges itself. GitHub refuses
  auto-merge on a PR that's already green; merge that one directly.
- **Never turn auto-merge on for a PR with another base.** Only `main` has required checks, so it
  would merge at once.

# Forms

- **A server action's submit button is `SubmitButton`** (`components/submit.tsx`): it's
  disabled while the form is busy, so a double tap can't run the action twice. A plain
  submit button only in a form that posts to a URL, or when its own `disabled` reads the
  form's pending state (`useActionState`).
- **A refused save keeps what was typed.** React resets a form after any action that doesn't
  throw, so a form whose action returns `{ error }` uses `useKeptActionState`
  (`components/keep-typed.ts`) instead of `useActionState`, with its ref on the `<form>`.
- **Destructive actions ask first, in place** (the owner's call): `ConfirmSubmit` in a form,
  `ConfirmAction` outside one. `lib/forms-guard.test.ts` enforces both; a deliberate one-tap
  exception goes in its list with the reason.

# Settings screens

- **Lists show only what can be changed** (the owner's call). No "Always on" or "Always
  here" rows or badges: leave fixed items out (Settings → Apps doesn't list Home, People,
  Data or Settings), or, when an item can still be edited but not removed, keep it without a
  badge. If someone might wonder where something went, say it once in the page's intro.
  Note each such call in docs/BUILD.md and the README.


# Guides

- **Keep docs/guides current** (the owner's call): when a phase changes what admins or the
  family do or see, update `docs/guides/admin.md` and `docs/guides/family.md` in the same
  pull request. They follow the privacy rules above: the made-up Parker family, `example.com`,
  and "the app", never a product or family name.

# Writing

The owner's call (2026-12-14). Applies to pull request titles and descriptions, commit
messages, the README, everything in `docs/`, code comments, and replies to the owner.

- **State facts.** Say what changed, where (file, setting, table, page) and why. Give versions,
  numbers, dates and file paths rather than describing them.
- **No opinion or feeling words.** Leave out words that judge or reassure instead of inform:
  "just", "simply", "only a small", "safe", "careful", "clean", "nice", "proves", "of course".
  When a claim needs support, give the evidence: a test, a command and its result, or a source.
- **No narration.** Don't describe how the work went ("I noticed", "it turns out", "first I
  tried"). Describe the result.
- **Plain language.** Short sentences in the active voice. Explain a technical term the first
  time it appears, or use a common word. No metaphors or informal phrases ("rides on", "where
  it belongs", "without anyone watching").
- **Real names.** Refer to a file, test, setting or job by its name (`lib/deploy-guard.test.ts`),
  not a nickname ("the guard").
- **Pull request descriptions** use these sections in this order, leaving out empty ones:
  - `## What changed`: one bullet per change, starting with the file or area.
  - `## Why`: the reason, with its source when there is one.
  - `## How it was checked`: each command or test run and its result, for example
    "`npm test`: 2302 passed".
  - `## After merge`: steps someone has to do by hand.
- **Dated notes** (README "Dependencies", docs/BUILD.md) give the date, what changed (from and
  to), why, and the files involved.
- The family and admin guides (`docs/guides/`) are written for the family: plain and friendly,
  still factual, no internal file names.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
