# CLAUDE.md — 2990's Portal

> Project-level instructions for Claude Code. Sits at the repo root.
> Global instructions in `~/.claude/CLAUDE.md` (Karpathy 4 principles + red lines) still apply on top of this.

---

## ⚠️ READ FIRST — this system has been superseded by HouzsERP

**As of the 2026-07-21 POS cutover, this repo is the OLD system.** Nothing below
this box is wrong, but all of it describes a system that new sales work no longer
flows through. Verified 2026-08-03:

- **`.github/workflows/deploy.yml` builds the POS pointing at Houzs**, not at this
  repo's API: `VITE_BACKEND_TARGET: houzs`, `VITE_HOUZS_API_URL:
  https://erp.houzscentury.com/api/scm`, `VITE_HOUZS_COMPANY_ID: '2'`.
  `apps/pos/src/lib/apiClient.ts` reads that flag and swaps the whole data layer.
  **Rollback:** delete those three lines from the workflow and redeploy.
- **So `pos.2990shome.com` and `erp.2990shome.com` no longer share a database.**
  The POS writes Sales Orders into Houzs (company 2). The Backend still reads and
  writes this repo's Supabase. A POS order does not appear in the Backend.
- **PR #754 (`4c45f434`, 2026-07-24) built a reversible read-only freeze** for
  exactly this situation — `apps/api/src/middleware/read-only.ts`, gated on
  `READ_ONLY_MODE` in `wrangler.toml [vars]`. When `"true"`, GET/HEAD/OPTIONS and
  the three login endpoints still work; every other write returns 403 `read_only`
  with a "use HouzsERP" message.
- **The freeze is OFF, and that is a DELIBERATE STANDING DECISION — do not
  "fix" it.** `GET https://api.2990shome.com/health` returned `{"readOnly":false}`
  on 2026-08-03, ten days after PR #754 landed. Reviewed and decided on
  2026-08-03: **leave it off** while the system's future scope is still open,
  since freezing forecloses options that may still be wanted. Re-raise only if
  the owner asks, or if the scope question is settled.

  Consequences to keep in mind while it stays off (these are accepted, not
  outstanding bugs):
  - The two databases keep diverging — but **asymmetrically**, see the corrected
    sync bullets below. Customers written HERE are mirrored into Houzs live; a
    Sales Order reaches Houzs only on its FIRST delivery, and in practice no longer
    even that; an SO amendment arrives as a record that changes nothing.
    Everything else, and everything born in Houzs, is not mirrored. Whoever
    eventually reconciles them will need a rule for which side is authoritative
    per record, and that rule differs by table — for Sales Orders Houzs already
    applies one: what it holds wins (import-once since 2026-08-20, below).
  - ⚠️ **CORRECTED 2026-10-08 — flipping the freeze now DOES reach the POS.**
    This bullet used to say it affected only `erp.2990shome.com`, because on
    2026-08-03 the POS bundle did not contain `api.2990shome.com` at all. Two POS
    features have written to this API since: **Campaign Promos** (2026-08-12,
    claim / confirm / release) and the **Marketing section** (2026-10, every
    showroom-display / floor-plan / launch-request save — see its section below).
    `READ_ONLY_MODE` refuses every POST / PUT / PATCH / DELETE except the three
    login endpoints (`middleware/read-only.ts`), so with it on those POS saves
    answer 403 `read_only`. Selling itself (Houzs) is unaffected.
  - ⚠️ **CORRECTED 2026-08-19 — there IS a live sync, 2990 → Houzs.** This bullet
    used to say "no sync in either direction". Half of that is still true and half
    was never true; the wrong half survived because the evidence cited for it
    ("`apps/api` contains zero code that contacts Houzs") only ever covered
    **application** code, and the sync is not in the application.
    - **What runs:** a trigger on this database captures every Sales Order
      (header / items / payments), **SO amendment** and **customer** into
      `public.sync_outbox` in the same transaction, and `pg_cron` + `pg_net`
      workers (`so_outbox_drain` / `_confirm` / `_reconcile`, with `amendment_*`
      and `customer_*` twins) POST each one to a Houzs receiver under
      `company_id = 2`. Retries forever until Houzs acks, so a Houzs outage
      delays but never drops. ⚠️ **What the receiver then DOES differs by
      entity, and for Sales Orders "delivered" no longer means "applied"** — see
      the 2026-10-02 correction below.
    - **Why no grep here finds it.** None of it is in this repo. The SQL lives in
      **Houzs's** repo at `docs/2990-live-sync/` (`01_outbox_2990.sql`,
      `04_amendment_outbox_2990.sql`, `05_customer_outbox_2990.sql`) and was
      applied by pasting into *this* project's Supabase SQL editor. So it is
      absent from `packages/db/migrations`, absent from `apps/api`, and invisible
      to every search anyone would think to run from this side. Deliberate: the
      owner's first non-negotiable was "the POS ↔ 2990 link must not break —
      capture at the DB, touch neither app." (`06_masters_outbox_2990.sql`, for
      staff + warehouses, sits in the same folder and has a receiver in Houzs,
      but was **never applied here** — no `staff_*` / `warehouse_*` cron jobs
      exist in `cron.job`, verified 2026-10-02.)
    - **Still true:** nothing writes Houzs data back into this Supabase. The
      mirror is strictly one-way.
    - ⚠️ **CORRECTED 2026-10-02 — for Sales Orders the mirror is IMPORT-ONCE, so
      an SO written in the 2990 Backend effectively no longer reaches Houzs.**
      This bullet used to say an office user creating or amending an SO here "is
      writing, within seconds, into Houzs production". That stopped being true
      on 2026-08-20, when Houzs #2515 (`b697f435`) made the SO receiver
      (`backend/src/scm/routes/so-mirror.ts` over there) import-once. Reason:
      since the cutover Houzs owns company-2 SOs and staff edit them there, and
      every replay of this DB's older copy was overwriting those edits — its
      delete-then-insert of the item set also blanked the DO lines pointing at
      them through `ON DELETE SET NULL`. What a write HERE does in Houzs now:
      - **Sales Order — import-once.** A doc_no Houzs already holds is never
        written again: an edit here is answered 200 `skipped_existing`, a delete
        `refused_delete`. A NEW doc_no is imported once — but this DB mints
        `SO-YYMM-NNN` as max+1 over its OWN rows (`nextDocNo` →
        `nextMonthlyDocNo`, `apps/api/src/lib/doc-no.ts`) and cannot see the
        `2990-SO-…` numbers Houzs mints for the POS, so a new SO almost always
        lands on a number Houzs already holds and is skipped too —
        `skipped_conflict` when the customer differs. (On 2026-10-02 the next
        one would have been `SO-2610-001`; Houzs minted `2990-SO-2610-001` the
        day before.)
      - **SO amendment — upsert.** The amendment *record* appears in Houzs. But
        approving it here (`applySoAmendment`) rewrites this DB's SO items, and
        that SO edit is then skipped — **the Houzs order does not change.**
      - **Customer — upsert by id.** Still live: an edit here overwrites the
        matching company-2 customer in Houzs.

      Proven, not assumed, on 2026-10-02: two SO item descriptions repaired in
      this DB were delivered within a minute, Houzs logged both as
      `skipped_existing`, and its rows stayed as Houzs had them
      (`2990-SO-2607-012` still `DELIVERED` there while this copy reads
      `CONFIRMED`). The one SO created here since the cutover, `SO-2607-019`
      (2026-07-26), is the `skipped_conflict` case: Houzs's `2990-SO-2607-019`
      is a different customer's order, and this one reached Houzs only by being
      re-keyed as `2990-SO-2607-030` (same customer, same `created_at` to the
      millisecond). Nothing resolves a collision automatically — the next one
      needs the same human call.

      **Consequences.** A data repair on a pre-cutover SO must be made in BOTH
      databases (the doc_no is `SO-…` here, `2990-SO-…` in Houzs); fixing it
      here alone changes nothing the POS or Houzs ERP shows. And **a skip is a
      200**: the outbox drains and the sentinel below stays green whether or not
      anything was applied. The only proof a delivery was refused is
      `scm.so_mirror_skips.last_seen` moving in Houzs (their mig 0311; read it
      with their `backend/scripts/check-so-mirror-skips.mjs`). This is a
      statement of fact, not an argument to revisit the freeze decision above —
      that decision stands until the owner says otherwise.
    - **Verified live 2026-08-19**, not merely present: Houzs runs
      `.github/workflows/mirror-sentinel.yml` hourly against both databases and
      it alarms when the last successful delivery is over **1 hour** old
      (`STALE_DELIVERY_HOURS`) or an outbox row sits un-drained for **15 minutes**
      (`STUCK_MINUTES`). It has been green all day, so the drain is pumping now.
    - 🔑 **What is NOT mirrored, and why it matters:** Sales Orders, amendments
      and customers — nothing else. `campaign_promo_redemptions` is not on that
      list, so the voucher-release problem documented under Campaign Promos is
      unaffected by any of this. Do not reach for the mirror to solve it.
    - ⚠️ The sentinel has itself failed silent once (2026-07-17: source=63,
      mirrored=62 — one SO wedged for days while the alarm built to catch exactly
      that reported healthy throughout). Green is evidence, not proof.

All three surfaces are still deployed and serving (`api.2990shome.com`,
`pos.2990shome.com`, `erp.2990shome.com`).

⚠️ **The POS's API contract now belongs to a repo we don't watch.** Houzs can
rename a request key and its CI stays green — nothing in that repo compiles
against this one, and an absent property is `undefined`, not an error. It has
happened: Houzs migration `0286` (their `d33ac743`, 2026-08-13) renamed
`internal_expected_dd` → `processing_date` **and the payload key
`internalExpectedDd` → `processingDate`**, on the stated belief that no client
sent the old one. This POS did, on the handover create and the SO-detail PATCH.
Two days later every handover carrying dates was refused
`processing_delivery_must_pair` — the delivery date arrived and its pair did
not — while the SO-detail Processing Date read blank and saved nothing.
Fixed by sending **both spellings** (`soProcessingDatePayload`,
`apps/pos/src/lib/pos-handover-so.ts`) and reading both on the way back.
Before debugging any POS write failure, **diff the keys the POS sends against
what Houzs `origin/main` actually reads** — the local clone at
`C:\Users\wenwe\Houzs ERP` runs weeks behind, so read blobs
(`git show origin/main:backend/src/scm/routes/mfg-sales-orders.ts`), not the
working tree.

⚠️ **It has now happened three times, and the third time the ROUTE went, not a
key.** Check existence before spelling — a 404 and a silently-dropped field look
nothing alike from the tablet, and only one of them shows up in a key diff.

