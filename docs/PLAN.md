# FamilyOS plan

> The public version of the project plan: where FamilyOS is going and what's decided. What
> each phase actually built is in [docs/BUILD.md](BUILD.md). FamilyOS is a
> non-commercial family app; each family names its own copy in Settings.

## Vision

A HubSpot-style "CRM for the family": one app for chores, groceries, contacts and staying in
touch, calendars, finances, school, vehicle maintenance and medication tracking. It started
with three modules (People, Chores, Groceries) and grew one module at a time, as smaller
sub-apps (in the style of the Microsoft 365 admin center) that share one set of data.

**Guiding principle: copy someone else's homework.** Features aren't invented from scratch.
The app ports proven data models, recurrence logic and UX from established open-source
projects and known-good commercial UIs, re-expressed in its own stack.

## Locked decisions

### Stack and design

| Decision | Choice |
|---|---|
| Starting modules | People Hub, Chores, Groceries |
| Stack | Next.js 16 (App Router) + TypeScript, Tailwind v4, Postgres 17 + Prisma 7, all in Docker |
| UI reference | HubSpot CRM: top search bar, left icon rail, record pages with an info card, a tabbed activity column and a rail of related records |
| Design direction | Warm and family-friendly (rounded type, warm grays, a terracotta accent), with motion and a small mascot; light and dark themes |
| Chores homework source | [Donetick](https://github.com/donetick/donetick): recurrence engine, assignment rotation, points, adaptive scheduling |
| Groceries homework source | [Grocy](https://github.com/grocy/grocy): shopping list, product, quantity unit and store data model |

Grocy is PHP and Donetick is Go, so their backends can't be vendored into a Next.js app. What
the app takes is **schemas, recurrence rules, API shapes and UX flows**, ported to TypeScript.

The chore engine is deliberately generic: medication doses ride the same recurring-task engine.
Vehicles have their own model, since mileage isn't knowable in advance the way a date is.

### Security model

- **Sign-in through trusted libraries, never home-made.** Better Auth handles Microsoft Entra
  ID, any one OIDC provider, and passkeys. A first-run setup makes the first admin with a
  passkey, for whoever has the one-time setup code from the server, since most families won't
  have SSO.
- **Kids don't need accounts.** A Netflix-style profile picker with a PIN inside a grown-up's
  household session. PINs are hashed with Argon2id (explicit settings, rehashed on login).
- **Roles live in Entra for Microsoft users.** Entra app roles (Admin, Adult) arrive as token
  claims and are never set in the app's own UI. Conditional Access decides who can reach the
  app at all, so there's no app-level email allowlist. Instead of SCIM, the app asks Microsoft
  Graph every half hour who's assigned, so a removal in Entra takes effect.
- **A "fresh sign-in" is enforced by Entra**: a Conditional Access policy with sign-in frequency
  "Every time" plus MFA (needs Entra ID P1). Sensitive pages (money jars, passkeys, invites)
  ask for a sign-in from the last few minutes.
- **Only through Cloudflare Access in production.** The app checks the Access token on every
  request and fails closed. A break-glass local entrance, off unless switched on from the
  server and loud when it is, covers a Cloudflare outage.
- **Sessions last 30 days, then sign in again**, matching Access's monthly session.
- **Secrets never in code or the database in plaintext.** Integration tokens and server keys are
  encrypted at rest with a key from the environment; a family's private money jars are sealed.
- **A nonce-based Content-Security-Policy**, database-backed rate limits, strict security
  headers, and a guard test that every destructive action asks first.
- **Least data leaves the house.** Error monitoring (Sentry) sends no PII, no replays, and an
  opaque person id only.
- **Kids never see money.** A family jar is shared among grown-ups by default; surprises, other
  grown-ups' own jars and kids' data are private. Admins can back up everything, sealed jars
  included.

### Microsoft 365 integration

One Microsoft Graph integration covers mail, calendar, contacts, Teams and the Entra checks.

| Service | Role | Integration path |
|---|---|---|
| Entra ID | Grown-up SSO and roles | Better Auth's Microsoft provider, re-keyed on Entra's `oid` |
| Exchange | Family email | Graph `Mail.Read`: recent mail on People records, order and receipt emails into money jars |
| Outlook calendar | Family calendar | Graph read for the Home calendar (each Microsoft grown-up picks their own); a "Family" calendar the app writes dates into |
| Teams | Alerts | Teams-first alerts, with email and phone push as other channels |
| Google Calendar | Existing family calendar | Read through Graph only, because it is already synced into Outlook |
| Google Voice | Family number and contacts | No official API: texting stays manual (deep links). Contacts come from Google Contacts in Phase 8.5 |

### Self-hosting

- **Hosted privately at home**: a Debian VM running Docker on a Proxmox host, reached from
  anywhere through a Cloudflare Tunnel (no router ports opened) with Cloudflare Access in
  front.
- Settings in one locked-down host file outside the repository; nightly `pg_dump` backups kept
  14 days on the host and copied to a NAS, with a restore drill every few months.
- **The hostname is permanent**: passkeys are bound to it. It lives only in the host settings
  file and Cloudflare, never in the repository.
- Dev and production stay as close as possible: the same image runs the browser tests in CI.
- **Nothing goes live, and no real family data goes in, until the security phase (42) is
  done.**

### How the work runs

Each phase goes scope → independent scope review → build and verify → independent
implementation review → fixes → one pull request, merged when the owner says so. A phase that
changes what admins or the family see also updates the guides in `docs/guides/`.

## Roadmap

Status: **merged** (on `main`), **next**, **later**, **waiting** (on the owner's call),
**tabled** (until the owner says it's time).

### Foundation and first modules

| Phase | What | Status |
|---|---|---|
| 0 | App shell, schema (household, unified person, accounts, kid profiles), sign-in | merged |
| 1 | People Hub: record pages, index, last-contacted tracking, interaction log | merged |
| 2 | Chores: the generic recurring-task engine, board, points ledger | merged |
| 3 | Groceries: products, units, stores, a phone-first shopping list | merged |
| 4 | Microsoft 365 pass: calendar on Home, recent emails on People | merged |
| 4.5 | Foundation hardening; roles from Entra app-role claims | merged |
| 5 | Meds on the task engine, multi-dose schedules | merged |
| 6 | Vehicle maintenance, due by mileage or time | merged |
| — | Dark mode | merged |
| 7 | Cross-domain foundation: household settings, global search, activity feed | merged |
| 8 | People: stale contacts, relationships, member summary card | merged |
| 8.5 | Google Contacts sync, one-way pull | waiting |
| 9 | Meds: medication stock and refills, prescriber and pharmacy, RxTerms autocomplete | merged |
| 10 | Groceries: product groups, staples auto-suggest, barcode add | merged |
| 10.5 | Barcode camera scanning (zxing-wasm, self-hosted) | merged |
| 11 | Chores: weather-sensitive chores, milestones, rewards shop | merged |
| 12 | Vehicles: fill-ups and MPG, cost of ownership, NHTSA recall alerts | merged |
| 12.5 | Vehicle supplies catalog that counts stock down | merged |
| 13 | Print views (shopping list, fridge chore chart, meds, people, vehicle) | merged |
| 14 | Next.js security upgrade | merged |
| 15 | Sentry error and performance monitoring, scrubbed | merged |
| 16 | Exports: per-domain CSVs and a versioned household backup | merged |
| 16.5 | Restore from backup (replace the household, admin only) | merged |
| 17 | Calendar write-back to a "Family" Outlook calendar | merged |
| 18 | School: student profiles, teachers, forms, homework and grades | merged |
| 18.5 | School calendar feeds (iCal, SSRF-guarded) | merged |

### The family-facing app

| Phase | What | Status |
|---|---|---|
| 19 | Sticker Book shell: the look, navigation, the app's name | merged |
| 19.5 | Big buttons view and mascot moments | merged |
| 20 | Sticker Store: kids spend what they earn | merged |
| 21–21.6 | Alert channels: Teams, email, central Teams alerts, phone push | merged |
| 22 | Groceries: one add box, item sheet, Pantry | merged |
| 23 | Groceries: Shop view (check-offs queue offline) and kid picks | merged |
| 24 | Receipt prices (Azure AI Document Intelligence) | merged |
| 25 | Money jars: accounts, bank feeds, statement import, one reconciler | merged |
| 26 | Money jars: categories, budget, bills, grocery trips | merged |
| 27 | Loop-closers and surprises | merged |
| 28–28.5 | Per-person backups with sealed jars, and restoring them | merged |
| 29 | Order emails into money jars | merged |
| 30 | Shared-jar polish and a jar Teams chat | merged |
| 31 | Saving up with goals, and what's coming up | merged |
| 32 | Safe to spend until payday | merged |
| 33 | Spending trends | merged |
| 34 | Net worth: daily balances plus hand-entered home, car and loan values | merged |
| 35 | Make it yours: name, colors, reward word, mascot, icon | merged |
| 36 | Apps on and off | merged |
| 37 | Editable store sections and money categories | merged |

### Polish, sign-in and going live

| Phase | What | Status |
|---|---|---|
| — | Privacy pass: no family details in the code; `npm run privacy:check` | merged |
| 38 | Sharp edges: confirm in place, no double submits, a guard test | merged |
| 39 | Performance: query counts, loading screens, icon caching | merged |
| 40 | Sign-in: Better Auth, passkeys, invites, admin care of sign-ins, any OIDC, Entra checks | merged |
| 41 | CI and browser tests on every pull request, weekly supply-chain checks | merged |
| 43 | Production container and HTTPS through a tunnel | merged |
| 42 | Security: CSP with nonces, database rate limits, Access check, restore drill, break-glass | merged |
| 45 | Settings hub, guided setup, home location without coordinates | merged |
| 46 | Publish the tested image; the server pulls it instead of building | merged |
| 47 | The pet: a digital pet with a room, toys, petting and mini-games, and a hidden bonus for chores | built |
| 44 | Polish: accessibility checks on every page, Shop list without signal | merged |
| — | Kids' allowance | waiting |
| — | Go live on the home server | tabled |
| — | Remove the dev sign-in (just before going live) | tabled |
| — | LMS connector (Canvas or Google Classroom) | waiting |
| 48 | Slim the migrate image to Prisma's CLI | merged |
| 49 | The household's timezone in every date calculation | merged |
| 50 | Teams without Power Automate: the app's own Teams bot, a jar chat picked from a list | merged |
| 51 | Find the school calendar from the school's web address | merged |
| 52 | Statement imports that work out their own columns | merged |
| 53 | Smaller setup fixes: VIN, bank feeds, alert mailbox, Entra role link | merged |
| 54 | The pet's fun pass: growing-up moments, juice, collection book, tricks | merged |
| 55 | The pet's daily surprises and sound | next |
| 56 | The pet: tap the egg open, drag things around the room (and 56.1, tighter hitboxes) | merged |
| 57 | Dropdowns that look like the app: styled native, a styled list, custom pickers where earned | built |

### Phases 42–45 in brief

- **Phase 42 — Security.** Dependencies brought up past known critical advisories; a per-request
  nonce Content-Security-Policy; Better Auth's rate limits moved to the database so they survive
  a restart; the Cloudflare Access token checked on every request (fails closed); a scripted
  restore drill into a throwaway stack; and a break-glass entrance for a Cloudflare outage.
- **Phase 43 — Production container.** A pinned multi-stage, non-root, read-only image; a
  production compose file (database, one-shot migrations, app, tunnel) with Docker secrets; a
  run book for updates, rollbacks and backups; and CI that runs the browser tests against the
  production image.
- **Phase 44 — Polish.** WCAG 2.2 AA as the target, with axe checks on every page in both themes
  and layouts, plus fixes (skip link, one `<main>` per page, focus handling, linked form
  errors). The Shop list opens without signal from a cached copy that expires after 7 days and
  is cleared on sign-out.
- **Phase 45 — Settings hub and guided setup.** Settings as grouped tiles that show their
  state; a walkthrough right after first-run setup and a "Finish setting up" checklist; home
  location from the device or a ZIP code (rounded to about a kilometer, looked up offline);
  phone-alert keys and the timezone set up without editing the server's settings.

## Current state

Everything through Phase 46, Phase 48 (the migrate image cut from 2.26 GB to about 690 MB) and
Phase 49 (the household's timezone everywhere) Phase 50 (Teams through the family's own Teams
app, no Power Automate) Phase 51 (finding the school calendar from its website) and Phase 52
(statement CSVs that work out their own columns) are merged to `main` (2026-10-23). The project
moved to this public repository the same day (one clean commit; the earlier history is archived
privately). `main` takes changes only through pull requests: a ruleset requires the three CI
jobs and the container check, and a pull request merges itself once they pass. Every merge to
`main` publishes the tested app and migrate images (`ghcr.io/d0nm3ga/familyos`, `…-migrate`,
public, tagged `sha-<commit>`, with signed provenance).

**Tabled until the owner says it's time (2026-10-23):** going live (the server, Cloudflare
Tunnel and Access, the pinned version, backups and break-glass, following
`docs/guides/admin.md`, then entering the real family) and, with it, removing the dev sign-in.
The database still holds test data only.

**The remaining engineering work:** Phase 57 (dropdowns that look like the app, scoped
2026-10-29). Otherwise what's left waits on a decision (below) or on going live; the pet's
Phase 55 is its own track.

The decisions waiting on the owner are under "Open items".

## Phase 46 — scope (publish the tested image, 2026-10-23)

**The owner's call:** after the move to a public repository, CI publishes the production image
it has just tested, and the home server pulls that image instead of building its own. The
server then runs exactly what passed, and an update or a rollback is "pull this version".
Fable's scope review (2026-10-23) is folded in.

### 46.1 — Publish only what passed

- On a push to `main`, after *Production image and browser tests* passes, a separate job pushes
  the app image (`run` stage) and the migration image (`migrate` stage) to GitHub's container
  registry: `ghcr.io/<owner>/familyos` and `ghcr.io/<owner>/familyos-migrate`, with the owner
  lowercased (registry names must be lowercase; the account name isn't).
- **The tested bytes, not a rebuild:** after the container test and the break-glass rehearsal
  (which reuses the same images), the test job saves both images by name into one archive
  (`docker save`, shared layers stored once, kept one day); the publish job loads and pushes
  them. Only the publish job can write to the registry (`packages: write`, `id-token: write`,
  `attestations: write`, `contents: read`), and it runs no npm install, no build and no tests,
  so no dependency's code ever runs with a token that can publish.
- **Tags:** `sha-<full commit>` (never moves; matches `git rev-parse HEAD` on the server) and
  `main` (the latest). The commit lives in the tag and the provenance record, not in the image:
  the Dockerfile carries only fixed labels (`org.opencontainers.image.source` pointing at the
  repository, which links the package to it, and the licence).
- **Provenance:** a GitHub attestation action signs, for each pushed digest, which workflow and
  commit built it, and stores the record in the registry next to the image. Attest first, then
  move `main`.
- **Order:** each push to main is a concurrency group of its own (only pull request runs cancel
  each other), so no merge's run is cancelled or dropped and every commit on main gets its `sha-`
  image; the publish job moves `main` only if its commit is still the branch's head, so a slow
  run can't point `main` back at an older commit.
- Pull requests never publish.

### 46.2 — Nothing about one family in a public image

- **Sentry's address moves from build time to run time, under a new name.** Today
  `NEXT_PUBLIC_SENTRY_DSN` is a build argument, and Next inlines `NEXT_PUBLIC_*` into both the
  browser and the server code at build time, so a published image would carry one family's
  Sentry project (or, built without it, ignore the setting at run time). It becomes
  `SENTRY_DSN` in the settings file, read only on the server: the server's Sentry setup and the
  script policy read it per request, and the root layout puts it on the page
  (`<html data-sentry-dsn>`), where the browser's Sentry setup reads it. Shared Sentry options
  take the DSN as a parameter instead of one module-level constant. A clean rename: the docs
  and the example settings say to rename the line (no install uses it yet).
- The Dockerfile has no family-specific build argument (`NODE_IMAGE`, the base image pin,
  stays). `scripts/container-test.sh` builds with a decoy `NEXT_PUBLIC_SENTRY_DSN` in the
  environment (proving compose forwards nothing from the build machine) and checks that no
  Sentry ingest address appears in the image's code and its environment has no `NEXT_PUBLIC_`
  value; the guard test checks `.dockerignore` keeps settings files out of the build context.
- A guard test reads the Dockerfile, the compose files and the workflow: no `NEXT_PUBLIC_`
  build argument, no `build.args`, the publish job's permissions exactly as above, and every
  action pinned to a full commit SHA from `actions/`.

### 46.3 — Deploy from the registry

- `docker-compose.prod.yml` names images only: `app` and `migrate` use
  `${FAMILYOS_IMAGE:-ghcr.io/<owner>/familyos}:${FAMILYOS_VERSION:-main}` and
  `…familyos-migrate` at the same version (the two never differ). With no `build:` in the file,
  a failed pull (a typo in the version, the registry down) is an error, never a quiet local
  build under the release's name. Building stays possible through an override file,
  `docker-compose.build.yml`, which the CI stack and a build on the server add with `-f`.
- **Update:** set `FAMILYOS_VERSION` to the new `sha-…` tag in a one-line `.env` beside the
  compose file (compose reads it for every command, the cron scripts included; `.dockerignore`
  keeps it out of any build; unset is an error, never `main`), move the checkout
  to the same commit (compose, the break-glass and backup scripts and the Caddy file come from
  it), then `docker compose pull` and `up -d`. **Roll back:** the previous tag, same steps.
  Checking provenance: `gh attestation verify` on the pulled digest (from any machine with `gh`;
  the README says how, and to compare it with the digest the server pulled).
- **First deploy:** the package's visibility (below), then the same steps; the old locally built
  images can be pruned.

### 46.4 — The break-glass build warning

- `lib/security/break-glass.ts` reads its state file with a path the bundler can't know, so
  Turbopack traces the whole project into the standalone server: every source file, the
  README and the compose files end up in the image (and on a dev machine, `.env` in the local
  build). The read uses `process.getBuiltinModule("node:fs/promises")`, which the bundler
  doesn't trace (a Next import hint doesn't apply to file reads). Done when the warning is gone,
  the middleware's traced project files drop to near zero, and `scripts/break-glass-test.sh`
  still passes.

### The owner's answers (2026-10-23)

1. **Package visibility: public.** The server pulls with no credentials; the image holds only the
   public code. (GitHub can't make a package private again once it's public.)
2. **The server runs a pinned version:** a `sha-…` tag, changed on purpose to update or roll
   back; `main` is never what the server follows.

### Checks

- Lint, types, unit (the guard test), database and browser tests; the container test with the
  decoy check; the break-glass rehearsal; the publish job on the merge to `main`, then pulling
  the published images and verifying their provenance; the privacy check.

### Not in this phase

- Automatic deploys to the server (a watcher that pulls new images): the owner updates by hand.
- CodeQL code scanning: a repository setting (Settings → Code security), no code needed.
- Images for other CPU types: CI builds for x86-64, as the server runs; a Mac builds its own.

## Phase 47 — scope (the pet, 2026-10-23)

**The owner's calls (2026-10-23):** a digital pet for the kids, just for fun. It keeps the
heart of a Tamagotchi (care over time: hunger, happiness, poop, sickness, discipline, life
stages, care mistakes that shape the adult, and death from neglect), with **artistic
liberty** past that: a room the pet lives in and the kid decorates, toys it plays with, petting,
and real mini-games instead of left-or-right. The animations are simple but alive, better than
an LCD. It is **completely separate from points, stickers and the Store**: it never reads or
writes `PointsLedger`, and nothing in it costs anything in the real world. **Finishing a chore
quietly brings the pet a gift**, an extra that is never a cost, never taken back, and never
announced. That's an easter egg the kids discover on their own: the Chores app never mentions
the pet, and the pet never mentions chores. The clock runs only during **care hours**, so a
school day can't kill a pet. When a pet dies, a **memory book** keeps it and a new egg is ready
right away (owner's picks).

Five parts, in this order, each its own commit series; one pull request. A Fable scope review
goes here before building. The play part (47.3) is the biggest; if it runs long, the last two
mini-games move to a Phase 47 rather than holding up the rest.

### 47.1 — The simulation (pure, no database)

- **`lib/pet/sim.ts`**: `advance(state, from, to, careHours, timeZone)` returns the new state
  and what happened along the way (pooped, got sick, called for attention, grew, died). It's a
  pure function of its inputs: random events come from a seeded generator (pet id + tick
  number), so advancing the same span always gives the same answer, however it's split up.
  The server advances the pet lazily whenever it's viewed or cared for. No cron, no timers.
- **Meters:** hunger, fun and energy (0–100, shown as 4 hearts or a bar with words), discipline,
  weight, and a hidden **bond** that grows with every kind of care and play and never goes down.
  Hunger and fun drop during care hours. Energy drops with play and refills with naps. Meals fill
  hunger, snacks fill fun but add weight, and too many snacks make the pet sick. Bond unlocks
  tricks and changes how the pet greets its kid.
- **Poop and mess:** poop appears on the clock, and a messy room (uncleaned poop, toys
  everywhere) raises the odds of getting sick. **Sickness** is shown as a sad, green-faced pet
  with a thermometer. Medicine cures it, sometimes needing two doses. Sickness left too long
  causes death.
- **Attention calls:** when a meter empties or the pet is sick, it calls. Answering within the
  window (15 care-minutes) is care. Missing it is a **care mistake**. Some calls are fake
  (fussing while full and happy), and a gentle "No" raises discipline. Ignoring a fake call is
  a discipline mistake.
- **Stages:** egg (hatches in about 5 minutes; tapping it makes it wobble), baby (about 1
  care-hour), child (about 1 care-day), teen (about 3 care-days), then adult. The grown-up form
  is picked from care mistakes, discipline and bond. Each species has two child, three teen and
  four adult forms, from scruffy to splendid.
- **Death:** too many hours with empty meters, sickness left untreated past its limit, or old
  age (adult lifespan of about 10–20 care-days, longer with good care; owner's question 1).
- **Care hours:** one setting per household, with weekday and weekend windows in the household
  timezone. Defaults are 7–8am and 3–8pm on weekdays and 8am–8pm on weekends (owner's question
  2). Outside them, the pet is asleep: its meters freeze, and visiting shows it asleep with a
  night light on.
- **What the pet does on its own** (`lib/pet/behavior.ts`, pure): a small weighted chooser
  picks the next idle behavior from its state and the room: wander, sit, look at the kid, nap
  in its bed when tired, play with a toy left out, sniff a decoration, stare out the window,
  dance when happy, sulk when bored. Seeded and tested like the sim, so "it went and napped in
  its bed" comes from its state, not a coin flip in the UI.
- **Personality:** set at hatch from the seed: a favorite toy, a favorite food, a favorite
  petting spot, and one quirk (sleepy, bouncy, shy or show-off) that weights its behaviors.
  Kids discover these by playing, and nothing on screen lists them up front. They show up in
  the stats page once noticed (the first time the favorite is used).

### 47.2 — Data, the room and the pet

- **Models:** `Pet` (person, species, name, stage, form, personality, state as typed columns,
  `lastAdvancedAt`, `seed`, `bornAt`), `PetItem` (things the pet owns: kind (food, toy, decor,
  wearable, charm), item id, used or not, and where it's placed in the room),
  `PetGift` (one row per gift: `instanceId` **unique**, `personId`, `grantedAt`, `itemId`),
  `PetPlay` (the last time each mini-game paid out, for its cooldown) and `PetMemorial` (name,
  species, final form, age, cause in kid-gentle words, dates). One live `Pet` per person.
  Losing a pet writes its memorial and deletes the live row in one transaction. Items stay with
  the kid, so the next pet moves into the same decorated room. All rows belong to the household
  and are covered by the backup (optional fields, so old backups still restore), with
  `lib/backup/coverage.test.ts` updated.
- **Server actions** (`app/(app)/pet/actions.ts`): `hatch`, `feed`, `clean`, `medicine`,
  `sayNo`, `pet` (one petting session), `playWithToy`, `finishGame`, `placeItem`, `wear`,
  `useItem`, `rename`. Each one loads the active profile's own pet (never one picked by an id
  from the client), advances it to now, applies the action and saves under an optimistic
  `lastAdvancedAt` guard, so two tabs can't double-feed. Input goes through zod. Form buttons
  use `SubmitButton`. Games and petting call actions directly.
- **The room:** a side-on room drawn in SVG, with a floor, a back wall, a window and slots for
  furniture. It has a bed, a food bowl, a toy box and a rug from the start.
  - **The window shows the real day:** sky color from the household clock (morning, day, dusk,
    night), and today's weather from `getDailyForecast` (`lib/weather.ts`, already cached) as
    rain, snow, clouds or sun, when home is set. It falls back to a clear sky when it isn't. The
    pet reacts: it watches the rain, and its ears perk up at snow. This is the one place the
    pet uses the rest of the app's data, and it's display only.
  - **Seasons:** the window and a small wall decoration change with the month (leaves, snow,
    flowers, sun). They're picked by date, with no holiday-specific content.
  - **Decorating:** a "Decorate" mode shows the room's slots (wall, floor left, floor right,
    shelf, window sill). Tap a slot, then pick a decoration the pet owns to put there, or move
    one. It works by tap, not drag, so it's easy on phones and with a keyboard. Decorations
    change the room, and some change behavior: a cushion becomes a second nap spot, a plant
    makes it calmer, and a lamp keeps it company at night.
  - **Mess shows:** poop and toys left out stay where they are until cleaned or put away.
- **Animation, simple but alive:** the pet is an SVG built from parts (body, eyes, mouth, ears
  or wings, accessory), so expressions are cheap: blink, look toward the pointer or last tap,
  squash and stretch when it hops, wiggle when petted, droop when hungry, zzz when asleep, and
  hearts or sparkles when happy. Movement uses the Web Animations API and CSS transitions, with
  `requestAnimationFrame` only inside a running mini-game. A shared `PetSprite` component takes
  the species, form, mood, pose and accessory. Every animation has a
  `prefers-reduced-motion` version (a pose change, no movement), and nothing flashes.
- **Art:** in-house SVG and CSS only. There are no image files, no fonts from outside, no game
  engine and no new packages. Three species to start (a round blob, a little bird and a
  long-eared critter), each picked at hatch time.
  **Swappable later** (the owner's call, 2026-10-23): pixel-art sprite sheets made with an AI
  tool (PixelLab) may replace the drawn shapes once there's a subscription. So `PetSprite` and
  the room's item renderer take the same inputs (species, form, mood, pose, item id) a
  sprite-sheet version would, and nothing outside them knows how a pet is drawn. Any generated
  art would be made at build time and committed, never called from the running app, and only
  after checking that its terms allow it in an MIT repository.
- **The screen** (`/pet`): the room fills the top. Below it is a bar of big buttons: Feed,
  Play, Clean, Medicine, Lights, and a "more" menu for Decorate, Wardrobe, Stats and
  Memories. The status line says the pet's mood in words ("Pip is hungry and a bit bored")
  as well as showing the meters. axe checks run in both themes.
- **Where it lives:** a new app, `pet` ("Pet", 🥚, not adult-only), last in the everyday group,
  and in `SWITCHABLE_APPS` so a family can turn it off in Settings → Apps. Kids always get one
  when the app is on. Grown-ups can opt in from the pet screen.
- **The memory book** (`/pet/memories`): each pet the person has had, drawn in its final form,
  with its age, favorite toy and a gentle line ("Pip lived 12 days and grew into a Splendid
  Sprout"). It has no delete button for kids. An admin can clear one, with `ConfirmSubmit`.
- **Notifications:** none in this phase. While a call is open, the pet shows the call on its
  own screen and as a small dot on its app tile.

### 47.3 — Play: petting, toys and mini-games

- **Petting:** stroke the pet with a finger or the mouse. It leans into it, closes its eyes,
  and hearts float up. Its favorite spot (head, cheeks, belly or back) gives a big reaction,
  and finding it is part of the fun. Too much petting in a row and it wriggles away, giggling,
  to stop it being a fun-meter button. Keyboard and screen-reader users get a "Pet" button with
  the same result. Petting adds fun and bond, capped per care-hour.
- **Toys** (from the toy box, or left out in the room): tap a toy to play with it together.
  - **Ball:** flick it and the pet chases it, sometimes bringing it back.
  - **Plush:** the pet cuddles it and naps better.
  - **Bubble wand:** blow bubbles and the pet jumps to pop them.
  - **Drum:** tap a rhythm and the pet bounces along.
  - **Kite** (on windy or sunny days from the window weather): the pet runs back and forth.
  A toy left out gets played with on its own later (47.1's behaviors), and its favorite toy
  gets an extra-happy reaction. More toys come from chore gifts (47.4) and from growing up
  (each stage brings one).
- **Mini-games** (`components/pet/games/`), each about 30–60 seconds, made for small hands and
  pointer, touch or keyboard. Each has a pure rules module (`lib/pet/games/*.ts`: spawning,
  collisions, scoring, from a seed) tested on its own, and a thin view. All are in this phase
  unless 47.3 runs long (see the intro):
  1. **Snack Catch:** treats fall, and the kid slides the pet's bowl to catch them, dodging the
     odd broccoli (which the pet pulls a face at). It fills hunger without adding weight.
  2. **Bubble Bath:** bubbles cover the pet, and popping them (with a rubber duck bonus)
     cleans it and makes it happy. It's the fun way to bathe, next to the plain Clean button.
  3. **Hide and Seek:** the pet hides behind the kid's own furniture and decorations, and the
     kid taps where they think it is, with the tail peeking out as a hint. A more decorated
     room means more hiding spots.
  4. **Copy Dance:** the pet does a short dance (a sequence of 4 moves, growing each round),
     and the kid repeats it with arrow buttons. It trains discipline.
  5. **Fetch Far:** a timing bar: throw when the marker is in the sweet spot, and the pet runs
     out and back across the yard. Better scores mean longer runs.
- **Game results:** a game sends its score to `finishGame`, which caps the effect (at most one
  full meter step per game) and allows one payout per game per care-hour (`PetPlay`), so
  posting a fake score gets nothing extra. Playing again past the cooldown is still allowed,
  just for fun, and the pet still cheers. Kids can't lose anything by playing badly: a low score
  still gives a little fun.
- **Energy:** play costs energy. A tired pet yawns and asks for a nap rather than play,
  which keeps play from replacing care.

### 47.4 — The secret (chore gifts)

- **Pull, not push:** `completeInstance` and the rest of the Chores code are **not changed**.
  When the pet is advanced, `lib/pet/gifts.ts` looks for this person's chores finished since
  the pet's `bornAt` (`TaskInstance` with `status: DONE` that this person did: the same
  recipient rule the stickers use) that have no `PetGift` row yet. It grants them in one
  transaction, with the unique `instanceId` stopping doubles. A chore undone before the pet is
  next opened brings nothing. One undone after its gift was granted leaves the gift (no
  takebacks), and redoing it can't earn a second one.
- **Limits:** at most 3 gifts a day (owner's question 3). Chores past the cap that day just don't
  bring one, and nothing carries over. Only chores done after the first pet hatched count, so
  the first pet doesn't arrive with a pile of presents.
- **What a gift is:** drawn from a weighted gift table, with some gifts found only this way.
  It can be a feast (fills hunger and fun with no weight gain), a new toy, a hat or outfit, a
  decoration for the room, a **lucky charm** (stops the next sickness), or rarely a **sparkle
  treat** (counts toward a more splendid next form). Everything a gift does, ordinary care can
  also do, so gifts make things easier and give extras to collect. They never cost anything or
  replace normal care.
- **Showing it:** a present box at the door the next time the pet is opened, which the pet
  unwraps with the kid. Each one has a hint line from a pool that starts very vague ("A present
  appeared! Where did it come from?") and gets warmer with each gift that kid has received
  ("…it smells like a freshly made bed", then "…someone's been helping around the house!"). It
  never says the word "chore" or the reward word.
- **Kept secret everywhere:** no pet mention in Chores, Home's chore cards, Points, the Store,
  notifications or the mascot's lines. The family guide describes the pet but not the gifts. The
  admin guide covers them under a "Spoiler: for grown-ups" heading. A test reads the Chores and
  Points page sources and fails on any pet reference.

### 47.5 — Docs

- `docs/guides/family.md` (the pet, its room, toys and games, with no spoiler) and
  `docs/guides/admin.md` (care hours, turning it off, clearing a memory, and the spoilered
  gift rules).
- `docs/BUILD.md`, plus this plan.

### Checks

- Unit (the bulk): `advance` is deterministic and gives the same result split or whole; it
  freezes outside care hours and across a DST change; meters, energy, bond (never drops), poop,
  sickness, fake calls, care-mistake counting, and every stage change and form pick; each death
  cause and nothing else; behavior choices from state and room; personality from the seed; each
  mini-game's rules (spawns, collisions, scoring, same seed same game); the game payout cap and
  cooldown; the petting cap; the gift hint ladder; the daily gift cap; the gift table never
  yields an item that costs anything; and the secrecy test.
- Database: one live pet per person; actions only touch the active profile's own pet; the
  optimistic guard; items survive a pet's death into the next pet's room; gifts granted once
  per chore instance; undo after a gift keeps the gift and redo grants none; a kid can't
  receive a gift for a chore someone else did; death writes the memorial atomically;
  `PointsLedger` is unchanged by every pet action (row count before and after); and the backup
  round trip.
- Browser: `/pet` and `/pet/memories` join the every-page list (axe, both themes, reduced
  motion); a turned-off Pet app is gone from the launcher and goes to the "turned off" page. No Weather Service
  calls in tests (the existing stub).
- `privacy:check`, lint, types, `deps:check` (no new packages).

### Not in this phase

- Phone alerts when the pet calls. This needs a per-kid switch and quiet hours, so it's its own
  follow-up.
- Visiting a sibling's pet, pets playing together, a yard or second room, more species, and
  sounds (there are none in this phase, so nothing surprises a quiet house).

### Built (2026-10-23)

Built as planned, with the deviations listed under Phase 47 in docs/BUILD.md. The defaults
below are what shipped; the owner can still change them.

### The owner's questions

1. Adult lifespan: about 10–20 care-days (longer with good care) is the plan. Should it be
   shorter, longer, or never die of old age?
2. Default care hours: 7–8am and 3–8pm on weekdays, 8am–8pm on weekends?
3. Up to 3 chore gifts a day?
## Phase 48 — scope (slim the migrate image, 2026-10-23)

The migrate image is 2.26 GB because it is the whole `install` stage: every dependency of the
app, its build tools and its test tools, to run one command, `prisma migrate deploy`. Each
publish pushes it, and each server update pulls it. A spike that kept only Prisma's CLI and
what it needs came to 686 MB, and it applied every migration to a fresh database under the
production limits (read-only root, no capabilities). Fable's scope review (2026-10-23) is
folded in.

### 48.1 — Only Prisma's CLI, from the same install

- A `migrate-deps` stage from `install` rewrites its own `package.json` to list only `prisma`,
  as a dependency so an `--omit=dev` from the environment can't prune it (keeping `overrides`,
  without which npm would re-resolve and fail offline, and `allowScripts`), runs `npm prune
  --offline --ignore-scripts`, and deletes the scope folders the prune emptied. What is left is
  a subset of the tree `install` built from the lockfile: the same versions, the same files, and
  the schema engine its approved install script already fetched. Nothing is downloaded or
  resolved again, so there's no second lockfile to keep in step and nothing for the 7-day
  cooldown to miss.
- Why not a separate `package.json` and lockfile for the migrate image: two lockfiles drift, and
  each Prisma upgrade would need both changed and checked. Why not a list of directories to
  copy: Prisma's tree changes with each release, and a missed package only shows up as a failed
  migration on the server.

### 48.2 — A migrate image from the base image

- The `migrate` stage starts from `${NODE_IMAGE}`, not `install`, and copies in only the pruned
  `node_modules` and `package.json`, `prisma.config.ts`, `prisma/schema.prisma` and
  `prisma/migrations`. No seeds, no app code, no lockfile, no `.npmrc`. Root-owned files,
  `WORKDIR /app` (the command and the run book use relative paths), `USER node`,
  `CHECKPOINT_DISABLE=1` (Prisma's usage check-in stays off, as it is in CI), the same labels
  and the same command, so `docker-compose.prod.yml`, the restore drill and the "A migration
  failed" steps (`prisma migrate resolve`) are unchanged.

### 48.3 — Guards

- `lib/deploy-guard.test.ts`: the migrate stage starts from the base image, sets `WORKDIR`,
  copies nothing but from `migrate-deps`, and runs as `node`; the prune is `--offline
  --ignore-scripts`, keeps `prisma` as a dependency and leaves `overrides` and `allowScripts`
  alone.
- `scripts/container-test.sh` (the test CI and a Mac both run): checks the migrate image like
  the run image (not root; no settings, lockfile, `.npmrc`, seeds or `.next`; no `next`,
  TypeScript, test tools or `@prisma/client`; no empty folders; the CLI starts), prints both
  image sizes, and fails when the migrate image is over 1 GB (uncompressed), so a later change
  can't quietly bring the whole install back.

### 48.4 — Docs

- README (the image section), `docs/BUILD.md` and this plan. Neither guide changes: admins pull
  and run the image exactly as before, and the family sees nothing.

### Checks

- Lint, types, unit (the guard test), database and browser tests; the container test, which runs
  the new migrate image on a fresh database before the browser tests; the restore drill
  (`migrate deploy` on restored data, and on a database with a migration it doesn't know);
  `prisma migrate resolve` run from the new image; the privacy check.

### Not in this phase

- Deleting parts of Prisma's own dependencies (Studio, its local dev server) by hand: they are
  the CLI's declared dependencies, and a hand-made cut would break quietly on a Prisma release.
- A distroless or Alpine base: the schema engine `install` fetched is matched to this base
  image's C library, and the app image uses the same base.

## Phase 49 — scope (the household's timezone everywhere, 2026-10-23)

"Today", due dates, streaks, the week on the calendar and every date the server prints follow
the server process's clock (`TZ`), not `Household.timezone`. Settings → Household only warns
when the two differ. A sweep found about 140 server call sites that use the local clock
(`atMidnight`, `addDays`, local getters, `toLocale…` with no zone, `todayCivil`), 6 in the
browser, and a handful of columns that store a day as the server's local midnight. A few places
already read the household zone (`lib/people.ts` `dayInZone` and `middayInZone`,
`lib/calendar/agenda.ts`, school feeds, `formatEventWhen`). Most of finance is zone-free
(`@db.Date` columns and UTC civil-date maths); its "today" (`todayCivil`) and
`lib/finance/grocery-link.ts` `localDay` use the local clock.

**The approach (recommended): the server's clock is the household's.** One server serves one
household by design, so instead of passing a zone through 140 call sites, the app sets its own
process zone to the household's. Node 24 picks up `process.env.TZ` changes at run time: local
`Date` getters, `toLocale…` and `Intl` defaults follow at once (checked). The deployment fits:
one standalone Node process, no render workers, `proxy.ts` on the Node runtime, and no
`use cache`, `unstable_cache` or `revalidate` anywhere. Prisma is unaffected: its Postgres
adapter reads and writes `timestamp(3)` as UTC. Better Auth and Sentry use instants only. The
alternative, a zone passed into every date function, is a far bigger change with more ways to
miss a spot, and only pays off with several households per server, which this app will never
have. Fable's scope review (2026-10-23) is folded in.

### 49.1 — The server follows the household's zone

- `lib/household-zone.ts`: `applyHouseholdZone(zone)` sets `process.env.TZ` to the zone's
  canonical name only (an unknown name would silently become UTC; Intl's canonical form can
  differ, e.g. `Asia/Calcutta` for `Asia/Kolkata`) and logs a change once. It runs at start
  (`instrumentation.ts`, skipped during `next build`), on every request where
  `app/(app)/layout.tsx` already reads the household settings (a string compare), on every
  background tick, after the zone is saved (Settings → Household, the guided setup) and after a
  restore. Re-applying per request and per tick closes the start-up window and keeps a second
  app instance in step. With no zone set, the deploy's `TZ` is used as before.
- No `Intl.DateTimeFormat` kept at module level (a made formatter keeps its zone for good) and
  no date worked out at load (`CURRENT_YEAR` in `app/(app)/vehicles/actions.ts`): a guard test
  checks for both.
- The mismatch warning (`warnIfTimezoneMismatch`, Settings' "the server is set to …" notice) is
  retired. A comment where the zone is set says why the process zone is global state on purpose
  (one household per server).

### 49.2 — Stored days move with the zone

- **`Household.dayZone`** (new) records the zone the stored days were written in. Whenever it
  differs from the zone to apply, the days are moved first, then `dayZone` is set. That covers
  a zone change in Settings, the first save of a zone, and **the upgrade itself**: setup already
  stores the device's zone, so installs today can have `Household.timezone` set while their days
  were written in the deploy's `TZ`. The migration starts `dayZone` empty, and the first apply
  after the upgrade treats it as a move from the process zone.
- **What moves:** `TaskDefinition.startDate`, `TaskInstance.dueDate`,
  `VehicleMaintenanceItem.lastDoneAt`, `VehicleServiceLog.doneAt`, `VehicleFuelLog.filledAt`,
  `SchoolTask.dueDate`, `SchoolAssignment.dueDate` for rows typed in (every row today; an LMS
  connector's rows will carry their own times, and school feed events are instants in their own
  table), and `ItemPrice.observedAt` where it came
  from a receipt's printed date without a trip (`lib/groceries/receipts.ts`). The build confirms
  the list against every writer. **What doesn't:** instants (`createdAt`, `completedAt`,
  sign-ins, calendar and feed events) and the people dates `middayInZone` already writes in the
  household zone.
- **The move** happens in the same transaction that saves the zone: each value's date and clock
  time in the old zone become the same date and clock time in the new one, so a chore due Tuesday
  stays due Tuesday and an 8:00 AM dose stays at 8:00 AM. A clock time that doesn't exist or
  happens twice on a DST change is settled the same way every time. (Built in JavaScript with the
  app's zone data, not Postgres's `AT TIME ZONE`: Fable's implementation review found Intl names
  Postgres doesn't know.) Clearing the zone moves the days back to the deploy's. `TaskInstance` is
  unique on `(definitionId, dueDate)`, checked row by row, so a 12-hour move of an 8 AM and an
  8 PM dose would collide halfway: the rows go to a far-off placeholder first, then to their
  new values.
- **The lock:** instances are generated on page loads (Home, Chores, Meds, a person's page,
  the print chart, the calendar, calendar sync) with `createMany` outside a transaction, not
  only by background jobs. The move takes an exclusive advisory lock (the pattern in
  `lib/setup.ts`); instance generation runs in a transaction holding the shared one, so nothing
  is written in the old zone halfway through a move.

### 49.3 — Backups and restores

- `exportedTimeZone` records `dayZone`, the zone the backup's days are written in. Older backups
  recorded the server's zone, which before this phase is what the days were written in, so both
  read the same way. Today a restore across zones is refused unless the admin accepts the shift
  ("Dates would shift"). Instead, the restore moves the restored days from `exportedTimeZone` to
  the restored household's zone, says so in the
  restore summary, sets `dayZone` and applies the zone. A member's own money download
  (`/api/backup/my-money`) holds only jar data, whose dates don't depend on a zone.

### 49.4 — The browser shows the household's dates

- The 6 browser call sites (the chore and meds forms' start date, the Shop list's saved note,
  `formatRelative` on task cards, the bell and the points orders; the build confirms the list) get the server's "today" or the
  zone as a prop and format with `timeZone`. That also ends the possible mismatch between the
  server's render and the browser's.

### 49.5 — Away from home: both times (the owner's call)

- When a grown-up's or kid's device is in a different zone from the household's (a vacation),
  timed things show the home time first and the time where they are beside it, so medication
  stays on its regular schedule: "8:00 AM at home · 2:00 PM here". That covers dose times on
  Meds, Home and task cards, timed calendar and Outlook events, and other times of day the
  server prints. Days stay the household's days: a chore due Tuesday is due on home's Tuesday.
- A small shared component renders the home time on the server (so the first render matches)
  and adds the "here" time in the browser after it loads, only when the zones differ. A short
  note at the top of Home says once that times show home and here while away.
- The device's zone is read in the browser (`Intl`), never sent to or stored on the server.

### 49.6 — Tests

- Vitest runs with a fixed zone that has daylight saving (`America/New_York`), so date tests
  don't depend on the developer's machine.
- Unit: the move across a DST change, dose times, month ends, a clock time that doesn't exist
  and one that happens twice; canonical names only.
- Database: a save that moves days; the two-dose collision; the upgrade move (`dayZone` empty,
  household zone set, process zone different); typed-in versus connector school rows; the lock
  against instance generation; a restore across zones, including an older backup.
- Browser: change the zone in Settings and find a chore still on its day; with the browser in a
  different zone from the household's, a dose shows both times; in the same zone, only one.

### 49.7 — Docs and guides

- `docs/guides/admin.md`: set the timezone in Settings; the server's `TZ` no longer has to match.
  `familyos.env.example`: `TZ` is only used until a zone is set. README, `docs/BUILD.md`, this
  plan. `docs/guides/family.md`: what the two times mean while away.

### Checks

- Lint, types, unit, database and browser tests; the container test with the server's `TZ` set
  to a different zone than the household's, to prove the household's wins (the browser tests
  set up the household with the browser's zone, so the pages still agree with the browser); the
  restore drill; the privacy check.

### Not in this phase

- A zone per person saved on the server: the device's own zone covers travel (49.5).
- Storing days as `@db.Date`: cleaner, but every column above and its callers would change, and
  med doses carry a time of day. The move in 49.2 gives the same result for users.
- Several households per server.

### The owner's answers (2026-10-23)

1. **The server follows the household's zone**, not a zone passed through every function.
2. **Changing the zone later keeps each saved day and dose time** on its date and clock time.
3. **Away from home, show both:** the original time in the household's zone and the time where
   the viewer is, so medication and routines stay regular (49.5).

## Phase 50 — scope (Teams without Power Automate, 2026-10-23)

Teams alerts go through a Power Automate Workflows link that one admin builds by hand (a template,
a trigger set to "Anyone", an expression for the recipient, a second branch and a condition for
jar chats; README "Teams"), and a jar's Teams chat is a pasted link. The link is a password
anyone holding it can use to message anyone in the tenant as the Flow bot. The aim: connect Teams
from Settings with Microsoft's own pieces, pick a jar's chat from a list, and drop the Workflows
link.

**What Microsoft allows (researched 2026-10-23, Microsoft Learn):**
- **An app can't post chat messages as itself.** Graph's send-message calls take delegated
  permissions only (app-only is for importing history). Posting as a family member would make
  alerts come "from Dad" and can't reach Dad himself.
- **Activity feed notifications** (`TeamsActivity.Send`) are app-only, but they can only link to
  a Teams address, not the app's, and Microsoft shows them on phones only for apps on its allow
  list. Most of the family reads alerts on a phone.
- **A Teams bot** can message a person or a group chat it's installed in, with the Adaptive Cards
  the app already builds. That's what the Flow bot is. A single-tenant Azure Bot can use the
  family's existing app registration (new multi-tenant bots ended July 2025). The app can
  install itself for each person through Graph (`TeamsAppInstallation.ReadWriteSelfForUser.All`)
  and in a chat (`…SelfForChat.All`), read that person's bot chat from the install, and send
  through the Bot Connector service. Nothing has to reach the app from outside, so Cloudflare
  Access stays as it is.

**The approach (recommended): the app's own Teams bot.** Fable's scope review (2026-10-23)
checked it against Microsoft's docs: installing through Graph, reading the person's chat id from
the install and posting with the global service address, without ever receiving anything, is
Microsoft's own documented pattern; a single-tenant token works; the free tier covers Teams.

### 50.1 — The family's Teams app

- The app builds its Teams app package itself: a manifest with a notification-only bot
  (`isNotificationOnly`, so there's no compose box), personal and group chat scopes, and
  `webApplicationInfo` (`id` the app registration, `resource` `api://botid-{appId}`; without it
  Graph won't list the installs). Name, developer name and descriptions come from the family's
  settings (Make it yours), never a fixed product name; its URLs from `BETTER_AUTH_URL`. Icons: the
  192×192 color icon from `lib/app-icon.tsx`, and a new 32×32 outline, white on transparent only
  (Teams rejects anything else). Nothing in it leaves the family's tenant.
- `HouseholdAlerts` keeps the manifest's fixed id, the catalog's app id, and the published
  version and a hash of what it was built from. A changed name or icon publishes a new version
  (`/appDefinitions`). The catalog takes a moment to show a new app, so the first install retries.
- Settings → Alerts → **Teams** shows what's done and what's next, as a short checklist: the
  Azure Bot answers (a test token and a dry call), the app is in the catalog, each grown-up has
  it, and a test message arrived.

### 50.2 — Messages to each grown-up

- `lib/alerts/teams.ts` sends through Bot Connector (`/v3/conversations/{chatId}/activities`)
  with a token for `https://api.botframework.com/.default` from the existing app registration
  (`lib/graph/app-token.ts`). The cards stay as they are (`teamsPayload` without `recipient`).
- A grown-up signed in with Microsoft gets the app installed for them on first need, addressed by
  their Entra object id (the Microsoft `Account.accountId`, never the email), and their bot
  chat's id is read from the install and kept (`AlertPrefs`, with the install id). Handled
  explicitly: `BotDisabledByAdmin` (a plain "Teams isn't allowed for you here"), not in the chat
  or chat gone (reinstall, read the chat again, send once more; this also covers a quiet chat
  Teams has let lapse), 429 (wait for Retry-After), 401 (a fresh token).
- Same rules as today: only people with a Microsoft sign-in, recipients from
  `lib/alerts/targets.ts`, failures on Settings → Alerts, one bad recipient never stops the rest.
  The bot sends only: a message typed to it isn't answered (there's no inbound address).

### 50.3 — A jar's group chat, picked from a list

- Jar Settings → **Teams chat** lists the group chats the signed-in member is in (delegated
  `Chat.ReadBasic`, asked for on this button only; `/me/chats?$filter=chatType eq 'group'` with
  members, paged), by topic and members' names, with anyone outside the family's organization
  marked (posts reach them too). Picking one installs the bot there and sends a hello. The pasted
  link and its parsing go.
- The app may install itself in any chat in the tenant (`…SelfForChat.All`), so the pick is the
  guard: only a jar member, and the server accepts only a chat id from that member's own fresh
  listing at save time, of type group. Without a chat-reading permission the bot never sees the
  chat's messages (it would only hear an @mention, and it doesn't listen); the guide says so.
- A one-to-one chat can't be picked, as today. Posts no longer need a member's address.

### 50.4 — Retire the Workflows link

- `HouseholdAlerts`' encrypted link and its host (the table stays for 50.1's columns), its checks
  (`checkTeamsWebhookUrl`, `*.logic.azure.com`, `sig`, the AAD label), the Sentry rule that
  treats those hosts as private (`lib/observability/options.ts`), the link form
  (`settings/alerts/controls.tsx`), their tests, and the README's Power Automate steps go.
  `lastSentTeams` now means Teams accepted the message (Bot Connector's 201). Backups don't change
  (alert settings were never in them).

### 50.5 — Setup an admin does once

- In the Azure portal: create an **Azure Bot** (free tier), single-tenant, "use existing app
  registration" (the family's), and turn on the **Microsoft Teams** channel. The messaging
  address can be left empty or be the app's: Teams' install notices then stop at Cloudflare
  Access and show as delivery failures in the Azure Bot resource, which is expected.
- In Entra: grant `TeamsAppInstallation.ReadWriteSelfForUser.All` and
  `TeamsAppInstallation.ReadWriteSelfForChat.All` (application), and `Chat.ReadBasic`
  (delegated).
- In Teams admin center: allow custom apps for the family (an app permission policy), then add
  the app to the catalog (see question 3).
- `docs/guides/admin.md` and the README get these steps; the
  family guide says where Teams alerts come from now.

### Tests

- Unit: the manifest (family name and icon, no fixed name, required fields and lengths,
  `isNotificationOnly`, the outline icon only white and transparent), a new version when the name
  or icon changes, the Bot Connector payload, error wording, install and chat-id handling with
  Graph mocked (the roster 403 reinstall, 429, 401). Database: recipients, a missing install, one
  failure among several, a jar chat pick (only an id from the member's own listing; an external
  member shown). The guard tests keep the Workflows hosts out. No live Microsoft call in CI.

### Not in this phase

- Answering from Teams (approve an order with a button): the bot would need an address Teams can
  call, through Cloudflare Access; a later phase if wanted.
- Activity feed notifications, and alerts to kids (no Microsoft sign-in).

### The owner's answers (2026-10-23)

1. **The app's own Teams bot**, not activity notifications or Power Automate.
2. **Create a free-tier Azure Bot** in the family's tenant (an Azure subscription, no cost at
   this size), on the family's existing app registration.
3. **An Add to Teams button** for an admin who is a Teams or Global administrator, publishing
   through Graph, and again when the name or icon changes.
4. **Remove the Workflows link now:** nothing is live yet.
## Phase 54 — scope (the pet's fun pass, 2026-10-23)

**The owner's call (2026-10-23):** items 1–5 of the researched fun list, split in two on Fable's
advice (its scope review, 2026-10-23, is folded in). This phase: a growing-up moment and a juice
pass, a collection book of every form, and tricks unlocked by bond. Daily surprises and sound
are Phase 55. Same rules as Phase 47:
additive only, nothing bought, the chore secret kept, nothing leaves the server, no streaks,
no countdowns, no guilt.

### 54.1 — Growing up, seen

- `advance` emits `hatched` and `grew` events as `{minute, kind}` only (`sim.ts`); they gain the
  new `stage` and `form`, so a catch-up that passes two stages knows both (tested).
- **`Pet.shownStage` / `Pet.shownForm`** (nullable): the last form the kid has seen. When the
  page's pet is in a different stage or form, the room opens with the **reveal**: the old form
  glows, turns to a silhouette, pops into the new one with sparkles, and a line in the pet's
  voice names it ("Pip grew into a Splendid Sprout!"). A focused **Yay!** button (Escape too;
  not "any key", which would swallow Tab) calls `seeGrowth`. The reveal is keyed by stage and
  form, not state synced from props. Reduced motion: a still before-and-after.
- **`seeGrowth` is its own plain update** (`pet.updateMany({ where: { personId } })`), with the
  values read from the row's own state on the server, never from the client, and no
  `lastAdvancedAt` in it: it works while the pet is asleep, and it can't race the care guard or
  the minute refresh. The first view of a pet with null shown fields sets them the same way,
  without a reveal (existing pets, and after a restore). Not in backups: a display bookmark.

### 54.2 — The collection book

- **`PetDiscovery`** (person, species, stage, form; unique together; never the egg): every form
  a person's pets have reached. One helper, `recordDiscoveries`, writes the forms from the
  growth events plus the current form with `createMany({ skipDuplicates })`. It's idempotent, so
  it needs no `lastAdvancedAt` guard and runs on **every** path: in `catchUp` before the
  alive/gone split (so a pet that grows and then goes still counts), on the idle-skipped view,
  and after the care save in `changeInTx`. The book also fills in from `PetMemorial` (which keeps
  species, stage and form) on its first view, so pets from before this phase count.
- In backups (it's the kid's progress): a `.default([])` array (format 8 is still unreleased),
  `build.ts` select, `plan.ts` person remap and a duplicates check on (person, species, stage,
  form), `restore.ts` delete-then-insert and counts, `coverage.test.ts` (and `shownStage`,
  `shownForm`, `shownTricks` on the pet's allowlist). Migrations after
  `20261111150000_pet_gifts_checked`: `20261114120000_pet_shown`, `20261114130000_pet_discovery` (after other branches' `20261112`–`20261113` folders, so they sort last).
- `/pet/book`: per species, the 10 forms (baby 1, child 2, teen 3, adult 4) in stage order. Found
  ones drawn in full with their name; the rest as a dark silhouette with "???" and a hint line in
  the pet's voice about care in general ("Raised with lots of care…"), never presents or anything
  that would give away the chore secret. A count per species ("4 of 10"). An empty state with no
  pet and no memories (the every-page browser pass visits before hatching). Linked from the pet
  screen next to the memory book. Read only; no prizes for completing it.

### 54.3 — Tricks

- `lib/pet/tricks.ts` (pure): five tricks unlocked by bond (sit 10, spin 25, wave 45, bow 70,
  roll over 100) as `unlockedTricks(bond)`, and a `tryTrick(trick, discipline, rng)` that does
  it, or (low discipline) does something sillier instead, with lines in voice.ts. Bond stays on
  the server: the page passes the unlocked list and the newly unlocked ones. Performing a trick
  is client-only, a show for the kid with no action and nothing to farm. Each trick is a pose in
  the sprite (CSS keyframes in globals.css, still under reduced motion). The Play panel gets a
  **Tricks** row; locked ones show as "???" ("Get closer to learn more").
- The one change on the server: a newly unlocked trick is announced once, on the reveal pattern
  (54.1), from `Pet.shownTricks` (a count), saved by `seeGrowth`.

### 54.4 — Juice

- One effects layer (`app/(app)/pet/effects.tsx`) replacing the hearts-only floaters: hearts,
  sparkles, crumbs, bubbles and stars, each a short CSS animation from a point. Used for:
  - meals and snacks: the food flies in an arc from the bowl to the pet, then crumbs;
  - cleaning: a puff of bubbles where each poop was;
  - petting: hearts (bigger burst on the favorite spot); toys and games: sparkles;
  - a squash-and-stretch on every tap of the pet.
- Everything stills under reduced motion (globals.css already does this), and nothing flashes.

### 54.5 — Docs

- The family guide (the reveal, the book, tricks), `docs/BUILD.md` and this plan.

### Checks

- Unit: growth events carry stage and form; discovery from events; every species × stage × form
  has a name; tricks unlock by bond and `tryTrick` is deterministic for a seed; the voice style test covers the new lines, which are all exported from voice.ts as `*_LINES` so
  the test sees them.
- Database: a catch-up through two growths records both discoveries and the reveal shows the
  newest; a pet that grows and goes in one catch-up still records the form; growth during a
  care action is recorded; `seeGrowth` works while asleep and only touches your own pet;
  discoveries survive the pet's death and a backup round trip; `PetDiscovery` coverage.
- Browser: `/pet/book` joins the every-page list (axe, both themes); the existing pet-room test.
- `privacy:check`, lint, types.

### Not in this phase

- Daily surprises and sound (Phase 55), and items 6–13 of the fun list (adventures, playdates,
  seasons in the room, family-life reactions, the diary, personal bests, the Home peek, photo
  mode).

## Phase 55 — scope (the pet's daily surprises and sound, 2026-10-23)

**The owner's call (2026-10-23):** items 4 and 5 of the fun list, split from Phase 54 on Fable's
advice. Same rules as Phase 47 and 54. To be re-scoped against the code once Phase 54 lands.

### 55.1 — Something new each day

- `lib/pet/moments.ts` (pure): `dailyMoment(seed, day, context)` picks at most one small moment
  for the household's date from the pet's view seed, the season, the weather and whether the
  mascot is on: a ladybug on the sill, a bird at the window, a butterfly, a rainbow on a rainy
  day, snow excitement on a snowy one, the mascot (by the family's name for it) peeking in at
  the window's edge, only when the family's mascot is on, or nothing (about one day in four, so
  it stays a surprise). Same day, same moment. `day` is the household's date, worked out on the
  server (`dayIn`, exported from queries.ts).
- The room draws it, the pet reacts (goes to the window, waves), and a line in voice says it
  once per day per device (`localStorage` through `useSyncExternalStore` with a server snapshot,
  the nav rail's pattern, so the server render matches and no effect sets state). Purely
  visual: no items, no state, nothing missed by not visiting.

### 55.2 — Sound, off until turned on

- `app/(app)/pet/use-pet-sound.ts`: Web Audio, made in the browser (no files). Each species has a
  voice: a few short oscillator "syllables" per line, like Animalese, pitch by species; a
  favorite petting spot is higher and quicker (as in Pokémon Refresh); plus a pop, a munch, a
  ta-da and a soft splash. The context starts only on a tap (autoplay rules).
- **Off by default**, a 🔈 toggle on the pet screen, remembered per device (`localStorage`
  through `useSyncExternalStore`, as above; sound belongs to the device in the room). Hidden, and
  silent, when the family's mascot is off or this person's mascot volume is Off: the page passes
  `soundAllowed = look.mascot.on && profile.bunsonVolume !== "OFF"` (the layout's own rule), so
  the family's quiet setting covers the pet too. Web Audio needs nothing from the CSP.

### 55.3 — Docs

- The family guide (daily moments, the sound switch), the admin guide (sound follows the
  mascot setting), `docs/BUILD.md` and this plan.

## Phase 56 — scope (tap the egg open, drag things around the room, 2026-10-24)

**The owner's call (2026-10-24):** a new egg hatches with a few taps instead of a five-minute
wait, and decorating is drag and drop. Asked how free placing should be, the owner chose
"slide along surfaces": anything goes anywhere along the surface it belongs on, several things
per surface (over snapping to the five old slots, or dropping anywhere at all). See BUILD.md.

## Phase 51 — scope (find the school calendar from the school's web address, 2026-10-23)

Adding a school calendar today means finding its subscribe link on the school's site and pasting
it (School → Calendars; Phase 18.5). Families know the school's web address, not where its iCal
link hides. The aim: type the school's address, and the app finds the calendars the site offers,
checks each one, and lets an admin add the right one in a tap. Fable's scope review (2026-10-23)
measured real district sites and is folded in.

**What school sites do (researched 2026-10-23):** there's no common format.
- **Plain links work** on sites that embed a Google Calendar (its public feed is
  `calendar.google.com/calendar/ical/<id>/public/basic.ics`; newer embeds carry the id
  base64-encoded) and on WordPress sites with The Events Calendar (a
  `<link rel="alternate" type="text/calendar">`).
- **Finalsite**, the most common K-12 platform, builds its Subscribe button with a script, so a
  plain scan finds nothing. But its calendar element names the calendars
  (`data-calendar-ids=…`), and `/fs/calendar-manager/events.ics?calendar_ids[]=<id>` on the same
  site returns the feed.
- **SchoolMessenger Presence** builds its iCal link in a script too; some of its sites link
  Google embeds as well.
- **Some platforms** (Apptegy among them) answer a plain fetch with a "check your browser" page
  or a 403, so nothing on them can be read without a real browser.

Expected: about a third of schools with the generic scan; over half with the Finalsite rule. Not
finding one is common, so that answer has to be honest and specific.

### 51.1 — The finder

- **Input:** the school's web address (`lincoln-elementary.example` or a full https address).
- **Pages it reads** (at most 4): that page, then up to 3 links on the same school site (the same
  registrable domain, so `www.` and the apex, a district and its schools' subdomains) that look
  like a calendar ("calendar", "events", "iCal", "subscribe" in the link text or address). The
  same-site rule is checked on the address after redirects, and `<base href>` is honoured.
- **What it looks for** on each page:
  - Links and `<link rel="alternate" type="text/calendar">` ending in `.ics`, with `?ical=1`, or
    starting `webcal://`, on any https host (calendars often live on another host: Google,
    Outlook, an athletics site).
  - Google Calendar embeds and links (`src=` ids, plain, `%40`-encoded or base64; also in
    `data-src`): each becomes its public `basic.ics`, on `calendar.google.com` or the older
    `www.google.com/calendar/ical/…`.
  - Outlook published calendars (an `.html` link with a matching `.ics`).
  - **Finalsite:** `data-calendar-ids` on a calendar element → that site's
    `/fs/calendar-manager/events.ics?calendar_ids[]=<id>` for each id.
  - iCal addresses written inside `onclick` handlers or inline scripts (a cheap extra for
    platforms that build the link in a script).
- **The scanner** is one linear pass over the HTML (tags and attribute values, quoted or not,
  entities like `&amp;` decoded, relative and protocol-relative links resolved); no regex runs
  over the whole page, no scripts run, no new dependency.
- **Each candidate is tried** with the guarded feed fetch (at most 8), and kept only if it's a
  calendar the app can read. Each result shows its name (`X-WR-CALNAME`, else the link text), the
  host it's on, how many events in the next 4 months, and the next three (the household's zone,
  the same window the add form uses).
- **Blocked sites are told apart:** a 403, 429 or 503, or a small page that is only a browser
  check or a "turn on JavaScript" notice, gives "That site only opens in a full browser. Open its calendar page and copy the
  Subscribe or iCal link into the box below" instead of "nothing found".
- **Limits:** 10 seconds and 2 MB per page or feed (a per-call deadline across its redirects),
  12 fetches per search, and no new fetch after 30 seconds, and one search at a time per household (a lock in the
  database, as feed refreshes use).

### 51.2 — Safety

- Every fetch, page or feed, goes through the Phase 18.5 guard: every resolved address checked and
  pinned, no private or local networks, redirects followed by hand through the same guard, https
  only (a `webcal://` link is read as https), no compressed answers. The fetch is parameterised
  (deadline, `Accept`, the body check: HTML for a page, iCalendar for a feed); the guard is shared.
- Admins only, as adding a feed is today (it makes the server fetch an address).
- Errors are fixed text, never an address (feed addresses can carry tokens). The found addresses
  never reach the browser: the result list goes back as one encrypted, signed bundle (bound to the
  admin, the household and a 15-minute expiry), and **Add** opens it and takes the chosen entry.
  Nothing is kept in server memory, so a restart or a second app instance doesn't matter. The
  feed is stored encrypted when added, as today.

### 51.3 — The screens

- **School → Calendars:** "Find it from the school's website" above the existing form: the address,
  **Find calendars**, then the list, each with **Add** (name prefilled and editable, and who it's
  for). Nothing found, or a blocked site: the honest line above, with the existing tips and the
  paste box below as the fallback.
- The guided setup links to this from its last step ("All set": there's no school step), when
  School is on and no calendar is added yet.

### Tests

- Unit: the scanner (quoted and unquoted values, entities, relative, protocol-relative and
  `<base>` links, `webcal://`), Google ids (plain, encoded, base64, several on a page), Outlook
  links, Finalsite ids, script-embedded addresses, link scoring, the same-site rule after
  redirects, the limits, blocked-site detection, the bundle (tampered, expired, another admin).
- The finder takes its page and feed fetchers as arguments, so the fake-site cases are real unit
  tests: a home page linking a calendar page linking an `.ics`; a Google embed; a Finalsite page; a
  site with nothing; a challenge page; a candidate that isn't a calendar (dropped). Fixtures use
  made-up hosts and ids only.
- The guard itself keeps its Phase 18.5 tests; the browser test covers the finder's screens with
  a refused private address (a local fixture site can't be reached, by design).

### Not in this phase

- Running a page's scripts (a headless browser) for sites that need one.
- Platform rules beyond Finalsite; more can be added the same way when one is seen in the wild.
- LMS connectors (Canvas, Google Classroom), still waiting on the owner.

### The owner's answers (2026-10-23)

1. **School → Calendars**, with a link from the guided setup's school step.
2. **Include the Finalsite rule.**
3. **When nothing is found:** the honest line and the paste box; no email draft.

## Phase 52 — scope (statement imports that work out their own columns, 2026-10-24)

A jar takes statement files for history the bank feed doesn't have (Phase 25). OFX and QFX are
read reliably (every row carries the bank's own id). A CSV only works when its header row uses a
few exact names (a date, a description, an amount or debit and credit), otherwise it's refused
with "Try the bank's OFX/QFX download instead". Real bank and card CSVs often don't fit: lines of
account details before the header, no header at all, names like "Trans. Date" or "Original
Description", semicolons or tabs, dates as `20261003`, `03-10-2026` or `Oct 3, 2026`, a separate
"Type" column saying debit or credit, and credit cards that list charges as positive. The aim:
the app works the columns out itself, shows what it understood on a few rows, and lets the person
fix it before anything is saved, once per account. Fable's scope review (2026-10-24) checked it
against real bank and card export layouts and is folded in.

### 52.1 — Reading the file

- **Encoding:** UTF-8 (with or without its byte-order mark), else Windows-1252 (an "é" from an
  older bank export), and UTF-16 when the file starts with its byte-order mark.
- **Separator:** comma, semicolon or tab, whichever splits the rows into the same number of
  fields most consistently. The quoted-field splitter gets the separator as a new setting (it's
  comma only today).
- **Where the rows start:** the header is the first row followed by rows that read as data; lines
  of account details before it are skipped. A file whose first row already reads as data has no
  header.
- **Header names, wider:** the common variants for each role ("Trans. Date", "Post Date",
  "Transaction Description", "Original Description", "Amount (USD)", "Withdrawal", "Deposit",
  "Type", "Debit/Credit").
- **Names first, content second:** each column is scored on the first 50 data rows for how many
  cells read as a date, as money, or as words, and the header's name counts most.
  - **Decoys left out:** a balance column ("Balance", "Running Bal."), and a column whose steps
    match another money column's; a reference, check or card number (digits with no decimal point
    or sign never count as money, and 8 digits count as a date only when nothing else does); a
    category, type or status column (few different values) is never the description.
  - **Two dates:** the posting date wins over the transaction date (the reconciler matches the bank
    feed on the posting day).
  - **A second text column** (memo, original description, extended details) becomes the row's memo.

### 52.2 — Dates and amounts

- **Dates:** `YYYY-MM-DD`, `YYYYMMDD`, `M/D/YYYY`, `M/D/YY`, `M-D-YYYY`, `D.M.YYYY`, and month
  names (`Oct 3, 2026`, `3 Oct 2026`). Whether `03/10/2026` is March or October is decided once for
  the whole file: a first part over 12 means day first, a second part over 12 means month first,
  and when every row could be either it follows the household's setting (below), shown in the
  check step, where whoever imports can switch it for that file.
- **The household's date order** (the owner's call): Settings → Household → **Date order in
  statement files**: Automatic (the household's location: month first in the US and the rest of
  the Americas that write dates that way, day first elsewhere), Month first, or Day first. Admins
  change it; `Household.statementDateOrder`, in backups.
- **Amounts:** as today (`$`, `(1.00)`, `CR`/`DR`, the Unicode minus), plus a comma decimal
  (`1.234,56`, `1,50`), worked out for the file before any cell is read (today's money reader
  would take `1,50` as 150.00).
- **Debit and credit pairs:** both positive, or a credit written negative; either reads right
  (today's rule, with tests for both).
- **Which way is money out:** a single amount column is taken as negative-is-out. A Type column
  sets the sign only when every amount is positive, and only for values it knows (debit/credit,
  withdrawal/deposit, sale/payment/return/fee); an unknown value never changes a sign. Card
  exports differ (some list charges positive, some negative), so when nearly all amounts are
  positive the preview **suggests** flipping, beside the rows it would change; it's never applied
  on its own (a savings account with only deposits looks the same).

### 52.3 — Check, then import

- **Choose the file → Check it**: the jar's Statement section shows what the app understood: the
  date, description and amount columns (labelled dropdowns of the file's own column names or
  "Column 3"), the date order, which way is money out, how many rows will be skipped, and the
  first 5 rows as they'd be saved (a table: date, words, amount, "in" or "out" in words). **Import**
  saves with those choices. OFX and QFX skip this and import as today.
- Stateless: the browser keeps the chosen file in the page and sends the same file with each step
  (not a plain form post, which clears a file field after it returns), so nothing of it is kept
  on the server between the two steps.
- **Remembered per account:** the choices are kept on the account with the file's layout (a hash
  of its header, or its column count when there's none, and the reader's version, so a smarter
  reader asks again), so the next statement from the same bank
  goes straight to the check with them already set (question 2).
- Re-importing the same file with the same choices adds nothing, as today (a row's id is a hash
  of its day, amount and words). Changed choices make new ids, so:
  - **Each import can be undone:** rows remember which import brought them, and the jar's
    Statement section lists recent imports with **Remove this import** (asked first). A wrong
    guess costs a tap, not a month of wrong money.
  - **A row already there from another import** (same account, day, amount and words) is folded
    in rather than added twice.

### Tests

- Unit, with made-up bank and card exports (no real bank, merchant or amount from anyone's
  accounts): each separator and encoding; details lines before the header; no header; the wider
  names; columns found by content; the balance, reference-number and category decoys; both dates;
  every date form, both date orders and the zone fallback; comma decimals; Type columns (and an
  unknown Type value); debit and credit pairs both ways; a card file that suggests flipping; a
  column pick that overrides the guess; the layout hash; no readable rows after the choices; the
  row cap. Existing CSV and OFX tests stay as they are.
- Database: a remembered layout reused for the next file; re-importing adds nothing; a re-import
  after a flipped sign, then **Remove this import**; a row folded onto one from another import.
- Browser: choose a file, check it, fix a column, import, see the rows in Activity.

### Not in this phase

- PDF statements (no reliable text layout), and Excel files (save as CSV first; the guide says so).
- Splitting one file into several accounts.

### The owner's answers (2026-10-24)

1. **Every CSV shows the check step** before importing; OFX and QFX import straight away.
2. **Remember the choices** for each account's file layout.
3. **Ambiguous dates:** the household location's standard (month first in the US) by default, as
   a setting an admin can change (Settings → Household).
4. **Remove this import** for recent imports.

## Phase 53 — scope (smaller setup fixes, 2026-10-24)

Four small things that still send an admin to a manual or a terminal. Each is its own part and
commit series; one pull request. Fable's scope review (2026-10-24) checked the outside facts
(NHTSA, SimpleFIN, Exchange, Entra) and what already exists, and is folded in.

### 53.1 — A car from its VIN

- **Type or scan the VIN** on a car's form. The camera scanner the Groceries barcode add uses
  (zxing-wasm, self-hosted) gets a `formats` setting and its own code handler, so for a VIN it
  reads Code 39, Code 128 and Data Matrix (door jambs and windshield stickers); a leading `I`
  (an import marker) is dropped. A VIN is 17 characters without I, O or Q. Its check digit is
  checked only for North American VINs (first character 1 to 5, where position 9 is one); any
  other is accepted.
- **Decoded by NHTSA's vPIC** on the server (free, no key; `DecodeVinValues`, with the same
  timeout and short cache of failures as the recall check): make, model, year, trim and engine
  (litres to one place) fill the form, each still editable. vPIC's `ErrorCode` is a list: `0` is
  a clean decode; a make with other codes is a partial decode (said in words); no make means it
  couldn't be read. The recall check (Phase 12) then has the exact make, model and year.
- **Recalls for this car:** NHTSA has no public API for open recalls by VIN (it's manufacturer
  data), so the car's recall card gets **Check this VIN at NHTSA** (nhtsa.gov/recalls, where the
  VIN box is) with a copy button for the VIN, beside the by-model list it shows now.
- **Stored on `Vehicle.vin`** (question 1): in backups (and their coverage test) and the vehicle
  CSV, shown only to grown-ups (Cars, and the Garage with it, is already grown-ups only on the
  server; corrected while building), never in logs or error reports.

### 53.2 — A smoother bank feed

What's already there stays: the setup token is checked before it's spent, the bank's own message
shows on the card, connecting starts a sync, and accounts have their Spending switches. New:

- **Step by step** on the Bank feed card: link the banks at SimpleFIN Bridge (a direct link), make
  a setup token, paste it. A token SimpleFIN refuses as used also says it may have been seen by
  someone else, and to make a new one (SimpleFIN's own advice).
- **SimpleFIN's structured errors** (protocol 2.0's `errlist`, with codes): a bank that needs
  signing in again (`con.auth`) says so in words with a link to fix it at SimpleFIN Bridge; a
  temporary failure says to try later; the old `errors` list is still read.
- **Leave an account out of this jar**: a switch per account (asked first, since it hides money),
  kept on the account (`FinAccount.leftOut`, so backups carry it). The sync stops bringing it in;
  rows it already brought stay but leave the totals and Safe to spend (question 2); switching it
  back brings it in again from the next sync.

### 53.3 — The alert mailbox, set and tested in Settings

- Settings → Alerts → **Email**: the mailbox address is typed there (a household setting,
  overriding `ALERT_MAILBOX`, which stays the fallback; question 3), by an admin on their own
  sign-in, logged in Recent changes, with **Send a test** to yourself. The page says once that the
  server setting is the fallback.
- **The test tells the failures apart by Microsoft's own error code**, in fixed words: Microsoft
  sign-in isn't set up on the server; the mailbox doesn't exist (`ErrorInvalidUser`); it isn't
  ready for mail yet (`MailboxNotEnabledForRESTAPI`, common for a few minutes after a shared
  mailbox is made); Exchange hasn't given the app access (`ErrorAccessDenied`). For the last, the
  page shows the Exchange PowerShell (RBAC for Applications, scoped to that one mailbox:
  `New-ServicePrincipal`, `New-ManagementScope`, `New-ManagementRoleAssignment`, then
  `Test-ServicePrincipalAuthorization`) with the app's client id, its enterprise app's object id
  and the mailbox filled in, ready to copy.
- Safe to set in the app: the RBAC scope only lets the app send as that one mailbox, so a changed
  address just fails its test (the README already warns never to grant tenant-wide `Mail.Send`).

### 53.4 — A link to Entra's role assignments

- The Entra check (Phase 40.4) already reads the app's service principal; it now keeps its id
  (`EntraCheck.servicePrincipalId`, written each run), so the page never calls Graph to draw a
  link.
- Settings → Sign-in, for admins when Microsoft sign-in is on: **Change roles in Entra** opens the
  app's Users and groups page in the Entra admin center
  (`…/ManagedAppMenuBlade/~/UsersAndGroups/objectId/<sp id>/appId/<client id>`; the owner
  confirms the page in the tenant, else it opens the app's Overview), beside the existing **Check
  now**, with a line that changes show here on the next check.

### Tests

- Unit: VIN shape, the North American check digit and a non-North American VIN accepted; the
  vPIC answer read into the form (a fake fetch: clean, partial, unreadable, and a long
  displacement); the scanner's formats and the import marker; `errlist` codes mapped to words (and
  the old `errors`); sendMail's error codes; the PowerShell text (ids and mailbox in, nothing
  else); the Entra link.
- Database: the VIN in a backup round trip and hidden from a kid; the mailbox setting and its
  fallback; an account left out stays out on the next sync and its rows leave the totals; the
  service principal id kept by the check.
- Browser: a car's VIN typed in (the decode faked), and the pages pass axe. No live NHTSA,
  SimpleFIN or Microsoft call in CI.
- Guides: `docs/guides/admin.md` (mailbox, Entra link, bank feed) and `docs/guides/family.md`
  (VIN on a car).

### Not in this phase

- Open recalls by VIN inside the app (no public API).
- Changing Entra roles from inside the app (it would need a write permission on the directory).

### The owner's answers (2026-10-24)

1. **Keep the VIN** on the car (grown-ups only, in backups and the vehicle export).
2. **An account left out of a jar:** its rows already here stay but leave the totals and Safe to
   spend.
3. **The alert mailbox in Settings** overrides `ALERT_MAILBOX`, which stays the fallback.

## Phase 57 — scope (dropdowns that look like the app, 2026-10-29)

The owner noticed the dropdowns look like the operating system's, not the app's. There are 51
plain `<select>`s in 29 files (none `multiple` or with `size`); their closed box gets the app's
border, but the arrow and the open list are the OS's own. Nothing decided that: it's what was
left when shadcn/ui was removed (2026-10-09). The owner picked the mixed approach most polished
apps use (2026-10-29): the app's own look on every dropdown, the native list kept for plain short
choices (phones keep their own pickers, the browser keeps accessibility), and a custom picker only
where a list is long or needs search. Three parts, two pull requests: 57.1 and 57.2 together, then
57.3 once the owner has picked its lists. Fable's scope review (2026-10-29) checked the CSS
against this codebase, the browser facts and the forms, and is folded in.

### 57.1 — Every dropdown looks like the app

- **One rule in `app/globals.css`, not 51 edits,** for `select:not([multiple], [size])`. It is
  unlayered, like the existing phone 16px rule and for the same reason: Tailwind v4's utilities
  layer beats the base layer, and `field`'s `px-3` would otherwise put the text under the
  chevron. So the rule's `appearance: none`, chevron and right padding can't be overridden by a
  select's own classes, which is the point; everything else (border, rounding, colours, width)
  stays with `field`, School's `box` and the forms' own classes.
- **The chevron is a background, not a mask** (a mask on a select clips the whole control, and a
  select can't carry `::before`/`::after`): two small `linear-gradient`s in `currentColor`,
  positioned at the right. They follow the text colour in both themes, need no image, and
  survive `field`'s `bg-background` (Tailwind's `bg-*` sets only `background-color`).
- `select:disabled` gets `opacity: 0.5`, matching the buttons (`field` has no disabled style).
- **Unchanged:** the dark-mode list colours set for Windows (`select option, select optgroup`),
  the 16px font on phones (iPhone zoom), `field`'s focus ring and 44px touch height. Behaviour
  doesn't change: the native list, phone pickers, keyboard type-to-select and screen readers are
  the browser's own.

### 57.2 — The styled open list, where the browser has it

- After 57.1's rule (so it wins on source order), inside `@supports (appearance: base-select)`
  (the test MDN uses) and `@media (pointer: fine)`: the select and its `::picker(select)` take
  `appearance: base-select`, and the open list is drawn as the app's card (rounded corners,
  border, shadow, the popover colours), the chosen option in the brand colour with a tick
  (`::checkmark`), hover and keyboard focus visible. Here 57.1's gradient chevron is turned off
  (`background-image: none`) and the browser's own `::picker-icon` is styled instead, or the
  arrow would show twice.
- **Where it applies:** Chrome and Edge 135 and later. Safari 27 (September 2026) is reported to
  ship it; verify on a device. Firefox has it behind a preference only. Everyone else keeps
  57.1's look with the native list. Form submission is unchanged: every option here has a
  `value`.
- **Phones and tablets keep their pickers:** base-select doesn't use the phone's own sheet or
  wheel (MDN), and `pointer: fine` keeps every touch-first device native: Android phones, and
  iPads, which report `pointer: coarse` even with a trackpad. A Windows laptop with a
  touchscreen reports `fine` (its mouse is primary) and gets the styled list, which is right for
  it.
- Options stay plain text, so nothing depends on the browser having this.

### 57.3 — A custom picker only where it earns its keep

- **One shared component, `components/picker.tsx`, modelled on the grocery add box's combobox**
  (`app/(app)/groceries/add-box.tsx`, a sound ARIA 1.2 combobox), which itself doesn't change.
  The add box is a free-text search against the server; a picker needs more:
  - a passed-in list filtered on the device (case and accents ignored; a zone found by its city),
    with option groups (the receipt's "On this trip" and "Everything else"), an optional emoji
    and second line per option, and a cap on rows drawn (about 50, "keep typing" below) for the
    418 time zones;
  - a strict "must be one of the options" state, the current choice shown when closed, a clear
    button, open on focus and on ArrowDown, and Home/End;
  - **both kinds of caller:** `value`/`onChange` for the controlled ones (the time zone, which
    "Use this device's" also sets; one picker per receipt line; the category picker, which has
    no form at all), and an optional `name` for forms that post to server actions;
  - **validation and reset that work:** the value is carried in a visually hidden text input,
    not `type="hidden"` (which ignores `required`), with `setCustomValidity` on the visible box
    so a required picker blocks submit with the browser's own message; and it resets with its
    form (the `reset` event React 19 fires after a successful action; every `useActionState`
    form here relies on it).
- **The lists (the owner's answer 1: all four):**
  1. **Time zone** (Settings → Household): 418 zones in one list today. The strongest case.
  2. **The receipt's item match** (Groceries → a receipt): the trip's items, then the whole
     pantry, which grows with the household.
  3. **Merge into** (Groceries → an item): the whole pantry.
  4. **Money categories** (a jar's Activity): the jar's own categories with their emoji (15 to
     start).
- **Next in line, not in this phase:** the people and contact lists (the doctor and pharmacy on
  a med, a school contact, relationships, invites, a store's members) stay short today but grow
  with Google Contacts sync (Phase 8.5), and "Which charge?" on an order has no limit. The
  picker's API is designed so they can move to it later.
- Everything else is a short plain choice (a role, a cadence, a kind, a unit) and stays styled
  native.

### Tests

- Unit: the picker's filtering (case, accents, a zone by its city), option groups, the row cap,
  and keyboard handling, as pure functions where possible.
- A guard test, like `lib/forms-guard.test.ts`: no `<select>` gains `multiple` or `size` without
  the scope's native fallback being thought about (the unlayered rule means classes can't undo
  the look, so that's the only gap).
- Browser: the accessibility pass (both themes, both widths) covers the chevron's contrast and
  focus, plus axe on an open picker; a picker chosen by keyboard and by mouse posts its value
  through a `useActionState` form and is empty again after success; a required picker blocks
  submit; a receipt with 10+ lines stays responsive. The styled list is checked absent in a
  phone-emulated context (Playwright's `isMobile` device, which reports a coarse pointer;
  `emulateMedia` can't set `pointer`).
- Guides: `docs/guides/admin.md` (time zone search) and `family.md` only if 57.3 changes how a
  list is used.

### Not in this phase

- Rich options inside native selects (icons, avatars): plain text keeps every browser equal.
- Replacing the date fields, checkboxes or radio buttons: not raised; they already follow the
  theme.
- Moving the people and contact lists to the picker (above).

### The owner's answers (2026-10-29)

1. **All four lists get the custom picker:** the time zone, the receipt's item match, Merge
   into, and the money categories (with their emoji).
2. **The styled list on mouse-first devices only** (Macs, Windows PCs, touchscreen laptops
   included); phones and iPads always keep their own pickers.

## Phase 58 — scope (looks: six worlds to live in, 2026-11-01)

Today's "themes" are one design with eight top bar colors, set for the whole family, plus
light/dark per browser. The owner wants real choices with real character, and made three calls
(2026-11-01): the six looks are Goth, Kawaii, Acanthus, Synthwave, Vaporwave and Neo-brutal; a
look belongs to the person, not the family; and each goes all in on its genre, "more than a color
palette change", because people spend more time in something worth looking at. The agreed design
is the Theme Explorer canvas (a private claude.ai artifact, in the owner's account); its art
generator is `scripts/looks-art.cjs`.

### The rules every look keeps

- **Same pages, same markup.** A look is tokens, CSS on shared hooks, art and motion. No page is
  written seven times, so a new page gets all seven looks for free.
- **Plain words stay.** "Chores" and "Today" stay visible and searchable; flavor sits beside them.
  Nothing a person needs to act on is only in a look's voice. The prototype's Vaporwave window
  titles replace the plain word for sighted users: here the title bar shows both.
- **Still usable:** text 4.5:1, tap targets 44px, a visible keyboard focus in every look (Goth's
  clipped buttons can't use the normal ring), no hover-only meaning, motion off under
  `prefers-reduced-motion`, decoration never takes a tap, and a moment never blocks or needs
  dismissing (the Vaporwave dialog closes itself).
- **Privacy:** art and voice carry nothing about any family. The wordmark comes from `Wordmark`,
  reward words from `useRewardWords`. Fonts ship with the app through `next/font`, never fetched
  from Google by the browser. Art is made here (`scripts/`), fonts are open licensed.

### 58.1 — Foundations, nothing visibly changes

The prerequisite, and the riskiest part because it touches the most files.

Two pull requests, because together it's about 250 class edits. Fable's scope review
(2026-11-01) checked the scope against the code and is folded in.

**58.1a, tokens and guards:**

- **An indirection layer is the whole mechanism.** `@theme inline` holds literal hex and
  `--font-heading: var(--font-baloo)` (`globals.css`), so `bg-ink` compiles to a fixed color and
  `next/font`'s variables live on `<html>`. So `--color-ink: var(--ink)`, the same for `sun`,
  `paper` and the sticker colors, and `--font-heading: var(--face-heading)`, with Sticker Book's
  values on `:root` and `.dark` and each look's on `[data-app-root][data-look=…]` and
  `.dark [data-look=…]`.
- **New tokens.** `--on-brand` and `--on-chrome` replace `text-white` where it means text on a
  button or on the bar (neo-brutal's buttons are pink with black text, its bar yellow).
- **Status colors stay as they are.** Measured 2026-11-01: red, green and amber classes already pair
  a light and a `dark:` shade, and every look has a day and a night, so they stay readable without
  165 edits; the browser test's `axe` run over each look catches any that don't. A look with light
  windows at night (Vaporwave) draws them dark instead, or scopes the fix to itself. Decorative
  `tomato`/`sky`/`lime`/`grape` become tokens with the rest of the palette. The pet's room and
  sprites keep their hex: pixel art is its own world, in every look. `lib/person-color.ts` returns
  its own ink hex, so it's unaffected.
- **Guards:** a test that fails on `text-white` beside `bg-brand` or `bg-chrome`. Screenshots of a dozen key pages before and after, in light and dark, must match
  apart from intended fixes.

**58.1b, shared hooks:** `components/styles.ts` strings gain stable class names (`ui-card`,
`ui-btn`, `ui-chip`, `ui-field`, `ui-page-title`, `ui-section-title`), and the 31 files that spell
out a card by hand (`rounded-2xl border-2 border-ink`) move to the shared string.

### 58.2 — A look per person, and trying them on

- **`Person.look String?`**, a preset id checked in code like `themeColor` (null or an unknown id
  is Sticker Book). A display preference like `viewMode`: not in backups (add it to `lib/backup/coverage.test.ts`'s exclusions).
  `setMyLook` in `prefs-actions.ts` saves look and color for the active profile, so anyone may
  change their own.
- **Applied on the server on `data-app-root`** in `app/(app)/layout.tsx`, which already knows the
  active profile. So no flash, a shared tablet changes with the person, and the root layout never
  reads a session. Pages outside the shell (sign-in, setup, the profile grid, errors) and print
  stay Sticker Book. The shop and money `<dialog>`s sit inside the root, so they inherit it. `body`
  keeps Sticker Book's color, seen only in an iPhone overscroll bounce.
- **`lib/looks.ts`** lists the looks: id, name, blurb, its modes' tokens, fonts, art, voice. Pure,
  like `lib/theme-colors.ts`, with a contrast test over the pairs that are really used, in both
  modes: sun/ink (34 places), paper/ink, card/ink, brand/on-brand, chrome/its text, and the rest.
- **Day and night stay per device** (today's `localStorage`, with Match device): what's comfortable
  depends on the room. Every look has both. `<meta theme-color>` follows the look's bar from the
  client, since `generateViewport` can't know the person: `theme-toggle.tsx` reads `--chrome` from
  `[data-app-root]`, and keeps its own tag whenever a look other than Sticker Book is worn, in
  every mode including Match device (today it removes the tag there).
- **Loading (one shared stylesheet in the build, see `docs/BUILD.md` 58.3; this was the plan):** each look's CSS is its own file, `app/(app)/looks/<id>.css`, loaded by a client
  `LookStyles` component through dynamic `import()`: fingerprinted under `/_next/static`, allowed by
  the CSP's `style-src 'self'`, and processed by Tailwind. Next never removes a loaded stylesheet,
  so tried looks stay in the page, inert because `data-look` scopes them. Fonts `preload: false`,
  art compressed (WebP, target under 600KB a look), so people download only what they wear. Try-on
  fetches a look when tapped and shows it once ready.
- **Offline (`public/sw.js`):** the Shop copy saves the files the HTML names, so only the worn look
  must be named there, and the worker's uncapped font list gets a cap. The copy carries whoever was
  active when it was saved, so offline Shop on a shared tablet shows their look. That's acceptable.
- **The picker tries looks on the real app, not a mock.** From the name menu and Settings' own
  card, a sheet (bottom on a phone, a side panel on a computer) opens over the page you're on with
  the poster cards, Day/Night/Match device, and Keep it / Put it back. A small client provider owns `data-look`, rendering it from
  state seeded by the server's value, so React and the page can't disagree after Keep it. Tapping
  changes only that state; only Keep it saves. The layout survives navigation, so the sheet closes
  and reverts when `usePathname` changes. Posters are native radios in the Keep it form (arrow keys
  and semantics for free, `onChange` tries it on, `SubmitButton` saves; any other button there is
  `type="button"`). From Settings it opens on Home, the richest page to judge by.
- **The theme switch at the top stays** for day and night.

### 58.3–58.8 — The looks, one pull request each

Each ships complete: tokens for day and night, type, shell (bar, rail, phone bottom bar), shared
hooks, art, idle motion, voice, and its moment. Order: Neo-brutal first (the least art and the
hardest test of `--on-brand`, so it proves the engine), then Goth, Synthwave, Kawaii, Acanthus,
Vaporwave (last because it reshapes the most, with a taskbar and windows).

- **Voice is small and bounded:** Home's greeting and date, section kickers on Home, each app's page
  title kicker, empty states where a page has one, and the moment's word. One dictionary per look in
  `lib/looks.ts`. Everything else stays the app's normal words.
- **Big buttons** keeps its size and layout in every look; Goth's headings use a readable gothic
  face there, for the kids it's made for.
- **Japanese and kanji:** "蒸気波" is part of the art. Kana kickers weren't built, and fonts moved
  to `next/font/local` after a failed Google download broke a build, leaving out kana. See
  "Fonts from npm" in docs/BUILD.md; kickers would need those files added.
- **Every look is checked on real pages,** not just Home: a long list (Groceries), a form (New
  chore), a table (Money), Calendar, a phone in Big buttons, and a dialog. Frames and tilted cards
  are the likeliest to break on dense pages, so tilts and heavy frames apply on Home and top-level
  summary cards; dense lists and forms stay straight.

### 58.9 — The moment you finish something

- **`components/look-moment.tsx`:** one component, rendered by whatever just completed, drawing the
  worn look's moment (the coffin flare, the wax seal, "DONE."). First: finishing a chore, then meds
  taken and a grocery trip finished. Decorative, `aria-hidden` (the action already announces itself),
  under 2 seconds, never a layer that catches taps.
- Sticker Book keeps its existing celebrations and the mascot's. He visits in every look and isn't
  redrawn.

### 58.10 — Guides and close

`docs/guides/family.md` (picking a look, the top switch), `docs/guides/admin.md` (a look is each
person's; what Make it yours still does), `docs/BUILD.md`, README. The prototype's CSS is removed and its art generator moved to `scripts/`. `axe` runs in the browser test across every look in both modes on a few pages.

### The owner's answers (2026-11-01)

- **The color chooser stays, per look.** Each look offers its own named colors (Sticker Book the
  eight it has today, the others about four each), and a person picks one with their look:
  `Person.lookColor String?`, checked in code against that look's list, so a color that doesn't
  belong falls back to the look's first. A color changes the accent tokens only (brand, chips,
  links, the wordmark's accent), and the contrast test runs over every look, mode and color. Art
  drawn in the accent (Goth's frames) is painted per color or takes it from a CSS mask.
- **The family's color stays too, in Make it yours,** because some things have no person: the
  sign-in page and other pages outside the shell, the letter icon, the installed app's manifest and
  the Teams app (`lib/app-icon.tsx`, `app/manifest.ts`, `lib/teams/manifest.ts`). It's also Sticker
  Book's color for anyone who hasn't picked their own, so nobody's copy changes. Its heading becomes
  "Family color", with help text saying each person picks their own look. Backups keep it.
- **New people start on Sticker Book, and choosing is part of onboarding.** The only walkthrough
  today is the admin's first-run setup (`settings/get-started`), so:
  - it gains a step, "Your look", after Make it yours (`steps.ts`, "Step n of 6", the welcome list,
    `e2e/smoke.spec.ts`), holding the picker inline. Skippable like every step;
  - everyone else (invited grown-ups, kids) has no walkthrough, so the first time a person reaches
    the app the try-on sheet opens once, with a short welcome: `Person.lookPromptSeenAt DateTime?`,
    set by Keep it, by closing the sheet, or by the setup step. Display state, not in backups. It
    doesn't open in the Pet's first reveal, over setup, or while another person's PIN is asked for;
    existing people see it once too, which is how they learn looks exist.
- **Anyone can pick any look.** No role or age check.
- **No sound for now.** The owner will come back to it.

### Everything it touches

Checked 2026-11-01, beyond the files named above:

- **Shell:** `top-bar.tsx`, `nav-rail.tsx` (rail and phone bar), `profile-menu.tsx` (the entry),
  `bell.tsx`, `app-launcher.tsx`, `loading.tsx`, `error.tsx`, the graph paper on `main#main`.
  `app/dev-preview/shell` copies the root's attributes, so it learns `data-look`.
- **Fonts:** `html` sets `font-sans`, and children inherit the computed font, so a look sets
  `font-family` on `[data-app-root]` itself as well as swapping `--face-*`.
- **Settings:** `hub.tsx` (your own card, and its bar preview of the family's color),
  `make-it-yours/*`, `setup-checklist.ts`.
- **Outside the shell, staying Sticker Book in the family's color:** sign-in, setup, invite,
  `/profiles`, `not-found`, `global-error`, `app/print/*` (forced light already). `not-found` shows
  inside no shell even for a signed-in person.
- **Unchanged by design:** the pet (hex pixel art), `lib/person-color.ts`, the mascot, `next/og`
  icons, emails, Teams messages.
- **Data:** a migration adding `look`, `lookColor`, `lookPromptSeenAt` on `Person`, the backup
  exclusions in `coverage.test.ts`, and `prisma/seed-demo.ts` giving the made-up family a mix.

## Phase 59 — scope (quick status work: chores, school and people, 2026-11-07)

The owner wants status work to feel like a good ticketing tool: see where everything stands
at a glance, change it in one or two taps, act on several at once, and open an item's details
without leaving the list. Checked against the code 2026-11-07; Fable's scope review (same day)
checked it again and is folded in.

- **Chores** (`chores/page.tsx`, `components/tasks/task-instance-card.tsx`): Done and Undo are
  optimistic; Skip and reassign sit in the ⋯ menu. Status shows only as which section a card is
  in. One chore at a time; the only bulk action is "Mark older missed".
- **Homework & tests** (`school/page.tsx`): To do, Done and Missing. A test looks like
  homework (no type). The due date, class or grade change only on a separate edit page, so
  grading takes two page loads. One kid at a time.
- **Forms & to-dos:** done or removed, **never edited**: changing who has it or when it's due
  means delete and add again.
- **People:** the list shows name, contact and role, nothing about what's open. The record
  shows chore counts and only the school's name.

### The rules every part keeps

- **One new permission, nothing else changes** (the owner's call, 2026-11-07): a kid may edit the
  details of their own homework (see 59.2), and grown-ups review it. Every other quick action
  calls the same rule the full action does today: a kid can't set or clear Missing, can't remove
  graded or missing work, touches only their own homework, may do their own or an "Anyone" chore
  and undo only what they did; only grown-ups skip, reassign, move, grade or handle forms. Rules
  that live inline in an action today move to pure functions both paths share, with tests.
- **Big buttons is unchanged.** Pills menus, selecting, the list view and presets are hidden
  whenever the view is Big buttons (`big`, including its "Everyone" board), not only on big cards.
- **Meds, and Home's big view, keep the card as it is.** The shared card gains the new pieces
  behind props Chores passes; Meds and Home pass none this phase.
- **Destructive stays asking first.** A status change isn't destructive; a remove is. `MoreMenu`
  closes on any tap inside it, so Remove in a ⋯ menu sets row state that shows `ConfirmAction` in
  the row, outside the menu (`ConfirmButton` stays acceptable where it's used today).
- **Only what's needed reaches the browser.** List rows, the side panel, pills and badges are
  client-rendered, so each maps down like `toCardInstance` (`lib/tasks/card.ts`): people as
  `{ id, firstName }`, history actors as first names only.
- **Phone first.** Every menu, popover and panel works by touch at 44px; nothing is hover-only.
  Keyboard shortcuts are out of this phase.
- **Guides in the same PR** (`docs/guides/family.md`, `docs/guides/admin.md`) for each part
  that changes what people see.

### 59.1a — One status language

**`lib/work-items`** (the adapters pure, no Prisma): one shape for "something with a status that someone
does", and an adapter per domain.

- `WorkItem = { type, id, title, who, due, status, statusLabel, tone, nextStatuses }`, where
  `type` is `CHORE` | `ASSIGNMENT` | `SCHOOL_TASK` and `who` is `{ id, firstName } | null`.
- `status` is the shared vocabulary: `DUE`, `DUE_TODAY`, `OVERDUE`, `DONE`, `TURNED_IN`,
  `GRADED`, `SKIPPED`, `MISSED`, `MISSING`. Derived, never stored, from the existing enums
  (`PENDING/DONE/SKIPPED`, `TODO/DONE/MISSING`, `OPEN/DONE`):
  - overdue and due today from the due date, using each board's own rule (chores:
    `overdueSince`, a 7-day window; homework: `isOverdue`, unbounded), so pills match the boards;
  - a skipped chore is "Missed" when it was skipped after its due day (`completedAt`'s day is
    later than `dueDate`'s), "Skipped" otherwise;
  - an assignment's status wins and a score is a suffix: `DONE` with a score is "Graded 18/20",
    `DONE` without is "Turned in", `MISSING` is "Missing" even with a score.
- Each adapter maps its row and the viewer to a `WorkItem` and lists the next statuses that
  viewer may pick, from the shared permission functions. Chore: Done / Skip or Missed / Undo.
  Assignment: Turned in / To do / Missing. Form: Done / Open.
- Unit tests over each adapter's mapping and permissions, kid and grown-up.

**`components/status-pill.tsx`:** shows `statusLabel` in its `tone` (the existing
destructive/amber/green/muted classes, which pair light and `dark:` shades and pass `axe` in
every look). With next statuses it's a button opening a small menu (the `MoreMenu` pattern);
picking one calls the domain's server action optimistically, like the chore card's Done,
reverting with a short error on failure. Without, it's a plain label.

- **Homework rows:** the pill replaces the Missing button; Edit and Remove move into a ⋯ menu.
  The tick box stays as the one-tap "turned in".
- **Forms & to-dos:** the pill beside the tick box.
- **Chore cards:** a pill in the card's action cluster (a menu can't sit inside the title's
  `<p>`); the Done button stays the primary action. The pill holds Skip / Missed, so the ⋯ keeps
  only Give to and nothing is offered twice (Fable's implementation review, 2026-11-07).

### 59.1b — Homework, tests, quizzes and projects

- **`SchoolAssignment.kind`:** enum `AssignmentKind { HOMEWORK TEST QUIZ PROJECT }`, default
  `HOMEWORK`, so existing rows are homework. In `lib/school/form.ts` as `ASSIGNMENT_KINDS`
  (`TASK_KINDS` there is already the forms' kinds).
- The add and edit forms gain a type picker; tests and quizzes show their own icon; the
  homework card's heading counts "Tests this week: n". Export (`lib/school/export.ts`) and the
  backup schema carry it (`coverage.test.ts` forces both).

### 59.1c — A history of changes

```
model WorkItemEvent {
  id          String       @id @default(cuid())
  householdId String       (FK, cascade)
  itemType    WorkItemType (CHORE | ASSIGNMENT | SCHOOL_TASK)
  itemId      String       (no FK: polymorphic)
  actorId     String?      (Person, SetNull)
  action      String       (STATUS | ASSIGN | MOVE | EDIT | GRADE | APPROVE | PUT_BACK)
  field       String?      (for EDIT: which field)
  fromValue   String?      (capped at 200 characters; never notes)
  toValue     String?
  createdAt   DateTime
  @@index([itemType, itemId, createdAt])
  @@index([householdId, createdAt])
}
```

- **Written in the same transaction as the change** by `recordEvent(tx, …)`, from every status
  and field action in Chores and School: complete, undo, reassign, skip, unskip, mark older
  missed (which becomes a `findMany` of ids, then the update and one event each), set assignment
  status, update assignment, set task done. Not from instance generation. A notes edit records
  the field name only.
- **Cleanup in code, since `itemId` has no foreign key.** Every delete of the three item models
  deletes its events in the same transaction: `deleteAssignment`, `deleteTask`, deactivating a
  chore (`setDefinitionActive`, which deletes pending instances), and the zone move's raw
  `DELETE FROM task_instance` (`lib/household-zone.ts`). Meds' instance deletes have no events;
  they're allowlisted with that reason. A guard test, like `forms-guard.test.ts` but scanning
  `app/` and `lib/`, finds every Prisma delete and raw `DELETE FROM` of those tables and fails on
  one with no cleanup or allowlist entry. Reads look up by `itemId`, so a missed orphan is
  invisible, not wrong.
- **Backups:** included (it's the family's record). Restore gives every row a new id, so:
  `workItemEvents` joins `lib/backup/schema.ts` and `build.ts`; the restore wipe deletes the
  household's events; `schoolTasks` and `schoolAssignments` gain id maps like `taskInstances`
  has; and each event's `itemId` is remapped by `itemType` (and `actorId` through `people`),
  dropping any that point at nothing. Covered in `restore.db.test.ts`. Exports leave it out.
- **Who sees it:** whoever sees the item. A kid sees history on their own homework, and on chores
  assigned to them or to anyone.
- Lands before 59.2 and 59.3, which record events.

### 59.2 — Change fields in place

- **Forms & to-dos get an edit:** `updateTask` (grown-ups) with `addTask`'s parser: title,
  kind, kid, owner, due date, amount, notes. Opened from the row's ⋯ menu as an inline form under
  the row; "I've got it" in the ⋯ menu sets the owner to the active grown-up in one tap.
- **Homework quick fields:** tapping the due date, class, title or type opens it in place; "Grade
  it" opens a score / out-of pair on any assignment, as the full form allows. Narrow actions
  (`setAssignmentDetails`, `gradeAssignment`) apply `updateAssignment`'s rules and record events.
  The full edit page stays for notes and everything at once.
- **Kids edit their own, grown-ups review** (the owner's call, 2026-11-07): a kid may change the
  title, class, type and due date of their own homework that isn't Missing or graded. The change
  applies at once, sets `SchoolAssignment.kidChangedAt`, and records `EDIT` events with the old
  values. Grown-ups see "Changed by Ivy" on the row, and School's heading says "2 changes to
  check". **Approve** clears the flag; **Put back** restores each changed field's oldest
  `fromValue` since the last review, clears the flag, and records `PUT_BACK`. Grades, Missing,
  notes and removing what a grown-up recorded stay grown-up only.
- **Two pull requests** (built 2026-11-07): 59.2a, School's in-place edits and kids' changes;
  59.2b, moving chores. A grown-up's own edit or grade of a flagged assignment counts as checking
  it (an APPROVE event), so graded work never waits; the count and the Approve / Put back strip
  show on the open list and Done recently.
- **Chores: Move to tomorrow, and Move to today** (grown-ups; the owner's call, 2026-11-07), in
  the card's ⋯ menu, for a pending chore whose definition isn't daily: tomorrow for one due today
  or overdue, and today for an overdue one. A daily chore already has tomorrow's copy
  (`@@unique([definitionId, dueDate])`), so it keeps Skip instead. The option shows only when the
  target day has no instance of that chore; the action checks again under the lock and does
  nothing if one appeared.
  - **`TaskInstance.movedFrom DateTime?`** keeps the original day. `planInstances` regenerates
    from today and skips only dates that already have an instance, so a chore moved off today
    would be created again. `recentInstances`' query and `PriorInstance` carry `movedFrom`, and
    `planInstances` treats those dates as taken. A second move keeps the first `movedFrom`.
  - **Move back** (the undo) restores `movedFrom` while it's still pending, and clears it.
  - **Zone moves (Phase 49):** `movedFrom` joins `DAY_COLUMNS` in `lib/household-zone.ts`,
    shifted plainly (no dedupe), with a `household-zone.db.test.ts` case; the move runs under
    `withStoredDays`.
  - Turning a chore off deletes its pending instances, a moved one included; turning it back on
    brings today's back. Chores' edit doesn't delete instances (only Meds' does), so an edit
    leaves a moved one alone. Backups carry the column.

### 59.3 — Pick several, act once

- **Select mode** (grown-ups, not Big buttons): a "Select" button on Chores and on School's
  homework list turns rows into checkboxes, with a sticky bar at the bottom: count, the actions
  that fit everything selected, and Cancel. Client state; it clears when the page or filter
  changes.
- **Actions:** Chores: Done, Skip / Missed, Reassign to…, Move to tomorrow. Homework: Turned
  in, To do, Missing. Forms: Done.
- **The per-item cores move out of the actions first.** `completeInstance`, `uncompleteInstance`
  and `reassignInstance` live in `chores/actions.ts` with their own transaction, auth and
  revalidation, and throw on a bad id; `lib/tasks/skip.ts` uses the global client. Each becomes a
  core in `lib/tasks/` taking a `Prisma.TransactionClient` and returning `{ ok, reason }`; the
  single actions and the bulk action both wrap them. School's status cores the same.
- **Bulk server side:** one action per domain taking `{ ids, action, value }`, zod-checked, at
  most 30 ids, all in one transaction. An id that fails a rule is skipped and counted, never
  thrown, and the bar says "Done 4, skipped 1 (already done)". Events per item. On a bulk Done,
  the highest milestone crossed is reported once, through the existing `MilestoneToastBoard`.
- **Two presets, fixed in code,** in a small client menu beside the person filter on Chores
  (which is a server component):
  - **Sick day:** skip everything that person has due today (asks first, says how many).
  - **Hand off:** reassign that person's pending chores for today and tomorrow to someone else.
  Both are the bulk action with a prepared selection, so they inherit its rules and tests.

### 59.4 — See everything open, and the person at the centre

**59.4a, School across students and the list view:**

- **"Everyone" on School** (grown-ups, more than one student): `?kid=all`, a chip before the
  students' (an unknown value still falls back to the first student). One list of every student's
  open homework, tests and forms, each row with the student's name. Kids see only their own tab.
- **Compact list:** a Cards / List switch on Chores and on School's homework list, remembered
  per person on the device (`localStorage`, wrapped, keyed like `nav-rail.tsx`, rendered after
  hydration the same way). List rows are one line: pill, title, who, due, and points or class.
  Filter chips live in the URL: Overdue, Today, Mine (`person=<self>`), Unassigned (a new
  `getBoardInstances` option) on Chores; Overdue, This week, Tests, Missing on School.
- **As built (2026-11-07):** School's homework is already a list of rows, so the Cards / List switch is
  Chores' only; School's rows open the panel from **Details & history** in their ⋯ (tapping the words
  stays the quick edit). The panel's edit forms close it when they save.
- **Side panel:** tapping a row's title in the list opens a panel (bottom sheet on a phone,
  right-hand panel on a computer, the `look-sheet.tsx` pattern) with the item's fields editable
  through the 59.2 actions, its pill, and its history (who, what, when, newest first). The URL
  gains `?item=<type>:<id>` alongside the page's own params, so back closes it and a link opens
  it. Cards keep today's behaviour.

**59.4b, People:**

- **People list badges** for household members: "2 overdue", "1 missing", "Test Thu" (the
  soonest test this week), counted by each board's own overdue rule, from one grouped query per
  type, only for apps that are on. A kid viewer sees only their own badges.
- **Person record "Open items":** replaces the chore-count summary with that person's open
  chores (7 days), homework and tests, and forms they own, as `WorkItem` rows with pills and the
  side panel. A kid looking at a sibling sees chores only, as today. Links to the full boards
  stay.

### Tests

- Unit: each adapter's mapping, labels and next statuses per role; `planInstances` with
  `movedFrom`; the bulk cap and partial-failure count; badge counting; Put back's choice of value.
- DB (`*.db.test.ts`): events written in the same transaction and deleted with their item;
  restore remapping events; `updateTask` scoping; move with and without a clash, and across a
  zone move; a kid's edit flagged, approved and put back; bulk across households refused.
- Guard: every delete of an assignment, school task or chore instance cleans up events.
- Browser: `axe` over School (Everyone, list view, side panel open) and Chores in select mode,
  in two looks.

### Not in this phase

- Keyboard shortcuts (j/k, x, d, s, ?): later, if the computer gets used for this.
- Meds and vehicle jobs on the shared pieces (they'd be a fourth and fifth adapter).
- Presets anyone can build; an activity feed rebuilt on `WorkItemEvent`.
- Notifications for a kid's change; it shows on School and the row.
- Tagging tests on Home's School card and the calendar (59.1b tags them on School only).
- An LMS connector filling assignments (still waiting on the school's system).

### Pull requests

59.1a pills, 59.1b kinds, 59.1c history, 59.2 edit in place, 59.3 select and bulk, 59.4a
Everyone, list and panel, 59.4b People. Each against `main` with auto-merge and Auto-fix on.

### The owner's answers (2026-11-07)

- **Kids edit their own homework details; grown-ups have the final say.** The change applies at
  once, and a grown-up approves it or puts it back.
- **Moving chores:** not daily ones (Skip covers them); Move to tomorrow, and Move to today for an
  overdue one.

## Phase 60 — scope (the fix-it batch, 2026-11-07)

The first of six phases from the review of 2026-11-07 (all of it, phase by phase, the owner's
call). This one is small corrections only: money numbers that run high, a med that can be taken
early, a new car that's all red, alerts that vanish unseen, and People that can't find a full
name. No new screens. Checked against the code 2026-11-07; Fable's scope review (same day) is
folded in.

### 60.1 — Money numbers

- **Stale holds.** `supersededPending` (`lib/finance/reconcile.ts`) only lets a pending feed row
  go when its date is inside the window the feed was asked about (from the last good sync minus
  10 days). A hotel, rental or fuel hold older than that which posts under a new id stays ACTIVE
  and pending for good, and budgets count it next to the posted charge. Now also: a pending row
  the feed didn't report that is older than `STALE_PENDING_DAYS` (14) is SUPERSEDED, wherever
  the window starts, except when the feed returned no rows for the account at all (an account
  error): then a wrong SUPERSEDED would be for good, since the feed never reports it again.
  Same rule, pure, with tests.
- **One payment, one bill.** `paidCheck` (`lib/finance/recurring.ts`) answers with `outs.some`,
  so a single check pays every hand-added bill and a one-off charge can pay several found bills.
  A bill's own merchant still pays it as today; a shared charge (a check, or one from nothing
  regular) now pays one bill only: the nearest in amount still unused, and it's spent. Answers
  are remembered per bill and due day inside the closure, so the bills page asking twice (Coming
  up, then each bill's card) gets the same answer. Callers pass a bill key (`manual:<id>`). In the
  forecast, found bills ask first; a found bill only takes a shared charge when nothing of its
  own paid it, so the order rarely matters, and the comment says so.
- **Refunds.** `guessCategory` deliberately returns null for money coming in that isn't income
  or a transfer, so a store return sits uncategorized and doesn't reduce that category.
  `categorizeJar` now files such a refund under the category of the latest charge from the same
  merchant key in the jar (a second query: ACTIVE, money out, categorized, any source, PERSON
  included), as AUTO. Keyless rows (`""`, `"-"`) never inherit. A rule still wins; with no
  earlier charge it stays uncategorized as today. Re-run each sync, so re-filing the charge moves
  the refund with it.
- **Keywords** (`KEYWORDS` in `lib/finance/categories.ts`): `max` → `hbo max`, or a key that is
  exactly `max` (`merchantKeyOf` already drops `.com`), so an office-supply "... Max" isn't a
  subscription; `gas` → `gas station|gasoline` and `natural
  gas|gas company` added to bills; `healthcare|health insurance` added to health (it's checked
  before travel, so "United Healthcare" stops being a flight; health insurance moves from Bills
  to Health, on purpose). Regression cases in
  `categories.test.ts`.

### 60.2 — Meds can't be taken ahead

`completeInstance` (`app/(app)/meds/actions.ts`) has no due check, and Upcoming (the next 14
days) offers Taken, so a stray tap takes tomorrow's dose: points, and stock comes off early. Now a
dose due on or after tomorrow's midnight (household zone, `atMidnight`/`addDays` from
`lib/tasks/schedule`) is refused, and the card gets a `notYet` prop that hides the complete
button; Meds' Upcoming passes it. Refused before the transaction (an Error, so a stale page says it
couldn't save). Chores are unchanged (doing tomorrow's chore early is fine).

### 60.3 — A new car isn't all overdue

`computeDueStatus` (`lib/vehicles/due-status.ts`) calls an item with no last-done mileage or date
OVERDUE, so the starter items a new car gets from `addTemplateItems` all show red and fill Home's
overdue list. A new status `UNKNOWN` ("Not logged yet", neutral) for never-done items: not on
Home's overdue list, not counted by the mascot, sorted after OVERDUE and UPCOMING, and the item
card says to log when it was last done. Switches that change: `lib/vehicles/queries.ts` ranks,
`components/vehicles/maintenance-item-card.tsx` (union and styles), and the print page's ternary
(which would silently say "OK"). Home, the mascot facts and the calendar source already only look
at OVERDUE or a due date.

### 60.4 — Alerts and People

- **The bell** (`openBell`, `app/(app)/notification-actions.ts`) shows 10 and marks every unread
  one read. Now it marks read only the ids it returned (`markRead(personId, ids)`, still scoped to
  the recipient). The Notifications page marks what it shows as read from a small client piece
  after it renders (an action, not a write during render, so the layout's count isn't racing it).
  A ping landing in between stays unread until the next poll: accepted.
- **"Haven't talked in a while"** (`staleCandidates`, `lib/people.ts`) also leaves out anyone who
  is a school contact (`schoolContactFor: { none: {} }`), like prescribers and pharmacies. A
  check-in setting of 0 means never remind (`pickStaleContacts` skips it after the household check;
  the action's schema becomes `.nonnegative()`, the field gets `min={0}` and says so).
- **People search** (`listPeople`) splits the query into words; every word must match first name,
  last name, email or phone, so "Ivy Parker" finds Ivy Parker (empty words dropped, five at most).
- **Calendar person filter** (`app/(app)/calendar/page.tsx`, `lib/calendar/agenda.ts`) keys
  chips, colours and `?who=` by person id, not first name. `AgendaItem` gains `whoId` (set for
  chores, doses, school due items and school events); chips show `shortNames`.

### 60.5 — School fees

`parseTaskForm` (`lib/school/form.ts`) turns the amount into cents with float maths. It now uses
`parseMoneyInput` (`lib/money.ts`) with `max` $100,000 as today, the money rule everywhere else.
"12.345" and "1e3" are now refused instead of rounded.

### Tests

Unit tests for each pure change (stale holds, one-to-one paid, refund category, keywords, med
not-yet guard as a pure helper, UNKNOWN status, stale contacts with 0 and school contacts,
search words, agenda person by id, fee parsing). A DB test for `categorizeJar` refunds and for
`markRead`. Existing e2e must stay green.

### Guides

`docs/guides/family.md`: cars ("Not logged yet"), the bell and Notifications page, check-in 0,
calendar chips by person, Meds' Upcoming. `admin.md` if it describes any of these.

### Not in this phase

Everything else from the review: the server safety net (61), reminders (62), data between apps
(63), daily friction (64) and new capabilities (65).

## Phase 61 — scope (the server safety net, 2026-11-07)

The second phase from the review of 2026-11-07. It decides whether a bad night is recoverable
and visible: backups that are encrypted and kept in three places, jobs that can't take each
other down, a page that says whether they ran, a database login that can only touch data, and
guard tests for the rules that were convention. Checked against the code 2026-11-07; Fable's
scope review (same day) is folded in below.

### The owner's answers (2026-11-07)

- **Backups go to the NAS and OneDrive** (3-2-1: the server, the NAS, the cloud).
- **Encrypted with `age`; the private key lives only in Bitwarden.** The server holds the public
  key, so it can make backups it can't read.
- **The least-privilege database login now**, the same in development, CI and production.

### 61a — Jobs that can't take each other down, and a page that says they ran

- **One failure, one job** (`lib/background.ts`): each job (zone sync, money, purges, the Entra
  check, the new cleanup) runs in its own try/catch. A failure reports the real error through
  `captureError` (scrubbed by `lib/observability/scrub.ts`), not just its class name, and the next
  job still runs.
- **Heartbeats:** a `SystemHeartbeat` table (`name` id, `lastOkAt`, `lastErrorAt`, `lastError`
  short and scrubbed, `detail` text, `updatedAt`). Each job records ok or failed on every tick;
  the nightly backup records its own row (see 61b). Not household data: no FK, not in the app's
  backup file (`lib/backup`), cleared by nothing.
- **System card** on Data (grown-ups' page, beside Backup history): each job's last good run
  and last failure, and the nightly backup's last run with its size and where it was copied. A
  job quiet for more than three ticks, or a backup older than 36 hours, shows as late.
- **An outside check-in (optional):** `HEALTHCHECK_PING_URL` is called after a tick where every
  job succeeded, and `/fail` appended when one didn't (the healthchecks.io convention). `http:` or
  `https:` (the owner sets it; a LAN-hosted checker is fine), a 10-second timeout, after the
  tick's work, with its own `.catch` so a failed ping is only a log line. `BACKUP_PING_URL` does the
  same for the backup script.
- **Cleanup** (`lib/retention.ts`, a job on the tick): sessions expired more than a day ago and
  read notifications older than 90 days, in batches, with counts in the job's heartbeat detail.
  Not touched: sign-in events (append-only by design, `lib/sign-in-events.ts`: a security log the
  owner reads), rate-limit rows (Better Auth prunes its own), sign-in challenges (already purged),
  work-item history (kept).
- **Logs in one shape** (`lib/observability/log.ts`): `log.info|warn|error(event, fields)` writes
  one JSON line to stdout (time, level, event, fields) on the server; fields are scrubbed with
  `scrubText`. Fields are ids, counts and fixed words only (typed `Record<string, string |
  number | boolean>`), never names. `captureError` also logs the error's class (and for Prisma
  errors only class and code, the rule `scrubEvent` keeps; other messages through `scrubText`),
  so an error is seen without Sentry. The server's `console.*` calls (14) move to it, except
  `proxy.ts` and `lib/crypto.ts`'s key hint (the proxy must not pull Sentry or Prisma in). Client
  components keep `console.error`. A heartbeat's `lastError` is the same short, scrubbed text.

### 61b — Encrypted backups in three places

`scripts/backup-prod.sh`:

- After the dump is checked with `pg_restore --list`, it's encrypted with
  `age -R "$BACKUP_AGE_RECIPIENTS"` (a file of public keys, default
  `/etc/familyos/backup-recipients.txt`) to `familyos-<time>.dump.age`, and the plain dump is
  removed. No recipients file: the script stops with an error (an unencrypted backup is never
  quietly made again). The `.counts` file holds table names and numbers only and stays plain,
  named `familyos-<time>.dump.age.counts`; the keep-days `find` patterns cover both names.
- **NAS** as today, with the `.age` file. **OneDrive:** when `BACKUP_RCLONE_REMOTE` is set (an
  rclone remote the owner configures, e.g. `onedrive:Backups/app`), `rclone copyto` each file,
  then `rclone check --one-way --include "familyos-<time>.*"` on the folder that it arrived; old
  ones past `BACKUP_KEEP_DAYS` removed with `rclone delete --min-age <keep>d`. A failed copy fails the script (and its ping).
- Writes its heartbeat row (`backup`) through psql, an upsert that sets `updatedAt` itself
  (Prisma's `@updatedAt` has no database default): time, size, and "NAS, OneDrive" or which
  copies failed. Pings `BACKUP_PING_URL`.
- `scripts/restore-drill.sh` takes a `.age` file and an identity (`AGE_IDENTITY_FILE`, or asks to
  paste the key from Bitwarden into a file in the drill's own temp folder), decrypts into that
  temp folder, and carries on as today. A plain `.dump` still works for old backups. Its
  `pg_restore` gains `--no-privileges` (a dump names the app's role, which a fresh drill
  database doesn't have yet; migrate grants it again), and so does README's restore.
- CI's container test (`scripts/container-test.sh`) installs `age`, makes a throwaway key pair,
  and backs up and drills with it. `container.yml`'s change filter adds the scripts it runs.
- README "Running in production": install `age` and `rclone`, make the key pair
  (`age-keygen`), keep the private key in Bitwarden, put the public key on the server, set up the
  OneDrive remote with a folder of its own. Disk encryption: the VM's disk and the NAS share
  should be encrypted (LUKS or the hypervisor's), since database files are plaintext at rest;
  say how to check. (Changed 2026-12-14, owner's call: disk encryption is optional; admin guide
  §3, "Disk encryption (optional)".)

### 61c — A database login that can only touch data

- Two URLs: **`DATABASE_URL`** is the app's (role `familyos_app` in production, `familycrm_app` in
  development and CI): `SELECT, INSERT, UPDATE, DELETE` on the tables and `USAGE, SELECT` on
  sequences, nothing else, plus `SELECT` on `_prisma_migrations` (the app's own backup file records
  the last migration, `lib/backup/build.ts`). **`MIGRATE_DATABASE_URL`** is the owner's, used by
  `prisma.config.ts` when set (migrations, seeds, test databases being made) and by the migrate
  service.
- **`scripts/migrate.mjs`** (the migrate image's command, and `npm run db:migrate`): runs
  `prisma migrate deploy` with the owner URL, then makes sure the app's role exists with the
  password in `DATABASE_URL` and has exactly those grants, through `prisma db execute --stdin`
  (no new dependency; it reads the URL from `prisma.config.ts`, so the script hands the child the
  owner URL in its env). The password is percent-decoded and goes in as a quoted literal with
  quotes doubled; the role name must match `^[a-z_][a-z0-9_]*$`. It also sets `ALTER DEFAULT
  PRIVILEGES FOR ROLE <owner> IN SCHEMA public` so tables later migrations make are covered.
  Grants live in each database, so everything that makes a database runs this script, not bare
  `migrate deploy`. When both URLs name the
  same user (an install that hasn't split them yet), it says so and does nothing more.
- Docker: the migrate stage of the `Dockerfile` copies `scripts/migrate.mjs` and runs it; `familyos.env.example`,
  `.env.example`, CI (`ci.yml`), `scripts/restore-drill.sh`, `container-test.sh` and
  `break-glass-test.sh` set both URLs, and CI's migrate step runs the script.
  `lib/test-support/auth-harness.ts` and `e2e/serve.mjs` make and drop databases with the owner
  URL, run the script with both URLs pointed at the new database, and run the app with the app's.
- A DB test checks the app's role can't `CREATE TABLE` (Postgres 15+), `DROP`, `TRUNCATE` or
  write `_prisma_migrations`, and can do everything the app's own raw SQL does (advisory locks,
  `household-zone.ts`'s updates and deletes).
- README and `docs/guides/admin.md`: the new setting, and the one-time move for an existing
  install (add `MIGRATE_DATABASE_URL` with the old login, change `DATABASE_URL` to the new role,
  recreate).

### 61d — Guard tests for what was convention

- **Every server action checks who's asking** (`lib/action-guard.test.ts`): every exported async
  function in a `"use server"` file starts with a known check: the core ones
  (`requireActiveProfile`, `requireAdult` and friends), a file's own helper that itself starts
  with a core check (the test reads the helper), or another exported action of the same file (a
  delegation, as `lib/adult-apps.test.ts` allows). An allowlist with a reason each covers the rest
  (setup and invite before anyone is signed in, the dev preview).
- **Actions of a switchable app check it's on:** a new `assertAppOn(householdId, app)` in
  `lib/app-guard.ts` sends the tab to the app's "turned off" note (a redirect: Next hides a thrown
  action's message in production; Fable's review of 61d), and every action
  in a switchable app's folder calls it: inside the domain's own helper where there is one
  (`requireJar`/`moneyViewer` for Money, `petProfile` for the pet, whose redirect becomes this),
  else as the action's next await after its auth check. The guard test enforces it per folder.
  Home and the list call chores and school actions only for apps that are on (`appsOffFor`), so a
  redirect there means a stale page.
- **e2e: a kid's profile.** In `smoke.spec.ts`, Ivy (made in the guided-setup test) gets a PIN from
  Settings → Household, Dad switches to her profile, and Money, Data, Cars and the Garage send her
  Home (Settings isn't one: a kid has their own there); a grown-up export route answers 403 from her session; five wrong PINs (`MAX_PIN_ATTEMPTS`)
  lock the switch; then back to Dad with his own PIN.

### 61e — Small things

- README: the stale "nothing is scheduled or copied off the machine yet" line.
- `next.config.ts`: the static CSP header stays (it covers what the proxy skips: `/api/`, static
  files, RSC requests, and the two are enforced together); only its stale comment is fixed.
- The mascot: a statically imported client component ships with the route even when it doesn't
  render (Next's lazy-loading guide), so Bunson loads through `next/dynamic` in a small client
  wrapper, fetched only when he's chatty.

### Tests

Unit: job isolation (one throws, the rest run, heartbeats say so), retention cutoffs, the log's
shape and scrubbing, the ping URL rule, the role script's SQL (quoting), the action guard.
DB: heartbeats, retention, the app role's limits. e2e: the kid profile. A shell test for the
backup script's refusal without recipients (`BACKUP_NAS_NOT_A_MOUNT=1` style, run in CI's
container test).

### Not in this phase

Splitting `finances/actions.ts`; column encryption for med notes; anything from 62–65.

### Pull requests

61a jobs and System (with 61e), 61b backups, 61c database login, 61d guards and the kid e2e.

## Phase 62 — scope (reminders, 2026-11-07)

The third phase from the review of 2026-11-07. Today the app only speaks up about orders, money,
backups and sign-ins (`NotificationKind`); a missed dose, a car due for service, a form due
tomorrow or a birthday next week waits until someone opens the right page. This phase adds
reminders on the background tick, through the alerts the app already has (the bell, phone
push, Teams, email). Checked against the code 2026-11-07.

### The owner's answers (2026-11-07)

- **Reminders go to whoever the item belongs to.** A dose: the person it's for, and the
  grown-ups. A car, a form or a fee: the grown-up handling it (a form's owner; cars have no
  owner, so the grown-ups). Birthdays and anniversaries: the grown-ups (not the person whose day
  it is). Each grown-up can switch each kind off in Settings → My notifications.
- **Quiet hours are each person's own setting.** Nothing is pushed in them, except a missed dose.
- **A morning summary, opt-in**, by email or Teams, at 7am household time; off by default.

### The rules every part keeps

- **Kids get the bell only**, as for store orders today (`notifyPerson` without
  `deliverNotifications`); My notifications already tells them notifications are for grown-ups.
- **Once per thing per person.** A `ReminderSent` row (`personId`, `key`, `sentAt`,
  `@@unique([personId, key])`) is claimed in the same transaction as the bell row, like
  `FinAlertSent` (`claimAndRecord`, `lib/finance/alerts.ts`); a P2002 means already sent. Keys
  carry the occurrence (`dose:<instanceId>`, `school:<taskId>:<due day>`, `date:<dateId>:<day>`,
  `car:<itemId>:<lastDoneAt|lastDoneMileage>`, `med:<medId>:<low since>`), so the next one
  reminds again. Rows older than 400 days are cleared on the tick, like money's.
- **Quiet hours defer, never drop.** A reminder in someone's quiet hours isn't claimed; the next
  tick after they end sends it, if it still applies (windows below are wide enough to survive a
  night).
- **Only switched-on apps** (`householdWithAppOn`): Meds, Cars, School; dates belong to People,
  which is always on. Never amounts, never anything from a money jar.
- **Wording names the item and when, nothing more** ("Ivy's 8:00 dose of Amoxicillin wasn't
  marked", "Oil change on the van is due in about 5 days"), linking to its page or panel.
- **One job, `reminders`**, in `lib/background.ts`'s list and the System card (`lib/heartbeat.ts`),
  with each kind computed in its own try/catch so one bad kind doesn't stop the rest.

### 62a — The engine, preferences, and the first four kinds

- **Schema:** `NotificationKind` gains `REMINDER_DOSE`, `REMINDER_MED_LOW`, `REMINDER_SCHOOL`,
  `REMINDER_DATE`, `REMINDER_CAR`, `REMINDER_RECALL`. `ReminderSent` as above. `ReminderPrefs`
  (`personId` id): `off String[]` (kinds switched off), `quietStart Int?` and `quietEnd Int?`
  (minutes after midnight, household time; both or neither; may wrap midnight),
  `digestEmail Boolean`, `digestTeams Boolean`, `digestLastOn String?` (62c). Not in the app's
  backup file (preferences and send history, like `AlertPrefs`), and listed as left out in
  `lib/backup/coverage.test.ts`.
- **`lib/reminders/`**: pure planners per kind (rows in, `{ kind, key, recipients, title, href,
  urgent }` out) and `run.ts`, which loads, plans, filters by prefs and quiet hours, claims and
  delivers (`deliverNotifications(..., { channels: "prefs" })` for grown-ups).
- **Missed dose:** a PENDING MED instance whose time passed more than 90 minutes ago and within
  the last 24 hours. To the person it's for (bell if a kid) and every grown-up with Meds. Urgent:
  ignores quiet hours.
- **Med running low:** days of supply = on hand ÷ (dose amount × doses a day), doses a day from
  `timesOfDay` and the frequency (daily every N days, days of week, weekly; monthly and once
  don't count). Low at 7 days or fewer, or at `refillThresholdQuantity` when that's higher. To
  the grown-ups. Key carries the day it went low; when stock rises above, the row is cleared so
  the next time it runs low reminds again.
- **School form, fee or to-do due:** an OPEN `SchoolTask` due today or tomorrow. To its owner
  when they're a grown-up, else every grown-up. Key carries the due day.
- **Birthday or anniversary:** an `ImportantDate` (BIRTHDAY or ANNIVERSARY) whose next
  occurrence is within 7 days. To every grown-up except the person it's about. Key carries the
  occurrence day.
- **My notifications** (grown-ups): a **Reminders** section listing the six kinds with a switch
  each (on by default), and **Quiet hours** (from, to, or off). Server actions with
  `SubmitButton` and zod; only one's own row.

### 62b — Cars and recalls

- **Maintenance due within 7 days:** by date (`daysRemaining` 0–7) or by miles, estimated:
  miles a day from the last 90 days of fill-ups and service logs (first and last odometer
  readings; at least two readings 14 days apart, else no estimate), and `milesRemaining ÷ miles a
  day ≤ 7`. Overdue items remind once too. To every grown-up with Cars.
- **A recall newly found:** the job asks NHTSA (`checkRecalls`, already day-cached) for each car
  with a VIN or model, once a day, and keeps `VehicleRecallSeen` (`vehicleId`, `campaignNumber`,
  `firstSeenAt`, unique pair). The first run for a car only records what's there (no flood); a
  campaign seen later reminds, unless already acknowledged (`VehicleRecallAck`). To every
  grown-up with Cars.
- The vehicle page shows the estimate ("about 31 miles a day") where it uses one.

### 62c — The morning summary and days left on Meds

- **Summary:** for each grown-up with `digestEmail` or `digestTeams`, the first tick at or after
  7:00 household time (and outside their quiet hours) sends one message if `digestLastOn` isn't
  today: today's chores and doses (theirs, and the household's count), school due today and
  tomorrow, cars due this week, dates this week. No money. Email through the alert mailbox
  (`sendEmail` gains an optional multi-line body), Teams through the family app as a card with
  lines. Nothing to say: nothing sent. `digestLastOn` set when sent.
- **My notifications:** **Morning summary** with the two switches, each shown only where that
  channel works (a mailbox; the published family app and a Microsoft sign-in).
- **Meds:** each medication with a count shows "about N days left" on /meds and Manage, from the
  same days-of-supply helper.

### Settled after Fable's scope review (2026-11-07)

These replace what's above where they differ.

- **Owner's answers, second round:** reminders get **their own Teams and email switches** in My
  notifications for any grown-up (`ReminderPrefs.teamsEnabled`, `emailEnabled`; today's
  `AlertPrefs` switches are admins' store alerts); push and the bell always. A missed dose
  **names the medicine everywhere**, outside the app too. Dates remind for **everyone in People**,
  the same list as Home's Upcoming dates.
- **Doses exist before anyone looks:** the job runs `ensureInstancesGenerated(householdId,
  tomorrow, "MED")` for each household with Meds on before planning (instances are otherwise made
  only when a page opens).
- **Dose key:** `dose:<definitionId>:<dueDate ISO>`, since an edit or a restore re-makes this
  morning's instance with a new id. Inactive medications are skipped. Only timed rows (a time in
  `timesOfDay`) count; the person it's for is the instance's `assignedToId` (none: grown-ups only).
- **Med low key:** `med:<medId>`; the tick deletes that row when the med is no longer low, so the
  next time it runs low reminds again. No dose amount: only the quantity threshold counts. Days
  of supply: DAILY times/interval, INTERVAL_DAYS times/interval, DAYS_OF_WEEK times × days/7,
  WEEKLY times/(7 × interval); MONTHLY and ONCE give no estimate. The refill item on the
  shopping list stays as it is.
- **Grown-ups** (`lib/reminders/people.ts`): household members with role ADULT or ADMIN, Entra
  access not ended; the bell even without a sign-in of their own, outbound as `deliverNotifications`
  allows.
- **Delivery:** bell rows, then `deliverNotifications` with a new channel mode `"reminders"` that
  reads `ReminderPrefs` for Teams and email (push always), and a card per kind (`💊 Meds` /
  `Open Meds`, `🎒 School`, `📅 People`, `🚐 Cars`), which the email's link text follows too.
- **Recalls (62b):** NHTSA's day cache doesn't apply outside a request, so `Vehicle.recallsCheckedAt`
  limits it to once a day per car; a car needs year, make and model (not a VIN) to be checked. A
  failed check in the job can blank the Cars page's recalls for ten minutes (the module's shared
  negative cache): accepted.
- **First run:** small for doses (a day), school (two days) and dates (a week). Overdue car items
  all remind once on the first run: accepted (62b says so in its guide line). A `ReminderSent` row
  is cleared after 400 days, so an item overdue that long with no log reminds once more.
- **Not in the backup file**, noted in `lib/backup/schema.ts`'s header like `AlertPrefs`.
- **My notifications lists only what can be changed:** a kind whose app is off isn't listed, and
  the car kinds arrive with 62b.

### Tests

Unit: each planner (windows, recipients, kids, keys), days of supply per frequency, quiet hours
(wrapping midnight, urgent through), miles-a-day estimate, digest content and the 7am rule.
DB: claim once per person and key, quiet hours defer then send, low-stock clearing, recall
baseline then new. Guides: family.md (reminders, quiet hours, summary, days left), admin.md (the
System card's new job, the mailbox and Teams for summaries).

### Not in this phase

Per-person reminder times, snoozing, reminders by SMS, money in the summary, anything from
63–65.

### Pull requests

62a engine and four kinds, 62b cars and recalls, 62c summary and days left.

## Phase 63 — scope (data flowing between apps, 2026-11-07)

The fourth phase from the review of 2026-11-07: the CRM idea, where something known in one app
helps another. Checked against the code 2026-11-07.

### The owner's answers (2026-11-07)

- **Bills show on the Calendar only**, by name, and only to members of that money jar; no
  amounts, nothing on Home.
- **Finishing a grocery trip asks how many** were picked up of an item that came from a medicine
  or a car supply ("Picked up Amoxicillin: how many?") and adds them to its stock.
- **Medicine refill items stay on the shared list**, as today.

### 63a — Restock from a trip, and school fees in Coming up

- **Where a list item came from:** `ShoppingListItem` gains `medicationId String?` and
  `vehicleSupplyId String?` (FK, SetNull). `requestItemByName` takes an optional `source`, which the
  meds refill hook (`completeInstance`) and the vehicles low-supply hook (`logMaintenanceDone`) pass;
  an item already on the list gains the source if it had none. `PurchaseItem` carries the same two
  ids, copied by `completeTrip`, so the trip remembers them.
- **Finish trip asks:** Shop view's Finish (`shop-view.tsx` → `completeTrip`) first shows, for done
  items with a source whose stock is counted (`quantityOnHand` not null), one number field each
  ("Picked up Amoxicillin: how many?", prefilled with the list quantity, 0 allowed, Skip leaves
  stock alone). `completeTrip(restock?: { itemId, amount }[])` validates with zod (ids on the
  household's active list, done, with a source; amounts 0–10,000) and, in the same transaction,
  adds to `Medication.quantityOnHand` (household-checked through its definition) or the supply
  (`lib/vehicles/supply-stock.ts addStock`, already household-scoped). Items without a source, or
  with an uncounted stock, ask nothing. Works the same from the Groceries page's own Finish if
  there is one; offline-queued trips (`lib/offline`) restock nothing (they never asked).
- **School fees in Coming up and Safe to spend:** open `SchoolTask`s of kind FEE with an amount
  and a due date are read for a jar (bills page and alerts' forecast) as one-off hand-added bills
  (`ManualBillInput` with cadence ONCE, `id` `school:<taskId>`, `matchKey` ""), so they count once
  until paid or marked done. Read through a new finance-owned helper (finance may read school;
  school never reads money). Jar members are adults, so nothing new reaches anyone. Marked with 🎒
  in the list instead of ✍️, with a link to School.

### 63b — Bills on the calendar, and a car charge into Cars

- **Bills on the calendar:** a finance-owned `lib/finance/calendar-bills.ts` exports one function,
  `billDays(viewer, from, until)`: for each jar the viewer is a member of (their own sign-in, as
  `moneyViewer` requires), the found regular bills (`findRecurring` + `isRegularBill`, not hidden)
  and hand-added bills with a due day in the range, as `{ day, name }` only (no amount, no jar
  id). `getAgendaWeek` gains a `bill` kind (💸, "Bills" in the kind order after dates) from it, for
  grown-ups with Money on. eslint gets a narrow exception like `TRIP_LINKS_EXCEPTION`:
  `lib/calendar/queries.ts` may import `@/lib/finance/calendar-bills` only; everything else in the
  aggregator guard stays. Not in the Outlook write-back (`lib/calendar-sync`): that calendar is
  shared. Bills link to `/finances` (the jar list), never a jar id.
- **A car charge into Cars:** on a Money charge filed under "Gas & car" (`car`), the charge sheet
  (`txn-sheet.tsx`) offers **Log as a fill-up** and **Log as a service** for each active car, links
  to `/vehicles/<id>?fuel=<cents>&on=<day>` or `?service=<cents>&on=<day>`. The car page reads
  those (validated: cents a whole number up to $100,000; day a real date) and opens the fuel form,
  or shows a note to pick the item, with cost and date filled. Nothing is linked back (no FK from a
  log to a transaction): it only saves typing. Cars is adult-only, as Money is.

### 63c — Who's connected, and search that lands on the thing

- **A contact's page** (`people/[id]/page.tsx`, grown-ups) gains **Connected to**: medicines they
  prescribe or fill (`prescribedMedications`, `pharmacyMedications`: the medicine's name and whose
  it is, linking to its edit page) when Meds is on, and school roles (`schoolContactFor`: role and
  the student's name, linking to School) when School is on. Only shown when there's something.
  Queried in the page's own way (Prisma through lib/people helpers; the People zone can't import
  meds' or school's modules).
- **Search:** a school to-do opens in the side panel (`/school?item=SCHOOL_TASK:<id>`), chores and
  homework likewise where a panel exists (`CHORE` for an instance isn't searchable, so chores keep
  their links). School calendar events (`SchoolFeedEvent`, upcoming 60 days, kids only their own and
  family-wide, School on) and shopping-list items (active list, Groceries on) join the results.

### Settled after Fable's scope review (2026-11-07)

These replace what's above where they differ.

- **PRs:** 63a is restock only; school fees move to 63b with the calendar bills (both
  finance-owned).
- **Restock, once and by grown-ups:** only a grown-up's Finish asks and restocks (meds and Garage
  stock are grown-up things); a kid's Finish saves the trip as today. Inside the transaction each
  item is deleted with `done: true` checked, and only items actually deleted restock, so a second
  tap or a second phone does nothing twice (and a trip with nothing left isn't saved twice).
  Shop view flushes its offline tick queue before asking.
- **Units:** the list's quantity is containers, stock is pills, mL or the supply's own unit, so the
  "how many?" field starts empty, shows the current count and the unit ("on hand: 12 tablets"),
  and empty means skip. Updates use `updateMany` with `quantityOnHand: { not: null }` (an
  uncounted stock is skipped), rounded to three places like `supply-stock.ts`.
- **Sources:** `consumeForService` returns `{ id, name }` so the vehicles hook can pass the supply
  id. Two medicines with the same name share one Pantry product, so the first source wins: noted.
  Restore remaps both ids (`lib/backup`), or drops them when the thing is gone.
- **Where it asks:** Shop view's Finish (a client step before `completeTrip`). The Groceries page's
  own Finish (a plain form) keeps saving without asking; its button says so isn't needed, but the
  family guide says the question is in Shop view.
- **School fees (63b), per jar:** a jar counts school fees only when its members switch it on
  (`MoneyJar.countSchoolFees`, off by default, on the bills page), so two jars don't both count the
  same fee. They go to Coming up and Safe to spend only, never to the bill alerts (School's own
  reminders cover them). A separate `source: "school"` keeps them out of "Added by hand" and gives
  them School's link. Due days are formatted from local midnight (they're stored that way), and a
  fee more than three days late shows as late rather than dropping off.
- **Calendar bills (63b):** `billDays` dedupes found and hand-added bills (`standsFor`), skips rows
  hidden as a surprise from this viewer (`visibleToWhere`), and calls `moneyViewer()` itself; the
  calendar page passes it the viewer only when they're on their own sign-in. The kind isn't a to-do
  or a person's; month view shows them (they're events). The eslint exception sits after the
  aggregator guard and re-lists what that guard bans.
- **Car charges (63b):** the links live in the jar's page (the sheet's children), for a category
  whose key or absorbed keys include `car`; cars are read through Prisma (finance can't import
  Cars). The car page and fuel form gain cost and date props.

### Tests

Unit: restock validation, the school-fee-as-bill mapping, bill days (range, membership, names
only), the car-charge query parsing, search hrefs. DB: a trip restocks a medicine and a supply
once and refuses another household's ids; calendar bills only for members; connected-to queries.
e2e: none new (the trip's existing test keeps passing with no sourced items). Guides: family.md
(Finish trip asks, bills on the calendar, log a car charge, Connected to, search), admin.md if
anything admins see changes.

### Not in this phase

Linking a fuel or service log to its charge; splitting a charge; anything from 64–65.

### Pull requests

63a restock and school fees, 63b calendar bills and car charges, 63c connections and search.

## Phase 64 — scope (daily friction, 2026-11-07)

The fifth phase from the review of 2026-11-07: small things that make the everyday pages quicker.
Checked against the code 2026-11-07.

### The owner's answers (2026-11-07)

- **Money: the "New since you last looked" queue** only (not notes, cash by hand or splits).
- **Adding an event to Outlook from the app: yes, a simple add** (title, day, optional time, who
  it's for); changing or deleting it stays in Outlook.

### 64a — Home and the calendar

- **Today on Home:** a **Today** strip at the top of the full Home (above the cards), from
  `getAgendaWeek(profile, { start: today, days: 1, eventsOnly: true })` plus Outlook's events for
  today when the Calendar card already has them: all-day items first, then timed ones, each with its
  emoji and person colour, linking where it lives, at most 8 with "and N more" linking to the
  calendar. Chores and doses stay in the Today card below (they're done there). Nothing today:
  no strip.
- **Big buttons Home** gains **Today at school** (the kid's own feeds and the family's, today) and a
  **birthday this week** line (household members' birthdays within 7 days), from the same loaders
  the calendar uses (`loadSchoolEvents`, `upcomingImportantDates`), only when School is on / there's
  one.
- **Upcoming dates card:** each row says how far off ("today", "tomorrow", "in 5 days") and, for a
  birthday with a year, "turns 9"; at most 6 rows, then "See all on the calendar".
- **Outlook sync from the calendar too:** `scheduleAutoSync(profile)` also runs from the Calendar
  page (and Big buttons Home), with its existing owner, lease and 30-minute rules.
- **Add to the family calendar:** on the Calendar page, the person who connected the shared Outlook
  calendar (`CalendarSync.ownerPersonId`, on their own Microsoft sign-in, with write access granted)
  gets **+ Add event**: title (required, 200 chars), day, optional start and end time (else
  all-day), optional who it's for (a household member, added to the title as "Ivy: Dentist"). It
  creates one event in `CalendarSync.calendarId` with a new `lib/graph` helper (`createCalendarEvent`)
  using their token, never tagged with the sync's own property, so the sync leaves it alone. Others
  see a line saying who can add events. A failure says so plainly (Graph's fixed text).

### 64b — Groceries

- **Add from the Shop view:** a small add box at the top of the Shop view (the Groceries page's
  `AddBox`, compact), online only: with no signal it says so (check-offs keep queuing as now). A new
  item lands under "To get".
- **A note on a list item:** `ShoppingListItem.note String?` (200 chars), set in the item sheet
  ("the big tub", "for Ivy's lunch"), shown under the name on the list and in the Shop view, cleared
  when the trip finishes (the row is gone). Backups carry it (v11).

### 64c — Money: new since you last looked

- `MoneyJarMember.lastSeenAt DateTime?`. The jar page shows **New since you last looked (N)**: charges
  that arrived (by `createdAt`) after the member's last look, up to 100, newest first, each with its
  guessed or ruled category. One form files them: per row a category picker (defaults to the guess)
  and **Save all**, which sets each changed row's category (PERSON, "just this one") and confirms
  unchanged guesses (AUTO → PERSON) in one action, then marks seen. **Mark all seen** without filing.
  First visit: everything older than 30 days counts as seen (no flood).
- The action re-checks jar membership (`requireJar`), only touches rows of this jar, limits to 100 ids,
  and logs one jar event.

### Settled after Fable's scope review (2026-11-07)

These replace what's above where they differ.

- **PRs:** 64a Home and the calendar (read-only pieces), 64b add an event, 64c groceries, 64d money.
- **Today strip:** `getAgendaWeek(profile, { start: today, days: 1, eventsOnly: true, timeZone, disabledApps })`
  with Home's own `disabled` (a kid's already includes grown-up apps); its Outlook part shares the
  Calendar card's one promise inside its own Suspense (fallback: the app's own items). Today's
  Outlook items come from that week's fetch (capped at 25): a very full week may miss some, said in
  BUILD.
- **Big buttons:** birthdays of household members only (`upcomingImportantDates` reads contacts too,
  so filter); school "today" from `getUpcomingSchoolEvents(viewer, { days: 0 })`, the kid's own and
  the family's. Wording ("today", "tomorrow", "in N days") from day differences; Feb 29 on Feb 28
  as the agenda does.
- **Auto-sync** from the Calendar page and Big buttons Home only with the same gate Home uses (the
  session owner on a Microsoft sign-in), since `scheduleAutoSync` doesn't check the session itself.
- **Add an event (64b):** for a grown-up on their own Microsoft sign-in who has granted calendar
  write access (`calendarWriteGranted`), with Calendar on. It goes to **the calendar their Home and
  Calendar read** (`homeCalendarId`, else the family calendar by name, else their own), not the
  sync's app-made calendar, which Disconnect deletes whole. The form says which calendar. Payload
  from a pure builder beside `events.ts`'s (all-day: midnight to next midnight; timed:
  `YYYY-MM-DDTHH:mm:00` with the household's `timeZone`), a `transactionId` made when the form
  renders (a retry doesn't double it), no app tag (the sync only diffs its own links, so it never
  touches the event).
- **Shop-view add box (64c):** off while the phone is offline (with a note), errors caught; the
  new row reaches the Shop list through the revalidated path. **List notes** are saved per item
  (like who it's for), visible to everyone who sees the list (the guide says so). Backup v11; the
  accepted versions list fixed to include 9 and 10, which it skipped.
- **New since you looked (64d):** only `state: "ACTIVE"`, not pending (a hold can change or vanish;
  one that posts on its own row shows once it's posted, by `postedAt`), not hidden as a surprise (`visibleToWhere`). Saving files changed rows
  as PERSON and confirms unchanged AUTO guesses as PERSON; RULE rows and rows already PERSON are left
  alone. Each category re-checked against the jar. Native selects, not 100 pickers. The newest 100;
  **Mark all seen** clears the rest. A new jar event kind with its feed label. After a money restore
  the 30-day first-visit rule applies again: fine.

### Tests

Unit: the Today strip's ordering and cap, the dates card wording, the Outlook event payload (all-day
vs timed, who in the title, validation), the "new since" cutoff. DB: the new-since queue and its
save (membership, PERSON, seen), the list note through backup. Guides: family.md for each, admin.md
for adding events (who can, and that write access must be granted).

### Not in this phase

Notes on charges, cash by hand, splits, transfer pairing (owner: not now); editing or deleting
Outlook events from the app; anything from 65.

### Pull requests

64a Home and calendar, 64b groceries, 64c money.

## Phase 65 — scope (new capabilities, 2026-11-07)

The last phase from the review of 2026-11-07: things the app can't do yet. Checked against the code
2026-11-07.

### The owner's answers (2026-11-07)

- **As-needed medicines: a minimum gap and a daily maximum.** Log a dose with a tap; the app says
  when the next is allowed and stops at the daily maximum. No missed-dose reminders for these.
- **Meal plan: a week grid and the list.** A dinner per day; a meal can list its ingredients; one tap
  adds what's missing to the grocery list. Meals are saved for reuse.
- **Running low on Home: grown-ups only.** A "Probably running low" card from how fast each item is
  bought, weighted by quantity, with **Add to list**.
- **Car paperwork: every N months.** Pick registration, inspection or insurance, set when it's next
  due; it repeats every 12 (or chosen) months and reminds like car service. One-off repairs are
  logged with a cost and count in the car's costs.

### 65a — Medicines: as needed, and dose history

- **As needed:** a new `FrequencyType.AS_NEEDED`. Its definition generates no scheduled doses
  (`lib/tasks/schedule.ts` returns none), so there's nothing to miss and no missed-dose reminder.
  `Medication` gains `minGapHours Float?` (0.5–72) and `maxPerDay Int?` (1–24), set on the medicine's
  form when "As needed" is picked (both optional).
- **Take a dose** on the medicine's row (Meds page and Today): `takeAsNeeded(definitionId)` creates a
  `TaskInstance` (due and done now, `completedById`, `quantityConsumed` from `doseConsumption`),
  decrements stock and asks for a refill when low, exactly as `completeInstance` does. Refused, with
  the reason in words, when it's sooner than `minGapHours` after the last dose taken ("Next dose
  from 3:40 pm") or `maxPerDay` doses were taken in the last 24 hours ("That's 4 in 24 hours; next
  from 9:15 am"). The rules are a pure `lib/meds/as-needed.ts` (`nextAllowed(doses, rules, now)`).
  The row shows "Last taken 2:10 pm · next from 6:10 pm" or "Can take now". Undo (the same
  `uncompleteInstance`) deletes that dose and gives the stock back.
- **Who:** the same rule as taking a scheduled dose today (the assignee, or a grown-up).
- **Days left** for an as-needed medicine is "N doses left" (stock ÷ dose amount), never days; the
  running-low reminder for it uses doses, not days (low at the refill threshold, or 5 doses).
- **Dose history:** `/meds/[id]/history`, linked from the medicine: the last 90 days of doses
  (taken with who and when, skipped, missed), newest first, grouped by day, same visibility as the
  medicine; a **Print** link to `/print/meds/[id]/history` (the print shell), for a doctor visit.

### 65b — Cars: repairs and paperwork

- **One-off repair:** `VehicleRepair { vehicleId, doneAt, mileage?, title (120), costCents?, notes? }`.
  **+ Log a repair** on the car page (title, day, optional miles and cost). Counted in
  `summarizeCosts` (lifetime and 12 months) next to service and fuel; listed in the car's history;
  a mileage on it updates the car's `currentMileage` when higher, as a service does. Delete asks
  first.
- **Paperwork:** `VehiclePaper { vehicleId, kind REGISTRATION|INSPECTION|INSURANCE|OTHER, label?
  (60, for OTHER), everyMonths Int (1–60, default 12), dueOn Date }`. A car's **Paperwork** card
  lists each with "due in 3 weeks" / "overdue". **Renewed** sets `dueOn` forward by `everyMonths`
  from the old due day (not today, so a late renewal keeps the cycle), and an optional cost kept
  as a `VehiclePaperRenewal { paperId, renewedOn, costCents? }`, counted in costs. Edit and delete (asks first).
- **Reminders:** the reminders job's car pass also plans paperwork due within 14 days or overdue,
  once per due date (`paper:<id>:<dueOn>`), to grown-ups, like car work.
- Backups v12 carry repairs, papers and renewals.

### 65c — Groceries: running low on Home

- `lib/groceries/running-low.ts` (pure): for each product with purchases on at least 3 distinct days
  in the last 365, the use rate is the quantity bought before the last trip divided by the days from
  the first trip to the last; the last trip's quantity lasts `lastQty / rate` days. An item is
  "probably running low" when that runs out within 3 days or has (but not more than 3 cycles ago:
  then it's stale, as in pantry suggestions). Not when it's on the list (not done).
- A **Probably running low** card on grown-ups' full Home when Groceries is on: at most 6, soonest
  first, each "about 2 days left" / "probably out", with **Add to list** (the Groceries add action,
  quantity = the usual amount, rounded).

### 65d — Groceries: a light meal plan

- Models: `Meal { householdId, name (80), ingredients }`, `MealIngredient { mealId, productId,
  quantity Float default 1 }`, `MealPlanDay { householdId, day Date, mealId?, note (120)? }`, unique
  per household and day.
- `/groceries/meals`, a tab of Groceries: the week Monday to Sunday (prev / next week), each day a
  saved meal picked from a list, or a typed note ("Leftovers", "Out"). **Meals** lists saved meals:
  name and ingredients (picked from products, with quantity), edit, delete (asks first; days that
  used it keep the name as their note).
- **Add what's missing to the list** for the shown week: each ingredient product of the week's
  meals, quantities summed, that isn't already on the list (not done) is added, requested by the
  viewer; it says how many were added.
- Grown-ups plan and edit; kids see the week (read-only). Today's dinner shows in Home's Today card
  ("Dinner: Tacos").
- Backups v13 carry meals, ingredients and plan days.

### Settled after Fable's scope review (2026-11-07)

- **65a undo deletes.** `uncompleteInstance` puts a dose back to PENDING, which for an as-needed dose
  would make it a dose to take, a missed-dose reminder and a "mark older missed" target. So a new
  `undoAsNeeded(instanceId)` deletes the row in one transaction (stock back from `quantityConsumed`,
  its points ledger row removed), only for an AS_NEEDED definition. `doseReminders`, `planDoses` and
  `markOlderMissedIds` also skip AS_NEEDED definitions outright.
- **65a takes re-check inside the transaction** (two people logging seconds apart): the doses of the
  last 24 hours are read in the transaction, `nextAllowed` decides there.
- **65a everywhere the frequency is listed:** the unions in `lib/tasks/schedule.ts`,
  `lib/tasks/format.ts` ("As needed"), `lib/meds/form.ts` and `app/(app)/chores/actions.ts` (chores
  keep rejecting it; the chores form doesn't offer it). `firstOccurrenceOnOrAfter` returns none.
  The medicine form drops times of day for it (`timesOfDay` may be empty only then). Low stock for an
  as-needed medicine: at the refill threshold, or 5 doses or fewer, with "about N doses left".
- **65a where the take button lives:** a query for active AS_NEEDED medicines with their last day of
  doses, and an `AsNeededRow` on Meds, in Home's Today card, and on Big buttons Home for the kid's own.
- **65a history and print are for grown-ups, or the medicine's own person** (the Meds board is
  household-wide, a history isn't).
- **Backups:** each PR bumps to the next version at merge time and adds it to the accepted list:
  65a carries `minGapHours` / `maxPerDay` (and AS_NEEDED in the frequency enum, which an older
  server can't read), 65b the car fields, 65d the meal models.
- **65b reuses car work instead of new models** (car work already reaches due status, reminders,
  Home, the Today strip, search, activity, export and print):
  - **Paperwork** is a `VehicleMaintenanceItem` with `kind PAPERWORK` (default `SERVICE`), named from
    a pick (Registration, Inspection, Insurance) or typed, `intervalMonths` (default 12) and a new
    `nextDueAt` (the day it's due; for paperwork the due status uses it, not miles). **Renewed** logs
    a `VehicleServiceLog` (optional cost, miles = the car's current) and moves `nextDueAt` on by
    `intervalMonths` from the old due day (`addMonths`, which clamps month ends).
  - **A repair** is a `VehicleServiceLog` with no maintenance item (`maintenanceItemId` nullable)
    and its own `title`; miles default to the car's current, so costs per mile hold. Listed in the
    car's history, counted in costs, in the export and activity.
  - Reminders: paperwork reminds 14 days ahead (car work stays 7); the preference label says so.
- **65c is one heuristic, not two:** `computePantrySuggestions` gains quantity weighting (the history
  rows carry quantity) and serves both Groceries' "Probably need soon" and Home's card. **Add to
  list** is `addProductToList` (usual quantity, adds to a row already there). Left out: anything on
  the list at all, as on Groceries. The card joins Home's card list and voice kickers, for
  `isAdult && on("groceries")`, its query only for grown-ups, in the same `Promise.all`.
- **65d details:** the week runs Sunday to Saturday, like the calendar (`weekStartOf`).
  `MealPlanDay.day` is a stored day (`DAY_COLUMNS`). Today's dinner shows in Home's Today strip
  ("🍽️ Dinner: Tacos") when Groceries is on. Add-to-list is grown-ups only and uses
  `addProductToList` per ingredient. A **Meals** button joins Groceries' sticker buttons. Deletes
  (a meal, a repair, paperwork) ask first.

### Tests

Unit: `nextAllowed` (gap, rolling 24 hours, both, none), doses-left wording, paper renewal dates
(month ends, Feb 29), costs with repairs and renewals, the running-low maths (rate, stale, on the list),
the week's missing items (summing, already on the list). DB: taking an as-needed dose (stock, refusal,
undo), history visibility, paperwork reminders once, repairs in costs, meal plan add-to-list, backups
round-trip for the new models. Guides: family.md and admin.md for each.

### Not in this phase

Recipes with steps, breakfast and lunch, nutrition; paperwork documents (photos, PDFs); repair
categories; running low on kids' Home.

### Pull requests

65a meds, 65b cars, 65c running low, 65d meal plan.


## Phase 66 — scope (the second fix-it batch, 2026-11-08)

The first phase from the review of 2026-11-08: bugs and small gaps, no new screens. Checked against
the code 2026-11-08. The owner said go on the review's grouping ("Yes, start 66").

### 66a — Meds, chores and the calendar

- **Kids see only their own medicines.** `app/(app)/meds/page.tsx` passes `?person=` straight to
  `getBoardInstances` and `getAsNeeded`, so a kid sees every medicine and its notes. For a kid the
  person is forced to their own id (the same as Home: `personId: profile.id`, no unassigned doses,
  which a kid can't take anyway, `assertOwnRecord`), and the person filter row isn't shown. A
  person's page (`app/(app)/people/[id]/page.tsx`) loads its meds board only for a grown-up or the
  person themselves. A guard test checks both pages' kid branches.
- **Medicine stock floors at zero and rounds.** A pure-SQL `lib/meds/stock.ts`, like
  `lib/vehicles/supply-stock.ts`: `takeStock(tx, medicationId, amount)` locks the row, sets
  `ROUND(GREATEST(0, q - amount), 3)` and returns `{ taken, after }`; `giveBackStock` and
  `addStock` round too. Taking a scheduled dose and an as-needed dose record `taken` (not the
  asked-for amount) as `quantityConsumed`, so Undo gives back what was really taken. Manage shows
  the count rounded for reading.
- **One "running low" for Meds and Reminders.** `isMedLow` moves from `lib/reminders/plan.ts` to
  `lib/reminders/supply.ts`, next to `daysOfSupply` (unzoned, and Meds already imports it). Taking a dose asks for a
  refill when `isMedLow` says low (a week of supply or less, at the refill count, or 5 as-needed
  doses), so the list item and the reminder agree. `isLowStock` goes.
- **Editing a chore applies now.** `updateTaskDefinition` (chores) deletes the definition's
  PENDING instances due today or later that weren't moved by hand (`movedFrom` null), in the same
  transaction as the update, but only when the schedule, times, people or rotation changed (a
  title or points edit keeps hand reassignments). The planner then makes the new ones on the next
  load; `/calendar` and `/` are revalidated. The Outlook copy follows on its next sync.
- **Timed events across several days show on each day.** `eventItems` (`lib/calendar/agenda.ts`)
  spreads a timed event from its start day to the day of its last minute in the household zone:
  the first day at its start time, later days as all-day rows, all with "until Sun 2:00 pm". An
  event ending at midnight stays one day. The loaders already pick up events that began before the
  window.
- **"Try again" really tries again.** `app/(app)/error.tsx` and `app/global-error.tsx` use Next
  16's `retry()` instead of `reset()` (docs: file-conventions/error.md).

### 66b — Two phones on the list, and failures in words

- **−/+ send a step.** `setQuantity(itemId, quantity)` becomes `stepQuantity(itemId, step)` with
  step ±1, applied in SQL (`quantity + step`, at most 999); reaching zero takes the row off. The
  one-left − keeps its Undo button.
- **A row someone else already changed is a quiet no-op.** `toggleItem`, `stepQuantity` and
  `setRequestedBy` use `updateMany`/`deleteMany` scoped to the household instead of throwing
  "Item not found" onto the error page.
- **No double rows.** No partial unique index (Prisma 7 can't describe one, and a hand-made one
  would read as drift on every `migrate dev`). Instead every path that adds a row locks the active
  list's row first (`SELECT id FROM shopping_list WHERE id = … FOR UPDATE`) and then checks:
  `addProductToList`, `requestItemByName`, `addWeekToList` and un-ticking a done row (which folds
  into an unchecked twin of the same item, adding its amount, instead of making two).
- **Failures in words, not the error page.** "Sync from Microsoft" on your own person page becomes
  a small client form (`useActionState` with `SubmitButton`) whose action returns `{ error }`
  instead of throwing, so a Microsoft timeout says so in place. Home's "Called" / "Texted" stay
  plain forms: they send no typed input, so the only failure left is a person deleted meanwhile.
  Guard-style throws for tampered ids stay as they are.

### 66c — Money

- **A pick on a pending charge carries to the posted one.** When a sync marks a pending row
  SUPERSEDED (`lib/finance/sync.ts`), a category a person picked (`categorySource` PERSON) and a
  grocery trip link move to its posted row, found the way surprise marks are (same account and
  feed, 0–10 days later, amount within 25%, same merchant; `lib/finance/gifts.ts`). The matcher is
  shared (`lib/finance/pending-match.ts`) rather than copied. Only at that moment, once: a posted
  row that arrives a sync later isn't matched (the feed drops a pending row when its posted row
  comes, so this is the common case), and nothing has to remember what was handed on.
- **Feed amounts with more than two decimals round to cents.** `feedAmountToCents` in
  `lib/finance/simplefin.ts` rounds "-12.3450" half away from zero in string arithmetic; typed
  amounts (`decimalToCents`, `parseMoneyInput`) still refuse a third decimal.
- **Pending charges are dated in the household's zone.** A pending row's day comes from
  `transacted_at` as a household-zone day, not a UTC one (an evening charge was dated tomorrow).
  Posted rows keep the bank's `posted` day as now (banks send it as a UTC date).

### Settled after Fable's scope review (2026-11-08)

- **Writers of medicine stock:** `lib/meds/stock.ts` covers the Meds-side writers (+ stock, taking a
  scheduled or as-needed dose, both undos). `restockFromTrip` already rounds in SQL and stays in the
  list kernel, which lint keeps out of `lib/meds`; the edit form's typed count is untouched. Manage's
  Low badge is the third `isLowStock` caller and moves to `isMedLow` with the rest.
- **Write order on a dose:** the PENDING guard stays first (it's the double-tap protection), then
  `takeStock`, then `quantityConsumed` is written with what was taken.
- **Chore edit:** `movedFrom` keeps days moved by hand; days reassigned by hand go with the rest
  when the schedule or people change (a title or points edit keeps them). Points, pet gifts and
  dose reminders aren't tied to waiting instances; the Outlook copy is diff-based and drops the
  deleted days on its next run.
- **Timed spread:** each day's row key is `key:day`, days outside the window are dropped (Home
  asks for one day), and the note is "until Sun 2:00 pm · place".
- **List locks:** `putRowBack` (Undo) and the Shop view's `applyChecks` un-tick join the locked
  paths; `requestItemByName` moves into a transaction to hold the lock. One list per household
  (`householdId @unique`, upserted), so the lock is one row. A step from 2 by two phones can reach
  zero with no Undo; that's accepted.
- **Pending carry:** the posted row takes the pick only when it has no person's pick of its own;
  `purchaseLinkedBy` comes with the trip; FinTransaction's `purchaseId` doc comment is corrected.
- **Pending day:** `parseAccounts` takes the household zone, so the stored and parsed day agree on
  every sync (otherwise each sync would rewrite the row). The no-`transacted_at` fallback uses the
  same zone.

### Tests

Unit: `eventItems` spans (multi-day, midnight end, began last week), `feedAmountToCents`, the
pending-day zone, `isMedLow` in its new home. DB: med stock floor, rounding and undo; chore edit
dropping and keeping instances; kid meds scope; `stepQuantity` and the missing-row no-op;
concurrent adds making one row; untick folding; the pending→posted carry. Guard: kid branches on
Meds and People.

### Not in this phase

Everything else from the 2026-11-08 review: the security and ops net (67), reminders ahead of time
(68), everyday friction (69), new capabilities (70). Rounding statement-import amounts with extra
decimals (imports report the row instead).

### Pull requests

66a meds, chores and calendar; 66b list and failures; 66c money.


## Phase 67 — scope (the security and ops safety net, 2026-11-08)

The second phase from the review of 2026-11-08: things that only matter once the family relies on
the app, before they bite. Checked against the code 2026-11-08. The owner said go ("Yes, start
67"); the defaults below follow the review's recommendations.

### 67a — Where you're signed in, and a fuller sign-in log

- **Settings → Where I'm signed in** (`/settings/devices`, in the hub next to My passkeys): your
  own sign-in's sessions, each with the device and browser it signed in from and when it signed
  in, "This device" on the current one. **Sign out** on another one,
  and **Sign out everywhere else**. Only on your own sign-in (`isSessionOwner`; a profile switched
  to with a PIN sees a note instead), by server actions that delete `session` rows of the
  signed-in user only, never the current one. A lost phone no longer means an admin removing your
  whole sign-in.
- **Admins: Sign them out everywhere** on a member's row in Settings → Sign-in (asks first). Their
  passkeys and role stay; every session goes.
- **Better Auth's session routes go off:** `/list-sessions`, `/revoke-session`, `/revoke-sessions`,
  `/revoke-other-sessions` join `disabledPaths` (nothing in the app calls them; `/list-sessions`
  hands any cookie holder, a PIN-switched profile included, the other devices' IP addresses).
- **The sign-in log gains:** `SIGNED_OUT_ELSEWHERE` (you signed a device out, or everywhere else),
  `SIGNED_OUT_EVERYWHERE` (an admin did it to someone), `PIN_SET` (detail "set" or "cleared",
  by whom), `PIN_LOCKED` (a tile locked after too many wrong PINs; admins get a bell notice) and
  `MEMBER_REMOVED`, each recorded in the same transaction as the change. They show in the history
  lists that already read the log.

### 67b — Hearing when something stopped, and calls that can't hang

- **A system reminder for admins:** `REMINDER_SYSTEM` (a new reminder kind, on by default, in
  Settings → My notifications for admins only). Each tick plans one per background job that is
  failing or late, and for the nightly backup once it's failing or more than 36 hours late
  (`heartbeatState`, the same rules as Data's System card). Key `system:<job>:<state>:<lastOkAt>`, so
  it reminds once per problem and again if it comes back. Not urgent (quiet hours apply). Links to
  Data's System card. A backup that has never run (no server cron yet) doesn't remind. If the
  reminders job itself is what's broken, only the outside check-in (`HEALTHCHECK_PING_URL`) can
  tell; the README says so.
- **Timeouts:** the RxTerms name lookup gets 5 seconds and a 60-character cap (Graph calls already
  have 20). Each background job gets 10 minutes: past that the
  tick records it as failed and moves on (the job's own lease keeps a slow run from doubling up).
- **Unread notifications** older than 180 days are cleaned up too (read ones still go at 90).

### 67c — Backups that outlast a bad fortnight, keys that can change, scans, logs

- **Older backups kept:** besides the 14 nightly copies, Sunday's is kept 8 weeks and the 1st of
  the month's 12 months, in `weekly/` and `monthly/` beside the nightly folder, on the server, the
  NAS and off site alike (`find -mtime`, as now).
- **Off site the server needn't be able to delete:** `BACKUP_RCLONE_PRUNE=0` stops the script
  deleting anything off site, for a remote whose credentials can only add, with the provider's own
  versioning or retention rules doing the tidying. The README shows both ways.
- **Changing the encryption key:** `INTEGRATION_ENCRYPTION_KEY_PREVIOUS` (optional) is tried when
  the current key can't open something, so old rows and old backups' money sections still open.
  The `keys` job re-seals every stored secret with the current key and recomputes the
  fingerprints made from it; once the System card says so, the previous key can go (backups made before
  still need it: keep it in the password manager). Better Auth's own secret rotates with its
  versioned `BETTER_AUTH_SECRETS`. README: a rotation runbook for both.
- **A key check:** a sealed known value in the database (`key_check`), written once and opened on
  each tick; a key that no longer opens it fails the `keys` job, which the system reminder reports.
  So a server started with the wrong key says so within half an hour.
- **Weekly scans:** the supply-chain workflow adds `npm audit --omit=dev --audit-level=high` and a
  Trivy scan (HIGH, CRITICAL; fixed ones only) of the latest published image, failing the job.
- **Logs that can't fill the disk:** every service in `docker-compose.prod.yml` uses the `local`
  log driver with a size cap, and `deploy/logrotate/familyos` rotates the host's
  `/var/log/familyos-*.log` weekly, keeping 8.

### Settled after Fable's scope review (2026-11-08)

- **No "last active":** sessions are never refreshed (`disableSessionRefresh`), so a row shows the
  device and browser it signed in from (a new small pure parser, `lib/device-label.ts`, from
  `Session.userAgent`) and when it signed in. Signing out is immediate: `cookieCache` stays off.
  The current session is known by id from `getServerSession()`. The hub tile shows on any own
  sign-in (Microsoft ones have sessions too). Both sign-outs ask first (`ConfirmSubmit`); the
  admin one goes through `managingAdmin()` like the other sign-in actions. A guard test names the
  four disabled session routes.
- **PIN_SET** is recorded by both the admin's `setMemberPin` and a person's own set or clear, each
  now in a transaction with its event. **PIN_LOCKED** and its admin bell (its own small writer, the
  `SIGN_IN_CHANGED` notice) go in the lockout's transaction. **MEMBER_REMOVED** wraps
  `removeHouseholdMember` in a transaction. `describeSignInEvent` and the notice text cover them.
- **System reminder:** key `system:<job>:<state>:<lastOkAt or never>` (lastOkAt holds still while a
  job fails or is late; lastErrorAt moves every tick). A new `NotificationKind` value (migration),
  `REMINDER_CARDS` gains its Teams card, `REMINDER_KINDS` entries gain `adminOnly`, `listedKinds`
  takes whether the reader is an admin, and the run carries each person's role so only admins are
  recipients. The morning summary gets one line, "Something stopped: <jobs>".
- **Timeouts:** Graph calls already time out at 20 seconds; only RxTerms gets one (5 s, 60
  characters). **Job timeout:** past 10 minutes the tick records the job failed ("timed out") and
  moves on; a late result from that run is ignored. Money and the Entra check hold leases; the rest
  are idempotent or claim per key, so an overlap does no harm.
- **Backups:** the off-site nightly prune is anchored to the top folder (`--max-depth 1`), and
  weekly/ and monthly/ get their own prunes (local `-mtime +56` / `+372`, 12 × 31 days, and rclone
  `--min-age 57d` / `373d` on that folder). Each kept dump takes its `.counts` with it.
- **Re-sealing runs in the app, not a script:** the server image has no scripts or TypeScript
  runner, so the new `keys` background job does it. It opens the key-check row (a `ServerSecret`
  named `key-check`, no new table) and fails if the current key can't. While
  `INTEGRATION_ENCRYPTION_KEY_PREVIOUS` is set, it also re-seals every durable secret the previous
  key opens (bank and card connections, school feed addresses, the push keys) and recomputes the
  connection fingerprints, reporting "N re-sealed" on the System card, then "all on the current
  key". Decrypting tries the current key, then the previous one. The unused `keyVersion` columns
  stay as they are. Short-lived seals (Undo, school finder) just expire. The previous key is
  checked at start like the current one, and must differ from it.
- **Better Auth's secret:** `BETTER_AUTH_SECRETS` rotates it, but tokens stored before still need the
  old `BETTER_AUTH_SECRET` as the legacy secret, and every device is signed out (cookies are signed
  with the current secret only). The runbook says so.
- **Scans:** the Trivy job gets `packages: read` and logs in to GHCR, scanning `ghcr.io/<owner>/familyos:main`.
- **Logs:** `local` driver with a cap on every service (db, migrate, app, tunnel, break-glass,
  cert). The logrotate file uses `copytruncate`, so it never has to create a file as someone.
- **Guides:** family.md (Where I'm signed in, a lost phone) and admin.md (Sign them out everywhere,
  the lockout notice, the system reminder, backup folders, key rotation, logs) in the same PRs.
- **Out:** the restore drill with the real keys (the server's key check covers a key mismatch after
  a restore within half an hour).

### Tests

Unit: the system reminder plan (failing, late, never, keys), the job timeout, key fallback and
reseal round trip, the retention cutoffs, the device label. DB: signing out one device and
everywhere else (never the current, never someone else's), an admin's sign-out, the new log
events with their transactions, a PIN lockout's admin notice. Guard: the disabled routes.

### Not in this phase

Everything else from the 2026-11-08 review: reminders ahead of time (68), everyday friction (69),
new capabilities (70). A CSP report endpoint and Cloudflare settings stay out of scope.

### Pull requests

67a sign-ins and the log; 67b alerts and timeouts; 67c backups, keys, scans and logs.


## Phase 68 — scope (reminders ahead of time, 2026-11-08)

The third phase from the review of 2026-11-08: reminders that come before something is missed, and
phone notifications that keep working. Checked against the code 2026-11-08.

### The owner's answers (2026-11-08)

- **A dose is due: opt-in, kids' doses to grown-ups.** Off until a grown-up switches it on in My
  notifications. Their own doses remind them; a kid's dose (or one for nobody in particular)
  reminds the grown-ups who switched it on; the kid gets the bell for their own.
- **Chores still open: 6 pm, the kid and the grown-ups.** Each kid with chores still open today
  gets a bell ("2 chores still to do today"); grown-ups get one line ("Still to do today: Ivy 2,
  Max 1"), switchable in My notifications.
- **A course of medicine: for N days, or until a date.** On the medicine's form; after its last
  day no more doses are made and it switches itself off (kept, not deleted).

### 68a — Doses on time, and courses that end

- **`REMINDER_DOSE_DUE`** (a new kind, opt-in): planned for a PENDING timed dose of an active
  scheduled medicine from 15 minutes before its time until the missed-dose reminder's 90 minutes
  after (ticks are 30 minutes apart, so it comes within about a quarter hour of the time). Key
  `dose-due:<definition>:<day>:<hhmm>` like the missed one. Recipients: the dose's grown-up if it's
  theirs and they opted in; for a kid's or nobody's dose, the grown-ups who opted in, plus the kid
  (bell only). Not urgent (quiet hours hold it; see below).
  "Time for Ivy's 8:00 AM dose of Amoxicillin".
- **Opt-in storage:** `ReminderPrefs.optIn String[]` (default empty). `REMINDER_KINDS` entries gain
  `optIn: true`; My notifications ticks them from `optIn`, the rest from `off` as now; saving keeps
  hidden kinds as they were in both lists.
- **Course end:** `TaskDefinition.endDate DateTime?` (local midnight, a stored day column, so in
  `DAY_COLUMNS`). The medicine form (scheduled frequencies only) gets "Ends: never / after N days /
  on a date"; after N days stores start + N − 1. `planInstances` (`lib/tasks/instances.ts`) makes
  nothing after it. Each reminders tick switches off active medicines whose end day has passed
  (`active: false`; nothing past the end day was made). Meds shows
  "Last day Nov 18" under it; Manage too. Backups v15 carry `endDate`.

### 68b — Homework, chores, and a fuller morning

- **`REMINDER_HOMEWORK`**: homework, a quiz, a test or a project still TODO and due tomorrow, from
  3 pm today: the kid gets the bell, grown-ups their channels ("Max has a quiz tomorrow: Fractions").
  Key per assignment and due day. A kid's assignment only, through the kid's school profile.
- **`REMINDER_CHORES`** at 6 pm (from the 18:00 tick until midnight): one bell per kid with
  PENDING chores due today ("2 chores still to do today"), key `chores:<kid>:<day>`; one reminder to
  grown-ups listing them ("Still to do today: Ivy 2, Max 1"), key `chores:all:<day>`. Not urgent.
- **Morning summary gains:** today's school feed events ("No school", "Early dismissal": only
  events for the reader's kids or the whole family), homework and tests due today, and tonight's
  dinner (`getTodaysDinner`), each only when its app is on. Outlook events stay out: the summary is
  sent by the background tick, which has no one's Microsoft token.

### 68c — Phone notifications that keep working

- **A renewed subscription follows:** the service worker handles `pushsubscriptionchange` by
  subscribing again with the same key and posting old and new to `/api/push/renew`, which moves the
  row (signed-in user's own row only, matched by the old endpoint). Without an old one it does
  nothing (the next visit to My notifications re-subscribes, as now).
- **Notifications don't pile up:** each carries a `tag` (its kind and link), so a newer one about
  the same thing replaces the older; `badge` is a small one-colour icon (`/notification-badge.png`)
  instead of Android's blank square.
- **The unread count on the app icon:** where the browser supports it, the bell sets
  `navigator.setAppBadge(unread)` and clears it at zero.

### Settled after Fable's scope review (2026-11-08)

- **One dose query, two planners:** `doseReminders` loads PENDING doses up to `now + 15 min` (it
  stopped at now) and feeds both `planDoses` and the new `planDosesDue`. `DoseRow.assignedTo` gains
  `adult`, filled like the school owner. The window (15 min before to 90 after) is wider than the
  tick, so no dose is skipped.
- **Opt-in in the run:** `loadPeople` loads `optIn`; an opt-in kind goes to a grown-up only if it's in
  their `optIn` (beside the `off` check). `nextOptIn` is `nextOff`'s twin (ticked means in the list;
  hidden kinds kept). `listedKinds` learns `"chores"`, and both callers pass it. A kid's bell for
  their own dose doesn't depend on anyone opting in.
- **Quiet hours:** they hold the due reminder; if they outlast its window it isn't sent (the
  urgent missed-dose reminder still is).
- **Course end:** `TaskDefinitionLike` gains `endDate`; `planInstances` clamps to it, so nothing
  past the end day is made and switching off deletes nothing. The switch-off runs after the dose
  planners in the tick, and only once the end day plus the missed-dose grace has passed, so a late
  last dose still gets its missed reminder. Chores never set it. The edit form shows "until" with
  the stored day. Backups v15: `endDate` nullable, defaulting to none for older files.
- **Homework:** a kid's assignments only (profiles of kids), due tomorrow (`dueDate` is a local
  midnight), key `homework:<id>:<day>`. No overlap with school forms (`SchoolTask`).
- **Chores nudge:** chores are made for today first (`ensureInstancesGenerated` CHORE). A kid counts
  their own PENDING chores due today, not "Anyone" ones; grown-ups' own chores aren't in it. From
  the first tick at or after 18:00 until midnight; a grown-up whose quiet hours start at 18:00
  doesn't get the line.
- **Summary:** every active feed's events for today (the kids' and the family's), read with the
  same two cutoffs as the calendar (all-day rows are UTC dates, timed ones instants, in the
  household's zone). Homework and tests due today; tonight's dinner. Each only with its app on.
- **Renewing a subscription:** the service worker takes the key from the old subscription, or
  fetches it from `GET /api/push/key` (the public key, nothing else). `POST /api/push/renew` moves
  the row whose old endpoint belongs to this household, keeping its person (devices are the
  household's, as `saveThisDevice` treats them), with the restore route's guards (same-origin
  fetch, JSON, Origin = Host) and the existing subscription schema. Where the event never fires
  (Safari often), a dead subscription is removed by the 410 path as now. Badging: desktop and
  installed iOS apps; Chrome on Android has none.
- **Tag:** `deliverNotifications` reads each notification's kind; the payload carries
  `tag: kind:href`; the service worker passes `tag` and `badge`.
- **Guides:** family.md (the new reminders, kids' bells, course end) and admin.md.

### Tests

Unit: the dose-due plan (window, recipients by owner and opt-in), course end in `planInstances`,
the homework and chores plans and their keys, the summary's new lines, opt-in saving. DB: a course
switching itself off; opt-in sending only to who opted in; the renew route (own row only).

### Not in this phase

Everything else from the 2026-11-08 review: everyday friction (69), new capabilities (70). Outlook
events in the morning summary; per-person reminder times; snoozing.

### Pull requests

68a doses and courses; 68b homework, chores and the summary; 68c phone notifications.


## Phase 69 — scope (everyday friction, 2026-11-08)

The fourth phase from the review of 2026-11-08: small things that get in the way every day.
Checked against the code 2026-11-08.

### The owner's answers (2026-11-08)

- **Money in search: jar members, on their own sign-in.** Charges and bills from jars you're a
  member of, only on your own sign-in (never a PIN-switched profile or a kid); surprises stay
  hidden from who they're hidden from; names and dates, no amounts in the results.
- **Staples: "We always have it".** A Pantry item can be marked as always in the house; the week's
  meal list skips it. Also only days from today on count, and ticked rows count as on the list.

### 69a — Fresh pages, a sturdier Home, and the app's frame

- **Pages refresh when you come back.** A shared `useRefreshOnReturn()` hook (`components/`):
  `router.refresh()` when the tab becomes visible after at least a minute away, or the day has
  changed, and online. On Home (both views), Chores, Meds and the Shop view. The pet and the bell
  keep their own.
- **One card failing doesn't take Home down.** Home's loaders are each caught: a line at the top
  says which parts couldn't load just now, and the rest show; the error is
  captured as now. The Today strip reuses the school feed events and dates Home already loaded
  instead of loading them again through the week agenda. (Streaming each card is left for later.)
- **A tap shows it's working.** A thin progress bar at the top while a link navigates
  (`useLinkStatus` in the nav rail, the bottom bar and list rows' links where they're
  `next/link`), so a slow phone doesn't look stuck.
- **The iPhone's home indicator.** `viewportFit: "cover"`; the bottom bar adds
  `env(safe-area-inset-bottom)` to its height and padding, and the sides of the page keep clear of
  a notch in landscape. The sheets that already use the inset now get a real value.
- **Form errors are announced.** Every rendered action error carries `role="alert"`; a guard test
  finds any left without it.

### 69b — Groceries and cars

- **The week's meals and the list:** "Add what's missing" counts only days from today on;
  ticked rows (in the cart) count as on the list; `Product.alwaysHave` ("We always have it", on
  the Pantry item's sheet and beside an ingredient in a saved meal) is skipped. Backups carry it.
- **Running low: "Still have some".** A button beside **+ Add** on Home's card (and the Groceries
  chips) hides the item for one usual gap (`Product.lowSnoozedAt`); buying it ends that.
- **The Shop view picks up changes** from other phones when it's shown again (the same hook), and
  every 60 seconds while it's open and online.
- **Renewing car paperwork says until when.** The **Renewed** form gets a **Good until** date,
  filled with the next due date after today (so a lapsed one isn't still overdue); saved as given.

### 69c — Money, search and the calendar

- **"Always" rules for every branch.** Saving "always file this store as …" offers the store's
  name without its town ("Joe's Pizza" for "joes pizza riverton"): a rule can match a key's start
  at a word boundary (`CategoryRule.matchPrefix`).
- **A hand-added bill can be marked paid.** **Paid** on a bill in Coming up records that due day
  as paid (school portal, Zelle, another jar), so it stops counting as late and leaves Safe to spend.
- **Search finds meals and money.** Meals (by name and ingredient) open the meal plan. Money, for
  jar members on their own sign-in: charges by merchant or words, and bills by name, with the date
  and the jar, no amounts, surprises hidden as everywhere else; each opens in its jar.
- **Dinners on the calendar.** The week view shows each planned dinner (the "meal" kind exists)
  when Groceries is on.

### Settled after Fable's scope review (2026-11-08)

- **The link hint: dropped.** `app/(app)/loading.tsx` already covers every page under it, detail pages
  included, so those links are prefetched up to it and `useLinkStatus` would never show (Fable's
  review of 69a); the loading screen is the feedback.
- **Form errors:** no shared component; every rendered action error carries `role="alert"`, and the
  guard covers `x.error && …` and `if (state.error) return <…>` (school and Outlook forms fixed).
- **Home's cards:** each app card's own loaders are caught with a sentinel and the card says it
  couldn't load; a failed running-low list counts as none. Household settings, members and the
  disabled apps still fail the page (everything needs them). The Today strip's own loads stay (the
  car one is already cached); the re-use claim is dropped. `app/dev-preview/shell` gets the same
  safe-area height. Refresh: the Shop view's timer skips while taps are still syncing.
- **Snooze where both read it:** `getPantrySuggestions` (Home's card and the Groceries chips) leaves
  out a product snoozed less than one usual gap ago (`lowSnoozedAt`) and not bought since (a
  purchase after the snooze ends it, from any path). "We always have it" lives on the Pantry item's
  sheet only (ingredients are a text box). Backups v16 carry `alwaysHave`; `lowSnoozedAt` is passing
  state, left out.
- **The week list:** from `max(week start, today)`; any row on the list (ticked or not) counts;
  `alwaysHave` products skipped in `weekShopping`.
- **Good until:** the Renewed form's date defaults to the next due after today (sent as a string;
  the card never formats dates), is saved under the item's row lock with `dueAtBefore` for Undo as
  now, and a paperwork item without an interval still works (no default).
- **"Always" rules:** the model is `CategoryRule`; it gains `matchPrefix`. The three exact lookups in
  `organize.ts` try exact keys first, then the longest prefix rule at a word boundary; forgetting a
  rule uses the rule's key; the picker gets the rule's key.
- **A bill paid by hand:** `ManualBill.paidDueOn` (the due day marked paid). A wrapper around the
  `paidCheck` closure counts it for the Bills page, Safe to spend and bill alerts. The money backup
  (sealed) goes to v4 with `matchPrefix` and `paidDueOn`.
- **Money in search:** in `lib/finance/search.ts` (a lint exception like the calendar bills one); it
  checks the owner's rule itself (an adult on their own sign-in, Money on) without `moneyViewer`
  (which redirects), jar membership and surprise visibility. A charge opens its jar's activity on
  its month; a bill opens Bills.
- **Dinners on the calendar:** `loadMeals` in `lib/calendar/sources.ts`, only with Groceries on and not
  for the month (events only), so Home's own dinner item doesn't double.

### Tests

Unit: the refresh hook's rules, `FormError` guard, the week list rules, the snooze, the rule
prefix match, the bill-paid effect on Coming up, search's money visibility rules. DB: snooze and
its clearing, a prefix rule filing two branches, a bill marked paid, money search refused to a
switched profile and a kid, dinners in the agenda.

### Not in this phase

Everything else from the 2026-11-08 review: new capabilities (70). Streaming Home card by card;
keyboard shortcuts.

### Pull requests

69a fresh pages and the frame; 69b groceries and cars; 69c money, search and the calendar.


## Phase 70 — scope (new capabilities, 2026-11-08)

The fifth and last phase from the review of 2026-11-08: things the app can't do yet. Checked
against the code 2026-11-08.

### The owner's answers (2026-11-08)

- **Outlook: each person's own calendar, and a family calendar for everyone.** Kids have
  Microsoft accounts with their own calendars. The app copies each person's own calendar and the
  family calendar in the background; grown-ups see everyone's, kids see their own and the family
  calendar. An event marked Private in Outlook shows only as "Busy" to anyone but its owner.
- **A grown-up check: per chore, optional.** A "A grown-up checks it" switch on a chore; a kid's
  tick waits for a grown-up's **OK** before stickers are paid.
- **Swaps: the other kid accepts.** A kid asks a brother or sister to take a chore; once they
  accept it's theirs. Grown-ups see the swap and can move it back as today.

### 70a and 70b — Outlook calendars for everyone, and who's driving

Today Outlook events show only to a grown-up signed in with Microsoft, read live with that
session's token (`lib/graph/calendar.ts`, Home and the calendar page), so kids and the kitchen
tablet see none of them.

- **Read in the background with an app-only token.** The app registration gets Exchange "RBAC
  for Applications" `Application Calendars.Read`, scoped by a management scope to a mail-enabled
  security group holding the family's mailboxes (no Entra Graph permission, so nothing else is
  readable; the same pattern as alert mail). README "Outlook calendars" gives the PowerShell
  steps and the `Test-ServicePrincipalAuthorization` check.
- **What's copied (Settings → Calendars, admins).** Each person with a Microsoft sign-in can have
  their own calendar copied (a switch per person; the mailbox is their sign-in's address). One
  family calendar: a mailbox (one of the people) and a calendar in it, picked from a list read
  with the app token. **Check access** tries a read and says what failed in plain words.
- **The copy.** `OutlookCalendar` (household, kind PERSON or FAMILY, person, calendar id, lease,
  last success, fixed-text last error) and `OutlookEvent` (calendar, Graph id, iCalUId, title,
  place, start, end, all day, private) replaced for a window of 7 days back to 60 ahead. A
  private event is stored without its title or place. A background job (`outlook`, in
  `lib/background.ts`) and a visit to Home or the calendar after 15 minutes refresh it under a
  lease, like school feeds. Excluded from backups (integration state).
- **Who sees what.** Grown-ups: everything. Kids: the family calendar and their own. Anyone else's
  private event: "Busy". The same meeting in the family calendar and a person's own (same
  iCalUId and start) shows once.
- **Where.** Home's week card and Today strip, and the calendar page, read the copy for everyone
  (person events carry `who`, so they get the person's color). With nothing set up, today's live
  view stays as it is.
- **Who's driving.** A grown-up can set a driver (a grown-up) on a timed event: `EventDriver`
  (household, calendar, Graph id, person), kept when the copy is replaced and dropped once the
  event has left the window. Shown as "Driving: Dad" on the calendar and Home, to everyone.

### 70c and 70d — Chores, gifts and the pet

- **A grown-up check.** `TaskDefinition.needsCheck` (chores). A kid's tick on one sets the
  instance DONE with `awaitingCheck`, and pays nothing; a grown-up's **OK** pays the stickers
  (milestone, pet present) and clears it; **Not yet** puts it back to pending. A grown-up ticking
  it pays at once. The kid can undo while it waits. Grown-ups see "Waiting for a check" on the
  Chores board and a count on Home's chores card.
- **Swaps.** `ChoreSwap` (instance, from, to, status, optional chore given back). A kid asks
  another kid to take one of their pending chores, optionally taking one of theirs in return; the
  other kid sees it on their chores and accepts or declines. Accepting reassigns both in one
  transaction, only if each is still pending and still theirs. A request lapses when its chore is
  done, moved or past. Swapped chores show "From Ivy" to grown-ups.
- **Gift ideas on a person.** `GiftIdea` (person, text, added by, given). Grown-ups add, mark
  given and remove them on the person's page; never shown to the person they're for. The
  birthday reminder lists up to three open ideas.
- **The pet keeps weekend hours on no-school days.** A day with an all-day school feed event
  whose title says no school (no school, holiday, break, teacher work or in-service day, school
  closed) uses the weekend hours. On by default; a switch beside the pet's care hours.

### 70e — Money

- **Search the jar's Activity.** A search box on Activity looks through every month by merchant,
  label and words (the same match as the app's search), newest first.
- **Running ahead.** A budget line that's spent much more than the month so far would suggest
  (past half its budget and more than 15 points ahead of the month's share) shows "Running ahead"
  before it's over, on the budget page and Money's home.
- **The year in one page.** Trends → **Year**: spending and income by category for a calendar
  year, with a spreadsheet download (for taxes).
- **Merge a statement account into the feed's.** An account made from a statement import can be
  merged into a bank-feed account in the same jar: its rows move across and the usual duplicate
  check folds the weeks both cover, so they don't count twice. Asks first.
- **Faster syncs.** The duplicate check and filing on a sync look only at rows near the new ones
  (the sync window), not the whole history. A rule change still files the whole jar.

### 70f — School feeds

- **One feed for several kids.** A feed can be for any number of kids (`SchoolFeedKid`), or the
  whole family when none. Existing feeds keep their kid. Kids see feeds for the family or that
  include them.
- **The same event from two feeds shows once.** A district and a school feed that carry the same
  event (same title, start and end) show it once on the calendar and Home, with every kid it's for.

### Settled after Fable's scope review (2026-11-08)

Outlook:
- **The mailbox is stored, not inferred.** Kids never get a sign-in row (`/not-provisioned`), so
  `OutlookCalendar.mailbox` is explicit: a person with a Microsoft sign-in defaults to their
  account's object id (`Account.accountId`, the `oid`, which Graph takes in `/users/{id}`); anyone
  else gets an address an admin types (filled from `Person.email`, checked like alert mail's
  address, then by **Check access**). Settings lists every household member.
- **The app's own write-back isn't shown twice.** Events the calendar sync wrote (the
  `FamilyOSSourceKey` extended property) are dropped from the copy.
- **Copy or live, never both.** Once the household has any copied calendar, Home and the
  calendar read only the copy, for every viewer; the live read (and Settings → Calendar on Home,
  which then says so) applies only when none is set up. Adding an event and the write-back keep
  their own-token paths.
- **Stable ids.** calendarView is asked for immutable ids (`Prefer: IdType="ImmutableId"`);
  `EventDriver` is unique on (calendar, Graph id). A driver is dropped only when its event is
  missing from a successful replace *and* ended before the window, so one bad read loses nothing.
  The fold (family and own copy of one meeting) matches iCalUId, start and all-day.
- **Private.** `sensitivity` private or confidential counts as private. A private event's owner
  is the calendar's person (the family calendar's mailbox person for that one); the check is the
  active profile's id, never the session, so a PIN-switched profile never sees another's titles.
- **Who's the viewer.** `requireActiveProfile()`; kids by role. When someone's access ends
  (`entraAccessEndedAt`) or they stop being a household member, the job switches their calendar
  off and deletes its events and drivers; Person deletion cascades. Settings hides them.
- **Large calendars.** Follow `@odata.nextLink` up to 1,000 events per calendar, then a fixed
  "very large; only part shown" note. UTC requests as today.
- **The job.** `outlook` joins `JobName`/`JOBS` and `lib/background.ts` after `entra`; claimed per
  calendar under a lease; skipped while Calendar is off; a 429's Retry-After is honored.
- **Less stored.** No `webLink` or body in the copy.

Chores, gifts and the pet:
- **A waiting chore has no `completedAt`.** The kid's tick sets `awaitingCheck` and
  `completedById`, leaving `completedAt` null, so stickers, milestones, pet presents and Activity
  (keyed on `completedAt` or the ledger) wait for the OK. Views that read the status (the chart,
  Home's finished fold, the calendar, the day's progress) count it as done, marked waiting (settled
  in the build). **OK** is a guarded
  update (still DONE and waiting), then stickers, milestone and the event; **Not yet** returns it
  to pending with nothing to take back. A kid can't OK their own.
- **Swaps against everything else.** `ChoreSwap` cascades with its instance (a chore edit drops
  pending ones). Accepting checks each instance is still pending, still assigned as asked and on
  the day recorded with the request; a grown-up's reassign or move lapses open requests. Only to
  another kid in the household; no pool check (a grown-up's reassign has none). Least-assigned
  counts the swapped chore for its new kid, as a reassign does (noted in BUILD.md).
- **Gift ideas stay hidden.** Left out of the backup of the person they're for (the money
  surprise pattern) with a test, and out of search and Activity. Email and Teams copies of the
  reminder say only how many ideas are saved; the text stays in the app.
- **No-school days.** A pure `isNoSchoolTitle()` with word boundaries ("Breakfast" and
  "Holiday Concert" don't count), tested both ways. The pet's pure `advance` gets a set of
  weekend-like days, built from all-day events (multi-day spread out) in feeds for the family or
  the pet's person. `Household.petNoSchoolDays` (default on).

Money:
- **A merge re-points everything** in one transaction: transactions, the account's imports and
  reconcile issues, and import layouts; the source's balance days go. Refused unless the source
  is a statement (MANUAL) account and neither is left out. A row already in the target (the same
  statement imported twice) becomes its DUPLICATE. Then the usual duplicate check runs.
- **Faster syncs window only what's filed.** Filing looks at rows in the sync window (and any not
  yet filed); refund matching keeps its whole-jar look back; imports use their own day range.
- **Running ahead** is pure in `budget.ts`: this month, spending lines with a budget (with carry),
  not over, past half and more than 15 points ahead of the day's share. Money's home shows a
  count per jar.
- **The year** follows the jar export route (CSV), with surprises hidden as on Activity.

School:
- **The family flag is explicit.** `SchoolFeed.forFamily`; a feed for nobody (its last kid
  deleted) shows to grown-ups only as "Nobody's yet", so it can't widen. `kidPersonId` moves into
  `SchoolFeedKid` and goes; every reader changes (calendar sources, school queries, search, the
  feeds page and forms). Feeds aren't in backups.
- **The fold** needs the same all-day flag too. Agenda items gain `whoIds` ("Ivy & Max"); a
  person filter matches any of them.

Size: six pull requests instead of four (below).

### Tests

Unit: Outlook visibility (grown-up, kid, private), the iCalUId fold, Graph event parsing; the
running-ahead rule; no-school day matching and the pet's hours; the feed fold. DB: the copy
replace keeping drivers; kid scope on the copy; the chore check paying once and Not yet; swaps
(accept, decline, lapsed, the race); gift ideas hidden from their person; the account merge and
its duplicates; several kids on a feed.

### Not in this phase

Writing to anyone's own Outlook calendar; a reminder to the driver; kids' allowance (still the
owner's call).

### Pull requests

70a the Outlook copy and who sees it; 70b who's driving; 70c chore checks and swaps; 70d gift ideas
and the pet; 70e money; 70f school feeds.


## Open items

### Waiting on a decision

- **Kids' allowance:** none, an IOU ledger, or stickers that cash out (the owner's call).
- **Google Contacts sync (Phase 8.5):** one-way pull, waiting on a Google Cloud project with a
  published consent screen (an unpublished one issues refresh tokens that expire weekly), and
  on which account to connect and whether to filter by label.
- **LMS connector:** Canvas or Google Classroom, once the school's system is known. It fills
  `SchoolAssignment` through `source` and `externalId`.
- **Better Auth `cookieCache`:** recommended off for now.

### Known limitations and later work

- **The dev sign-in (`DEV_AUTH`)** still exists for development; production refuses to start
  with it. Removing it before going live is planned (the owner's call to keep it for now).
- **Order emails:** improvements to forwarded order mail are deferred. Sam's Club orders can't
  be priced, since its emails carry no prices.
- **Accessibility:** a screen-reader audit by a person is worth doing once the family uses the
  app; no translations.
- **Offline:** only the Shop view is cached; no other page or API answer is ever served stale.
- **Security, not in scope:** a CSP violation reporting endpoint, and Cloudflare settings (WAF,
  bot rules) beyond Access.
- **No automatic image updates:** CI publishes a tested image for every merge (Phase 46); the
  server moves to one when the owner changes its pinned version.
- **Accepted audit item:** `braces` under ESLint only, re-dated in README "Dependencies".
- **Drug interactions** are out of scope: NIH retired its interaction API in 2024.

## Appendix: API integration candidates

The aim is to pull in real data wherever an official, stable API exists, and to avoid building
on unofficial ones.

### Free and official

| API | Module | What it gives | Status |
|---|---|---|---|
| Microsoft Graph | Core | Mail, calendar, contacts, Teams, Entra assignments, one OAuth | in use |
| Google People API | People | Contacts sync | Phase 8.5 |
| Open Food Facts | Groceries | Barcode → name, brand, image; no key | in use |
| NHTSA vPIC + Recalls | Vehicles | VIN decode and open safety recalls | recalls in use |
| FuelEconomy.gov | Vehicles | Official MPG and fuel-cost data | candidate |
| openFDA + RxNorm / RxTerms (NIH) | Meds | Drug names, autocomplete, DailyMed link-out | in use |
| NWS (weather.gov) | Chores, Home | US forecasts, no key; flags weather-sensitive chores | in use |
| Nager.Date | Calendar | Public holidays | candidate |
| ICS feeds | School | School and sports calendars, no auth | in use |
| Census Gazetteer ZCTA | Settings | ZIP → rough location, bundled offline (public domain) | in use |
| Telegram Bot API | Alerts | A family-group bot (Donetick's pattern) | not adopted: the family doesn't use Telegram; Teams, email and Web Push instead |

### Official but conditional

| API | Module | Condition | Status |
|---|---|---|---|
| SimpleFIN Bridge | Money | About $15 a year, read-only bank transactions built for personal apps | in use |
| Privacy.com | Money | Virtual-card transactions into money jars | in use |
| Azure AI Document Intelligence | Groceries, Money | Receipt line items and prices | in use |
| Teller | Money | Free dev tier; reverse-engineered banks, needs a fallback | not adopted |
| Kroger API | Groceries | Real prices and cart push, only for Kroger-banner shoppers | not adopted |
| Smartcar | Vehicles | Odometer-driven maintenance; depends on the car and on hosting | candidate |
| Canvas LMS / Google Classroom | School | Assignments and grades via a parent observer token | waiting on the school's system |
| Home Assistant | Everything | Presence, NFC chore tags; only if already deployed | candidate |

### Retailers without consumer APIs

Amazon, Walmart and Sam's Club offer no consumer API for orders, lists or receipts (Amazon's
product API now needs affiliate sales; Walmart's is approval-gated; Sam's Club's portal is for
advertisers). So purchases are captured three retailer-agnostic ways:

1. **Order and receipt emails** read through Graph and parsed into purchase records.
2. **Periodic manual exports** (order-history downloads) with importers the app provides.
3. **The bank feed** as the backstop: every retailer's total, without line items.

### No official API (avoid)

- **Google Voice**: manual, deep links only.
- **Google Photos**: the Library API is limited to app-created content; no ambient sync.
- **Alexa shopping lists, GasBuddy, Life360, GoodRx**: unofficial APIs only.
- **Plaid**: official, but sales-led production access is the wrong fit for a family app.
