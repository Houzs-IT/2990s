# UI Reference — Production implementation contract

> **For Claude Code, and any dev/AI implementing 2990's Portal in production.**
> Read this before writing a single line of UI code.

---

## TL;DR

**The `prototype/` folder is the canonical UI specification.**
Visual design, motion, and functional behaviour must match it 100%.
**Deviation requires explicit written approval from Loo** — recorded in this doc's "Approved deviations" section.

When the prototype and your instinct disagree, **the prototype wins.**

---

## What "follow 100%" means — the four dimensions

### 1. Visual fidelity

Every pixel-level decision is already made and committed in the prototype's CSS. Reuse it directly:

| Aspect | Source of truth |
|---|---|
| **Colors** | `prototype/assets/colors_and_type.css` — `--c-cream`, `--c-beige`, `--c-orange`, `--c-burnt`, `--c-ink`, `--c-paper`, `--fg-muted`, etc. Never substitute hex values. |
| **Typography** | Same file — `--font-title` (Merriweather, headings), `--font-sans` (Poppins, body), `--font-button` (Raleway, buttons + eyebrows + sku codes), `--font-mark` (Archivo Black, the RM2,990 wordmark + price display), `--font-cn` (Hiragino Sans GB for 中文), `--font-mono` (sku codes). |
| **Spacing** | `--space-1` (4px) → `--space-10` (128px). Pull from `colors_and_type.css`. |
| **Border radii** | `--radius-xs` 6 / `-sm` 10 / `-md` 16 / `-lg` 24 / `-xl` 36 / `-pill` 999. |
| **Shadows** | `--shadow-1` (chip hover) / `-2` (default card) / `-3` (drawer/modal) / `-press` (active). |
| **POS class names** | `prototype/pos-styles.css` — `.pos-topbar`, `.pos-staff-chip`, `.cat-side`, `.cat-side__item`, `.prod-card`, `.prod-card__photo`, `.prod-card__badge`, `.prod-card__stock`, `.prod-card__add`, `.cart-fab`, `.sof-flow`, `.sof-qp`, `.sof-cust`, `.sof-cv__mod`, `.login__pad-key`, etc. **Use these exact names** when porting to React + Vite — they encode visual decisions you don't need to re-make. |
| **Backend class names** | `prototype/backend-styles.css` — `.be-shell`, `.be-rule-banner`, `.sku-row`, `.be-table`, `.sku-form-section`, `.sku-pricing-block`, `.sku-pricing-row`, `.sku-price-input`, `.be-addon`, etc. |

**How to verify:** open `prototype/index.html` and `prototype/backend.html` in a browser side-by-side with your production app. They should be visually indistinguishable except where listed under "Approved deviations" below.

### 2. Motion fidelity

The prototype's animations are restrained and intentional. Match their timing functions and durations exactly.

| Motion | Spec from prototype |
|---|---|
| **Page transitions** | `pageEnter` keyframe (`pos-styles.css` line ~111). 320ms `cubic-bezier(0.22, 1, 0.36, 1)`, opacity 0→1, translateY(10px)→0. Triggers on every step change (catalog → configurator → handover → confirmed). |
| **Card hover** | `translateY(-2px)`, shadow grows from `--shadow-2` to `0 12px 24px rgba(34,31,32,0.10)`. 200ms cubic-bezier(0.22,1,0.36,1). Applies to `.prod-card`, `.cart-fab`, `.sof-qp__card`. |
| **Button press** | `scale(0.98)`, `--shadow-press` inset. 100ms ease-out. Applies to `.btn--primary`, `.cat-side__item`, `.login__pad-key`. |
| **Add-to-cart pulse** | `.prod-card__add.is-pulsing` — 280ms one-shot. See `pos-screens.jsx` line ~239 — `setPulseId(p.id); setTimeout(() => setPulseId(null), 280)`. |
| **Toast slide-in** | 1600ms life. Slides up from bottom, fades. See `pos-screens.jsx` for trigger logic. |
| **Sofa module drag** | The configurator's drag-and-drop in Customize mode must feel exactly like the prototype. See `pos-sofa-config.jsx` `SofaCanvas` component for pointer event handling, snap thresholds, and group selection. Don't try to "improve" with a different library — the snap math + violation detection is tuned. |
| **Drawer open** | `.be-drawer` slides in from right, ~280ms. Backdrop fades to `rgba(34,31,32,0.32)`. |
| **Reduced motion** | `@media (prefers-reduced-motion: reduce)` disables `pageEnter`. Honour it. |

### 3. Functional fidelity

The flows are not redesignable without permission. Every step in the prototype must exist in production with the same inputs, outputs, and edge cases.

**POS flow (matches `index.html` step machine):**

1. **Login** — `LoginScreen` in `pos-screens.jsx`. Staff list → tap → 4-digit PIN pad. PIN error shakes dots red for 700ms. **Reproduce the PIN pad layout exactly** (3×4 grid, "Clear" + "0" + delete-icon row at bottom).
2. **Catalog** — `CatalogScreen`. Left rail with Categories / To be confirmed (SOON pills) / Quick. Top toolbar with search + series filter + count. 4-up product grid. Floating `cart-fab` bottom-right.
   - Sofa, mattress, bedframe cards open the **configurator** (gear icon = `sliders-horizontal`). Other cards add directly.
3. **Configurator** — `pos-configurator.jsx` + `pos-sofa-config.jsx`. Header crumb has depth tabs (24″ / 28″) and mode tabs (Quick Pick / Customize). The Customize mode is the most complex screen — see "Sofa configurator details" below.
4. **Cart** — `CartPanel`. Editable lines, qty steppers, addon section, subtotal. "Save quote" + "Continue to customer" buttons.
5. **Customer** — `pos-handover.jsx`. Form: name, phone, email, address, postcode, city, state. Optional emergency contact. Optional addons (disposal, lift, assembly, wrap, pillow set).
6. **Payment + Slip** — payment method (credit/debit/installment/transfer), approval code input, slip image upload (transfer only). Live total recap.
7. **Customer signature** — double-layer signature pad (terms acknowledgment + final receipt).
8. **Confirmed** — `pos-app.jsx` confirmation step. Order ID, summary, "New order" CTA back to catalog.

**Backend flow (matches `backend.html`):**