| Date | Houzs change | What broke here |
|---|---|---|
| 2026-08-13 (`0286`) | `internalExpectedDd` → `processingDate` | handovers refused `processing_delivery_must_pair` |
| 2026-08-18 (`0305`, their #2438) | **291 `_centi` columns → `_sen`** across 70 tables, payload keys with them | voucher discount silently dropped, deposit booked 0, payment POST 400, My Orders / printed SO / supplier prices all read RM 0 |
| 2026-08-18 (their #2422) | **ten route files deleted as "dead code"** | POS lost its whole catalogue seam (`GET /pos-pools/mfg-catalog`) + 7 more endpoints |

The deletion is the instructive one: the finding ("no screen in this repo mounts
these") was **true**, and the conclusion was wrong, because the screen is in
*this* repo. Neither side compiles against the other, so a repo-wide "find
usages" over there returns nothing while the route serves live tablet traffic.
The area guards (`scm.use(...)`) were left behind when the mounts went, so the
requests passed the guard and fell through to **404, not 403**.

**Both are fixed by the same shape — send/accept both spellings, and label the
external caller so the next sweep has evidence:**
- Money: `soMoneyPayload` (write) + `apps/pos/src/lib/houzs-money-keys.ts`
  (read, `*Sen` first then `*Centi`). **Sen and centi are the same unit** — both
  hundredths of a ringgit. A rename, never a conversion; do not scale either
  side. The fallback is not just politeness: 2990's own API still serves
  `_centi` and is the target in local dev.
- Routes: restored in Houzs `#2459`, each carrying an `EXTERNAL CLIENT` header
  naming this repo and its call sites.

**Before touching any POS↔Houzs surface, check BOTH:**
```bash
# 1. does the route still exist over there?
git -C "<houzs>" show origin/main:backend/src/scm/index.ts | grep 'scm.route("/pos-pools"'
# 2. does it still read the key we send?
git -C "<houzs>" show origin/main:backend/src/scm/routes/mfg-sales-orders.ts | grep -n 'unitPriceSen\|unitPriceCenti'
```

**Durable prevention is still an OWNER DECISION, not done.** Three options were
put to Loo in Houzs's `BUG-HISTORY.md`: a contract test in Houzs pinning the
POS-facing path list (cheapest, lives where the deletion happens); a smoke probe
against `pos.2990shome.com` in their deploy (catches renames too, but couples
their deploy to our uptime); or publishing the POS's API contract into their
repo (strongest, would have caught all three, but needs an owner for
regeneration). Until one lands, this section is the only defence.

---

## What this repo is

Started life as a 2990's Home **POS + Backend** for a Malaysian furniture retailer with an "honest pricing" brand (every Model has its own per-Model pricing, no upsells / sales / strikethroughs). It has since grown into a **full ERP** — and is **LIVE in production**. Three apps share one Hono API and one Supabase Postgres:

| App | User | Device | Status |
|---|---|---|---|
| **POS** (`apps/pos`) | Sales staff | Tablet primary (PWA), desktop counter | ✅ live |
| **Backend** (`apps/backend`) | Coordinator, Finance, Owner, warehouse, purchasing | Desktop primary | ✅ live |
| **API** (`apps/api`) | Both apps | CF Workers global edge | ✅ live |

What the ERP now covers, on top of the original retail POS:
- **Order-to-cash**: Sales Order → Delivery Order → Sales Invoice (+ Delivery Returns), AR posting to the GL.
- **Procure-to-pay**: Purchase Order → Goods Received Note → Purchase Invoice (+ Purchase Returns), AP posting to the GL.
- **Inventory / WMS**: FIFO lots + movement ledger, warehouses/racks, stock transfers, stock takes, COGS + valuation.
- **Suppliers + MRP**: supplier master with material bindings; a pure MRP planner (demand vs supply, greedy allocation).
- **Accounting / GL**: chart of accounts, journal entries, balances, AR/AP aging, outstanding rollups.
- **Sofa / bedframe / mattress configurators**, fabric-tier surcharges, Sofa Combos, PWP (换购) vouchers.

Single Supabase Postgres, project ref **`dolvxrchzbnqvahocwsu`** (Singapore).
Sources: `apps/api/wrangler.toml` `SUPABASE_URL` (what the live API connects to)
and `.mcp.json`. The ref is publishable, not a secret.

⚠️ **Confirm the ref before running any SQL — two other projects are easy to hit
by mistake.** Not Venture's `gixpptmfuryskbwkmiwz`, and **not Houzs's
`anogrigyjbduyzclzjgn`**. The Houzs one is the dangerous one: it carries tables
with the SAME NAMES — `hr_commission_config`, `hr_item_kpi`,
`hr_salesperson_profiles`, `hr_override_levels`, `hr_payout_periods` — because
`scm.hr_*` is a port of this repo's originals. Theirs live in schema **`scm`**,
are company-scoped (`*_company_*_unique`) and add `hr_payout_rows`; ours live in
**`public`** and are single-company.

On 2026-09-02 a session probed, then tried to apply 0215/0216, against Houzs's
project. It rolled back only because `search_path` is `"$user", public,
extensions` — no `scm` — so `ALTER TABLE hr_commission_config` missed. With
`scm` on the path it would have altered Houzs's live commission tables.

**Identity check** — these exist in `public` here and NOT in Houzs. (Do not use
`mfg_sales_orders` or `mfg_products`: both databases have them, so they
discriminate nothing.)

```sql
SELECT current_database(), current_setting('search_path');
SELECT tbl, to_regclass('public.'||tbl) IS NOT NULL AS here
  FROM (VALUES ('campaign_promos'),('showrooms'),('staff')) v(tbl);
```

**And schema-qualify every probe.** A check reading `pg_type` / `pg_class`
without an `nspname` filter answers about ANY schema. Mixed with
`information_schema` checks filtered to `table_schema='public'`, that yields a
self-contradictory result which reads like a real finding — that is exactly how
the wrong project went unnoticed above. When a diagnostic contradicts itself,
suspect the diagnostic first.

---

## Stack — non-negotiable

- **Monorepo**: pnpm workspace (`pnpm@10.33`) + Turborepo (`turbo@2.3`). Node `>=24`. TypeScript `5.7` strict, everywhere.
- **Frontend**: Vite 6 + React 19 + React Router 7 + TypeScript strict. POS is a PWA (`vite-plugin-pwa` + Workbox).
- **API**: Hono 4 on Cloudflare Workers (Wrangler 4). `bcryptjs` for PIN hashing.
- **DB**: Supabase Postgres (Singapore), project ref `dolvxrchzbnqvahocwsu` — verify before any SQL, see above.
- **ORM**: Drizzle (`drizzle-orm` 0.36 / `drizzle-kit` 0.30). **`packages/db/src/schema.ts` is the source of truth.**
- **Storage**: Cloudflare R2 (slips, product photos).
- **Auth**: Supabase Auth (email + magic link for staff; bcrypt **PIN** layer on top for POS counter switching).
- **Realtime**: ⚠️ **there is none, in either app.** Verified 2026-08-06: `grep -rn '\.channel(' apps/pos/src apps/backend/src` returns **zero** subscriptions. Don't reintroduce one without checking this first.
  - The POS **used to** run 6 `postgres_changes` channels (`catalog-products`, `mfg-catalog`, `sofa-customizer-${leadSkuId}`, `product-pricing-${productId}`, `sofa-quick-picks`, `my-orders-so`) that invalidated TanStack queries. The 2026-07-21 cutover pointed the POS at HouzsERP, **which has no realtime**, so every channel was replaced by `refetchInterval: 30_000` — see `apps/pos/src/lib/queries.ts:122`, `:145`, `:417`, `:436`, `:556`, `:597` and the no-op invalidator kept as a seam at `:128-132`. So catalog and pricing edits land in the POS within ~30s, not instantly.
  - The **Backend** has never subscribed to a Supabase channel. Its only channel is a browser `BroadcastChannel` (`apps/backend/src/lib/cross-tab-sync.ts`) syncing *tabs of the same browser*. A POS write does NOT live-refresh a Backend screen — and since the cutover it doesn't even reach the same database.
- **Styling**: CSS Modules + brand tokens from `packages/design-system` (originating in `prototype/assets/colors_and_type.css`).
  - ⚠️ **`--fs-11` / `--fs-10` are not defined in `tokens.css`** — only the Backend's `main.css` defines `--fs-11`. In the POS every `var(--fs-11)` falls back to the inherited size (63 uses, counted 2026-10-08: the Catalog sidebar headings render at 16px where the design has 11px). Adding the token resizes all of them at once; look at each screen before doing it.
- **Icons**: Lucide React (rounded, stroke 1.75).
- **State**: Zustand 5 (app) + TanStack Query 5 (server).
- **Forms**: React Hook Form 7 + Zod 3 (schemas live in `packages/shared/src/schemas/`).
- **Docs/export**: `jspdf` (printable docs) + `xlsx` (Finance exports) in the Backend app.
- **Deploy**: CF Pages (the two SPAs) + CF Workers (api) + GitHub Actions.

**Don't substitute** any of the above without an explicit deviation approval (see `UI_REFERENCE.md`). In particular: no Next.js, no Tailwind, no shadcn/ui, no react-dnd.

---

## Read these BEFORE writing any code

1. **`UI_REFERENCE.md`** — the UI/motion/function contract. Prototype is canonical for look + feel. Read the "What NOT to do" section twice.
2. **`PORT_DESIGN.md`** — the master technical port/design reference (decisions, schema rationale, eng review folds). Read first for Phase 0+ work.
3. **`2990S-PORTAL-PLAN.md`** — original architecture + phased rollout + locked decisions (historical, but still the source for the locked-decisions list).
4. **`packages/db/src/schema.ts`** — Drizzle schema, **107 tables / 32 enums** (counted 2026-08-06). Generate migrations from this, never the other way around.
5. **`prototype/index.html`** + **`prototype/backend.html`** — the original UI spec. The production apps are built; the prototype remains the design reference, not legacy code to refactor.

You don't need to read them top-to-bottom every session, but `UI_REFERENCE.md` MUST be in context before any UI work.

---

## What's in this repo

```
/
├── CLAUDE.md                       ← you're here
├── UI_REFERENCE.md                 ← UI/motion/function contract
├── PORT_DESIGN.md                  ← master technical port/design reference
├── 2990S-PORTAL-PLAN.md            ← original architecture + roadmap (historical)
├── prototype/                      ← original UI spec. Don't refactor; reference from.
│   ├── index.html / backend.html
│   ├── pos-*.jsx + pos-styles.css
│   ├── backend-*.jsx + backend-styles.css
│   └── assets/                     ← colors_and_type.css, imagery, sofa module PNGs (22)
├── apps/
│   ├── pos/                        ← Vite SPA (PWA) → pos.{domain}  — @2990s/pos
│   ├── backend/                    ← Vite SPA → admin.{domain}      — @2990s/backend
│   └── api/                        ← Hono on CF Workers → api.{domain} — @2990s/api
│       └── src/
│           ├── index.ts            ← route mounting
│           ├── routes/             ← 68 route modules (mfg-sales-orders,
│           │                          delivery-orders-mfg, sales-invoices, grns,
│           │                          purchase-invoices, inventory, accounting,
│           │                          suppliers, mrp, outstanding, document-flow, …)
│           ├── middleware/auth.ts  ← Supabase JWT verification
│           └── lib/                ← po-pricing, mfg-pricing-recompute, post-si-revenue, …
├── packages/
│   ├── shared/                     ← @2990s/shared — pure functions + Zod schemas
│   │   └── src/                       pricing, mfg-pricing, sofa-build, sofa-combo-pricing,
│   │                                  fabric-tier-addon, pwp, order-rules, format, phone, schemas
│   ├── design-system/              ← @2990s/design-system — tokens.css, primitives, Lucide wrappers
│   └── db/                         ← @2990s/db
│       ├── src/schema.ts           ← Drizzle schema (source of truth)
│       ├── migrations/             ← 231 SQL files, 0000–0211 (see "Migrations" below)
│       └── seeds/                  ← seed-libraries.sql + catalog/library seeds (12 files)
├── pnpm-workspace.yaml
├── turbo.json
└── tsconfig.base.json
```

`apps/backend` has 105 page components; `apps/api` has 68 route modules (counted 2026-08-06). Both are real, production code — no placeholders.

> Every count in this file is a snapshot with a date attached. They drift fast — this repo grew from "~87 tables / ~55 routes" to "107 / 68" in about ten weeks. Re-count before relying on one; don't quote it forward.

---

## Project conventions

### Money
- **Retail / POS catalog prices**: `INTEGER` representing **whole MYR** (e.g. `2990` = RM 2,990). No sen-level pricing in the retail model — don't introduce a `numeric(10,2)` column there.
- **ERP / manufacturing / accounting layer**: uses integer **`*_centi`** columns (e.g. `unit_price_centi`, `outstanding_centi`) for cost, GL, and document totals where sen precision is required. These are still integers (cents), never floats. Match the existing column's unit — don't mix whole-MYR and centi in the same calc.

### Order & document IDs
- Sales Order: `SO-XXXX`, 4-digit number from Postgres sequence `order_seq`, via `next_order_id()` (`seeds/seed-libraries.sql`). Sequence was bumped to **2990** in migration `0033` (2026-05-22); pre-pilot test orders are SO-2050..SO-2065.
- ERP docs each carry their own human-readable number field (DO / SI / PO / GRN / PI etc.) — TEXT, generated server-side. Keep them human-readable; they appear on WhatsApp confirmations, printed docs, and customer-facing surfaces.

### Brand voice (in any new copy)
- Warm, sincere, calm. No hype. No urgency. No "Limited time!". No emoji.
- Sentence case for everything. Title Case only for tagline-style headlines.
- Body type uses `#221F20` (`--c-ink`), never pure black.
- Bilingual: EN-only at pilot. 中文 toggle (`lang === 'cn'`) wired but defaults off — don't remove the wiring.

### Icons
- Lucide React only. Stroke 1.75. Sizes: 16 / 20 / 24 / 32 / 40px. Never emoji, never another icon set, never mix.

### Showroom
- `showrooms` table; primary seed "Showroom KL" — UUID `aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa`, address `51, Jln Utara, Pjs 12, 46200 Petaling Jaya, Selangor`.
- `staff.showroom_id` is nullable — coordinators with NULL oversee all showrooms.
- `orders.showroom_id` is NOT NULL — every order is placed at exactly one showroom.
- POS topbar reads the showroom from `staff.showroomId`, not hardcoded — it goes dynamic when a 2nd showroom opens.

### Staff roles
- 10 roles in the `staffRole` enum (`schema.ts`): `sales`, `showroom_lead`, `coordinator`, `finance`, `admin`, `sales_executive`, `outlet_manager`, `sales_director`, `super_admin`, `master_account`.
- `staff.id` = `auth.users.id` (UUID). API verifies the Supabase JWT via GoTrue (`middleware/auth.ts`); RLS uses `SECURITY DEFINER` role helpers (`is_admin`, `is_coordinator_or_above`, `is_finance_or_admin`, `current_staff_role`).

### File scoping
- Files under `apps/pos/*` and `apps/backend/*` must never directly import each other.
- Shared types, Zod schemas, pure pricing/order math → `packages/shared/` (exports: `pricing`, `mfg-pricing`, `sofa-build`, `sofa-combo-pricing`, `fabric-tier-addon`, `pwp`, `order-rules`, `format`, `phone`, `schemas`).
- Rules the tablet and the AI Connector both work by → `packages/shared/src/pos/` (imported as `@2990s/shared/pos/<file>`). A file of the same name under `apps/pos` only passes it on: change the rule in `packages/shared`.
- Brand tokens + design primitives → `packages/design-system/`.
- Drizzle schema + migrations + seeds → `packages/db/`.

---

## ERP document flows

The ERP is SAP-Business-One-style: documents reference upstream documents, and `/document-flow/:type/:id` returns the relationship graph (nodes + edges; edge kinds: `full` / `partial` / `value` / `payment`) across SO/DO/SI/Payment/PO/GRN/PI/DR/PR.

- **Sales (order-to-cash)**: `mfg_sales_orders` (SO) → DO via `PATCH /mfg-sales-orders/:id/do-from-so` → `delivery_orders` → `sales_invoices` (SI) → AR posting `POST /accounting/post/si/:invoiceNumber` (idempotent). `delivery_returns` hang off a DO and resolve upstream to the SO.
- **Purchase (procure-to-pay)**: `purchase_orders` (PO) → `grns` (GRN POST creates an inventory IN movement with `batch_no` from the source PO) → `purchase_invoices` (PI) → AP posting `POST /accounting/post/pi/:invoiceNumber`. `purchase_returns` hang off a GRN or PO.
- **Inventory (FIFO)**: `inventory_movements` (balance ledger), `inventory_lots` (FIFO), batches by warehouse+batch, `/inventory/cogs`, `/inventory/value`, `/inventory/adjustments`. Plus `warehouses` / `warehouse_racks`, `stock_transfers`, `stock_takes`.
- **Suppliers + MRP**: `suppliers` + `supplier_material_bindings`; `/mrp` is a pure calculator (demand = SO lines, supply = stock + PO lines, greedy allocation by delivery date, per warehouse+variant, **no persistence**).
- **Accounting/GL**: `/accounts`, `/journal-entries`, `/gl`, `/balances`, `/ar-aging`, `/ap-aging`.
- **Outstanding**: `/outstanding/{po,grn,pi,pr,so,do,si}` backed by `v_*_outstanding` views (`is_outstanding` flag + `outstanding_centi` rollup).

---

## The POS and the Backend update themselves (2026-12-25, one set of rules 2026-12-31)

Owner 2026-12-25: staff never press Refresh. A newer version is looked for on a screen
change, on coming back, and every 2 minutes while visible. It takes over by reloading:

- on going to another screen (POS: also a category, a tab or signing in; the Backend never
  on a new or `from-` form, also on the way in, because it clears the lines handed to it),
- on coming back after 2 minutes or more away, or after 10 minutes left alone, only when
  nothing is typed, picked, open in a window or being saved, and the screen has not been
  clicked, typed, pasted or dropped on since its address last changed (following a link
  and pressing the bar do not count),
- never within 2 hours of the last load, and never twice for a version that did not take.

The rules and the "is this person busy" check are `packages/shared/src/quiet-moments.ts`.
A small bar at the top of the page says a version is waiting (Refresh now, or Later for 30
minutes; a file found missing afterwards brings it back). Refresh now asks first only when
something would be lost. A missing screen file does not reload over unsaved work: a window
fetched inside a screen closes and the screen stays (`LazyWindowBoundary`); a POS screen that
cannot be opened saves the cart and reloads onto it, and `ScreenError` stands in when it
cannot. A file fetched because the mouse rested on a card reloads nothing. The POS side is
`apps/pos/src/lib/app-update.ts`, the Backend side
`apps/backend/src/components/NewVersionBanner.tsx`. The POS may do this while someone is
signed in because the session and the cart come back (`app-update.reload.test.tsx`).

- 🔑 **Changes held only in memory that nobody types (chips, "Fill all") need
  `data-unsaved` on the screen**, or Refresh now does not ask.

- 🔑 **A reload drops everything held only in memory. Anything new of that kind has to be
  saved in `switchVersion`, or hold the update in `canSwitch`.** Today: the cart reaches the
  server 800 ms after a change (`saveCartNow` sends it and waits for the answer), and
  `CartSync` clears the handover form on EVERY page load, so the update waits from the cart
  to "Order placed", and while a handover has a customer's name or phone on it. It also
  waits for running mutations and while offline, and skips Back, which returns to a place
  in a list.
- 🔑 **Tapping inside one screen (an order's drawer, a price grid) does not update it.** What
  is unsaved there is not known from outside; the next screen does it. A page with tabs needs
  each tab in its ADDRESS for this: Products kept them in state, so a page left open there
  never updated, and the owner looked for a new button on yesterday's version. Its tabs are
  `/products/<tab>` now.
- 🔑 **Don't go back to `virtual:pwa-register` / `useRegisterSW`.** Once one tab takes the new
  version, it reloads every open tab, half-filled handovers included.
- 🔑 **The seconds around a deploy:** Cloudflare answers a script it does not have yet with
  the app's HTML and a 200, and a worker downloading just then keeps that as the script
  (#728). `isWhole` repairs it, or waits, before the change-over. If the app still comes up
  blank twice running, `index.html` drops the saved copy and loads from the network.
- 🔑 **Nothing a screen waits for may come from another site.** The web fonts were an
  `@import` in `tokens.css`; whenever a page loaded without reaching Google, the POS stayed on
  "Unable to preload CSS" until someone reopened it. They are a `<link media="print">` in both
  apps' `index.html` now (`app-shell.test.ts` keeps `@import` out).
- The Backend is not part of this: it has no service worker and keeps its "Reload now" banner.

---

## The POS opens with the last visit's lists (2026-12-27)

Owner 2026-12-27: Catalog and Products were slow to load. Not the database (about 75 ms a request):
Houzs's program is 20 MB, and one request in thirty waits 1 to 1.5 s for a copy of it to start; and the
POS asked for everything again at each opening, category and letter typed.

- 🔑 **`withLastAnswer` (`apps/pos/src/lib/last-answer.ts`)** keeps an answer on the device as Houzs sent
  it. The next opening shows it at once and changes to the new one about a second later. The catalogue,
  the Models, the categories and the stories stay on the device; SKU Master's list has costs in it, so it is
  `mine`: it leaves the device when that person signs out. Never customers, orders, staff or permissions.
- 🔑 **It is for looking at.** What saves back what it shows, or pays by it, waits for the new answer
  (`isLastAnswer`): SKU Master's Edit Prices, the commission report, an accessory added from its card, a product's
  own page. Keeping one more list means checking every screen that reads it.
- 🔑 **After a deploy the first answer a screen gets can be from before it**, without a field that was just added.
  A screen that fails on it starts again without what was kept (`LastAnswerGuard` in `router.tsx`); one that only
  reads the missing field as nothing shows that for a second.
- 🔑 **`useMfgProducts` and `useProductModels` are one download each.** A category or a search is cut from it on
  the device; don't ask Houzs for `?category=` or `?search=` again.
- 🔑 **A long table draws only the rows in sight** (`components/products/RowsInSight.tsx`). A row that scrolls
  away is gone from the page with what it held, except the one being typed in, so what was saved goes into the
  list at once.
- 🔑 **A product's photo is drawn small**, through `ProductPhoto`, or `photoAt` in a CSS background
  (`components/ProductPhoto.tsx`): Houzs keeps what was uploaded, about 230 KB each. Our API makes one of 640 or 1080
  pixels with Cloudflare Images (5,000 new ones a month are free), keeps it in R2 (`product-photos/`), and sends the
  original when that fails. Only at the moment of drawing: anything that saves an address saves the one on Houzs.
- 🔑 **A page is a `lazyPage`** (`router.tsx`): the one the POS opens on is fetched before the first draw. React
  shows a "Loading…" for at least 0.3 s once it appears. No top-level `await` in `main.tsx`: the page's file waits
  for `main` to finish, and `main` for it.
- 🔑 **No file for "the rest" in `vite.config.ts`.** It pulled the PDF makers into what the POS loads to start,
  1.6 MB instead of 0.6. The live build has no Supabase client either (`lib/supabase.ts`).

## The POS on a phone (2026-12-27)

Owner 2026-12-27: 49 phone screens approved from drawings and built, **below 768px only** (#933 to
#943). Tablets and computers are as before, and have to stay so: a phone change goes in
`@media (max-width: 767px)` or behind `useMediaQuery('(max-width: 767px)')`.

- 🔑 **Parts for phones** are in `apps/pos/src/components/phone/`: `PhoneHeader`, `Window` (a
  `<dialog>` that slides up) and `FloatingCard`, `BottomBar`, `Segment`, `RowList`, `Stepper`,
  `LeaveGuard`, `MessageProvider` + `useMessage` (a line at the bottom, with Undo). Use them, not a
  new sheet.
- 🔑 **The phone's own edges**: `--edge-top`, `--edge-bottom` and `--edge-bottom-fab` (`main.css`).
  An installed app has the camera strip and the bottom line inside the page; anything fixed or
  sticky starts from these.
- 🔑 **A fixed bar goes in the body** (`BottomBar` does): pages slide in with a transform, and a
  fixed element inside a transformed one moves with it.
- Text fields are 16px or more, or iPhones zoom in on them. Anything to tap is 44px high.
- 🔑 **No screen may ask `staff.role`** (see Handover › Salesperson): `lib/houzs-perms.ts`.
- **All nine Products tabs have screens of their own on a phone**: `components/products/phone/`,
  chosen in `pages/Products.tsx`. They use the tablet's queries, saves and rules; a rule both need is
  in `lib/products/`. A product opened from a list has its own address (`?m=<model id>`).
- 🔑 **A sofa's price there** goes through `useSaveSkuPrices`: it reads the SKUs again, changes one slot
  of `seat_height_prices` with `upsertHeightTierSelling` and sends the whole list, one SKU after the other.
- 🔑 **Every price save in Products, tablet and phone, carries `was`**: the price the person was looking at
  (`SkuChange.seen` → `bodyOf` in `lib/products/sku-prices.ts`). Houzs (#7203) refuses the save when someone
  else changed that price since (409 `price_changed`, with the price there now); what was typed stays, and
  saving again replaces that price (`ontoPricesNow`). A sofa's list still goes whole, because a Houzs without
  #7203 takes the cost off a seat size that is left out. Never fill `seen` from a list read again at save time.
- 🔑 **Option lists (heights, sizes, compartments …) are one block in Houzs**, and a version that waits
  for a later day has every list as it was when it was made. So a save, on the phone, in the tablet's
  Maintenance or through the AI Connector, writes the change into the waiting versions as well
  (`packages/shared/src/pos/option-list-changes.ts`, used by `useListVersions` and `ai/options.ts`). Never
  post a whole draft for one day: it is undone when an older version starts. A compartment's photo is in
  that block too, and Houzs changes it in today's version only.
- **The sofa builder is the same `CustomBuilder`**, only where a module lands differs: + puts it at the
  sofa's open end, − closes the gap, and the sofa stays inside the room (`lib/sofa-room.ts`). Prices,
  snapping and `analyzeSofa` know nothing of it. The canonical auto-convert waits until Add module closes.
- 🔑 **The practice version keeps what Products saves, and the API's tests use it as Houzs**: a change of
  its data can fail `apps/api`, and a red test stops the deploy. Anything new that it keeps needs its
  reset in `/simulation/reset` (`simulation/api.ts`), which is where every one of those tests starts.

---

## Campaign Promos — the one POS feature that talks to 2990, not Houzs

⚠️ **Read this before touching anything under `campaign-promos`.** Added 2026-08-12 (migration `0212`). It breaks the rule that "the POS talks to Houzs", deliberately, and the reasons are not obvious.

**What it is:** fixed-value vouchers — "RM 500 Home Voucher". Admin surface is tab 9 of `pos.2990shome.com/products` (`components/products/CampaignPromosTab.tsx`).

**Why it is not part of `PWP & Promo`:** every other promo mechanism in this schema is a **swap** (reprice a line to `pwp_price_sen`) or a **freebie** (reprice to 0) — `pwp_rules`, `free_item_campaigns`, `model_default_free_gifts`. **None of them carries a money value**; there was no `value_centi` anywhere in the promo stack before 0212. A flat deduction shares no data model and no rules with PWP.

**Where the pieces live, and why they're split:**

| Piece | Home | Why |
|---|---|---|
| Campaign definitions, stock, T&C, redemption ledger | **2990's Supabase** (`campaign_promos`, `campaign_promo_redemptions`) | we can't write to Houzs |
| Admin UI | this repo — ships in the POS bundle | ✅ |
| The money | Houzs, as per-line `discount_centi` | the order lives there |

**The trick that makes it work with zero Houzs changes:** Houzs's drift gate compares **unit price only** (`mfg-pricing-recompute.ts:211`), so a client-authored `discountCenti` passes it, bounded server-side at `0 <= discount <= qty * unit` per line. So a voucher arrives **already apportioned** across the lines — `@2990s/shared/voucher-split` does the proportional split, and `apps/pos/src/lib/voucher-apply.ts` decides whether it may be applied at all.

**There is deliberately NO delete, anywhere in this feature** (decided 2026-08-18).
The route exposes `GET /`, `POST /`, `PATCH /:id`, `POST /:id/claim`,
`POST /redemptions/:id/confirm`, `POST /redemptions/:id/release`,
`GET /redemptions` — and no `DELETE`, by design, not by omission. Two reasons:
the ledger is the only record of who redeemed what, so a delete destroys
evidence; and the admin tab is a dense table where a misclick would be
unrecoverable. **Release** already returns stock to the pool without erasing
history, and `active: false` retires a campaign. If a row genuinely must go, it
goes through the Supabase SQL editor by a human who has thought about it.
Consequence, accepted: the **`__smoketest__`** campaign (RM 500, inactive, 2/2
spent) stays visible in the admin list forever. That is the deliberate trade,
not litter — don't "tidy" it, and don't add a delete button to make it possible.

**Five things that will bite you:**
- 🔑 **A cancelled order does NOT return its voucher to the pool, and no code on
  this side can make it.** The SO cancel runs in Houzs (that's where
  `pwpVoucherReleased` lives, `mfg-sales-orders.ts:7001`), and Houzs cannot reach
  `campaign_promo_redemptions` — no sync, either direction. So the row stays
  `APPLIED` and the stock stays spent until a human clicks **Release** in the
  admin ledger. This is structural; don't "fix" it with a POS-side hook that only
  fires when the POS happens to be doing the cancelling.
- 🔑 **`apps/api/src/routes/campaign-promos.ts` is Origin-gated, NOT authenticated.** In houzs mode the POS holds only a Houzs token, and 2990's `supabaseAuth` validates against 2990's own GoTrue — a Houzs bearer gets a flat 401. The route runs on the **service-role client**, so `toWire()` is the only thing between that table and the internet. Read the file header before extending it.
- 🔑 **`campaign-promo-queries.ts` must NOT use `authedFetch`.** It resolves to the Houzs base, and it stamps `X-Company-Id`, which is not in 2990's CORS `allowHeaders` — the **preflight** fails and the browser reports a generic network error. It uses a bare `fetch` at `VITE_API_URL` on purpose.
- 🔑 **`VITE_API_URL` is no longer unused on the houzs path.** It was a placeholder (`https://unused-on-houzs.invalid`) until this landed. Local dev points it at `http://localhost:8787`; production needs the real base or the tab ships broken.

**Cross-database consequences, all deliberate:** `so_doc_no` has **no FK** (that row is in Houzs), `redeemed_by` is **text not a uuid FK** (Houzs `scm.staff` ids don't exist in 2990's `auth.users`), and customer/staff names are **snapshotted** because there is nothing to join to. `claim_campaign_promo()` is atomic *within Postgres* — two salespeople can't both take the last voucher — but that atomicity cannot span the Houzs order insert, which is why claims go `RESERVED → APPLIED → RELEASED`. **A row stuck at `RESERVED` is a claim whose order never landed; sweep those, don't assume they were spent.**

---

## POS Marketing section — stored here, sales read from Houzs (2026-10)

The owner's "Marketing 展厅陈列系统" design: a MARKETING group in the POS Catalog
sidebar, one page `/marketing?tab=display|launch|sales` (`pages/Marketing.tsx`,
`components/marketing/*`). **Showroom display** — what is on each showroom's
floor, plus its floor plan; **Product launching** — the Management → Marketing
new-product board (Pending Info → Completed Info → Arrive); **Sales analysis** —
moved here from Maintain and redesigned. The old Sales Analysis page, **including
its Targets editor**, was removed with it (`/sales-analysis` redirects). Behind
**⋯** at the end of the tab bar, **Maintenance** (`?tab=maintenance`, 2026-10-09)
keeps the option lists that have no SKU Master source.

| Piece | Home | Why |
|---|---|---|
| Displays, floor plans, launch requests | **2990's Supabase** (migrations `0217`, `0219`, `0220`), via `apps/api/src/routes/marketing.ts` | Houzs has no such tables and we can't add them |
| Sofa Category → Function lists | **2990's Supabase** `marketing_sofa_options` (migration `0219`) — kept in ⋯ › Maintenance, one category at a time: its name and every function under it in one dialog, saved in one transaction (`marketing_save_sofa_category`, migration `0221`, owner 2026-10-10) | owner 2026-10-09: fabric, leg and seat come from the SKU Master; these have no source, so Marketing keeps them. A request stores the NAME, so renaming or removing an option never changes a saved request |
| Sales lines | **Houzs** `GET /api/scm/sales-analysis/lines` (their `scm/lib/sales-lines.ts`) | the orders live there |
| Showroom list | **2990's Supabase** `marketing_showrooms` (migration `0218`) — added, renamed and removed in the Showroom display tab | owner 2026-10-09: it is a record of what is on each floor, not the order form's branch list. Until 0218 it was Houzs `/venues`; `venue_id` kept its name but is now a FK to this table |

Removing a showroom stamps `archived_at` and is **refused while it still has a
piece on display or an open launch request** (the dialog says so before the
server does). Sales analysis does not use this list: its showroom filter is the
venue each Houzs order was placed at.

**Eleven things that will bite you:**
- 🔑 **One save of the New product form can file several launch requests**
  (owner 2026-11-12). Its Showroom field ticks any number of showrooms
  (`ShowroomsPicker`), and it is still **one request per showroom** — each has
  its own card, its own piece to replace and its own Arrive. So
  `POST /marketing/requests` takes `destinations: [{ venueId, replaceId }]` and
  writes a row for each in ONE insert: all of them or none, the photo once per
  row (12 MB a save). One showroom still travels as `venueId` + `replaceId`,
  and a several-showroom body carries **no `venueId`** on purpose — an API that
  does not know `destinations` must refuse it, not file the first showroom
  alone and say it saved. Add / Replace is the same for every showroom ticked.
  A saved request stays one showroom's: its form keeps the single select and
  `PUT` refuses more than one. In the draft the extra showrooms are `alsoTo` —
  go through `destinationsOf` / `destinationFields` (`marketing-model.ts`),
  never `showroomId` alone, or the second showroom is silently dropped.
- 🔑 **`source_request_id` on a display no longer means "Arrive made it".**
  ⋯ › Duplicate from… (owner 2026-10-10, both the New product and the Add on
  display forms) fills a form from a piece on display or a launch request —
  the use is one new model to three showrooms: three requests, the second and
  third copies of the first, however incomplete. A copy takes the product,
  never the destination (showroom, Add / Replace). A display copied from a new
  product carries the request it came from, so the drawer shows that photo and
  the server sets NEW (`is_new` is derived from `sourceRequestId`, never
  sent). So **several displays can point at one request** — don't treat it as
  one-to-one. A copied request gets its own copy of the photo (re-uploaded),
  so deleting the source request takes nothing from the copy. The board's
  request cards and a sofa's floor card show that photo **beside** the layout
  (owner 2026-10-10): `/state` gives each sofa display `photoAt` (its
  request's photo time; one batched read for requests that have arrived), and
  `RequestPhotoTile` reads the image only when the card nears the screen —
  the images themselves still never ride on `/state`.
- 🔑 **The Marketing "Build components" canvas IS the POS Custom build** —
  `pages/CustomBuilder.tsx` with its `layoutOnly` prop (owner 2026-10-09:
  "same as the original space planning — can rotate and edit"). Same drag /
  snap / rotate / whole-sofa / Edit modules / dims / arm check; no prices,
  no price bar, no fabric picker, no Quick Pick / Combo saving. And the
  **canonical auto-convert is OFF** there (owner: it exists to match combo
  pricing; Marketing is buying, so the compartments laid out are the order).
  A change to CustomBuilder lands in both places — check `layoutOnly` still
  hides what sells (`CustomBuilder.layout-only.test.tsx`). The layout is
  stored as cells (`layout` jsonb, migration `0220`) next to the
  left-to-right `modules`, and every Marketing sofa preview draws it through
  `SofaCellsPreview` (`tileBundles={false}`, so it looks like the canvas).
- 🔑 **Saving a launch request at all — even to Pending Info — needs more than
  the design said** (owner 2026-10-09, #806): the supplier code on every
  category, and on a sofa its size (L × W, whole cm), photo (marked Exact or
  Non-exact; a Non-exact one needs its note), category and function. The form
  marks them Required; the API refuses the same list (`saveGaps`, 400
  `missing_fields`), so a script or test that posts a bare request gets a 400.
  The photo is **inline on the request row** (`photo_b64`, like a floor plan):
  `/state` must never select it — `GET /marketing/requests/:id/photo` reads it,
  and a display reads its request's photo through `source_request_id`.
- 🔑 **`/marketing` is authenticated, not Origin-gated** — unlike campaign-promos.
  The Houzs bearer is replayed to Houzs `/auth/me` (`lib/houzs-identity.ts`, the
  `/commission` pattern) and Houzs's answer decides. It runs on the service-role
  client, so the zod schemas + `*ToWire` mappers are the only boundary.
- 🔑 **The marketing account is a Houzs member whose Title is EXACTLY "Sales
  Marketing"** (normalised case/spacing; sales cohort; not a director). Houzs
  answers the `pos.marketing` capability (`pmsAccess.isPosMarketingAccount`); the
  POS and this API read it through `@2990s/shared/marketing-access`, which runs
  the same rule itself only while Houzs has not answered. Exact name on purpose —
  it admits a company's whole sales history, so a Title merely CONTAINING the word
  must not inherit it. The slug (`sales_marketing`, derived at creation and never
  changed) is what lets it through the PIN door, which wants `sales%`.
- 🔑 **"Complete order" is refused on the TABLET only** (`StepFooter`
  `orderBlocked` + a guard in `Handover.goNext`). Houzs does not refuse that
  account's orders; the account walks the whole handover otherwise.
- 🔑 **A live build never shows sample data — a 404 included.** `/lines` is live
  since Houzs #4541 (2026-10-08); a 404 now means Houzs stopped serving it (they
  have deleted POS routes as "dead code" before — see the table at the top), and
  invented numbers would hide exactly that. Only the **local simulation** shows
  the design's sample, labelled "Sample data" (`sales-lines-queries.ts`). The
  variant labels (sofa layout from its compartments, mattress size from its code)
  are named on the POS side by the same rules the display cards use — Houzs sends
  facts, not labels, and the customer's age on the order date, never the birthday.
- 🔑 **Margin is Houzs's call, per caller.** `/lines` adds `marginSen` (Houzs
  #4542) only for `canViewScmFinance` (the directors — owner 2026-07-16 — and only while
  `COSTING_DISPLAY_ENABLED` is on); for anyone else the key is ABSENT, never 0, so
  the marketing account never sees cost. It is `total_sen − line_cost_sen` per
  line, **not** the stored `line_margin_sen`, which on many lines still equals the
  price; null where a priced line has no cost, and a sofa build with one such line
  is null as a whole. The POS adds a Gross margin KPI, a Margin column and a
  By-product figure only when the key is there, measures them over lines WITH a
  cost, and says how much revenue that leaves out. The simulation shows it under
  `localStorage['2990:simulation:persona'] = 'director'` (`'marketing'` is the
  marketing account).
- 🔑 **The marketing account sees customer NAMES — on purpose** (owner
  2026-10-09). Sales analysis has a third view, **Customers**: the old page's
  customer list and spend by segment (without its Targets), filtered by the same
  date range, showroom and criteria. `/lines` carries the name on each order
  (`debtor_name`) and its city for it (Houzs #4543) — never the phone or the
  address; margin in it stays the directors'. A customer's name and place are
  their latest order's in the period; "Returning" = bought before the period, or
  more than once in it.
- 🔑 **Who may open it:** the marketing account + the Maintain tier. The API gate
  (`canUseMarketing`) cannot see POS roles, so it asks the Houzs facts that cover
  the same people (`*`, `scm_config_writer`, `scm.sales.viewAll`) — slightly
  wider, never narrower. Houzs's `/lines` admits `canViewAllSales` + the marketing
  account; a config writer without view-all is refused there (403 shown), exactly
  as the old page's `GET /sales-analysis` refused them.

Deliberate departures from the prototype (prototype bugs, or real data it never
met) are listed in the PR; the sofa-naming one is `shapeName` reading real
modules the way the repo's bundle detection does (whole-piece 1S/2S/3S, 1B/2B as
1A/2A, accessories ignored, the chaise at either end).

---

## POS Product story — stored here (2026-12)

The story behind a Model, written in Marketing View (the Venture Portal), shown by
sales (`/product-story/:modelId`, with `?view=photo|full`) and opened by a customer
from a link (`/story/:token`, no sign-in). Tables `product_stories`, `product_story_shares`, `product_story_lists`
(migration `0229`, 2990's Supabase), photos and videos in R2 under
`product-stories/`, API `apps/api/src/routes/product-stories.ts`.

- 🔑 **Stories, specifications and series are written in Marketing View (the Venture Portal), and
  only read here** (owner 2026-12-27), **since 2027-01-02, 01:32** (migrations `0241`, `0242`). This
  database asks the portal every 30 seconds (`vp_feed.pull_portal_products`) and puts the answer into
  the tables above. Since the first answer (`products_from_marketing.since`) the database refuses
  every write of a story, a series or an item's name in one sentence (`WRITTEN_ELSEWHERE`), and so do
  the API and the ten tools of the AI Connector that write them. The same SQL files stand in
  Venture-Portal under `docs/pos-sync/2990s-side/`, where one test runs both halves together:
  change the two together.
- **The screens that wrote them here are gone** (Marketing › Product story and its editor, owner
  2027-01-02). The way back, `docs/pos-sync/contract.md` in Venture-Portal, gives the POS its own
  stories again; to write them here too, take back the pull request that removed those screens.
- 🔑 **A product's photo in the Catalog is put up in Marketing View too** (owner 2027-01-02), on the same
  page, and nowhere else. It takes another road than the story: Houzs asks the portal every minute, puts the
  photo into its own storage, and `product_models.photo_url` is read here as ever. Houzs says so on every
  product (`photo_in_marketing`) and refuses its own and our way to change one; the connector's two tools then
  say where it is changed. A sofa compartment's photo is still changed here. The portal's
  `docs/erp-sync/contract.md`, section 17.
- 🔑 **Which answer it has put in, the POS says in the address (`?have=`), never in a header alone.**
  Vercel answers 304 at its own door and the portal's program does not see `If-None-Match`. By that
  the switch turned here and not there, and nothing told of it: look at both sides
  (`pos_feed_state.reads_since` on the portal's).
- **Specifications** (`product_specs`) come only from there: in the sales view, on the long page, its
  PDF and links, and in a window on the Catalog card of a product with no story.
- **The portal's photos** are not in our bucket: `GET /product-stories/media/:file` passes them on, for
  a minute at most, because one that is taken down has to be gone.
- **Start from this layout** (owner 2027-01-01), under a home: its compartments, seat size and fabric go
  to Choose layout in the address, and are put on the Customize canvas there (`components/StartedFromHome.tsx`).
  Whether it is still sold is asked of the pricing engine, with today's Modular and prices
  (`packages/shared/src/pos/start-from-home.ts`): a compartment or a size that is not reads "Not sold now"
  with the reason, and nothing is put in its place. A fabric that is not sold is left open, and said. No
  button without the compartments (`parts`), or for a sofa in two seat sizes. Accessories do not come with
  it. What the order cannot tell, such as which end of a 7FT + 6FT was turned, and what the canvas made of
  the layout by itself, is said in the line above the canvas. Never show what that home paid.
- 🔑 **What is put on the canvas from outside goes on after `clampDepth` in `Configurator.tsx`**, or its seat
  size is put back to the smallest. The exchange and this both do.
- **Practice version:** as the live POS is, with drawn homes (`simulation/marketing-view.ts`). Never put a real
  customer's photo in this repository.
- **One rules file**: `apps/pos/src/components/story/story-model.ts` — series,
  prices, colours, what counts as filled in, the long page's order. The sales
  view, photo view, long page, customer page and PDF all read it;
  change a rule there, never in one screen.
- **A series belongs to the product, not to its story** (owner 2026-12-25, migration
  `0236`): 1 Signature / 2 Beyond / 3 Atelier / 0 Non-series, chosen in Marketing View,
  story or no story. It has nothing to do with category or price.
  `product_series_models` holds it (no row = Non-series) and a story follows it;
  **`product_stories.series` is filled but never read**.
- **What each series is called and says** (name, description, tone, features) is
  `product_series`, written in Marketing View. Renaming one renames it on the story pages,
  links and PDF, less its "2990's", which the logo already says, and on the Catalog cards'
  badge. The description, tone and features are on no screen here; the AI Connector tells them.
- **A Catalog card's badge is the series** (owner 2026-12-25), in its story's colours; a
  product in none keeps its brand there. The sections, and the toolbar's "All series"
  filter, still go by BRANDING.
- **The price a story shows** (`priceOf`, in both `story-model.ts` and the API): Signature
  2,990 and Beyond 3,990 for every product; **each Atelier design has its own**, typed in
  SKU Master › Atelier prices (`product_own_prices`, never under 4,990), and reads "From RM
  4,990" until it has one (owner 2026-12-25). The portal is told it, and never sets one.
  Display only: orders still price from the SKU Master, so the two must be kept the same by hand. A Non-series story wears Signature's design with no
  series name and no price.
- What a customer is sent is `publicStory`: no staff names, no home photo that Marketing
  does not use, and no price at all on a link made without it.
- **In real homes** (owner 2027-01-01): customers' homes, the last item of the photo view
  (`components/story/HomesView.tsx`). The sales view's row opens the same screen; the long page,
  links and the PDF (four at most) have it too. Photos are shown whole, never cut. Which are shown and
  what is said of them is `packages/shared/src/pos/story-homes.ts`: shape first, then colour; where
  there is none of both the shape stays, and the nearest colour is shown and named. Among equals the
  order is Marketing's, as Marketing View gives them: never sort them otherwise. Nobody is asked about
  consent here: Marketing uses a photo or does not.
- 🔑 **A home's colour goes by its name, never by its code alone.** A series can be numbered anew: BROWNIE-06
  was Forest, and is Caramel. Start from this layout takes the colour of that name in the series, or leaves
  the fabric open. What a customer reads is the name on the showroom's card, "HOME-01 Cream" (owner
  2026-12-03): a name with a number in it is shown as it came, BROWNIE-01 is the supplier's.
- 🔑 **What a home says of its sofa (`facts`) may be missing, all or any of it, and one that cannot be
  read is left out by itself.** Read strictly, one wrong field emptied the whole story.
- 🔑 **A link and a PDF are passed on: never which town a home is in, or when it was delivered.**
  `forCustomers` names what leaves; a field added later does not leave by itself.
- 🔑 **Taken down, a photo is gone everywhere within two minutes**, and the portal and the database take
  one and a half of them. An open story asks `/product-stories/stamp` every 20 seconds, which changes with
  anything a story shows, a link is read again, and a photo that cannot be had is passed over, never shown
  broken, and asked for again out of sight. Only a signed-in tablet keeps the ones it has shown, for when
  it has no network (`?keep` in the address, the rule in `vite.config.ts`).
- 🔑 **Our API answers with `Vary: Origin`, so a kept answer is only found again, or deleted, with
  `ignoreVary`.** `cache.delete(url)` says false and the photo stays on the tablet for good.
- **A product with customers' homes and nothing written opens on them** (`isPhotosOnly`): most sofas are
  this. It is not `isReady`, which counts written stories; what a card, a link and the page ask is `canOpen`.
  The portal tells of such products only to a POS that asks for them (`vp_feed.portal_products_state.homes`,
  on since 2027-01-02); false again, and they go from the tablets.
- `story.module.css` undoes the POS's element styles (`p`, `button`, box-sizing)
  inside a story, so the approved design stays exact.

## AI Connector — Claude and ChatGPT, working as one signed-in person (2026-12-25)

Owner 2026-12-25: an MCP server for 2990's, with a page to choose who is allowed, see its tools,
choose read only or can change, and read its activity. The same day: **every function and every
button of the POS** has to be possible through it. Apps connect to `https://api.2990shome.com/mcp`;
the page is POS › System › AI Connector.

| Piece | Where |
|---|---|
| The address apps use, its sign-in (OAuth, no scopes) and the page a photo is sent through | `apps/api/src/routes/mcp.ts` |
| The tools, one file to a part of the POS. `kit.ts` says how one is made | `apps/api/src/lib/ai/`, listed in `lib/ai-tools.ts` |
| One call: may it, log it, ask the person, make the change | `apps/api/src/lib/ai-run.ts` |
| Settings, people, keys, their session in Houzs (migrations `0237`, `0238`, `ai_connector_*`) | `apps/api/src/lib/ai-connector.ts` |
| What the POS page and its "Allow?" screen talk to | `apps/api/src/routes/ai-connector.ts` |

- 🔑 **A new button in the POS needs its tool here**, in the file of that part, with a test. If it
  calls a Houzs route the connector does not use yet, that route is opened in Houzs FIRST
  (`backend/src/services/posAiSession.ts` over there), then copied into
  `apps/api/test/houzs-pos-ai.ts`, which refuses everything else in our tests as Houzs does live.
- 🔑 **A tool never writes to a table.** It calls the route the screen calls, as that person:
  2990's own through `Kit.get` and a `Call`, Houzs through `Kit.houzs` and `to: 'houzs'`. So the
  screen's permission, validation, version and price checks hold. Some routes let in more people than
  their screen does, so a tool also says who it is for (`may`): whoever the POS opens that screen to.
- 🔑 **A rule lives once, in `packages/shared/src/pos/`.** What the tablet works out (a sofa's
  price, a combo's match, the delivery fee, what a handover still needs, commission) is pure code
  there; the tablet's own files of those names only pass it on. Change it there, never in a tool:
  a second copy is a second price.
- 🔑 **Changes: a plan, a yes, then the plan again.** A plan waits fifteen minutes in
  `ai_connector_calls`. Claude shows the person a form (MCP 2026-07-28 elicitation). An app without
  forms gets an id and `confirm_change`, the one tool marked as writing; it has to send the change's
  own words too, because they are what the app shows the person. At the yes the plan is worked out
  again, and if it is not what they were shown, nothing is made. So every word a tool would change
  has to be in its `lines`, with what Houzs changes by itself (a processing date taken off takes the
  delivery date with it), and anything else that matters to the yes in its `note` (the story is live;
  the postcodes are one list for both companies). Compare them value by value: `jsonb` gives an object's keys back in another order, and
  `test/memory-db.ts` does the same on purpose.
- 🔑 **Its session in Houzs is its own** (Houzs #6868): `POST /pos/connector-login`, asked for with
  the person's sign-in at Allow or the next time they open the POS. It opens the POS's routes and
  nothing else, a price that differs from Houzs's is refused as a tablet's is, and Houzs records what
  it does as the AI Connector's. It is kept sealed on that person's row, and ended when their last app
  is disconnected or they are switched off. Nobody has one until they have opened the POS once since
  0238; until then the app is told to have them open it.
- 🔑 **Allow is weeks of access, so it asks who is there:** the PIN again after a PIN sign-in, else
  an email sign-in within five minutes, and never a "view as" session. Five, because Houzs says when
  the person last signed in on ANY device, not this session. Until then nothing is stored: what the
  app asked for travels sealed in the link.
- 🔑 **Sales are given what the POS shows them** (`catalogue` in `ai/stories.ts`): no product that is
  not on the POS yet, no draft or unfinished item, and only the name of a series.
- 🔑 **An order line comes back under Houzs's own names**: a sofa's `seatHeight` and `legHeight`, not the
  `depth` and `sofaLegHeight` the POS sends (the simulation renames them too). And a sofa entered or saved
  again in Houzs ERP is a row for each compartment with no `buildKey`, so a change reaches its own row only:
  `apartFrom` in `ai/orders.ts` says which others stay.
- **Photos.** Apps cannot pass on a picture from a chat, so `upload_link` makes a link the person
  opens to send one file (half an hour, that person's calls only, cleared after two days). Every
  payment needs its slip: Houzs refuses one without, cash too, since 2026-10-13.
- **A sofa in words** (`ai/layout.ts`): its compartments from the left end to the right; a corner turns
  it by itself, `turned` brings an end of a 7FT / 6FT sofa forward. A combo is only a set (its
  slots sorted, either hand), so by its name the tool works out how it can stand and asks when there is
  more than one way. A combo that has cushions in its price is shown and sold with them on.
- 🔑 **An open POS does not see a cart changed here.** `lib/cart-sync.ts` reads the cart when someone signs
  in or the app loads, and writes its own over it afterwards. The tools say to close the POS and open it
  again (`RELOAD` in `ai/selling.ts`); without that, an order placed from the cart can be placed twice.
- 🔑 **A voucher code on a cart or a quote may be dead** (used, given back, or cut when a quantity went down).
  Houzs deletes the codes of a line, never the line. `withCodes` in `ai/basket.ts` puts a live one in its
  place, as `lib/pwp-code-sync.ts` does on the tablet, and refuses when there is none.
- **What only a person does:** a customer's signature (an order placed here is printed and signed
  afterwards), a PIN or a password, and who may use the connector.
- What Houzs says about a person is asked again when it is more than ten minutes old. Without a
  session there it holds an hour, and then the app is told to have them open the POS. When Houzs ends
  the session (a changed password, signed out everywhere) their apps end too, and have to be allowed again.
- Levels: a person's own, else the default (Off). Managers (Houzs `*`: Owner and Super Admin)
  start at Can change. The Tools tab switches one tool, or all look-ups or all changes of a part.
- 🔑 **Claude keeps the list of tools it was given** (Settings › Connectors: Refresh, or disconnect and
  connect). So `toolsFor` never shortens it for a reason that passes by itself, such as a person who has
  to open the POS first, and new tools reach nobody until their app asks for the list again.
- Both protocols are served at the one address: 2026-07-28, and `initialize` for older apps. Only
  apps that publish who they are on claude.ai, claude.com or chatgpt.com may connect. ChatGPT takes
  128 tools: `ai-tools.test.ts` keeps us below it.
- **Tests work the tools end to end** (`apps/api/test/connector.ts`): the POS's own simulation stands
  in for Houzs, behind the copy of its allowlist, and `memory-db` for our database.
- **Stock, purchasing, deliveries after the order, invoices and accounts are not here on purpose**:
  the POS does not have them. Houzs ERP's own connector does, under company 2990.
- `product_directory` is Houzs's product list, and which of them are on the POS, re-read at most
  every 30 minutes with the session of whoever opens a POS screen. The story tools find products by
  name in it; nothing else should.
- `READ_ONLY_MODE` stops the connector whole, reads and key renewal too: every message is a POST.

## My orders › showroom or roadshow event (2026-10-30)

Owner 2026-10-30: the My-orders cards and board pooled every showroom and every
roadshow, "difficult to manage" — pick a showroom, or a roadshow and which event.

- 🔑 **The rule lives in Houzs**, `backend/src/scm/lib/pos-sales-place.ts`: an
  order linked to a PMS event (`project_id`, set by Houzs's fair link on create and
  its nightly reconcile) counts under that event; every other order under its
  `venue`. Each order is in exactly one entry. `GET /api/pos/sales-stats` answers
  `places` (read BEFORE the pick narrows) and narrows both cards by `?project=` /
  `?venue=` (`__none__` = no venue); `GET /mfg-sales-orders/mine` narrows the board
  by the same rule. A search ignores the pick, like the period.
- The POS (`lib/sales-place.ts`, `PlacePicker` in `OrderStatus.tsx`) shows the
  picker only when the stats answer `places`: an API without the pick ignores it,
  and the cards would show every place under one place's name.
- The salesperson picker also lists people whose account is off, marked "(Inactive)", when they have an
  order in the period (`lib/inactive-sellers.ts`, owner 2026-12-30: a salesperson resigned). View-all
  callers only; a new order's Salesperson list stays active people.
- Picking an event moves the period to the event's own days (Range). Event dates
  are written day first on the POS ("3 – 12 Oct"): Houzs's house shape is MM/DD.
- ⚠️ **Only as right as the order's venue.** The handover's Venue fills itself from
  Houzs: the PMS event the salesperson is PIC / Sales Attending on, else their
  showroom. Someone at a roadshow who is not on its Sales Attending, and does not
  change the venue, books the order under the showroom — and Houzs cannot link it
  to the event either.

---

## OPEX › Commission KPI items — tiers, series, and the fabric-code rename trap (2026-11-15)

Commission is computed in the POS (`lib/commission-engine.ts`) from rules in
**2990's** `public.hr_item_kpi` (`apps/api/src/routes/commission.ts`) and orders
read from Houzs. The arithmetic is `@2990s/shared/hr-commission`, engine **v7**.

- **On a sofa, a KPI item counts once per SOFA SET** (v7, owner 2026-12-31) on orders
  dated 2026-12-16 or later (`KPI_PER_SET_FROM`, by the order's own SO date, so an
  older order never changes). Only a set that carries the item counts, and a quantity
  tier counts sets. Anything that is not a sofa, and every older order, counts once
  per ORDER (v6, owner 2026-12-15 「kpi是by order的」). An item at RM 0 (a free
  replacement) counts nothing.
- **What one set is**: a POS build is its `buildKey`; a 1S / 2S / 3S is a sofa by
  itself. A sofa keyed in the ERP is loose lines with no `buildKey`, counted as the
  portal does: for each model, the scarcest piece that carries the item, at least one
  (`setsUnder`, `commission-kpi-units.ts`).
- **Quantity tiers** (`qty_tiers`, migration `0227`, owner 2026-11-15): RM 40 an
  order, more than 5 → RM 50, more than 10 → RM 60. **All-units** (ruled that day):
  12 orders pay 12 × RM 60. Counted per salesperson, per rule, over the period on
  the Commission tab, after precedence and the rule's `effective_from` — so the
  bonus is settled once per period (`settleKpiTallies`), never per order. A step
  must pay more than the one below (`qtyTiersError`, the API refuses otherwise).
- **A fabric rule matches `variants.fabricId`** — a `fabric_library` id, not a
  colour and not a series name. A named series (EMBRACE, MONZA …) can span several
  ids, so a rule carries them all in `refs` (`0227`; `[]` = just `ref`). The screen
  names rules by the Fabric Converter's series (`lib/kpi-rule-targets.ts`).
- **A fabric rule pays on sofas only** (owner 2026-12-15, `FABRIC_KPI_CATEGORY`): a
  pillow or bed frame in the fabric earns nothing and keeps its price in goods. A sofa
  switched off the tablet is read as a sofa from its line's item group.
- 🔑 **A Houzs fabric code rename kills 2990's fabric rules silently.** Houzs's
  `rename-fabric-codes.mjs` rewrites their own `scm.hr_item_kpi` AND every order
  line's `variants.fabricId` — not this database. On 2026-11-13 EMBRACE went from
  KN01–KN13 to EM-01–EM-13 (one id, `EM`); the eleven KN rules here then matched
  nothing, October included, until they were replaced by one EMBRACE rule on
  2026-11-15. Since then Setup flags such a rule "Not in the fabric library" and the
  Commission report warns when one paid nothing. After any Houzs code rename, check
  this table.

## OPEX › Commission v5 — group targets, the group switch, and locks (2026-12-09)

Owner 2026-12-09. Migration `0228` must be applied (Supabase MCP) BEFORE the API
that selects its columns deploys — the Commission tab fails until it exists.

- **Payout period is the 16th to the 15th** (`payoutPeriodContaining`); the tab opens on
  the current one.
- **Group target per showroom** (`hr_showroom_targets`, Setup ▸ rates): a showroom with
  no row is judged on `hr_commission_config.showroom_kpi_threshold_centi`.
- **Counts toward group sales** (`hr_salesperson_profiles.counts_toward_group`): false
  leaves the person's sales out of their showroom's total. Whether such a person still
  gets the group bonus is `EXCLUDED_EARN_GROUP_BONUS` in `hr-commission.ts`.
- **A close is a lock with a cut-off.** It stores what each order put into the payout
  (`hr_payout_periods.orders_json`). A later change to one of those orders is paid in
  the period that starts the day after the latest close (`@2990s/shared/hr-commission-carry`):
  added, taken back (cancelled, held, moved to another salesperson) or changed, at that
  period's rates. So closes go in order with no gap, only the latest can be reopened,
  and a closed period is shown from its stored rows, never recalculated — its Service /
  KPI item / Total split too (`rows_json[].split`): today's orders would not match it.
- An order whose goods and salesperson match its record is not re-read, so a swap that
  keeps the goods to the cent keeps the KPI units it was locked with.

## Handover › Charge / Remove delivery fee (2026-12-23)

Owner 2026-12-23: the salesperson charges the system's delivery fee or removes it, all or
nothing (`apps/pos/src/lib/delivery-fee-removal.ts`). Removed: product 3,780, fee 250 → the
customer pays 3,780, products 3,530, service 250. Commission and every target use 3,530.

- 🔑 **The amount paid belongs to a total** (`paymentForTotal`, owner 2026-12-27): whatever moves the
  total (this, a voucher, an updated price, the cart), an amount from one of the three buttons moves
  with it. Once it is confirmed as received it stays, is confirmed again, and the customer signs again.
- Sent as per-line `discountCenti`, added to any voucher share, with `applyDeliveryFee` still
  true, so Houzs books SVC-DELIVERY as usual. The order `note` records who removed it.
- No sofa cap here, unlike the voucher: Houzs spreads a build's discount over its module rows
  (`distributeBuildDiscount`).
- ⚠️ The discount is fixed at create. If Houzs re-derives the fee later (an order linked
  afterwards, 250 → 125), the goods discount stays 250 and must be corrected by hand.
- ⚠️ A product / category KPI rule takes its item out of commission goods, so the share of the
  fee on that item would not reduce commission. No such rule was active on 2026-12-23.

## Handover › Salesperson — who may book for a colleague (2026-12-25)

Owner 2026-12-25: open it, so they can book an order for another salesperson. The list is
open to whoever holds Houzs's `scm.so.attribute_other` (Owner, Super Admin and Managing
Director hold everything; the IT Admin roles have the key) and everyone else is kept on
their own name, the owner's rule since 2026-06-05.

- 🔑 **Without that key Houzs ignores the pick and says nothing**: the order, its commission
  and its target go to the signed-in person. So the list must never be wider than the key.
  To let a Sales Director or a Sales Manager do it, tick "Attribute SO to another rep" on
  their role in Houzs ERP (Team › Roles & Permissions); the tablet follows.
- 🔑 **No screen may go by `staff.role`.** The owner's Title is not in Houzs's role map, so
  they read as `sales`, which locked them out of one screen after another. Ask `lib/houzs-perms.ts`:
  `useHasPerm(key)` for one action, `useMaintainAccess`, `useCanViewAllSales`. A test there
  lists the only files that may compare the role.
- The list is salespeople only (`/staff/pickable?onlySales=1`), as in Houzs's own order form.
  The full roster has the office, the drivers and the lorries' own logins in it.
- The venue does not follow the colleague: it is picked by hand, as it is on most orders.
- 🔑 Moving an order back takes its dates off in Houzs, and they stay in their fields for Move to
  Proceed. Save changes leaves them out until one is changed by hand: a Processing Date in ANY save
  puts the order back into production (owner 2026-12-27).
- My Orders › "Move back to edit" asks `scm.so.remove_processing_date` the same way. Houzs has
  let everyone clear a Processing Date before that day since 2026-12-04, but the tablets still
  offer it to key holders only.

## OPEX › Commission — delivery fees not collected on old orders (2026-12-23)

Owner 2026-12-23: 13 old orders (RM 3,000) were sold without collecting the delivery fee. It
comes off the salesperson's product sales and counts as service revenue, in the Commission
report only — no order, document, PO or invoice changed. The list is
`public.hr_delivery_fee_deductions` (migration `0235`; apply it BEFORE the API deploys, the
report stops when the list cannot be read). A row changes by migration; there is no edit screen.

- Taken off where the orders are read (`commission-revenue-queries.ts`), so commission, every
  target, the override and what a close records all follow. A cancelled order deducts nothing.
- My orders' cards take it off too (owner 2026-12-30): Houzs works them out (`/api/pos/sales-stats`) and gets
  the list with the KPI rules, from `GET /commission/item-kpi/tile`. Without that answer it takes nothing off.
- `POST /commission/payout/close` refuses rows that do not show a listed order's deduction. The
  Houzs ERP has its own copy of this tab, which does not know the list until it is ported.
- ⚠️ If one of these orders is later charged its fee in Houzs, remove its row, or it is deducted twice.

## OPEX › Commission — a KPI credited to one named order (2026-12-25)

Fabric KPI rules start by SO date. Owner 2026-12-25: `2990-SO-2608-046` (placed 2026-08-25,
upgraded to EMBRACE 2026-11-25) earns its RM 50 in the 16 Nov – 15 Dec period; **that order
only**, the rule is unchanged for every other order. The list is `public.hr_kpi_order_credits`
(migration `0239`; apply it BEFORE the API deploys). It adds the KPI amount only: no goods, no
upgrade exclusion, and a lock does not record it as an order. A row changes by migration, and
must be removed by hand if its order is cancelled.
⚠️ The report shows this RM 50, but Venture Portal pays it (owner 2026-12-27): do not pay it from the POS report too.

## Modular › "Show in POS" — the SKUs' shelf flag, not the Model (2026-10-24)

Owner 2026-10-24: a new SKU must not reach the tablet until someone switches it on in
Modular. Houzs #4926 creates company 2's new single-SKU products (every category but
sofa / bedframe / mattress) with `pos_active = false` — New SKU, Import SKUs, a Model's
Generate SKUs — and the catalogue spine lists only `pos_active` SKUs.

- 🔑 The switch reads and writes the Model's SKUs' `pos_active`
  (`lib/products/show-in-pos.ts`; `useSetSkusOnPos` → `PATCH /mfg-products/:id
  { posActive }`). It used to be `product_models.active`, which would show a new
  product On while the tablet does not have it.
- 🔑 **Off no longer deactivates the Model.** Houzs reads an inactive Model as retired
  (its BUG-50: gone from both SKU Masters, POs refused). Off only takes the SKUs off the
  tablet, so the product can still be priced and bought; to retire one, deactivate it in
  Houzs ERP. On re-activates a Model switched off the old way.
- 🔑 **A Sofa Accessory on the sofa has no such switch** (owner 2026-12-25): the sofas
  that tick it decide — see Sofa Accessories below.
- Nothing on the order side reads `pos_active` (Houzs `validateItemCodes` goes by status
  + Model active): an SO in Houzs ERP, a free gift and an Order Add-on's SVC line still
  book a SKU that is off the tablet. The catalogue, the My Orders product swap and Houzs's
  HR KPI item list honour it.

## Modular › ⋯ › Edit several models (2026-11-01)

Owner 2026-11-01: every category section in Modular has ⋯ › **Edit several models** — a
Model card's Allowed Options drawer over several Models of that category at once
(`components/products/ModularBulkDrawer.tsx`; rules in `lib/products/modular-bulk.ts`). Pick
the Models (all, to start), tap an option on / off, Save: it reaches every picked Model, and
whatever was not touched stays as each Model has it. Sofa / bedframe / mattress get their
option chips, fabrics, sofa accessories and Needed to order; single-SKU categories get
**Show in POS** (the SKUs' shelf flag, as on the card); a Sofa Accessory also On the sofa and
its own colours. Its placement (Where it goes, arm width) stays on each card.

- 🔑 Held as EDITS, never as a copy of any Model's options. Save re-reads each Model it
  will write (`GET /product-models/:id`) and applies the edits to that, and writes only the
  Models they change.
- 🔑 **A compartment is turned on only where the Model already has its SKU** (`MODEL-comp`,
  case-insensitive, as Houzs looks). Houzs's PATCH creates an UNPRICED SKU for a newly
  ticked compartment without one — the RM 0 module of "Unpriced sofa modules" — and the
  owner wants this to change Modular only, not Houzs ERP. Skipped Models are named in the
  drawer; ticking it on a Model's own card still creates the SKU.
- 🔑 Both drawers seed a Model with `seedModularOptions` and draw chips from
  `modularChipPools` (`lib/products/modular-options.ts`). Change a rule there, not in one
  drawer, or the same chip starts meaning two things.
- ⚠️ A Model card's draft starts from the FIRST data it sees, cached or not. A write made
  with no card open must drop that Model's cached copy (`forgetProductModels`), or the card
  reopens on the old options and its Save puts them back. Invalidating is not enough: no
  observer, no refetch.

## Modular › "Complete without arms" — a sofa needs no arm at each end (2026-12-12)

Owner 2026-12-12: some sofas are made without arms. Uborr is armless seats and a chaise
(`1NA + 1NA + L`), and the Custom build refused it ("Resolve · Left end has no arm").
Modular › a sofa Model › **Complete without arms**, under Compartments, lets such a sofa
be ordered as built.

- Stored as `allowed_options.arms_optional = true`; absent = each end needs an arm. Houzs
  stores `allowed_options` as sent (`z.record(z.unknown())`) and never checks arms on an
  order — `analyzeSofa` runs over there only inside its pricing copy.
- 🔑 **It lets the sofa be ordered; it changes no price.** CustomBuilder marks the group
  complete (`completeWithoutArms`, `lib/sofa-arms-optional.ts`; `armsWaived` on the
  analysis), but `analyzeSofa` is untouched, so `groupPrice`'s bundle gate — a preset
  bundle prices only on a properly closed sofa — reads the same as Houzs's re-price, and
  the canonical auto-convert skips these groups. Don't move the waiver into
  `analyzeSofa`: `groupPrice` reads its `closed` on the tablet and in Houzs's re-price,
  and only ours would know the switch.
- Arms that collide still block, a console alone still needs a sofa, and Needed to order ›
  Arm rest still asks for an arm at each end.
- Not the TANNAH (8210) rule: its 7FT…4FT are complete without arms by MODULE (`bare` in
  `SOFA_MODULES`, #817), whatever the Model's switch says — which is why there was no
  switch to find for another sofa.
- On a Model's own card only; ⋯ › Edit several models keeps it as each Model has it.

## Modular › "Mix seat sizes" — one sofa in several seat sizes (2026-12-31)

Owner 2026-12-31: 8213 as `1B(LHF)` 36" with `L(RHF)` 32", and a combo priced for that mix. Modular › a sofa
Model › **Mix seat sizes**, under Complete without arms. Rules: `packages/shared/src/pos/sofa-mixed-sizes.ts`.

- 🔑 **Houzs needs its own change (Houzs-Century/Houzs-ERP#7187) live BEFORE anyone switches it on.** Houzs
  re-prices every order with its own engine. One that does not know mixing refuses the order; it
  never books it in one size.
- Stored as `allowed_options.mixed_seat_sizes = true`.
- 🔑 **The switch only allows; it ties no cushion to a seat size** (owner 2026-12-31): any accessory the
  sofa offers goes on any seat. A per-size list was live for a few hours and taken out; an old
  `sofa_accessory_sizes` on a Model is read by nothing.
- 🔑 **A module of another size than its sofa's carries it as `Cell.depth`** (`cellDepth`). It is
  priced at that size, and one with no price there cannot be added. The sofa's own size then reads
  `36" + 32"`: never use that text to look a price up. On the order each compartment's row has its own
  `seatHeight`.
- 🔑 **A combo keeps a mix in the same price list as its heights**, under one size a slot in the slots'
  STORED order: `36_32` (`mixedSizeKey`, `storedSizeKey`). A mix with no price of its own is no set: its
  modules sell at their own prices.
- The canonical auto-convert leaves a mixed sofa as it was laid out, and a preset bundle never prices one.
- 🔑 **A Quick Pick saved in several sizes is sold only in those** (owner 2027-01-01: 8213 `1B` 36" + `L` 32" is
  RM 3,990, and read 4,340 at 32" as a one-size sofa). Its card keeps its own sizes and price whatever size is
  chosen, and choosing another size puts it down (`quickPickSize`). Other sizes are built in Customize. The AI
  Connector prices it the same way.
- On a Model's own card only; ⋯ › Edit several models keeps it as each Model has it.

## Sofa Accessories — pieces on the Custom build (2026-10-16)

**2026-10-30 — inclusive POS combos and saved Quick Picks.** A Combo may now
include `accessories: [{ modelId, qty }]` as well as its sofa modules. The fixed
price covers those pieces, matched only on the sofa modules the combo consumes.
Covered pieces retain their own cart/SO SKU and fabric but have selling price 0;
additional pieces keep their live selling price. Never add a covered piece's
price to the sofa total again. The handover sends parent `sofaAccessories` piece
identities and child `sofaAccessoryOfKey` / `sofaAccessoryPieceIds`; Houzs verifies
the actual child SKUs and quantities before it grants inclusion. Client inclusion
flags are display-only. This needs the coordinated Houzs schema/API/recompute
release; the old 2990 API deliberately refuses saves containing accessories.
The new POS opts into accessory-aware lists with `includeAccessories=1`. Houzs
hides inclusive combos and accessory-bearing Quick Picks from older cached POS
clients, which would otherwise ignore the pieces and misprice the set.

Since 2026-12-25 **New combo** (Products › Combo Pricing) adds the pieces too, not only
the Custom build's Add to Combo Price: + Add Sofa Accessory lists what the chosen Model
ticks in Modular › Sofa accessories (`comboAccessoryChoices`), including one not priced
yet — it says so, and the combo matches nothing until a sofa can carry the piece. A
combo's **label is only text**: 8212's first two combos had the pieces typed into the
label and none in the combo, so the set would have charged them on top. The card's
"Includes …" line is the real content. Modules and pieces are fixed at create (Houzs's PUT
keeps the original's); to change them, create a new combo and delete the old one.
Prices are asked for only at the **seat heights the Model sells** (Modular › sizes), plus any
that already has one, marked "not sold by …": Maintenance lists 14, and a price at a height
the Model does not sell never applies (8212's went in under Flat while it sells DEFAULT).

🔑 **Whoever may edit Products saves Quick Picks for everyone** (owner 2026-12-25): ask
`useMaintainAccess`, which is Houzs's own gate on `/sofa-quick-picks`, never the POS role. A
Houzs Title the POS map does not know reads `sales`, the owner's included, and seven of the
owner's picks had gone to "Yours", where nobody else sees them. Share with everyone, under a
picked card of "Yours", moves one over.

Global and personal Quick Picks carry `layout: { cells, accessories }` alongside
legacy modules/depth. Restore stable cell/piece identities, positions and colours;
use the saved depth when reflowing to a different seat size. Quick Picks store no
prices. The live engine returns `comboMatchedAccessoryIds`, which the builder and
Quick Pick both use when creating accessory cart lines.

Until the promotion/delivery trigger APIs carry complete linked pieces, inclusive
combos are excluded from those trigger selectors and server lookups. A complete
cart can redeem a PWP reward only when its actual winning combo is eligible.
Adding accessory sets to an already placed order and independently changing an
included line's SKU/quantity are blocked; the post-order API has no atomic
whole-combo edit yet. Colour confirmation keeps an included piece at 0.

Houzs category `FABRIC_ACCESSORY`, shown as "Sofa Accessory" (their #3857). Owner
2026-10-16: sold from the sofa **Custom build canvas** (hidden from the standalone
catalogue), as pieces that attach to the modules — back cushion (**no limit**, owner
2026-10-16: a module's usual places first, one a seat, then its back is shared out
evenly), back support (stacks behind a cushion, one behind each; SB01 "sand back"),
lumbar pillow (owner 2026-12-25: on the front of the seat, in front of its back cushion
when it has one; no limit either; the 12"×24" long pillow), extra arm (clips onto an
armless end; AR01). A piece dropped anywhere on a seat takes that seat. One switched off
"On the sofa" is sold on its own instead (2026-10-24, last bullets). Engine + reasons:
`apps/pos/src/lib/sofa-accessories.ts`.

- 🔑 **Ticked on a sofa = on that sofa's canvas, with nothing else to switch on** (owner
  2026-12-25). Houzs creates every accessory off the POS shelf (`pos_active = false`,
  #4926) and the canvas used to ask for that flag too, so 8212 and 8213 had ticked pieces
  their palettes never showed. The canvas no longer reads it. On its own card a piece on
  the sofa names the sofas that tick it, where Show in POS was (`sofasDecide`,
  `lib/products/show-in-pos.ts`), and "Hidden from POS" on it means no sofa does. A
  sofa's save — its card or ⋯ › Edit several models — also puts the pieces it offers on
  the shelf, for the lists that still read it: Marketing's Build components and the KPI
  item picker.
- 🔑 **Every piece is its OWN cart line and SO line** — its SKU, its exact
  `sell_price_sen` (or 0 when covered by a verified inclusive combo; never rounded
  — Houzs re-prices from the same field, 0.5% gate),
  `item_group: fabric_accessory`, fabric keys only. **Never fold one into the sofa's
  `cells` like HEADREST:** Houzs splits a build into `{MODEL}-{cell}` rows, and `AR01` is
  no Model's module. The lines hang off the sofa line (`accessoryOfKey`): qty, removal
  and edits follow the sofa; the cart locks them.
- Three settings, all in `allowed_options` (Houzs stores unknown keys as sent and its
  screens keep them): the accessory Model's `placement` (`back` / `back-support` /
  `lumbar` / `arm` + `armWidthCm`; until set, guessed from the name — a "pillow" is a
  lumbar pillow), the sofa Model's `sofa_accessories` (accessory **Model ids**, so a
  Houzs code rename can't strand them), and the sofa Model's `sofa_accessories_needed` —
  Modular › **Needed to order**, ticked BY KIND (owner 2026-10-16: "by category, not by
  its SKU"): `arm` / `back` / `back-support` / `lumbar`, shown as Arm rest / Back
  cushion / Back support / Lumbar pillow. Only the kinds of the Sofa accessories ticked
  above show ("supposed to be synchronized" — unticking the last piece of a kind drops it
  here). Every sofa must carry each ticked kind: arm rest = an arm at each end (one built
  in counts, or one of the Model's arm rests clipped on), any other kind = at least one
  piece of it the Model offers — the pieces of a kind are alternatives. Earlier saves
  still read: #819 stored accessory Model ids (each reads as its piece's kind), #818 a
  word (`full_set` / `arms` / `back_cushions`).
- 🔑 **"Needed to order" is checked on EVERY path that orders a sofa** (owner: "need
  follow as well"), via `accessoriesStillNeeded`: the Custom canvas, **Quick Pick**,
  **Add to this order** and the **sofa exchange** (Confirm Change). Pieces can only be
  added on the Custom canvas of a new order, so Quick Pick says "switch to Customize"
  and Add to this order is refused. An exchange keeps the order's other lines, so the
  pieces already on it count (`useSoAccessoryPieces` → `orderPiecesByModel`) — without
  that, every exchange of such a Model would be refused. Houzs does not enforce it.
- ⚠️ **A piece's KIV colour is filled on ITS OWN line.** POS My Orders does it since
  2026-10-16 (`TbcLineEditor`, `isAccessory`: every active colour when the accessory's
  Model ticks none, no tier add-on). Filling the sofa's colour does NOT reach its pieces:
  nothing on the SO links them to the sofa, and Houzs's `tbc-update` copies a sofa's
  confirmed colour to the sofa's own lines only. A piece left KIV blocks the Processing
  Date.
- 🔑 **"On the sofa" off = sold on its own** (owner 2026-10-24: a square pillow "purely
  belongs to accessory, can be bought separately"). Modular › the accessory › **On the
  sofa** switch, stored as `allowed_options.on_sofa = false` (absent = on, as every
  accessory was). Such a piece is never offered on a canvas — even while a sofa Model
  still ticks it (listed there as "(not on the sofa)" so it can be unticked; it gives
  no Needed-to-order kind). It is a catalogue card under Accessories (`onSofa` on
  `MfgCatalogRow`) that opens its own page (`SofaAccessoryAddToCart` in
  `Configurator.tsx`): fabric + colour (Confirm later / KIV allowed, but required when
  adding to an order that already has a Processing Date — Houzs refuses an open colour
  there), qty, the exact `sell_price_sen` shown to the sen. In the cart it is an
  ordinary flat line (no `accessoryOfKey`; Edit reopens its page); on the SO, the same
  `fabric_accessory` line as a piece on a sofa. Its Modular drawer adds a **Fabrics**
  list — the colours it comes in; none ticked = every colour (to Houzs an empty list is
  no restriction). Switching it back on the sofa drops that list: Houzs checks a line's
  colour against its Model's list, and a piece on a sofa is made in the sofa's colours.
- **An item with no colour is not a Sofa Accessory** (owner 2026-10-24). Houzs wants a
  colour on every `fabric_accessory` line before a Processing Date or a PO (its
  so-variant-rule has no per-SKU exemption, and it stores the SKU's own category as
  `item_group` whatever the POS sends), so such an item goes in **Accessory** in the SKU
  Master — tap-to-add, nothing to pick.

## Special Add-ons — "Detect by compartment" (2026-10-26)

Owner 2026-10-26: a sofa add-on can change price by the sofa's compartments, "the same
concept as fabric" (the per-compartment fabric prices) — e.g. Latex Seat RM 500, but
RM 800 on a sofa with a corner. Products › Special Add-ons › an add-on with SOFA ticked
› **Detect by compartment**: rows of compartment → price.

- **The rule** (`specialAddonBaseSellingSen`, `packages/shared/src/mfg-pricing.ts`): on a
  sofa whose build holds a listed compartment, the listed price REPLACES the base; several
  listed → the highest; none, or no build → the base. Follow-up choice extras still stack.
  Selling only — cost is untouched, like the choices.
- 🔑 **Stored in Houzs**, `scm.special_addons.compartment_prices` (their migration
  `20261026T1430`, `[{compartment, sellingPriceSen}]`, canonical codes). 2990's own
  `special_addons` has no such column: the old API and Backend pass `null` and price the
  base. The same function lives in Houzs's `backend/src/scm/shared/mfg-pricing.ts` and
  `frontend/src/vendor/shared/mfg-pricing.ts` — **keep all three identical**, or the drift
  gate starts measuring the difference between two rules (see `sofa-build.ts` below).
- 🔑 **The compartments are the line's cells**, normalised. Quick Pick and the Custom build
  store cells, so both price by compartment; a preset bundle (`bundleId`) stores none and
  takes the base, on both sides. A split SO build has no cells left: My Orders' line
  editor reads them off `target.buildCells`, and Houzs's `tbc-update` off the sibling
  lines' item codes (`buildCompartments` on the recompute item) — the same reading.
- 🔑 **The Custom build now sells add-ons** (owner 2026-10-26; it never did — #456 left it
  as a to-do). They go on the FIRST sofa's line only, like the remark and the extra
  charge, priced on that sofa's cells (`emittedBuilds[0]`), and the picks survive the
  Quick Pick ⇄ Customize toggle.
- A selection's stored `surcharge` is a snapshot from when it was ticked. Price a sofa's
  add-ons with `specialSelsSurchargeFor(sels, addons, compartments)`, never
  `specialSelsSurcharge`, or a layout change leaves the old figure in the total.
- Houzs's ERP Specials panel saves the whole set through `/special-addons/save` and has
  no compartment editor: an entry that omits `compartmentPrices` keeps the live ones.
  Houzs's office SO editor (`SoLineCard`) previews a split module line at the base — the
  server's figure for that line too; office users type their price anyway.

## Price levels P1 to P6 — sofas and bedframes, by the fabric (2026-12-27)

Owner 2026-12-25, and 12-27 for the thick leathers and the bedframes: a sofa and a bedframe
have a selling price for each level of fabric, and the fabric chosen decides which one the
whole piece sells at. The **Fabric Add-on** is an amount on top of that price, with levels
of its own (No add-on / Add-on A / Add-on B).

| Shown | For | Stored as |
|---|---|---|
| P1 | a fabric that sells for less than the ordinary ones | `PRICE_1` |
| P2 | ordinary fabric, and a line with no fabric yet (`ORDINARY_SOFA_TIER`) | `PRICE_2` |
| P3 (HL) | half leather | `PRICE_3` |
| P4 (HTL) | half thick leather | `PRICE_HTL` |
| P5 (FL) | full leather | `PRICE_4` |
| P6 (FTL) | full thick leather | `PRICE_FTL` |

- 🔑 **`PRICE_4` is P5.** Full leather was P4 for two days, until half thick came in between.
  Prices, fabrics and orders already carried the code, so it stayed and only the name moved:
  an old order can't turn into half thick. Take the order and the names from
  `SOFA_PRICE_TIERS` and `SOFA_TIER_NAME`, never from the number in the code. "P4" in Houzs
  ERP is its COST tier for full leather, another thing.
- 🔑 **A blank price is not for sale** (owner 2026-12-27; until then it was the next cheaper
  level's). A level reads its own prices only: modules, sets and bedframes alike. What has
  none is not offered. The one exception is a compartment of a set that has a price at that
  level and seat size: it shows "Only sold in a set", and can be added once the set is
  complete (`pos/sofa-offer.ts`). A module priced on its other hand counts as priced. When
  the fabric changes after the pieces were laid out, the screen names the ones with no price.
  Houzs refuses the order by the same rule (409 `not_priced`; its `reason` is what the
  salesperson reads), never at RM 0.
- 🔑 **Four fields on a fabric look alike.** `scm.fabric_trackings.pos_sofa_price_tier` and
  `pos_bedframe_price_tier` are the levels it SELLS at, set in Products › Fabrics (one colour
  or a whole series). They are apart because the two are sometimes sold at different ones; a
  bedframe level nobody set follows the sofa's. `sofa_price_tier` and `bedframe_price_tier`
  beside them are Houzs's COST tiers: neither side may move the other's price (ruling
  2026-09-26). `fabric_library.sofa_tier` is only the add-on's level.
- **Where a price is kept.** A module: `seat_height_prices[].sellingPriceSen` per height and
  level. A combo: its own row's `tier_prices` (vouchers, gifts and delivery rules name a combo
  by its id, so a level is never a second row). A bedframe: `sell_price_sen` and
  `pwp_price_sen` are P2, the other levels are in `mfg_products.pos_tier_prices`. Not in
  `seat_height_prices`: Houzs's cost is in there too, and a cost writer erased 193 of our
  prices from it on 2026-09-16.
- **Combo Pricing keeps the levels apart** (owner 2026-12-25: with 8212's set priced at P2
  only, its card was on P1 too, and deleting it there took the P2 price). A level lists the
  combos it has a price for, and the others in one line. The bin deletes that level's price,
  saved as an edit is. The whole combo goes with its last price or on request, and then EVERY
  version is retired (`useDeleteSofaCombo`): Houzs's DELETE retires one, and the one before
  it went back on sale.
- **Import prices** (SKU Master) reads back what Export SKUs writes (`lib/products/skus-csv.ts`):
  a blank cell stays as it is, 0 takes the price away. A file from before, with a "P4" column,
  is refused whole.
- Colour KIV = the dearest level among the series' colours. An order line keeps the level it
  was sold at (`variants.sofaPriceTier` / `bedframePriceTier`, written by Houzs; absent = P2).
  A new fabric in My Orders moves the line by the difference between today's prices at the two
  levels, and not at all within one; with no price at either it is refused
  (`pos/sofa-fabric-change.ts` shows what Houzs's `tbc-update` books). Read the level of a
  chosen fabric live (`sofaTierOfFabric`, `bedframeTierOfFabric`); never store it in the cart.
- 🔑 **The POS asks for the fabric lists with `?priceLevels=6`** (`/fabric-library`, `/fabric-colours`). A page
  that does not ask is one from before 2026-12-27, which knows four levels: Houzs tells it half leather for half
  thick and full leather for full thick. The order is priced at the real level all the same, so without the flag a
  thick leather shows the thinner one's price and Houzs answers with drift.
- **Houzs's retail-price lock and its sentinel do not watch `pos_tier_prices`.** No cost writer touches that
  column; each change is in `scm.master_price_history` as `pos_tier_selling:<level>` or `pos_tier_pwp:<level>`.
- ⚠️ **A reward bedframe** moves between its PWP prices when its fabric changes level, and one redeemed free under
  a promo code stays free. Two gaps, left because every bedframe fabric was at P2 on 2026-12-27: Houzs takes "free"
  to mean the SKU has no PWP price today at the level it was sold at, and the tablet does not know a promo code from
  a PWP one, so it says "no PWP price" for the free one and does not send the change.

## Sofa combos — the POS's own table inside Houzs (since 2026-09-26)

**Owner ruling 2026-09-26: Houzs's combos are Houzs's COST; ours are the POS's
SELLING price; the two sets may differ; Houzs has no right to change ours.**

Why it had to be split: both used to be the company-2 master rows of Houzs's
`scm.sofa_combo_pricing`. On 2026-09-25 a Houzs cleanup script
(`delete-unbound-sofa-combos.mjs`, their #4279) retired 96 of our combos as
"unbound" — we author at `PRICE_1`, their supplier combos sat at `PRICE_2`. On
2026-09-26 cost rows keyed in Houzs's ERP Products > Combos (it sends cost only,
so selling = cost) overrode ours on the tablet, because the newest
`effective_from` wins the match and a matched combo always applies.

**Now:**
- Our combos live in Houzs's `scm.pos_sofa_combos` (no cost column), served by
  `/pos-pools/sofa-combos` — GET list, GET `/history`, POST, PUT `/:id`,
  DELETE `/:id` (retire). In houzs mode every POS combo call goes there
  (`COMBOS_PATH` in `apps/pos/src/lib/products/sofa-combos-queries.ts`). **Never
  call Houzs's `/sofa-combos` from the POS** — it still serves company-2 rows, and
  they are Houzs's.
- Only the DB functions `scm.pos_sofa_combo_insert` / `_retire` can write that
  table; a trigger refuses every other writer and every delete, and
  `scm.pos_sofa_combo_audit` records the real person for each create / retire.
- It has to live in Houzs's database, not ours: the Houzs server re-prices every
  POS order against these combos (drift gate, PWP, special delivery).
- ⚠️ `created_by` on any Houzs combo row is the pinned system staff
  `00000000-0000-4000-8000-000000000001` ("Houzs ERP") for EVERY writer since
  late July, POS included. It cannot answer "who did it" — use the audit table.
- A combo row is always `tier = PRICE_2`; its other prices are in `tier_prices` on the same
  row (since 2026-12-25, see "Price levels"). A list read without
  `ordinaryTier=PRICE_2` is a POS build from before that, and gets them under Price 1 too.
- **One form, two places** (owner 2026-12-25): New combo and the canvas's Add to Combo
  Price are both `ComposerModal` (`SofaComboTab.tsx`); the canvas passes its sofa as `draft`.
- **Mirror LHF ↔ RHF** in that form adds each module's other hand to its slot, so one combo
  sells the sofa built either way round. Without it the mirrored sofa pays its usual prices:
  the Uborr and Pllao sets had been made twice by hand, one for each side. A combo's modules
  are fixed once it is made, so an old one-sided combo is made again with Mirror on.
- ⚠️ **A save gives a combo a new id** (each save is a version of its own). A rule that names a combo keeps
  the old id: a PWP or promo reward, a delivery fee, a free item and a default gift then stop covering
  it until the combo is chosen there again; only what EARNS a voucher still counts, in Houzs. No live
  rule names a combo (checked 2026-12-26), and the connector says so when one would.
- A set that a combo already sells is refused as a duplicate, **one side of a two-sided
  combo included** (`findDuplicateCombo`): a second row there would price left and right
  apart. Houzs refuses one slot with several codes (`combo_one_piece_set`): a slot is one module.

---

## Unpriced sofa modules — why some Models quote low or quote RM 0

**The problem.** Verified 2026-08-13: **62 sofa module SKUs** come back from
`GET /pos-pools/mfg-catalog` (Houzs) with `sell_price_sen: null` AND
`seat_height_prices: null`. The POS prices a build as Σ its modules, so an
unpriced module contributes RM 0 and the tablet quotes low. Two outcomes,
depending on whether Houzs can price what we can't:

- **Houzs prices it and we don't → the order is REFUSED.** `UBORR
  L(LHF)+STOOL+L(RHF)` → tablet RM 990, server RM 1,980, `pricing_drift` 400.
  "Refresh and try again" never helps — the tablet recomputes the same figure
  every time.
- **Neither side prices it → the order is ACCEPTED at RM 0.** A client price of
  0 means "not provided", so the drift gate is carved out and the server keeps
  its own (also zero) recompute. A custom-shape Telluc has really booked two
  sofas at RM 0 + delivery. Pllao / Telluc / MAKOTO have **zero** priced modules;
  Pllao's SKUs are also deactivated in the catalogue.

Only **Blatt** has every module priced. Most other Models are missing just their
`3S` and `STOOL` — which look deliberate, as though those price as combos rather
than as modules. Escalated to the owner 2026-08-14.

✅ **SOLVED 2026-08-17 — we CAN fix these ourselves, from our own POS, with no
code change and no Houzs involvement.** The two statements that used to sit here
("the Houzs price editor wouldn't persist a value" and "there is no Houzs repo
access") were both wrong. Corrected:

`seat_height_prices` carries **two independent dimensions per slot**, and there
are two grids, each writing a different one:

| Grid | Writes | Reached by the catalogue? |
|---|---|---|
| **Houzs Backend** → SKU "Edit Prices" (`frontend/src/pages/scm-v2/Products.tsx`, `upsertHeightTier`) | `priceSen` = **COST** | ❌ no — `stripSeatHeightCost` deletes it before responding |
| **our POS** → `/products` SKU pricing (`apps/pos/src/pages/Products.tsx`, `upsertHeightTierSelling`) | `sellingPriceSen` at the TIER shown = **SELLING** | ✅ yes |

The 2026-08-13 attempt used the Houzs grid. It saved correctly — into COST. Every
selling read then ignored it, because `resolveSeatHeightSelling`
(`scm/shared/mfg-pricing.ts`) requires `sellingPriceSen != null` and skips
cost-only entries. Hence "the schedule row saved, the catalogue kept serving
null": both halves were true and there was no contradiction to explain.

**So: to price an unpriced module, use OUR POS `/products` grid, not the Houzs
one.** Write it under P2 for ordinary fabrics, and at every other level its fabrics are on:
since 2026-12-27 no level falls back to another (see "Price levels").

(We also DO have Houzs repo access now; the clone is at `Desktop/HouzsERP/Houzs-ERP`.
See the `sofa-build.ts` section for the diff hazard that comes with it.)

**What handles it now:** the **drift-fix offer** at handover. On a
`pricing_drift` 400 the POS offers to adopt the server's own figure
(`cart.adoptServerPrice`), voids the signature and returns to Confirm payment.
Narrow on purpose: only when the server's price is HIGHER — a lower one would be
an unauthorised discount. The customer therefore sees the corrected figure at
handover, not on the catalogue card.

⚠️ **A 2990-side override table (`sofa_module_price_overrides`, migration `0213`)
briefly filled those nulls and was removed on 2026-08-14** — one day later,
before it could accumulate rows. It worked, but it was a second hand-maintained
price source that nobody would remember to clear once Houzs's catalogue is
fixed, and a stale row would then contradict live data. `0214` dropped the
table (**applied 2026-08-14**). Its only row was `UBORR-L(RHF)` = 99000 sen,
derived from a drift rejection (server 1,980 − L(LHF) 990 − STOOL 0) — kept
here because the derivation is the only thing that makes the figure
trustworthy. Don't rebuild the table without deciding who owns retiring it.

✅ **Since 2026-12-25 the tablet offers and sells only what it can charge for**
(`apps/pos/src/lib/sofa-offer.ts`). Before that a custom shape with an unpriced
module went out at RM 0 for it, an accepted defect since 2026-08-14: a custom
Telluc really booked two sofas at RM 0 plus delivery. Owner's rule: a compartment
on in Modular shows in the Custom build only when it has a selling price at the
chosen **seat size**, or is part of a combo priced there; then it reads "Only sold in a set".
- 🔑 **By seat size, not by compartment.** 9081 has 30" and 36" on with everything
  ticked; at 36" only its 2S is priced, so 36" offers only the 2S. And at the level of
  the chosen fabric only.
- 🔑 **Every question goes to the engine** (`computeSofaPrice`, `pickComboMatch`),
  never to a second set of rules, so what shows and what is charged cannot differ: a
  price on the other hand counts, a deleted or future combo does not. A combo counts
  only if it can be finished here: every slot has a compartment that is on and that
  the canvas can draw, and its accessories can be added (an exchange and Add to this
  order cannot add any).
- **A build with a module nothing charges for cannot be added**, from the Custom
  build or a Quick Pick, and says which one, or what the set still needs. That stops
  set-only pieces laid out as no combo, and modules left on the canvas after a change of
  seat size or fabric. The auto-convert never rewrites a sofa into such a module.
- **To bring a hidden compartment back**, price it at that seat size in SKU Master, or
  make the combo in Products › Combo Pricing › New combo. The canvas's own Add to
  Combo Price only has what the canvas offers.
- Marketing's Build components is not filtered: it buys, it does not sell.
- Since 2026-12-27 Houzs refuses such a sofa too (409 `not_priced`), and a bedframe with no
  price at its fabric's level. An order sent another way can't book them at RM 0 any more.

⚠️ **We still don't know WHY Houzs values those builds higher.** 2990's own
`loadModelSofaModulePrices` (`mfg-pricing-recompute.ts:651`) reads the *same*
fields the catalogue serves at the *same* `PRICE_1` tier, so on this code the
server would also total RM 990. Houzs's port differs, or a sofa combo is
repricing the build. Read-back of a real order shows Houzs holding
`UBORR-L(LHF)` at RM 1,980 and `L(RHF)` at 0 — a doubled module, not a mirrored
price.

---

## `sofa-build.ts` exists in BOTH repos and they drift

⚠️ **This file is duplicated across the Houzs boundary and nothing enforces that
the copies agree.** Ours is `packages/shared/src/sofa-build.ts`; theirs is
`backend/src/scm/shared/sofa-build.ts` (plus a second copy at
`shared/src/vendor/shared/sofa-build.ts`). The POS prices a sofa with our
copy; the Houzs server re-prices it with theirs; **the drift gate then compares
the two.** If the copies disagree the gate is measuring the difference between
two implementations, not catching a tampered client.

They HAVE disagreed, in both directions, and it went unnoticed for weeks —
neither repo compiles against the other, so both CIs stayed green. Diff them
before trusting any sofa pricing investigation:

```bash
diff -u "<houzs>/backend/src/scm/shared/sofa-build.ts" packages/shared/src/sofa-build.ts
```

**Resolved 2026-08-17 — the unit split.** Houzs moved the whole
`SofaProductPricing` object from whole-MYR to SEN on 2026-08-14 (`price` →
`priceSen`, `reclinerUpgradePrice` → `reclinerUpgradeSen`). We were still
dividing by 100 and rounding per module. That rounding is a **real money
defect**, not a cosmetic one: a combo priced RM 3152.63 billed as RM 3153.00,
and Houzs reports **23 of 163 production combo prices carry part-ringgit
values**. Ported to match, with a regression test
(`sofa-build.test.ts` → "keeps a part-ringgit combo price exactly").
The rename is the safety mechanism — a missed call site fails to compile
instead of being silently 100× off. **Keep the `*Sen` names.**

Two consequences of that port worth knowing:
- `computeSofaPrice(...).total` is **SEN** now. It is a bare `number`, so the
  compiler will NOT catch a consumer that treats it as ringgit. The POS converts
  at exactly two boundaries — `priceForLayout` (`Configurator.tsx`) and the
  `priceResult` wrapper (`CustomBuilder.tsx`). Add a third only deliberately.
- It fixed a pre-existing 100× bug on the way past: the "save as combo" dialog
  seeds its price from `currentPriceCenti / 100` but was being handed the
  whole-ringgit total, so a build showing RM 3,800 seeded the new combo at
  **RM 38**. It now receives `priceResultSen.total`.

🔴 **STILL OPEN — HEADREST.** We added the `HEADREST` module on 2026-06-29
(module def, edge map, ~100 lines of attach geometry, cart fold). **Houzs's copy
has no `HEADREST` at all.** Their `findModule('HEADREST')` returns undefined, so
their recompute cannot price a build containing one. The POS lets a salesperson
place one. This cannot be fixed from this repo — it needs the module porting
into Houzs, or the palette entry gating off. Do not assume a headrest build
prices correctly server-side.

**The bare bases are in BOTH copies (Houzs #6859, 2026-12-25).** `7FT` / `6FT` /
`5FT` / `4FT` (8210, 8212) and `CURVE` (8212) are in our `SOFA_MODULES`, and in Houzs's
`LENGTH_MODULES`: kept apart there because their `SOFA_MODULES` also fills the
ERP's pickers and the PO layout drawing, which gives every piece a backrest.
Until then they were ours only. One piece is priced by its SKU code, so 8210 sold
fine; but Houzs could not see two of them touch, never found 8212's 7FT + 6FT
combo, and refused the order.
- 🔑 **A shape the canvas can place goes to Houzs FIRST.** One that only we know
  sells until a combo spans it, and is refused from that day.
- **Two of them join on any side** (`hasConnectingContact`), whichever way one was
  turned: 8212 is a straight 7FT with a 6FT turned to make the L (owner
  2026-12-25). Every other module still joins by its sides only.
- The same nine layouts and set price are pinned in both repos: here "two bare
  bases turned into an L" (`sofa-build.test.ts`), there
  `backend/tests/sofaLengthPieces.test.ts`.
- `designLines` and the bare rule in `analyzeSofa` are ours only: nothing in
  Houzs draws these or asks whether they are complete.
- **8212's `CURVE`** is one more bare base, 230cm long (owner 2026-12-25), with round
  corners drawn from its product photo. `corner` is ours only and is drawing only: it joins, measures
  and prices as its full rectangle, and back cushions stay off the corners. Its picture is
  to scale, because the canvas does not stretch an SVG: a new size needs a new
  `sofa-modules/CURVE.svg` + `.png` (`sofa-round-base.test.ts` says so).

**8210 is a BARE BASE** (owner 2026-10-16): no backrest and no arms — back cushions
(any number), sand backs and arms are Sofa Accessories added on the canvas, and a
base is a whole sofa with or without arms (`analyzeSofa`). Its dashed lines are a
stitching design (`designLines`, about one every 36cm as the owner sketched it), not
seats; its `cushions` is only how many back cushions sit at their usual width.

---

## Server-side pricing recompute — NON-NEGOTIABLE

`POST /mfg-sales-orders` (`apps/api/src/routes/mfg-sales-orders.ts`) MUST re-derive every line price from current pricing tables before persisting, using the **shared** pricing code:
- `computeMfgLinePrice` / `computeMfgLineCost` (`mfg-pricing.ts`) — per-line recompute from (product, fabric, variants) against the MaintenanceConfig; sofa cells, combos, fabric-tier Δ, PWP and extras all resolve server-side.
- `computeSoDeliveryFee` (`pricing.ts`) — delivery fee: base + special-model overrides + cross-category (sofa × mattress/bedframe only; mattress + bedframe = one category) + cross-order follow-up link.
- **the drift gate** — if the client price differs from the server's recompute by **> 0.5%**, **REJECT** with the diff. Don't trust the POS bundle. The "honest pricing" promise breaks the moment a tampered POS submits `total: 0`. **Read the two paragraphs below before touching this** — the obvious function is not the one that runs.

⚠️ **The drift gate is NOT in `packages/shared`.** This section used to name `mfgPricingDriftExceeds` (`packages/shared/src/mfg-pricing.ts:654`). That function has **zero production call sites** — only its own tests and comments that mention it by name. The gate that actually runs is **`driftThresholdExceeded`**, a *private* function in **`apps/api/src/lib/mfg-pricing-recompute.ts:211`**, called at `:556` and `:571`; the rejects live in `apps/api/src/routes/mfg-sales-orders.ts` (create `:2496`, add-line `:5027`, sofa swap `:6711`). ⚠️ Line numbers drift as the file grows — re-verify with `grep -n driftThresholdExceeded` / `grep -n posTablet` rather than trusting these. (Last re-verified 2026-08-03; the previously documented `:2441 / :4966 / :6645` were already stale.)

The two have also **diverged**: on `client 0, server > 0` the shared one returns `true` (its test at `mfg-pricing.test.ts:432` literally says `// tampered`) while the live one returns **`false`** on purpose — a client `unitPriceCenti` of 0 means "not provided", so the server trusts its own recompute (Commander 2026-05-29, `mfg-pricing-recompute.ts:213-217`). So porting `packages/shared` to another system hands you the **wrong** function, with **green tests** that hide it. Whoever retires this API owns porting `mfg-pricing-recompute.ts` and its 55-case test file, not just the shared math.

⚠️ **The gate is role-conditional, not a global invariant.** Every reject is wrapped in `if (posTablet)` — only `POS_TABLET_ROLES` (`apps/api/src/routes/mfg-sales-orders.ts:232` — `sales`, `sales_executive`, `outlet_manager`) are drift-checked. Office roles (`admin`, `super_admin`, `sales_director`, `coordinator`) author the selling price freely and are **never** rejected (Owner 2026-05-31, trust-boundary comment at `:220-231`). Free-item lines, PWP reward swaps and unpriced sofas are carved out too. Reproducing this asymmetry is mandatory: drop it and you either reject legitimate office orders or stop protecting the POS.

The pure MATH lives in `packages/shared/src/` (`mfg-pricing.ts`, `pricing.ts`, `sofa-build.ts`, `sofa-combo-pricing.ts`, `fabric-tier-addon.ts`) so client and server compute the same numbers — but the ORCHESTRATION that makes them correct (loading the module→price map at the exact (depth, P1) the POS used, the sofa-vs-catalog branch, the fabric-tier Δ fold, and the "can't price → trust the operator, never false-reject" escape hatches) is `apps/api/src/lib/mfg-pricing-recompute.ts`. `computeSoDeliveryFee` (`pricing.ts`) is the one pricing path that is genuinely shared end-to-end. (The original retail `POST /orders` recompute chain — `computeOrderTotal` / `computeDeliveryFee` / `pricingDriftExceeds` — was deleted with the legacy `/orders` route on 2026-06-12; the rule lives on unchanged on the mfg path.)

---

## Migrations & DB ops

- **Drizzle schema is the source of truth** (`packages/db/src/schema.ts`). Generate migrations from it; never hand-edit the schema to match a stray migration.
- **Migrations are append-only after deploy.** Don't squash without explicit OK.
- ⚠️ **The migration ledger ≠ the files on disk.** Counted 2026-08-06: **231 `.sql` files on disk, numbered 0000–0211**, but fewer rows in the Supabase migration ledger, and **25 duplicate numbers** (e.g. 0040–0046, 0060, 0069, 0072/0073, 0109–0118, 0122, 0185, 0186; 0110/0111 are triples) plus a few gaps — the result of parallel branches landing on `main`. So **a filename tells you neither the apply order nor whether it ran**, and "migration 0185" is ambiguous on its own. **Don't trust `list_migrations`**; verify the actual DB objects (columns/tables/views) before assuming a migration ran.
- ⚠️ **`drizzle-kit` cannot tell you what is applied.** `packages/db/migrations/meta/_journal.json` has **1 entry for those 231 files** (`0000_long_starbolt.sql`) — the rest were written by hand and never journalled. Re-baselining it is an open task; until then, treat drizzle-kit's applied/pending view as meaningless.
- To check whether a specific migration actually ran, generate a read-only probe instead of guessing:
  ```bash
  node scripts/check-migrations-applied.mjs > migration-check.sql   # duplicates only
  node scripts/check-migrations-applied.mjs --all                   # every migration
  node scripts/check-migrations-applied.mjs 0185 0186               # specific numbers
  ```
  It emits SELECT-only SQL to paste into the Supabase SQL Editor; `present = false` means that migration did not run.
- **Apply migrations via the Supabase MCP** (`apply_migration` / `execute_sql`). The "Apply DB migration" GitHub workflow fails because the `DATABASE_URL` repo secret is unset — that's known and harmless; don't try to "fix" it without being asked.
- Seeds live in `packages/db/seeds/`. Library tables seed; the live catalog (sofas / mattresses / bedframes) has since been seeded in prod via the Backend SKU Master.

---

## Status

The original Phase 0–6 plan is effectively **complete and shipped** — the app then expanded into the full ERP described above. Treat the table below as historical context, not a to-do list:

| Phase | Scope | Status |
|---|---|---|
| 0 · Scaffold | pnpm workspace, 3 apps, design-system, Supabase, Wrangler, GH Actions | ✅ done |
| 1 · Catalog | SKU Master pricing editor, POS catalog reads from API | ✅ done |
| 1.5 · Sofa config per-Model | `modulePriceFor` / `bundlePriceFor` / `reclinerPriceFor` from product pricing | ✅ done |
| 2 · Order placement | configurator → cart → handover → confirm; server recompute (legacy `POST /orders`, since removed — live path is `POST /mfg-sales-orders`); realtime | ✅ done |
| 3 · Order lifecycle | order board, drawer, lane transitions, history audit | ✅ done |
| 4 · Slip + dispatch + delivery | R2 upload, dispatch, driver assignment | ✅ done |
| 5 · Hardening | RLS, customer directory, audit log | ✅ done |
| 6 · Pilot | Showroom KL go-live | ✅ live in prod |
| ERP expansion | SO→DO→SI, PO→GRN→PI, FIFO inventory/WMS, suppliers/MRP, accounting/GL, returns, outstanding, document-flow graph | ✅ live (data is real; some GL/SI volume still ramping) |

---

## Locked decisions (from plan §10)

- ✅ NEW Supabase project (Singapore region).
- ✅ Multi-showroom support via `showrooms` + `showroom_id` (built in, not retrofit).
- ✅ Customers do NOT log in — internal directory only.
- ✅ No data migration from the old Google Sheet (no historical data existed).
- ✅ Pricing edits are direct admin action — no `pricing_proposals` approval table.
- Bilingual: EN-only at pilot; 中文 toggle reactivates post-pilot (wiring stays).

---

## Project red lines (in addition to global)

1. **Don't modify the prototype** to "fix" something unless explicitly asked. It's the canonical design spec. Approved deviations go through the `UI_REFERENCE.md` protocol.
2. **Don't redesign the sofa configurator UI.** Loo finalised it through multiple design reviews. The 22 plan-view PNGs and the snap math are not negotiable.
3. **Don't substitute the stack** (§Stack). Tailwind, shadcn, react-dnd, Next.js — all rejected with reasons. Use the existing CSS classes + design-system tokens.
4. **Don't skip server-side pricing recompute** on `POST /mfg-sales-orders`. The whole brand promise depends on it.
5. **Real SKUs are seeded via the Backend SKU Master**, not invented in code. The catalog is now seeded in prod (sofas / mattresses / bedframes); the Models in `prototype/pos-data.jsx` remain reference/test data only. Don't re-seed or overwrite prod catalog without an explicit ask.
6. **Don't expose the Backend portal to non-staff.** RLS is restrictive by default; verify before any change that could widen access.

---

## Workflow

- Use the `gstack` skill pack for routine work (loaded by default).
- Always check `UI_REFERENCE.md` "Approved deviations" before diverging from the prototype. If your change isn't on the list, ask first.
- `main` advances via parallel sessions (Loo + Wei Siang) — `git pull --ff-only` before branching.
- Loo wants fixes **pushed and deployed** (not just local dev) and verifies on live CF. The POS picks a deploy up by itself at the next screen; no hard-refresh to remind anyone of.
- When referencing a prototype `.jsx`: treat it as a design doc, not legacy code to refactor. The patterns, class names, and tuned pure functions are intentional.

---

## Quick command reference

⚠️ **Env files live at the MONOREPO ROOT, not in the app folder.** Both SPAs set
`envDir: '../../'` in their `vite.config.ts`, so Vite reads `.env` / `.env.<mode>`
from the repo root and never from `apps/pos/` or `apps/backend/`. Put the file in
the wrong place and the app boots with no env — `lib/supabase.ts` throws during
module evaluation, so you get a **blank white page with nothing in the console**,
which is very hard to diagnose. (`apps/pos/.env.houzs` is committed in the wrong
folder for this reason — copy it up before using it.) Ports: POS 6273,
Backend 6274, API 8787.

```bash
# First run on a fresh clone — node_modules is not committed
pnpm install

# Dev (all apps, via turbo)
pnpm dev

# Dev (single app)
pnpm --filter @2990s/pos dev
pnpm --filter @2990s/backend dev
pnpm --filter @2990s/api dev

# POS against the Houzs target (needs no 2990 secrets; .env.houzs has dummies).
# NOTE: no `--` separator — pnpm 10 forwards it to vite as a literal argument.
cp apps/pos/.env.houzs .env.houzs
pnpm --filter @2990s/pos dev --mode houzs

# Quality gates
pnpm typecheck
pnpm test            # vitest
pnpm lint
pnpm format          # prettier

# DB (drizzle-kit + seed)
pnpm db:generate     # generate migration from packages/db/src/schema.ts
pnpm db:push         # apply to local Supabase
pnpm db:seed         # run seeds
# In practice, apply migrations to prod via the Supabase MCP (apply_migration / execute_sql).

# Build / deploy
pnpm build                              # turbo build (all)
wrangler deploy                         # apps/api → CF Workers
# the two SPAs deploy to CF Pages (CI handles main)
```

---

When in doubt about a design or product decision, ask Loo before guessing. He prefers a 30-second clarification over a 2-hour rebuild.