1. **Login** — same staff list pattern.
2. **Dashboard** — `backend-dashboard.jsx`. KPIs + recent orders + alerts.
3. **Orders** — `backend-orders.jsx`. Filterable list (lane / slip / search / date). Click row → drawer.
4. **Order drawer** — `backend-drawer.jsx`. Full detail: customer, items, payments, slip, lane history, dispatch tools.
5. **Verify slips** — pending queue. Open → see slip image + amount cross-check → Verified / Flagged.
6. **SKU Master** — `backend-catalog.jsx`. Per-Model pricing editor for sofas + size variants for mattresses/bedframes (see "Approved deviations" §1).
7. **Add-ons** — manager for the 6 addon products. Stock, price, enabled toggle.

**Functional invariants (don't break):**

- Order ID format: `SO-XXXX` (4-digit sequence, starts ≥2050).
- Sofa "closed" detection: `analyzeSofa` in `pos-sofa-config.jsx`. Don't reimplement.
- Bundle auto-detection: `detectBundle` in same file. When a custom build's signature matches a Quick Pick (e.g. `1A+2A` = 3-Seater), price by bundle if cheaper.
- Recliner upgrade: per-seat, only on 1A/2A/1NA/2NA modules. Toggle adds RM 990 (default; configurable per Model).
- Cart line-item shape: see `order-bridge.jsx` `buildBackendOrder()`. (Historical: the retail `POST /orders` contract mirrored this exactly; the live order create is `POST /mfg-sales-orders`, which carries the same cart-line concepts.)

### 4. Copy fidelity

The English copy is brand-approved. **Don't paraphrase.**

Examples that must stay verbatim:
- "Same price. Always."
- "Every piece in the catalog is RM2,990. No upsells, no comparison."
- "Pricing rules · per SKU"
- "Mattress & bedframe priced by size · Sofa priced by build (compartments + bundles, per Model). Toggle off any variant that doesn't apply to a specific Model."
- "Tap to add" (configurator palette)
- "Drag modules into the room" / "Empty room"
- "Customer order" (cart fab label)
- Stock pills: `12 in stock` (healthy) / `5 in stock` (low — orange + warning triangle)
- 6 lane labels: `01 Received` / `02 Proceed` / `03 Logistics` / `04 Ready` / `05 Dispatched` / `06 Delivered`
- 3-step POS breadcrumb: `01 CART` / `02 CUSTOMER` / `03 CONFIRMED`

When new copy is needed, draft it in the same voice (warm, sincere, calm, no hype) and check with Loo before shipping.

---

## Sofa configurator — extra detail

The sofa configurator is the most complex UI in the prototype. It deserves a dedicated section because it's where most "I'll just rewrite this" instincts go wrong.

**Two modes, one shared header:**

```
┌─────────────────────────────────────────────────────┐
│ [24″] [28″]    Quick Pick │ Customize               │  ← header crumb (sof-flow__modeTabs)
├─────────────────────────────────────────────────────┤
│                                                      │
│  Quick Pick mode:                                    │
│  ┌──────────┐  ┌─────────────────────────────────┐ │
│  │ Module   │  │  Plan-view hero canvas          │ │
│  │ rail     │  │  • PNG sofa image               │ │
│  │ • 1S     │  │  • Width dimension on top       │ │
│  │ • 2S     │  │  • Depth dimension on right     │ │
│  │ • 3S     │  │  • To-scale, ratio-locked       │ │
│  │ • 2+L    │  └─────────────────────────────────┘ │
│  │ • 3+L    │                                       │
│  │   [L|R]  │  (L/R flip pill appears for L-shape) │
│  └──────────┘                                       │
│                                                      │
│  Customize mode:                                     │
│  ┌──────────┐  ┌─────────────────────────────────┐ │
│  │ Palette  │  │  Canvas (room with grid)         │ │
│  │ groups:  │  │  • 50×50 cm grid legend          │ │
│  │ 1-seater │  │  • TV anchor at front            │ │
│  │ 2-seater │  │  • Drag to move modules          │ │
│  │ Corner   │  │  • Snap to other modules         │ │
│  │ L-Shape  │  │  • Per-cell tools: rotate, del   │ │
│  │ Accessory│  │  • Recliner toggle per seat      │ │
│  │   each:  │  │  • Group selection (whole sofa)  │ │
│  │   [art]  │  │  • Bundle pill: "3+L · save 500" │ │
│  │   ID     │  │  • Multi-sofa pill if 2+ groups  │ │
│  │   label  │  │  • Not Match pill if open        │ │
│  │   price  │  │  • Length pill (combined)        │ │
│  │   [+]    │  └─────────────────────────────────┘ │
│  └──────────┘                                       │
└─────────────────────────────────────────────────────┘
```

**Crucial behaviours that must be preserved:**

| Feature | Where in prototype | Why it matters |
|---|---|---|
| **24″ vs 28″ depth toggle** | `setActiveDepth()` in pos-sofa-config.jsx. Adjusts `__activeWidthOffsetPerCushion` to 0 or 10. | A 28″-deep sofa is ~10cm wider per cushion. Customer-visible dimension. |
| **L/R flip for L-shape Quick Picks** | `quickFlip` state in `SofaCustomFlow`. | Mirror art for left vs right chaise orientation. |
| **Bundle auto-detection** | `detectBundle(modIds)` checks signature like `1A+2NA+L` against `BUNDLES_SIGNATURE_MAP`. | Customer who builds `1A-L + 2NA + L-R` should be priced as 3+L bundle if cheaper. |
| **Sofa "closed" check** | `analyzeSofa(group)`. Returns `{closed, reason, dimW, dimH}`. | Open sofas (no arms on both ends) cannot be added to cart. UI shows "Not Match" pill + blocks Add-to-Cart. |
| **Group detection** | `groupSofas(cells)`. Cells touching = same sofa. Non-touching = separate sofas, priced independently. | Customer building a 2+L AND a separate armchair gets two line items, two prices. |
| **Per-seat recliner upgrade** | `getReclinerSeats`, `isSeatRecliner`, `toggleReclinerSeat`. Open animation: `isSeatReclinerOpen`. | Each upgraded seat = +RM 990 (configurable per Model — see Approved deviations §1). The "open" preview animates the footrest extension. |
| **Snap-to-edge while dragging** | `findSnap(draggedBbox, otherCells, ignoreId)`. Threshold ~12px. Snaps to align edges + abut. | Without snap, modules float disconnected. The whole point is they form a connected sofa. |
| **Arm conflict detection** | `hasArmConflict(cell, allCells)`. Two arms touching = invalid. | Visualised as red `is-violation` outline. |
| **Group bbox + outline** | `cellsBbox`, `groupBboxes`. Drawn around connected sofa group. | Visual feedback that "these 4 modules form one sofa." |
| **Plan-view PNGs** | `prototype/assets/sofa-modules/png/` — 22 files (1A-L, 1A-R, 1NA, 2A-L, 2A-R, 2NA, 1C-NW/NE/SE/SW, L-L/R, WC-45, plus bundle composites and recliner overlays). | Loo finalised these in a multi-session design effort. **Do not regenerate** — copy them as-is into the production assets folder. |

When porting this to React + Vite + RR7:
- Keep `pos-sofa-config.jsx` as the authoritative reference. Treat it as design doc, not legacy code to refactor.
- Lift the pure functions (`detectBundle`, `analyzeSofa`, `groupSofas`, `findSnap`, `hasArmConflict`, `quickPresetDims`) into `packages/shared/src/sofa-build.ts` so both POS client and API can use them (the API needs `analyzeSofa` to reject unclosed sofas at order create — today `POST /mfg-sales-orders`).
- The drag-drop system uses raw pointer events with refs. **Don't substitute react-dnd** — the snap math is in absolute coordinates and any abstraction will fight it.

---

## Approved deviations from prototype

### Combo Pricing · each price tier on its own · 25 December 2026

Owner asked why a set priced at P2 only also showed on P1, and why deleting it there took
its P2 price. A tier now lists only the combos it sells, at their own price or, in grey, the
one they sell at there. Under a Model's cards, "Not sold at Price 2" names the others in one
line each, with the tiers they are priced at and Set a price. The bin shows only where the tier
has a price of its own. It opens a dialog that says what stays and what those fabrics sell
at next, with two choices: this tier only, or the combo with every price. A combo saved from
the form at a tier the page is not on moves the page to that tier.

### Custom build · the base with round corners · 25 December 2026

Owner requested a drawing of 8212's CURVE to use, 230cm long. It is a bare base like the
ones sold by length, with four round corners and the seam round its seat as a dashed line, drawn from
the product photo in the approved plan-view colours and strokes. It keeps its round corners
beside another base, and its back cushions sit between them. It is listed under By length.

### Custom build · two bases make an L · 25 December 2026

Owner approved that a 7FT with a 6FT turned against it (8212) is one sofa on the
canvas, sold at the price of its set. The sofas sold by length have no backrest and no
arms, so two of them join on any side, whichever way one was turned. The L gets the
outline, measurements, Rotate whole sofa and Add to Combo Price every other sofa has.
Modules with a back or an arm join by their sides only, as before.

### Sofa compartments · only what has a price · 25 December 2026

Owner requested that a compartment on in Modular shows on the POS only when it can be
sold: it has a price at the chosen seat size, or it is part of a combo that has one there.
The Custom build's module list follows the seat size. A module priced only in a combo
reads TBC in place of its price. A sofa holding a module without a price, or TBC modules
that make no combo, reads Provisional, names the modules and the sets they are priced in,
and cannot be added to the cart; a Quick Pick like that shows no price. A seat size with
nothing priced says so in the module list.

### Dropdown lists · 25 December 2026

Owner requested that the lists a dropdown opens "looks nicer, don't be like this plain",
over a screenshot of the browser's own list. Every `<select>` in the POS keeps its look on
the page and opens a list like the POS's other menus: a white panel with a 14px radius and
a soft shadow, rows of 36px (44px by touch) that turn cream under the pointer, the chosen
one bold with a burnt-orange tick, a slim scroll bar with no arrows, and group names in
small capitals. The arrow is Lucide's chevron and turns over while the list is open; a
choice longer than its box fades out before it. SKU Master's "More" list and the staff list
on the lock screen match. It is still the browser's control (`apps/pos/src/select.css`), so
the keyboard works as before; a browser that cannot restyle it (Safari on an iPad) shows
its own list.

### Sofa price by fabric, and Fabric Add-on · 25 December 2026

Owner requested that a sofa have a selling price of its own for each fabric tier, "like
this" of the Houzs ERP's TIER toggle, and that Fabric Pricing become an add-on on top of
it. SKU Master's Sofa view and Combo Pricing carry a P1 | P2 | P3 (HL) | P4 (FL) toggle
over their existing price grids, and open on P2, the ordinary fabrics' price; a figure in
grey is not a price of its own but what the module or combo sells at there. On both, the
toggle sits at the right end of the row that picks the Model, and what the tier is for sits
under it, beside the count, so neither takes a row of its own; on a narrow screen they go
under the Model. The combo form has the same toggle over its price table. Fabrics gains a
Sofa price select, one colour at a time or a whole series. Fabric Pricing is renamed Fabric
Add-on, and its levels read No add-on / Add-on A / Add-on B. On a sofa's fabric chips the
amount is what choosing that fabric changes on the total: its add-on plus the difference in
the sofa's own price.

### Sofa accessories · lumbar pillow, and one switch · 25 December 2026

Owner requested that a sofa accessory turned on for a sofa can be added to it, with
nothing else to set, and that a lumbar pillow attach the same way as a back cushion, on
the front of the seat. The Custom build offers every accessory its Model ticks. A lumbar
pillow is a fourth place beside back cushion, back support and extra arm: one a seat to
start with, no limit, drawn in front of the back cushion, moving and turning with its
module. A piece dropped anywhere on a seat attaches there. Pieces start after a wide arm
or a chaise's arm instead of lying over it. In Modular, a sofa accessory that goes on the
sofa names the sofas that tick it in place of its Show in POS switch.

### AI Connector · a new section and an "Allow?" page · 25 December 2026

Requested by the owner: "帮我 build 一个 MCP，连接 2990 core system … 在那边加一个 tab". Not in the
prototype. A **System** heading at the end of the Catalog sidebar, one link, `/ai-connector`, in the
OPEX page's shell and cards, with four tabs: Connect, People, Tools, Activity. Shown only to those it
is open to; People only to the Owner and Super Admins.

- The level of everyone is three cards (real radio buttons); one person's is a drop-down in their row.
- A setting saves as it is chosen, says so in a toast, and goes back if it was refused.
- `/ai-connect` is where Claude or ChatGPT sends someone to press Allow: one card, no Topbar. It asks
  for the PIN again, or for a new sign-in when the last one was over five minutes ago.

### One combo form, and Quick Picks for everyone · 25 December 2026

Owner requested that the canvas's Add to Combo Price have the format of Combo Pricing's
form, "since that there are doing the same function", with a toggle that mirrors LHF. It is
that form now, with the Model, modules and sofa accessories filled in from the canvas and
read-only: P1 to P4, a selling and a PWP price at each seat height the Model sells, start date,
label and notes. Mirror LHF ↔ RHF is a pill switch at the right end of the modules row, off to
start with, and the line under it says which way round the price covers; New combo has it at
the right end of its Add Module row. What is wrong is said in the form, above its buttons,
and not in the browser's alert.

The owner also asked why their Quick Pick had a lock. It was the bin, on a pick only they
could see. Whoever may edit Products now saves Quick Picks for everyone, and Share with
everyone moves over one saved under "Yours". A card carries no icon until it is picked. Then
Edit in Customize, Share with everyone and Remove are lines of text under it, and Remove asks
first.

### Modular › Complete without arms · 12 December 2026

Owner requested a per-Model switch for sofas made without arms (Uborr: armless seats
and a chaise), which the Custom build refused for lacking an arm at each end. Modular ›
a sofa Model has **Complete without arms** under Compartments, in the drawer's existing
on/off row. When it is on, a sofa of that Model whose only problem is a missing arm at
an end can be added to the cart; arms that collide still block, and prices, bundle
detection and the canvas are unchanged. It is off by default, so every other Model
behaves as before.

### OPEX › Setup › KPI items · series names, quantity tiers, an editor drawer · 15 November 2026

Owner requested three things on one card: the fabric picker must show fabric
series names, not library codes ("MONS / EM / MONZA-HL-B01" read as gibberish);
a KPI amount that steps up with quantity (RM 40 a unit, more than 5 sold → RM 50,
more than 10 → RM 60 — every unit pays the step reached, ruled the same day); and
a tidier screen. Rules and the picker are named by the saved Fabric Converter
series (the same grouping Fabric tiers uses, so series sharing one pricing record
show as one, "HOMELY / BROWNIE"), and a rule whose codes no longer exist carries a
"Not in the fabric library" chip. The table is one quiet row per rule, grouped by
type, showing the base amount with its tiers beneath, the start date, the revenue
option and an Active/Off dot; the inline add form, toggles and delete moved into a
right-hand drawer (search list, amount, tiers with worked examples, start date,
revenue option). The two long explanations fold into "How KPI items pay". Tokens,
card, table band and Lucide icons are the existing OPEX ones.

### My orders · showroom or roadshow event · 30 October 2026

Owner requested a way to separate My orders by showroom or roadshow event,
because every place's sales were pooled into one figure. A place picker sits in
the toolbar beside the salesperson picker, for all staff (it only narrows what
they already see): All showrooms & roadshows, then Showrooms, Roadshow events
("VENUE — ORGANIZER · 3 – 12 Oct") and No venue recorded when there is one. Both
KPI cards and the board follow the pick, and the card headings name it. Picking
an event moves the period to that event's own days. Search still looks across
all dates and places. The picker stays hidden when the API does not list places.

### Sofa accessories in Combo Price and Quick Pick · 30 October 2026

Loo requested that sofa accessories placed on a custom sofa be saved with Add to
Combo Price and Save as Quick Pick. Combo pricing includes the selected accessory
Models and quantities; those pieces must not be charged a second time. Extra
pieces remain individually priced. Both save dialogs identify the included
pieces. Shared and personal Quick Picks restore their accessory placements and
colours, show them in the preview, and use live prices. Separate accessory SKUs
remain available for fulfilment.

These are intentional changes from the prototype's current state. Anything not on this list is a regression and must be reverted to the prototype's behaviour.

### Sofa Combo Pricing model names · 6 November 2026

Owner requested the Combo Pricing page to follow the Model name, not its code
(7218 reads as TAMMAN). The model filter, the group headings, each combo card,
the History title and the New combo model picker show the Model's saved name,
sorted by name; the base_model code stays the key every combo is saved under.
A code with no named SKU shows as itself. New combo picks from the list instead
of free text.

### Sofa Combo Pricing · sofa accessories in New combo · 25 December 2026

Owner requested that New combo add sofa accessories as well as modules. + Add Sofa
Accessory sits beside + Add Module and opens one card, in the module cards' style, with
the accessories the chosen model ticks in Modular, each with its code, name, price and a
44px − / + count. A piece without a selling price can still be added, and the card says
to set one before the combo applies. The combo card names its pieces on an Includes line;
History and Edit show them too, read-only in Edit. Tapping text inside the Modules field
no longer removes Module 1.

The same day the owner could not read the price being typed: 14 seat heights shared one
row. Prices are a table now, one row a seat height, selling price and PWP price side by
side in 44px boxes with 16px figures. It lists the heights the chosen model sells, and
Show all opens the rest. The combo cards and History show those heights only.

### Customize · Add to Combo Price · 30 October 2026

Owner requested an Add to Combo Price action beside Save as Quick Pick for
Sales Director-level price editors. Use the existing Maintain permission
(including Houzs's resolved configuration-write permission). One complete sofa
opens the selling-price dialog with its modules, Model and current size filled
in; preserve sen precision and keep separately charged upgrades out of the base
price. Save through the POS combo endpoint and refresh combo pricing. Ordinary
sales staff retain their existing Quick Pick action. Price actions may wrap on
tablets to accommodate the additional button.

### Android sofa tablet text overflow · 30 October 2026

Owner requested overlap fixes for the HONOR Pad X8b simulator while retaining
the Apple presentation. Android sofa pages keep compact header spacing through
1366 CSS pixels, reserve space for the depth/mode controls, and give actions a
second row at 768–1100px. Custom-build price actions may wrap within their panel.
Customize allows vertical touch scrolling from empty canvas space while sofa
modules and accessories retain their drag gestures; its options panel scrolls independently.
In Android tablet landscape, Customize places its existing total and actions above
the canvas and keeps them below the sticky header while scrolling, so the price
is visible immediately. Portrait keeps the existing placement.
Follow-up from the owner: landscape now moves that same total/action group into
the top toolbar and fits the full room, including the TV, into the remaining
screen height. The page does not scroll vertically; only the options rail does.
This replaces the landscape sticky-price placement above; portrait stays unchanged.
The owner also requested visual cleanup: the landscape total has a compact
bordered summary, secondary actions have matching outlines and 44px targets,
and the canvas title/tools align on a divided row. Below 1280px, Customize's
navigation and selling actions use separate rows rather than crowding one row.
Apple, phone, and non-sofa layouts retain their existing rules. The local
simulation can explicitly select the Android layout for review; this does not
emulate Android itself or establish the physical tablet's browser scaling.

Owner follow-up after physical tablet photos: mattress and bedframe names still
overlap the checkout steps, and sofa chrome needs clearer spacing and typography.
At Android tablet widths (768–1366 CSS px), all three configurators now use a
navigation/account row followed by a separate product/price/action row. The logo
has 16px top padding plus the device safe area and a 44px aligned navigation row.
Product names wrap in their own flexible column; redundant product-name eyebrows
on mattress/bedframe become category labels. Prices use the existing system title
font, tabular numbers and consistent label spacing. Customize includes its product
name, with price/actions grouped on the right. Measured header height continues
to fit the sofa room and position notices on all three product pages. Apple and
phone presentation remain unchanged. This supersedes the sofa-only header scope
and the compact bordered landscape price summary in the preceding entry.

### Product header: the name gives way to the tabs · 28 December 2026

Owner asked for Quick Pick / Customize to be tappable again: the product name lay over
them on iPads and computers, sofas worst. On the sofa, bedframe and mattress pages the
tabs and steps keep their width and the name is cut short, still in ONE row: the owner
turned down a taller header on the 11" iPad (13 September 2026). From 768 to 1100px, an
iPad held upright or a 10" one lying down, one row cannot hold it, so the name, the total
and the buttons go in a second row, as on Android. Below 1600px these pages drop
"POS · Showroom KL" and take the tablet's spacing. The Android header, phones and every
other page are as before.

### SKU Master model filter names · 30 October 2026

Owner requested the POS SKU Master model filter rail to follow the Model name.
The pills and More menu display saved Modular names and sort by name; search
matches either name or code. Existing SKU model codes remain the filter keys,
with the code shown as a fallback when no saved name is available.

### Fabric series grouping · 30 October 2026

Owner requested one series for MONZA variants and saved series names (such as
BROWNIE colours assigned to HOMELY) to appear in Modular and Fabric tiers. Both
screens use the saved converter series first, then normalized code families.
Tier rows represent a whole series; an explicit click applies the chosen selling
tier to its original library records. Existing different tiers display Mixed
until edited. When several saved series share a price record, show one combined
row with a Shared tier hint. Colour codes, allowed options and order/pricing IDs
stay unchanged. Existing table/drawer styling and configurator layout remain.

### §1 · Per-Model sofa pricing (already merged into prototype/backend-catalog.jsx + prototype/pos-sofa-config.jsx)

**Approved on:** earlier in this thread.
**Status:** Already in `prototype/backend-catalog.jsx`, `prototype/pos-data.jsx`, and `prototype/pos-sofa-config.jsx` (Phase 1.5 complete). Production must implement it the same way.
**What changed:**
- Each sofa SKU carries its own `pricing.compartments[]`, `pricing.bundles[]`, `pricing.reclinerUpgrade`. Each compartment + bundle has `{active, price}`.
- Mattress and bedframe SKUs carry `pricing.sizes[]` with `{id, active, price}` (4 sizes: single / super-single / queen / king).
- SKU Master Drawer has a Pricing section that renders a `<PricingEditor>` component (sofa view OR size variants view OR TBC placeholder, based on category).
- Price column in SKU table shows `from RM X – Y` range computed via `pricingRange()`.
- POS catalog cards show `from RM X` (cheapest active variant) instead of fixed RM2,990. The brand voice copy adapts: "Every Model · honest pricing" replaces "Every piece is RM2,990. Always." in the SKU Master banner.
- **Phase 1.5 (the POS-side wiring) is now complete in the prototype.** The configurator threads `product` from `ConfiguratorScreen` → `SofaConfigurator` → `SofaCustomFlow`. Inside the flow, `pricing` is derived live from `window.PRODUCTS_STATE` (with `product.pricing` snapshot as fallback). Five new helpers — `modulePriceFor`, `bundlePriceFor`, `reclinerPriceFor`, `isCompartmentActive`, `isBundleActive` — replace the global hardcoded constants. The Customize palette filters out compartments where `active === false` (so Tanah hides corners, Petang hides everything but 1A/1NA). Quick Pick filters bundles the same way. An auto-correct `useEffect` slides the default preset to the first active bundle when the user opens a Model whose default is inactive (e.g. Petang's default would have been "2+L" but only "1S" is active).
- `MODULE_PRICE`, `QUICK_PRESET_PRICE`, `RECLINER_UPGRADE_PRICE` constants stay in the file as **graceful fallbacks** for legacy unscoped configurator opens (e.g. quote restore without product context). Don't delete them in the production port — keep the same fallback behavior.

### §2 · Multi-showroom support

**Approved on:** 6 May 2026.
**Status:** Schema-only at MVP. UI shows fixed "Showroom KL" until 2nd showroom is added.
**What changed in schema:**
- New `showrooms` table.
- `staff.showroom_id` (nullable — coordinators with NULL oversee all).
- `orders.showroom_id` (NOT NULL — every order tied to a showroom).
- `idx_orders_showroom` index for per-showroom dashboards.
**UI:** No change for pilot. The prototype's hardcoded "POS · Showroom KL" breadcrumb becomes dynamic from `staff.showroomId` lookup. When a 2nd showroom is added, sales staff log into their own showroom; coordinator drawer + dashboard get a showroom filter chip.

### §3 · POS desktop layout (≥1280px hover-and-pointer:fine)

**Approved on:** 2026-05-10
**Status:** Implementation plan at `docs/superpowers/plans/2026-05-11-pos-desktop-view.md`. Spec at `docs/superpowers/specs/2026-05-10-pos-desktop-view-design.md`.

**What changed:**
- POS gains a desktop breakpoint at `min-width:1280px` with `hover:hover` + `pointer:fine` guards. iPad Pro 12.9" without keyboard stays on tablet layout; with Magic Keyboard (or any pointing device) triggers desktop.
- Catalog: `<CartRail/>` mounts as a 320px right-side sticky panel at desktop. Layout grid changes from `240px 1fr` to `240px 1fr 320px`. Product grid auto-fills the middle lane.
- Topbar: iconBtn shrinks from 36px to 32px at desktop. Avatar 28px and 44px touch targets preserved on tablet.
- Cart route: refactored — `Cart.tsx` becomes a thin route wrapper around new `<CartContents variant="page"/>`. The same `<CartContents variant="rail"/>` powers the rail. No behavior change to `/cart` page.
- Save-quote panel hidden in rail variant (form is two-column and won't fit 320px). Save-quote remains available on the `/cart` route.
- Sofa configurator + CustomBuilder: explicitly untouched per `CLAUDE.md` red line #2. `1100px` max-width centered preserved on FHD.
- Handover: already responsive (default `.fieldRow` is 2-col grid). No changes needed.

**Resize edge case (acceptable for v1):** when the user crosses the 1280px breakpoint, `<CartRail/>` mounts/unmounts. CartContents local form state (e.g. mid-typed save-quote customer name) resets on unmount. Cart line items themselves persist via Zustand. If a user mid-quote-save resizes their window, they lose the typed name (not the cart). Acceptable trade-off; revisit if QA flags it.

**New code:** `apps/pos/src/hooks/useMediaQuery.ts` (+ test), `apps/pos/src/components/CartContents.tsx` + `.module.css` (extracted from `Cart.tsx`), `apps/pos/src/components/CartRail.tsx` + `.module.css`. New vitest + jsdom + `@testing-library/react` test infra in `apps/pos`.

**Not changed:** `prototype/` files (tablet-canonical and not desktop-aware), PWA manifest (`orientation: 'landscape'` is a no-op in desktop browsers), design tokens, routes, schema, API contracts.

### §4 · Per-brand catalog badge colours (mattress sub-brands)

**Approved on:** 2026-05-24 (Loo, with brand reference artwork for each).
**Status:** Implemented in `apps/pos/src/pages/Catalog.tsx` + `Catalog.module.css`.

**Why:** the mattress catalogue carries three real sub-brands (2990's / Carres / HappiSleep), seeded as `series` rows. The POS catalog card badge (`.photoBadge`, which renders `series.label`) was a single burnt-orange treatment for all. Loo wants each badge in its own brand identity so staff/customers read the brand at a glance.

**What changed:** the badge is keyed by `data-brand={series.id}`:
- `brand-2990s` → house orange (`--c-orange` #E86B3A) text on cream — the 2990's brand orange.
- `brand-carres` → Carres red-orange **#D44210** text on cream (sampled from the Carres wordmark).
- `brand-happisleep` → **inverted**: purple **#6259B2** fill + yellow **#FCE84D** text (sampled from HappiSleep brand artwork).

**Note on brand colours:** #D44210 / #6259B2 / #FCE84D are **sub-brand** identity colours, intentionally outside the 2990's house palette (cream/orange/burnt/ink). This is the one sanctioned place they appear — scoped to the brand badge only. The "Don't change the brand colours" rule still holds everywhere else.

### §5 · Cost / Sell split + POS "Master Account" + QuickPick rework

**Approved on:** 2026-05-30 (Loo).
**Status:** Phases 1–4 done (incl. **Phase 4b** sofa selling drift-reject + the mfg custom-sofa **RM0 pricing fix**) on `feat/cost-sell-split` (not yet deployed). Pending: delivery-fee charging, QuickPick (Phase 5). See `COST-SELL-SPLIT-PLAN.md` (locked decisions D1–D8 + phased roadmap). **This deviation modifies §1**: the per-Model SELLING-price editor role moves off the Backend SKU Master onto the POS Master Account; Backend pricing becomes COST-only.

**What changes (vs current build / prototype):**
- **Backend Product Maintenance = COST only.** Its prices are treated as cost (the mfg server path already does this); they no longer surface as the POS selling price.
- **New POS-side "Master Account" role** (lives in `apps/pos`, reuses the existing `apps/pos/src/pages/Products.tsx` selling-editor prototype) owns **selling** prices: per-SKU base sell price, Combo Price, permanent free gifts (`included_addons` shape), and a per-SKU **POS on/off** toggle (new `pos_active`, distinct from the cost-side `mfg_products.status`). Master Account sees all SKUs, never sees cost.
- **The standalone Backend `/sku-master` page is removed** (it edits the orphaned retail `products` table; the live catalog uses `mfg_products`). Its unique features relocate per the plan (gifts→Master Account, photo→Product Maintenance, on/off→`pos_active`, stock→mfg Inventory). The retail `products` *table* is NOT dropped yet (still has lingering readers).
- **Combo Price = first-priority override.** Loo ruled **always use the Combo price** when a set matches (2026-05-30, Q2) — the former "applies only if cheaper" guard in `sofa-build.ts` was **removed**, so a matched Master-Account combo is the canonical price even if dearer than the à-la-carte sum.
- **QuickPick:** fixed presets → a central **base** (Master-Account-managed, with default sizes) **plus** a per-salesperson "Add to QuickPick" convenience layer. Supersedes the relevant part of the "Don't change the order step machine" note for the sofa Quick Pick screen only. ⚠️ Note: this relaxes the prototype's fixed-preset Quick Pick — change scoped to Quick Pick, not the step machine.
- **Server-side (production `/mfg-sales-orders`):** selling price is **recomputed from the Master Account store** and a client price that drifts **> 0.5% is REJECTED (HTTP 400)** per the CLAUDE.md non-negotiable — Loo's 2026-05-30 ruling (Q1), reversing the earlier "log-only" draft. **Scope:** mattress / bedframe / accessory / service price against `mfg_products.sell_price_sen`; **configured sofas** (the POS submits the cell layout) reprice via the shared `computeSofaSellingSen` — per-compartment sum from `sofaCompartmentMeta` + matched-Combo override, `base_model`-scoped — so the server matches the POS exactly (Phase 4b). Sofa lines with no cell layout (backend manual), custom lines (no sell price), and a client price of 0 ("not provided") are accepted, not rejected.

**Not changed:** the sofa configurator/CustomBuilder visuals + snap math (red line #2), brand tokens, Lucide icons, the cost engine / inventory / accounting stack (already built).

### §6 · One-shot custom compartments in the sofa palette

**Approved on:** 2026-06-08 (Loo sign-off).
**Status:** Implemented in `apps/pos/src/pages/CustomBuilder.tsx`.

**2026-06-08 — One-shot custom compartments in the sofa palette (Loo sign-off).** The POS sofa configurator palette (`CustomBuilder.tsx`) may render a Model's *activated one-shot* custom compartments as additional selectable options, synthesizing their spec from the base family (`findModule`) and reusing the base compartment's existing PNG/SVG (`representativeArtCode`). Scope: additive palette membership + art fallback only. No change to snap math, the 22 plan-view PNGs, drag handling, geometry, or visuals.

**What changed:**
- `representativeArtCode` added to the `@2990s/shared` import and used as the final fallback in `resolveModuleArtSrc` — custom codes (e.g. `1A(LHF)(SEAT)(EXTEND)(40CM)`) resolve to their base art key (`1A(LHF)`) rather than a 404 PNG path.
- After `customizerByNormId` is built, any normalised compartment codes that are not in the static `SOFA_MODULES` list are synthesized via `findModule` (which returns a `SofaModuleSpec` with base geometry and group). These synthesized specs are appended to `allModules` so they appear in their natural palette group.
- The existing `customizerByNormId.has(m.id)` membership gate already admits them — no change to the filter logic.

**Not changed:** snap math, the 22 plan-view PNGs, drag handling, geometry, canvas rendering, or any other part of `CustomBuilder.tsx`.

### §7 · Sales analysis chart ramp

- Sales analysis chart ramp (`--sa-c1..c5`, `--sa-unknown`) — scoped tints of the page accent for data-viz segments only; not for use outside `/sales-analysis`. (2026-07-14, pending Loo sign-off in the redesign PR — flagged in the PR description.)

### §8 · POS login — staff dropdown instead of the flat card grid

**Approved on:** 2026-08-01 (Loo).
**Supersedes:** §3 "Functional fidelity" → POS flow step 1, which reads *"Login — staff list → tap → 4-digit PIN pad."* The **staff list** half is replaced; the PIN pad half is unchanged.
**Why:** staff turn over — people leave, people join — so a flat grid of every account grows without bound, and it publishes the whole roster to anyone standing at the showroom counter.
**What changed** (`apps/pos/src/pages/LockScreen.tsx`):
- The 2-up `.staffList` card grid becomes a single closed control reading "Select your name". Tapping it opens a panel with a filter field and the same staff cards as rows (avatar + name + staff code, unchanged visually).
- The filter matches **name or staff code** — the code is the only thing that separates two staff sharing a first name.
- Selected state keeps the prototype's orange-ring treatment, now on the trigger.
**What deliberately did NOT change:**
- The PIN pad — 3×4 grid, `Clear` / `0` / delete row, shake-red on error — is untouched, and still **auto-submits on the 6th digit** (Loo chose this over an explicit "Log in" button: sales sign in many times a day and the extra tap is a tax).
- The pad does not move when the dropdown opens; the panel is absolutely positioned over the page, because the pad is muscle memory.
- Empty-roster and load-failure copy is unchanged.

### §9 · POS Catalog sidebar — an OPEX section below Maintain

**Status:** 2026-08-31, **pending Loo sign-off in the OPEX Commission PR** — flagged in the PR description.
**Why it is not simply another Maintain row:** the two sections are gated by
different systems, and merging them would make one of the two gates a lie.
`Maintain` keys off the POS role (`isGlobalCurator`). `OPEX ▸ Commission` keys off
the **Houzs permission key `scm.hr.read`**, which is what its API (`/api/scm/hr/*`)
actually enforces — Loo, asked directly: "跟 Houzs 权限键一致". Putting the link
under `Maintain` would show it to a super_admin who does not hold the key (the
page then 403s), and hide it from someone who does.
**What changed** (`apps/pos/src/pages/Catalog.tsx`):
- A new `.sideHeading` reading **OPEX**, below `Maintain` and above the Honest
  Pricing footer, holding one row: **Commission** (Lucide `Coins`, stroke 1.75).
- The section renders only when the signed-in user holds `scm.hr.read`; the route
  (`/opex/commission`) is guarded by `HrGate` on the same key, so a hand-typed URL
  cannot bypass the hide.
**What deliberately did NOT change:** the `Maintain` section, its four rows, its
role gate, the rail's order above it, or the footer.

**Amended 2026-08-31 — the period summary.** It shipped as eight
identically-sized tiles in two rows of four; Loo: *"太千篇一律，没有层次感了"*.
They are not eight independent numbers — both rows are part-to-whole
(`Products + Service + KPI item = Total revenue`;
`Commission + Override + KPI earned = Total payout`) — and the flat grid hid
exactly that. Now two cards, each with its total as the headline, a 6px
proportion bar, and the parts underneath with their share
(`components/opex/SummaryCard.tsx`).
- Tones are the EXISTING brand tokens — `--c-burnt` / `--c-beige` / `--c-orange`
  — not a new ramp (contrast §7, which needed `--sa-c1..c5`). Orange sits on the
  SMALLEST slice, so the accent still marks attention rather than filling area,
  and the bar is a thin rule, never a block.
- The payout card carries a 3px left rule in `--c-orange`: it holds the number
  that actually gets paid.
- A part that is not known renders "—" and is left OUT of the bar rather than
  drawn as zero — a zero-width segment reads as "sold none of this", which is a
  different statement. "…" while loading, so "not yet" and "cannot be derived"
  never look the same on a payroll screen.


---

## What NOT to do

### Phone adaptation approved · 24 September 2026

Loo explicitly requested the complete selling workflow on iPhone and Android, with mobile browser click testing and simulated order creation. Below 768px, the POS may replace tablet rails with category controls or sheets, use full-page long forms, compact product previews, and fixed safe-area configuration/checkout actions. The landscape-only guard and PWA orientation lock are removed. Tablet/desktop presentation, existing business rules, price calculations, module geometry/art, category restrictions, permissions and order transitions remain authoritative. Motion follows the existing timing with reduced-motion support. The dedicated `simulation` build uses fictional local fixtures and blocks external requests; no live order creation or production deployment is authorized by this work. This approval supersedes the older tablet-only layout constraints for phone widths only.

**Release approval · 25 September 2026:** Loo explicitly requested merging and deploying this mobile adaptation to the live POS, with tablets retaining their previous layout. This supersedes the earlier deployment restriction only; live test orders and payments remain prohibited. The phone Catalog uses five category icons and a full-width search below the logo. My Orders uses the approved B compact sales disclosures and A status tabs (Order placed / Proceed / Delivered). At widths of 768px and above, retain the original in-page search, step navigation, full KPI cards, three-lane order board and configurator layout. Simulation remains a separate build and must not enter the production bundle.

### Phone redesign approved · 27 December 2026

Loo drew and tuned 49 phone screens (canvas "2990 POS mobile UI") and asked for them to be built. Below 768px the POS follows those drawings: one compact header row with a back arrow and the page's title, and no step pill in the middle; no content under the camera or the bottom line; a voucher button beside Add to Cart that opens a small window; quantity, edit, delete and price on one row; a fixed total bar on the Cart page; the checkout steps as a trail; payment methods two by two; order details in four tabs; and phone screens for all nine Products tabs. In sofa Customize, on phones, a tap picks the whole sofa, Edit opens single modules, the Add module window stays open, and a new module joins the sofa's open end instead of landing in the middle of the room (this replaces the 9 June 2026 rule on phones only). Short helper sentences that the drawings leave out are removed on phones. Unchanged: every width from 768px up, prices and price checks, permissions, the seven checkout steps, snapping, module pictures, order rules, and the floating order button on the Catalog.

Things that look like improvements but aren't:

- ❌ Don't substitute `shadcn/ui` or `Radix UI` components for the prototype's hand-built ones. The prototype's components match the brand spec; library defaults don't.
- ❌ Don't switch from CSS modules / vanilla CSS with tokens to **Tailwind**. The brand uses warm semantic tokens (`--c-cream`, `--fg-muted`) that Tailwind's design tokens don't map to. Mixing two systems creates drift.
- ❌ Don't replace Lucide icons with another icon set. Brand spec mandates Lucide rounded with stroke 1.75.
- ❌ Don't add gradients, glass effects, frosted backdrops, animated noise, neon glows, or any "modern AI app" decoration. The brand is flat and paper-like.
- ❌ Don't add emojis. Anywhere. Use Lucide.
- ❌ Don't change the order step machine (catalog → configurator → cart → customer → payment → signature → confirmed) to consolidate steps "for fewer screens". Each step exists for a reason.
- ❌ Don't replace the PIN pad with email login for sales staff. Counter switching is tap-and-go; full auth is for coordinators only.
- ❌ Don't replace the floating `cart-fab` with a sticky bottom bar or top bar. The fab is intentional — it doesn't compete with the catalog grid.
- ❌ Don't redesign the sofa configurator. Resist hard. The current design is the result of multiple Loo design reviews. (see "Sofa configurator — extra detail" above)
- ❌ Don't change the brand colors. `#FFF9EB` cream, `#E86B3A` orange, `#A6471E` burnt, `#221F20` ink. Use the CSS variables.

---

## How to flag a needed deviation

If you, the implementing dev/AI, believe a prototype behaviour should change for a real engineering reason (browser limitation, accessibility, performance, etc):

1. **Don't silently change it.** Don't even change it "temporarily."
2. Open a PR with the prototype unchanged but the production app showing your proposed alternative.
3. Tag Loo for review.
4. If approved, update **this document's "Approved deviations" section** with date, reason, scope.
5. THEN make the change.

The prototype always reflects current spec. If a change is approved but the prototype isn't updated to match, the next port-from-prototype session will silently regress it.

---

## How to use the prototype

- **POS app:** `open prototype/index.html` in any modern browser. Works offline. Login PINs are visible as hints (1234, 2345, 3456, 4567 — staff-specific).
- **Backend portal:** `open prototype/backend.html`. Logs in directly as Mei Lin (Coordinator).
- **Live order flow test:** open both at once. Place an order in POS → it appears in Backend's Dashboard within 200ms (via `localStorage` bridge in prototype; production uses Supabase Realtime).
- **Inspect the CSS:** `prototype/pos-styles.css` and `prototype/backend-styles.css` are the visual source of truth. Grep for any class name you encounter.
- **Inspect the data shape:** `prototype/pos-data.jsx` (categories, products with pricing, addons, staff) and `prototype/order-bridge.jsx` (order payload) define the API contract.

---

## Typography, Color & Format Standard (locked 2026-05-29)

Loo signed off: **accent colour stays orange**; fonts + sizes stay as the
existing tokens. This section is the single reference — every page must use
these tokens, never hard-coded fonts/sizes/hex. Tokens live in
`packages/design-system/src/tokens.css`.

### Fonts — NATIVE SYSTEM FONT (Loo 2026-05-29: serif strained the eyes)
The backend ERP uses the OS system font (Segoe UI on Windows, SF on macOS) for
titles, body, and buttons — all three tokens resolve to `--font-system`.
| Role | Token | Family |
|---|---|---|
| Page/section titles, KPI numbers | `--font-title` | system-ui (Segoe UI / SF) |
| Body, tables, inputs, labels | `--font-sans` | system-ui |
| Buttons, chips, tabs, eyebrow labels | `--font-button` | system-ui |
| Codes / SKUs / monospace cells | `--font-mono` | JetBrains Mono / system mono |
| 2990S wordmark only | `--font-mark` | Archivo (unchanged) |

### Type scale (use the token, not px)
- Page title `--fs-20` bold · subtitle `--fs-12` muted
- Section heading `--fs-14` semibold
- Table header `--fs-11` uppercase tracked, muted · body cell `--fs-13`
- Caption / hint `--fs-11`–`--fs-12` muted
- Weights: `--w-medium 500` · `--w-semibold 600` · `--w-bold 700`

### Colour
- Ink (body): `--c-ink` #221F20 · muted: `--fg-muted` #5C5455
- **Accent: `--c-orange` #E86B3A — accent ONLY** (CTAs, active state, shortage/warn). Never large fills.
- Surfaces: `--c-paper` (cards) on `--c-cream` (page). Lines: `--line` / `--line-strong`.
- Status: green = healthy/stock, blue = info/PO, orange = warn/shortage, red = error.

### Numbers & dates — ALWAYS via `@2990s/shared`
- Money (display): `fmtRM` / `fmtMoney`. Editing: `<MoneyInput>` (`components/MoneyInput.tsx`) — never a raw `<input type="number">`.
- Date: `fmtDate` → "4 May 2026" · `fmtDateOrDash` (→ "—" when null) · `fmtDateTime` → "4 May 2026, 11:20 AM". No ad-hoc `toLocaleDateString`.
- Phone: `formatPhone` (`@2990s/shared/phone`).

### Page frame
- Every page: `Breadcrumbs` (in Topbar) → title (`--fs-20` / title font) → subtitle (`--fs-12` / muted) → actions (right). Global Ctrl/Cmd+K palette always available.
- Empty/zero states show **"—"** + a short reason, never a bare `0.0%`.

*Rollout: new pages conform now; existing pages are swept onto these
helpers/components round by round (date helpers + a shared PageHeader).*

---

*This document is a living contract. Update the Approved deviations section every time Loo signs off on a change. Do not delete entries — they are the audit trail.*

*Maintainer: Loo (Chairman, HOUZS Venture). Implementer: Claude Code (or whichever AI/dev is doing the build).*
