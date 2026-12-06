# Restaurant QR Loyalty — Design Spec v1.3 (v1.0 + §10 redesign + §11 staff stamp lookup + §12 Google Wallet card)

Owner: ui/ux designer · 2026-11-26 · Stack: Vite React + TS + Tailwind + shadcn/Radix.
All restaurant branding, copy and offers marked **[PH]** are placeholders. No real photos; the logo is a text wordmark placeholder.

## 0. Direction (one sentence)
**Warm bistro, zero friction.** The customer side feels like the restaurant's own warm, appetising page and gets them from scan to code in under 30 seconds on one screen. The staff side is a calm, neutral shadcn tool with the restaurant's colour used only as an accent, so the one product can be sold to any restaurant.

## 1. Sitemap
**Customer (public, no login)** at `/r/:slug`
- `/r/:slug`: landing with the form on the same screen.
- `/r/:slug/reward/:token`: the reward code screen. The token is saved in localStorage so a revisit reopens it.
- `/r/:slug` when the offer is off shows the "offer ended" state.

**Staff (login)** at `/admin`
- `/admin/login`
- `/admin/redeem`: the default after login, because waiters use this most.
- `/admin/contacts`
- `/admin/campaigns` and `/admin/campaigns/new` · `/admin/campaigns/:id`
- `/admin/qr`: printable table card.
- `/admin/settings`: restaurant name, logo, brand colour, reward text.

## 2. Tokens

### Brand (per restaurant, overridable: CSS vars on `:root[data-restaurant]`)
| token | default hex | use |
|---|---|---|
| `--brand` | `#B83A22` tomato [PH] | customer CTA, QR card band, staff accent |
| `--brand-fg` | `#FFFFFF` | text on brand (5.7:1) |
| `--brand-soft` | `#F8E3DC` | brand-tinted surfaces |

The settings page checks the brand colour against white text and refuses anything below 4.5:1 ("Too light for white text, pick a darker shade").

### Neutral (fixed)
| token | hex | use |
|---|---|---|
| `--bg` | `#FFF8EF` | customer page bg (cream) |
| `--surface` | `#FFFFFF` | cards, inputs |
| `--ink` | `#2B1D16` | text (15.4:1 on cream) |
| `--ink-muted` | `#6B5B52` | secondary text (6.1:1) |
| `--line` | `#EADFD3` | borders, dividers |
| `--gold` | `#F2C14E` | reward ticket accent; text on it is `--ink` |
| `--olive` | `#4F5D2F` | "consented" badge, success-ish accents |
| `--success` | `#1E7A46` | valid code, redeemed |
| `--warning` | `#B45309` | already used |
| `--danger` | `#B42318` | errors, not found (always shown with an icon + text, never colour alone) |

The staff app uses the shadcn `stone` neutral scale with `--primary = --ink`, so its buttons are espresso, not tomato. The brand colour shows up only on the active nav item and the logo there.

### Type
- **Headings:** Bricolage Grotesque 600/700, self-hosted woff2 with latin + latin-ext (Albanian ë/ç).
- **Body/UI:** Inter 400/500/600.
- **Reward code:** JetBrains Mono 700 with `tracking-[0.2em]`.
- Scale: `text-sm` 14, `text-base` 16 (inputs never below 16, so iOS doesn't zoom), `text-lg` 18, `text-2xl` 24, `text-4xl` 36, and the reward code at 40/48.

### Spacing / shape
- Spacing uses the Tailwind 4px scale. The customer page uses `px-5`, and sections use `gap-6`.
- Radius: cards `rounded-2xl`, inputs and buttons `rounded-xl`, badges `rounded-full`.
- Tap targets are at least 44px. Customer inputs are `h-12` and the primary CTA is `h-14`.
- Shadow: only `shadow-sm` on cards. The reward ticket gets `shadow-lg`.

## 3. Customer flow

```mermaid
flowchart LR
  A[Scan QR] --> B[Landing + form]
  B -->|submit ok| C[Reward code]
  B -->|phone already claimed| C2[Your existing code / already used]
  C -->|waiter redeems| D[Redeemed ✓ live]
```

### 3.1 Landing + form (`/r/:slug`), mobile first, max-w `md` centred on desktop
From top to bottom on one scroll, with the form starting above the fold on a 390×844 screen:
1. **Header** `h-14`: restaurant wordmark [PH] "Trattoria [PH]", centred. No nav.
2. **Offer block:**
   - eyebrow `text-sm` `--brand` "Welcome to [PH] Trattoria";
   - H1 `text-4xl` "Your first appetizer is on us" [PH];
   - one line `--ink-muted` "Leave your details and show the code to your waiter. Takes 20 seconds."
   - **Superseded by §10.1:** the header and offer block now sit inside a photo hero.
3. **Form card** (`bg-surface rounded-2xl p-5`, label above each field):
   | field | control | rules |
   |---|---|---|
   | Name | Input `autocomplete="given-name"` | required, 1–60 |
   | Phone | country Select (default 🇦🇱 +355) + Input `type="tel" inputmode="tel" autocomplete="tel"` | required, valid E.164; this is the one-reward-per-person key |
   | Email (optional) | Input `type="email" autocomplete="email"`, label "Email (optional)" | optional; format checked only if something was typed ("That email doesn't look right"); empty is sent as `null`, never `""` |
   | Birthday (optional) | two Selects, **Day** and **Month**, with no year | helper "So we can treat you on your birthday" |
   | Marketing consent | Checkbox, **unticked by default**, 24px box inside a `min-h-11` (44px) row; the whole row incl. label text is the `<label>`, tappable | label: "Send me offers from [PH] Trattoria by message or email. I can stop anytime." |
   - Under the CTA, in `text-xs` `--ink-muted`: "Your free appetizer doesn't depend on the box above. [Privacy notice] [PH]". The reward never requires consent, and the UI must make that obvious.
   - **CTA** full width `h-14 bg-brand text-brand-fg rounded-xl text-lg font-semibold`, labelled "Get my free appetizer" [PH].
4. **Footer** `text-xs`: "Powered by [PH product name]".

**Form states**
- Validation runs on blur and on submit. Errors show under the field in `--danger` `text-sm` with an AlertCircle icon, the field gets an `aria-invalid` red border, and focus jumps to the first error.
- Submitting: the CTA shows a spinner and the label "Getting your code…", and is disabled. Double-submit is blocked.
- Already claimed, **same device** (the original reward token is in localStorage): go straight to their full reward screen with the banner "Welcome back, you already have a reward" (or the redeemed/expired state).
- Already claimed, **any other device**: the **"Already claimed" card** (see 3.3). The full code is never shown there.
- Network/server error: an inline Alert above the CTA saying "Couldn't connect. Check your signal and try again." with a `Try again` button. Field values are kept.
- Rate-limited: "Too many tries, wait a minute and try again."
- Offer ended or restaurant inactive: the form is replaced with a card "This offer has ended. Thanks for visiting [PH] Trattoria."

### 3.2 Reward screen (`/r/:slug/reward/:token`)
- A **ticket card**, centred: a `--gold` top band with the text "FREE APPETIZER" [PH], a white body, and a perforated edge (a dashed divider with half-circle notches).
  - Line `text-lg` "Hi {name}, show this to your waiter"
  - **Code** `AB7K2Q`: JetBrains Mono 48px, 6 chars from `A–Z2–9` without 0/O/1/I. A `aria-label` spells it out.
  - **Live proof strip:** today's date + a ticking clock `HH:MM:SS` + a slow 3s shimmer across the ticket. This lets a waiter tell a live screen from a screenshot, and it's off under reduced motion while the clock still ticks.
  - Terms `text-xs`: "One per person · valid [PH: today / 30 days] · dine-in only [PH]"
- Below: "Keep this page open, or come back to this link anytime." with a `Copy link` button.
- **Redeemed state** (poll every 5s while visible, or on focus): the band turns `--success` with "ENJOYED ✓", the code gets struck through at 0.5 opacity, and the line says "Redeemed today at 19:42". It's announced via aria-live.
- **Expired:** the band turns `--ink-muted` with "EXPIRED" and the copy "This reward expired on {date}."
- Brightness hint: none, because we can't control it, and the code is large and high contrast anyway.

### 3.3 Already claimed (other device)
- Same cream page, a card with no gold ticket (so it can't be mistaken for a valid reward):
  - Icon TicketCheck in `--ink-muted`, H2 "You've already claimed this, {firstName}"
  - Masked code in mono `text-2xl` `--ink-muted`: `•••• K7` (last 2 chars only), plus a status word: "Not used yet" / "Used" / "Expired"
  - Body: "Open the page on the phone you claimed with, or ask your waiter. They can find your reward with your phone number."
- No retry CTA and no way to reveal the code. `data-testid="claim-already"`.

## 4. Staff app

### 4.1 Shell
- **Phone (<768):** a top bar `h-14` with the restaurant name and avatar menu (Settings, Log out), and a **bottom tab bar** `h-16` with 4 tabs: Redeem (TicketCheck) · Contacts (Users) · Campaigns (Megaphone) · QR card (QrCode). The active tab is `--brand` with a label always visible.
- **Desktop (≥1024):** a left sidebar `w-60` with the same items + Settings at the bottom, and content `max-w-5xl` with `p-8`.
- Every page header has an H1 `text-2xl` plus a one-line description in `--ink-muted`.

### 4.2 Login (`/admin/login`)
- A centred card `max-w-sm` with the wordmark, Email, Password (with a show/hide eye button), and a full-width `Log in` button.
- Errors:
  - wrong credentials: one generic message, "Email or password is wrong";
  - rate-limited: "Too many attempts. Try again in a few minutes."
- No sign-up. Accounts are made by us. "Forgot password?" shows the text "Ask [PH company] to reset it" (no email flow in v1).
- Session expired mid-use: redirect to login with the toast "You were logged out, log in again". Any unsaved campaign draft is kept in localStorage and restored.

### 4.3 Redeem (`/admin/redeem`), the waiter's main screen
- Big **6-box code input** (shadcn `InputOTP`, `h-14 w-12` boxes, mono 28px). Auto-uppercases and autofocuses, `inputmode="text" autocapitalize="characters"`. The code alphabet has no 0/O/1/I, so typing one shows "That character isn't used in codes".
- It submits automatically when 6 chars are entered, and there's also a `Check code` button.
- **Result card** (replaces the hint below the input):
  - **Valid:** `--success` left border 4px + a CheckCircle, then "Valid · {name}", "Claimed {relative time}", and a primary `Mark as used` button (`h-12`, full width on phone). Then:
    - **Done:** a big success state "Redeemed ✓ · {name}" + `Redeem another` (it also auto-resets after 6s).
  - **Already used:** `--warning` + an AlertTriangle, then "Already used {date, time} by {staff name}". There's no action.
  - **Not found:** `--danger` + an XCircle, then "No reward with that code. Check the letters with the guest." The input is kept and selected for retyping.
  - **Expired:** neutral, "Expired on {date}".
- There's no undo of a redeem in v1, so a confirm isn't needed either. It's one tap because the waiter is standing at the table. An admin-only "Undo redeem" lives in the contact detail.
- **Find by phone** (text link under the code input): a phone Input → shows the matching guest's reward as the same Result card, so a guest on a new phone can still be served. Staff only, rate-limited.
- Camera scanning is **not in v1**, because typing 6 chars is fast and avoids camera permissions.

### 4.4 Contacts (`/admin/contacts`)
- Toolbar:
  - search Input "Search name, phone or email" (debounce 300ms);
  - filter Selects for **Consent** (All / Consented / Not consented) and **Reward** (All / Not used / Used / Expired);
  - `Export CSV` (outline, Download icon), right-aligned.
- **Desktop:** a shadcn Table with columns Name · Phone · Email · Birthday (`12 Mar`) · Consent (an olive "Yes" badge or a muted "No") · Reward (badge) · Joined (date). Sort by Joined (default, newest) or by Name. Pagination 50 per page.
- **Phone:** a card list, with the name in bold and the reward badge on the right, then phone · joined, then the consent badge.
- **Row/card click** opens a Sheet (right on desktop, bottom on phone) with all fields, the reward code + status + history, and, for admins only, `Undo redeem` (AlertDialog: "Mark this reward as not used?").
- **Export:** exports the **current filter + search** and the button label says the count, "Export 128 contacts". The CSV includes a consent column and a consent timestamp. When the filter isn't "Consented", a small note shows under the button: "Includes people who didn't agree to marketing, so don't message them."
- **States:**
  - Empty (no contacts yet): an illustration placeholder + "No guests yet. Print your QR card to start." + `Go to QR card`.
  - No search results: "No one matches "{q}"." + `Clear search`.
  - Loading: 8 skeleton rows.
  - Error: an Alert with `Retry`.

### 4.5 QR card (`/admin/qr`)
- **Phone:** stacked; **desktop:** two columns, options on the left `w-80` and the live preview on the right.
- **Options:**
  - Headline (default "Scan for a free appetizer" [PH], max 40);
  - Small line (default "No app needed · 20 seconds", max 50);
  - Show logo (Switch);
  - Size: ToggleGroup **A6 card** (105×148mm, default) · **A5** · **Table tent** (A5 folded, two faces).
- **Card design:**
  - a `--brand` top band with the wordmark;
  - the headline in Bricolage `text-3xl` (for print, use pt sizes from §6);
  - a **QR at least 40mm**, black on white with a 4-module quiet zone and error correction M;
  - the short URL under the QR in mono `text-xs` (e.g. `[PH-domain]/r/trattoria`);
  - the small line.
  - Corners `rounded-2xl` in preview only, since print has no rounding guarantee.
- **Actions:**
  - `Print` (primary): a print stylesheet that hides the app chrome and sets `@page` to the chosen size;
  - `Download PNG` (300 dpi) and `Download PDF`;
  - `Copy link`.
- The preview shows a "Test it: scan with your phone" hint. The URL must point to this restaurant's slug.

### 4.6 Campaigns (`/admin/campaigns`)
- A **list** with rows: name · audience · status badge · updated. Statuses in v1:
  - **Draft** (muted);
  - **Ready** (olive). It's saved and complete, but sending isn't connected.
  - There's **no "Sent" status in v1**.
- The empty state says "No campaigns yet. Write your first promo." + `New campaign`.
- **New/edit** (on desktop, the form is on the left and the preview on the right; on phone, the preview sits under the form):
  - Name (internal, e.g. "Monday BOGO") [PH]
  - **Message** Textarea, 5 rows. The counter reads "92 / 160 characters", turning amber over 160 with "May be split into 2 messages" (provider-neutral wording). An insert chip, `{first name}`, adds a placeholder token.
  - **Audience** RadioGroup (cards, each one 44px+):
    - "Everyone who agreed to offers": its live count "38 people";
    - "Birthdays this week": its count, plus the date range "Mon 23 – Sun 29 Nov".
    - The helper under it is always visible: "Only guests who ticked the offers box are ever included." Both audiences are consent-only. There's no way to pick non-consented people.
  - **Preview:** a phone-style message bubble on a light grey thread with the sample name "Ana" [PH] filled into `{first name}` and the restaurant name as the sender. It's a generic bubble, not styled as WhatsApp or iMessage.
  - **Footer:** `Save draft` (outline) · **`Send`, disabled**, with its label replaced by "Sending not connected yet" and a Plug icon. A tooltip or tap note says "We'll turn this on once we pick WhatsApp or SMS." A small `Copy message` link sits next to it so staff can still use the text by hand.
  - Leaving with unsaved edits: an AlertDialog "Discard changes?". Drafts also autosave to localStorage.
  - Audience count 0: the warning "No one in this audience yet", while saving still works.

### 4.7 Settings (`/admin/settings`)
- Restaurant name, slug (read-only with copy), logo upload (**v2, not in v1**: the text wordmark is used for now; when it comes back: PNG/SVG, max 1 MB, preview), brand colour (a hex input + swatch + the contrast check from §2), reward text (headline + terms), and an offer **On/Off** Switch.
- Saving gives the toast "Saved". Errors show inline.

## 5. Components (shadcn)
Button, Input, Label, Checkbox, Select, InputOTP, Card, Badge, Table, Sheet, Dialog/AlertDialog, Tabs/ToggleGroup, RadioGroup, Switch, Textarea, Tooltip, Toast (sonner), Skeleton, Alert, DropdownMenu, plus custom: `RewardTicket`, `QrCardPreview`, `MessagePreview`, `BottomTabBar`, `ResultCard`.

## 6. Print sizes (QR card)
At A6:
- headline 22pt Bricolage 700;
- small line 10pt Inter;
- URL 8pt mono;
- QR 45mm;
- brand band 18mm tall.

Colours print as solid fills, so set `print-color-adjust: exact`.

## 7. Accessibility + must-haves
- All text is at least 4.5:1, and every pair above was checked.
- Status is never shown by colour alone: every badge or result has an icon + a word.
- Focus ring is `ring-2 ring-offset-2` in `--ink` on cream and in `--brand` in staff.
- Customer page: no layout shift when errors appear (reserve `min-h-5` under fields), and no cookie banner unless the law owner says so.
- `prefers-reduced-motion` disables the shimmer and transitions.
- The customer page language is set per restaurant (`lang="sq"` or `en`). Copy keys are kept so Albanian strings can drop in. [PH] English copy for now.

## 8. Edge cases (for qa)
| case | behaviour |
|---|---|
| Same phone submits again | Show their existing reward (unused/used/expired), never a second code |
| Same email, different phone | Treated as the same guest (match on normalised phone **or** email) → show their existing reward |
| Same number, other format (`069…` vs `+35569…`) | Server normalises to `+355…`; same guest |
| Leaves the reward page and comes back | localStorage token reopens it; re-entering the phone on another device shows the masked "Already claimed" card, never the full code |
| Waiter redeems while the guest is looking | The guest screen flips to "Enjoyed ✓" within 5s |
| Two waiters redeem the same code at once | The second gets "Already used … by {first waiter}" |
| Offer switched off | The landing shows "offer ended"; existing unused codes still redeem until expiry [PH rule] |
| Session expires mid-redeem | Redirect to login, then return to `/admin/redeem` |
| Campaign Send tapped | Nothing sends; it's disabled with "Sending not connected yet" |

## 8b. Team decisions folded in (2026-11-26)
- **Phone is required**; matching is on normalised phone or email; a repeat claim shows the existing code, never a new one.
- **Birthdays this week** = Mon–Sun in Europe/Tirane; Feb 29 counts as Feb 28 in non-leap years. The audience card shows the exact range ("Mon 23 – Sun 29 Nov").
- **`noindex`** on `/r/:slug`, the reward page and all `/admin` pages.
- **Landing is its own chunk, under ~100 KB JS gzipped.** That's why the landing has no photos, no QR library, no table/chart code; fonts on the landing are only Bricolage 700 + Inter 400/600 (JetBrains Mono loads only on the reward screen, preload it after submit).
- Every field has a visible `<label>` (no placeholder-as-label), errors sit directly under their field with `aria-describedby`.
- **Repeat claim from another device** (no matching `deviceToken`): masked "Already claimed" card, `•••• N9`, never the full code. See §3.3. Status poll returns only unused/used/expired.
- Another restaurant's code in Redeem shows the same "No reward with that code" (back end returns 404).

## 8c. QA round 1 calls (2026-11-26)
- Birthday error copy, one line at 390: **"Pick day and month, or neither"**. All field errors stay one line; reserve `min-h-5` under each field.
- CTA above the fold on 390×844, without shrinking targets: header `h-14`→`h-12`, offer block `gap-6`→`gap-3`, H1 `text-4xl`→`text-3xl` (`leading-tight`) on <400px, form card `p-5`→`p-4` with `gap-4` between fields, and drop the subline under the H1 to one line ("Show the code to your waiter. 20 seconds."). Inputs stay `h-12`, CTA stays `h-14`, checkbox row stays 44px.
- Campaign status badges always get an icon: Draft = `PencilLine`, Ready = `CheckCircle2`, Not sent = `PlugZap`.
- Landing H1 and CTA use the restaurant's reward copy: H1 "{rewardTitle} on us" if it fits on 2 lines, otherwise just "{rewardTitle}"; CTA "Get my {rewardTitle lowercased}" fallback "Claim my reward".
- 404 page: cream bg, H1 "Nothing here", body "This page doesn't exist. If you scanned a table card, ask your waiter.", no links to staff.

## 9. Open for Drini (non-blocking, placeholders for now)
Placeholders still waiting on Drini:
- product name;
- the first restaurant's name, logo and colour;
- the reward wording and expiry rule;
- the privacy notice text and who writes it (legal, not design);
- **which of the 5 themes (§10)** to keep, and whether each restaurant can tint it with its own brand colour;
- the restaurant's own hero photo (the stock ones are [PH]);
- **stamp card (§11):** how many stamps fill a card (5 is a [PH]) and what the full-card reward is.


## 10. Redesign v1.1: photo hero + 5 themes (2026-11-26)
Drini didn't like the v1 look. This section **overrides §2 tokens, type and shape** wherever they clash. Everything else (flows, states, copy, a11y) stays.

### 10.1 Customer hero (`/r/:slug`)
Layout, phone first (390×844):
```
┌ hero  h-[260px] sm:h-[340px]  relative overflow-hidden ┐
│  <img> absolute inset-0 object-cover                    │
│  overlay  bg-gradient-to-t from-black/80 via-black/55 to-black/25
│  header h-12: wordmark, white, centred                  │
│  …                                                      │
│  eyebrow text-sm white/85 · H1 white (theme heading font)│
│                                   photo credit 11px  ↘  │
└─────────────────────────────────────────────────────────┘
 form card  -mt-6 relative z-10  (card overlaps the photo by 24px)
```
- The header and the offer block (eyebrow, H1, the one-line subline) move **into** the hero, pinned to the bottom with `absolute inset-x-0 bottom-0 px-5 pb-10` (the `pb-10` leaves room for the card overlap). The subline is `text-white/85`.
- **Overlay rule:** wherever text sits, the overlay is at least `black/55`. Worst case (white text over a pure-white pixel) is then 4.7:1. Don't lighten it per theme.
- **Image:** `<img>` with `srcset="/hero/{theme}-800.webp 800w, /hero/{theme}-1600.webp 1600w" sizes="(min-width: 768px) 768px, 100vw" width="1600" height="1000"`, `fetchpriority="high"`, `decoding="async"`, **not lazy** (it's the LCP). The hero box has a fixed height, so there's no layout shift. Rustic's large file is `rustic-1280.webp` with a `1280w` descriptor. `alt=""`, because the photo is decorative and the H1 carries the meaning.
- **Desktop:** the hero is full-bleed at the top, `h-[340px]`; content stays `max-w-md` centred, as in v1.
- **Credit:** bottom-right inside the hero, just above the card overlap: `absolute right-2 bottom-7 py-1 text-[11px] text-white/70`. It reads "Photo: {name} / Pexels" and links to the photo page (`target="_blank" rel="noopener"`).
- Every hero photo is a **[PH] stock placeholder** until the restaurant sends its own. Each is free under the Pexels licence, with no people in frame (checked).
- Files (already cropped to 8:5 and compressed, total 21–68 KB on phone): `/workspace/restaurant-loyalty-design/hero/` on the shared computer. Copy them to `client/public/hero/`.

| theme | photo | credit | page | phone / desktop |
|---|---|---|---|---|
| trattoria | spaghetti al pomodoro, wood table | Cristian Mihaila | https://www.pexels.com/photo/spaghetti-on-plate-11653569/ | 37 / 90 KB |
| minimal | empty dining room, pendant lights | Wender Junior Souza Vieira | https://www.pexels.com/photo/empty-restaurant-interior-6429597/ | 21 / 72 KB |
| luxe | plated dish on black stoneware | Rachel Claire | https://www.pexels.com/photo/gourmet-on-a-black-earthenware-5865244/ | 25 / 63 KB |
| cafe | dessert + coffee by a sunny window | Amine Kübranur Çakıroğlu | https://www.pexels.com/photo/cozy-cafe-scene-with-dessert-and-coffee-by-window-38975923/ | 26 / 60 KB |
| rustic | beamed dining room with a fireplace | Maria Orlova | https://www.pexels.com/photo/banquet-tables-in-restaurant-with-shiny-fireplace-4915622/ | 67 / 153 KB |

- The reward screen (`/reward/:token`) and the staff app get **no** photo. They just pick up the theme.

### 10.2 Theming mechanics
- Every theme is a block of shadcn CSS variables on `html[data-theme="<id>"]`, in `client/src/styles/themes.css`. Switching sets one attribute, so it's instant, with no reload and no re-render.
- **v1 token names are aliased** so nothing in §3–§4 needs re-speccing: `--brand: var(--primary)`, `--brand-fg: var(--primary-foreground)`, `--bg: var(--background)`, `--surface: var(--card)`, `--ink: var(--foreground)`, `--ink-muted: var(--muted-foreground)`, `--line: var(--border)`, `--gold: var(--ticket)`.
- New variables beyond stock shadcn: `--ticket` / `--ticket-foreground` (reward-ticket band), `--success`, `--warning`, `--font-heading`, `--font-body`, `--btn-radius`, `--btn-case`, `--btn-tracking`, `--btn-shadow`.
- Tailwind: map `fontFamily.heading = var(--font-heading)` and `fontFamily.sans = var(--font-body)`. Radius comes from `--radius`: `rounded-lg = var(--radius)`, `md = calc(var(--radius) - 2px)`, `sm = calc(var(--radius) - 4px)`, as stock shadcn does. Cards use `rounded-[calc(var(--radius)+4px)]`.
- **Buttons:** the shadcn `Button` default variant reads `rounded-[var(--btn-radius)] [text-transform:var(--btn-case)] tracking-[var(--btn-tracking)] shadow-[var(--btn-shadow)]`. One component, five looks, no per-theme JSX.
- **Per-restaurant brand colour:** while the demo switcher is on, the **theme wins** and `data-restaurant` overrides are ignored, so Drini compares themes rather than the pizzeria's green. Whether restaurants get to tint the picked theme is an open question in §9.
- **Reward code** stays JetBrains Mono in every theme, because it has to read clearly.
- **Fonts:** all from @fontsource (versions checked as `5.3.0`), self-hosted, latin + latin-ext only, at most 3 weights per theme. Each theme's `@fontsource` imports live in its own `themes/<id>.fonts.css`, loaded with `import()` when that theme is applied, so the landing page only downloads the active theme's fonts. The landing JS budget (under 100 KB gzipped) is unchanged, and the font budget per theme is at most 80 KB. Fallback stacks: `ui-serif, Georgia, serif` for serifs and `ui-sans-serif, system-ui, sans-serif` for sans.

### 10.3 The five themes
Contrast was checked by script: every text/background pair below is at least 4.5:1, and the lowest is cafe's primary text on its background at 4.92.

**1. Trattoria** (`trattoria`, **default**): warm, family Italian. Tomato, basil and cream.
- Fonts: **DM Serif Display** 400 (headings), **DM Sans** 400/600 (body).
- Radius: `--radius: 0.75rem`.
- Button: solid tomato, `--btn-radius: 0.75rem`, normal case, `font-semibold`; on hover `brightness-95`.
- Signature: H1 in the serif at `text-4xl` (`text-3xl` below 400px); the ticket band is basil green.

**2. Minimal** (`minimal`): Scandinavian modern. Black, white and one blue.
- Fonts: **Manrope** 400/600/800 (one family for everything; headings at 800 with `tracking-tight`).
- Radius: `--radius: 0.25rem`.
- Button: black, square-ish `--btn-radius: 0.25rem`, normal case, with a trailing `ArrowRight` icon (`size-4`); on hover `bg-neutral-800`, and the arrow does `translate-x-0.5`.
- Signature: no shadows anywhere (`--btn-shadow: none`, cards get `border` only); the ticket band is electric blue.

**3. Dark luxe** (`luxe`): fine dining at night. Near-black and champagne gold.
- Fonts: **Cormorant Garamond** 600 (headings, one size up: H1 `text-5xl`, `text-4xl` below 400px), **Jost** 400/500 (body).
- Radius: `--radius: 0.125rem`.
- Button: solid gold with dark text, `--btn-radius: 0.125rem`, `--btn-case: uppercase`, `--btn-tracking: 0.2em`, `text-sm font-medium`; the secondary button is a gold outline. On hover, the solid button gets a gold `ring-1 ring-offset-2 ring-offset-background`.
- Signature: the only dark theme (the staff app too); 1px gold hairlines (`border-primary/30`) instead of shadows.

**4. Bright cafe** (`cafe`): brunch spot. Butter yellow, burnt orange and teal.
- Fonts: **Fredoka** 600 (headings), **Nunito** 400/700 (body).
- Radius: `--radius: 1.25rem`.
- Button: `--btn-radius: 9999px` (pill), burnt orange, chunky press shadow `--btn-shadow: 0 4px 0 #9A3412`; on `active:` it does `translate-y-1 shadow-none`.
- Signature: the softest theme; badges are pills in `secondary` (butter yellow); the ticket band is teal.

**5. Rustic bistro** (`rustic`): farmhouse/bistro. Kraft paper, olive and rust.
- Fonts: **Bitter** 600/700 (slab headings), **Karla** 400/600 (body).
- Radius: `--radius: 0.5rem`.
- Button: solid olive, `--btn-radius: 0.375rem`, normal case, with an inset hairline `--btn-shadow: inset 0 0 0 1px rgb(255 255 255 / .18), 0 1px 0 rgb(0 0 0 / .15)`, which looks stamped.
- Signature: cards on `--card` paper with `border-dashed` dividers (this matches the ticket's perforation); the ticket band is rust.

Palette (hex; shadcn names, so drop these straight into `themes.css`; front end converts them to HSL if the config uses `hsl(var(--x))`):

| var | trattoria | minimal | luxe | cafe | rustic |
|---|---|---|---|---|---|
| `--background` | `#FBF6EC` | `#FFFFFF` | `#0E0D0B` | `#FFF9E8` | `#F1E9DA` |
| `--foreground` | `#2A1A12` | `#0A0A0A` | `#F3EDE2` | `#2B2118` | `#2E2A22` |
| `--card` | `#FFFFFF` | `#FFFFFF` | `#181613` | `#FFFFFF` | `#FAF5EC` |
| `--card-foreground` | `#2A1A12` | `#0A0A0A` | `#F3EDE2` | `#2B2118` | `#2E2A22` |
| `--popover` | `#FFFFFF` | `#FFFFFF` | `#181613` | `#FFFFFF` | `#FAF5EC` |
| `--primary` | `#A4261C` | `#0A0A0A` | `#C9A45C` | `#C2410C` | `#4A5D3A` |
| `--primary-foreground` | `#FFFFFF` | `#FFFFFF` | `#0E0D0B` | `#FFFFFF` | `#FFFFFF` |
| `--secondary` | `#E6EEDD` | `#F4F4F5` | `#24211C` | `#FDE68A` | `#E3D5BC` |
| `--secondary-foreground` | `#2F4A22` | `#0A0A0A` | `#F3EDE2` | `#422006` | `#3B2F20` |
| `--muted` | `#F3EBDC` | `#F4F4F5` | `#1F1C18` | `#FDF2D0` | `#E9DFCC` |
| `--muted-foreground` | `#6A5646` | `#5F5F66` | `#A79F92` | `#6B5A3E` | `#5E5340` |
| `--accent` | `#F3EBDC` | `#F4F4F5` | `#24211C` | `#FDF2D0` | `#E9DFCC` |
| `--border` / `--input` | `#E6D9C3` | `#E4E4E7` | `#2E2A24` | `#F1E2B8` | `#D6C7AA` |
| `--ring` | `#A4261C` | `#1D4ED8` | `#C9A45C` | `#C2410C` | `#4A5D3A` |
| `--ticket` | `#3E6B2F` | `#1D4ED8` | `#C9A45C` | `#0F766E` | `#9C3D1F` |
| `--ticket-foreground` | `#FFFFFF` | `#FFFFFF` | `#0E0D0B` | `#FFFFFF` | `#FFFFFF` |
| `--destructive` | `#B42318` | `#B42318` | `#F87171` | `#B42318` | `#A3261A` |
| `--success` | `#1E7A46` | `#15803D` | `#4ADE80` | `#15803D` | `#2F6B3A` |
| `--warning` | `#B45309` | `#B45309` | `#FBBF24` | `#B45309` | `#B45309` |

(`--accent` is shadcn's hover/highlight surface, not the ticket colour, so it's deliberately quiet.) Text on `--destructive` in luxe is `#0E0D0B`.

The v1 "staff = stone + ink primary" rule is dropped: the staff app uses the same theme as the customer side, so Drini sees the whole app in one look. The ticket band text uses `--ticket-foreground`.

### 10.4 Demo theme switcher (temporary, remove after Drini picks)
- Shown only when `import.meta.env.VITE_THEME_DEMO === "true"` **or** the URL has `?themes=1` (so it works on his phone against a plain build). It's never shown otherwise.
- `ThemeSwitcher.tsx`, mounted once at the app root, so it covers the customer pages, the reward page and the staff app.
- **Collapsed:** a floating pill `fixed bottom-4 right-4 z-50` (staff phone: `bottom-20`, above the tabs) with `h-11 px-4 rounded-full bg-black/80 text-white text-sm backdrop-blur shadow-lg`. It shows a `Palette` icon and the current theme name, plus a small "DEMO" tag in `text-[10px] opacity-70`.
- **Open:** a Radix Popover (`side="top" align="end"`, `w-64`, forced neutral styling, `bg-white text-neutral-900 rounded-xl`, so it looks the same in every theme). It holds a RadioGroup of 5 rows, `h-11` each: three colour dots (background, primary, ticket), the theme name, and a check on the active one. It closes on pick.
- On pick: set `document.documentElement.dataset.theme`, load that theme's font CSS, swap the hero `src`, and save to `localStorage["rl-theme-demo"]`. `?theme=<id>` in the URL wins on load, so Drini can send himself one link per theme.
- To stop the theme flashing on load, a tiny inline script in `index.html` reads localStorage and `?theme` and sets `data-theme` before paint.
- Keyboard: Tab to the pill, Enter opens, arrows move, Enter picks, Esc closes. The pill has `aria-label="Theme demo: {name}. Change theme"`.
- **Removal checklist (once a theme is picked):** delete `ThemeSwitcher.tsx` and the inline script's localStorage/`?theme` bits, hard-set `data-theme="<picked>"` in `index.html`, delete the other 4 theme blocks, font files and hero images, and drop `VITE_THEME_DEMO`.

### 10.5 For qa / seo
- Each theme × each screen: there's no text under 4.5:1 (the table above is the source of truth). The focus ring is visible on all five, and luxe especially should get a check.
- The hero adds an image as LCP on landing. Target phone LCP ≤ 2.5 s and CLS ≤ 0.02 (the fixed-height box, plus `font-display: swap` with metric-matched fallbacks if the swap shift grows).
- The switcher must not appear in a build without the flag or `?themes=1`.

### 10.6 Build calls approved (PR #3, 2531bb9)
- The phone hero is `h-[234px]`, not 260px, so the CTA stays above the fold at 390×844.
- The overlay stays at least `black/55` at the top as well (the eyebrow was 3.8:1).
- The photo credit sits at `bottom-6`.
- The luxe CTA uses `tracking-[0.08em]` below `sm`, so it fits on one line, and `0.2em` from `sm` up.

### 10.7 QA PR #3 fixes (design calls)
- **L2, hero text:** the eyebrow is solid `text-white`. The scrim behind the text block is at least `black/65` in every theme, built as `from-black/85 via-black/70`, held at /70 up top so the wordmark clears too (worst case is 8.54:1, PR #3 37a3758). No per-theme tweaks, and no `text-shadow` used as the fix.
- **`--input`** is now separate from `--border`, so input outlines reach at least 3:1 against the card: trattoria `#9C8A76`, minimal `#8A8A93`, luxe `#6E6656`, cafe `#A08A5C`, rustic `#8C7A5C`. `--border` stays light for dividers.
- **B5:** `?theme` is kept per tab only. The brand tint drops only while the pill is showing.


## 11. Staff phone lookup + stamp (2026-12-02)
Drini's call: older customers don't use the QR. They say their phone number at the counter, staff finds them and adds a stamp. **No printable QR card.** The customer QR/sign-up flow is unchanged.

**Heads-up, new concept:** v1 has no stamps (one welcome reward per person). This spec adds a simple **stamp card per customer**: `stampsRequired` stamps (default **5 [PH]**) fill the card, then staff gives the full-card reward and the card restarts at 0. The welcome reward from the QR flow is separate and untouched.

### 11.1 Where it lives
- New staff page **`/admin/stamps`**, tab label **"Stamp"** (icon `Stamp`), placed **first** in the phone tab bar and the desktop sidebar, since it's the busiest counter job: Stamp · Redeem · Contacts · Campaigns · QR card. At 390px that's 5 tabs of about 78px with `text-xs` labels, which fits. The staff landing route after login becomes `/admin/stamps`.
- Both **owner and waiter** can use it. Waiters can't edit the stamp settings.

### 11.2 Layout (phone first, one hand, busy counter)
```
 H1 "Add a stamp"                       (text-2xl)
 "Type the customer's phone number."   (--ink-muted)
 ┌──────────────────────────────────┐
 │ +355 ▾ │  69 123 4567            │  h-16, text-2xl, tel
 └──────────────────────────────────┘
 ┌ result card (appears under the input) ─────────┐
 │  Elira K.                       text-3xl bold   │
 │  +355 69 123 4567               --ink-muted     │
 │  ○ ● ● ● ○    3 of 5 stamps               │
 │  [        Add stamp        ]    h-16, full width│
 └────────────────────────────────────────────────┘
```
- **Phone input:** `h-16 text-2xl` (24px, so iOS doesn't zoom), `inputmode="tel"` `autocomplete="off"`, autofocus on load and after every reset. A country Select on the left defaults to 🇦🇱 +355. A leading `0` is accepted (`069…` is read as `+35569…`). Spaces, dashes and brackets are allowed. A clear `X` button sits inside the field (`size-11`).
- **When it searches:** automatically once the number is a plausible full number, 300ms after the last keystroke, and also on the keyboard's Go/Enter. **No partial matching and no list of guesses:** staff only ever see a customer if the whole number was typed. This protects customer privacy and keeps the screen simple.
- **Skeleton while loading:** a card-shaped skeleton `h-48`, so nothing jumps.

### 11.3 Result card: found (`data-testid="stamp-card"`)
- **Name** `text-3xl font-heading`, phone under it in `--ink-muted` (so staff can confirm they have the right person).
- **Stamp grid:** one circle per stamp, `size-12` (48px), in one row for 5 stamps; for more than 5 it wraps in rows of 5. Filled: `bg-primary text-primary-foreground` with a `Check` icon. Empty: `border-2 border-dashed border-input`. The **next** empty one has a `ring-2 ring-ring` and a slow pulse (disabled for reduced motion). Under it, `text-lg font-semibold`: "3 of 5 stamps".
- **Primary button** "Add stamp", `h-16 w-full text-xl`, using the theme's button style. It's the biggest thing on screen, with the same position every time, so it can be hit without looking.
- **Welcome reward row** (only if they signed up through the QR and never used it): a quiet row under the button, "Welcome reward: {rewardTitle} · not used yet" with a secondary `Mark as used` button `h-11`. This reuses the existing redeem endpoint, and the row is hidden if it's used, expired or doesn't exist.
- Contact details stay out of this screen (no email, birthday or consent shown). Staff only need name and phone.

### 11.4 After tapping "Add stamp"
1. **Optimistic:** the next circle fills straight away with a quick scale-in (150ms), `navigator.vibrate?.(30)`, the button turns `bg-success` with "Stamp added ✓" and is disabled (also blocks a double tap), and the count updates to "4 of 5".
2. A confirmation inside the card: "Added by {staff name}, just now".
3. After **8 seconds** the screen resets by itself (input cleared, focus back in the input), ready for the next customer. Typing or tapping the card cancels the auto-reset.
   - **Undo** (decided by dev manager): a slim strip "Last stamp: Elira K. · 4 of 5 · `Undo`" (`h-11` button) stays under the input for **60 seconds** after the stamp. A waiter can undo **their own** last stamp inside those 60 seconds, and an owner can undo any stamp at any time (from the same strip, or from the contact in Contacts). Anyone else gets "Only the person who added it, or an owner, can undo this." The server says no with a 403, and every undo is audit-logged.
4. **Cooldown state** (replaces my earlier "add another?" prompt): the server blocks a second stamp for the same customer for **60 seconds**. Looking the customer up or tapping again inside that window shows the card with the button **disabled**: `bg-muted text-muted-foreground`, label "Stamped just now ✓", and under it `text-sm` "Next stamp in 0:42" (a live countdown that re-enables the button at 0). No error colour, no override: it isn't a mistake, it's a double-tap guard. A 409 from the server (another device stamped first) lands in the same state, using the server's retry time and "by {staff name}" in the line.
5. **Server error or offline:** the optimistic circle is rolled back and the card shows an Alert (AlertCircle): "Couldn't add the stamp. Check the connection and try again." with a `Try again` button. Never leave the staff member guessing if a stamp was saved.

### 11.5 Full card
- When the stamp that was just added makes the card full, show the **full-card state** instead of the auto-reset: the `--ticket` colour band with the text "Card full · {rewardTitle} on us" [PH reward], all 5 circles filled, and a primary button **"Give reward & start new card"** (`h-16`). Tapping it logs the reward as given and the grid resets to 0 of 5, with a "Reward given ✓" confirmation, then the 8-second reset.
- If staff look the customer up later and the card is still full (they didn't give it), they land in the same full-card state. A full card **can't take another stamp** until the reward is given.
- "Give reward" has the same 60-second Undo.

### 11.6 Not found
- A neutral card (`border-dashed`): "No customer with +355 69 123 4567" and a short form: **Name** (required, `h-14`) and a button **"Add customer & first stamp"** (`h-16`). The phone is prefilled and read-only (a `Change` link refocuses the input).
- The customer created this way has **no email, birthday or marketing consent**: consent is `false`, never ticked by staff on someone's behalf. A small `text-xs` note says "They can add details later by scanning the QR."
- Added by staff is recorded with the staff user, the same as stamps.
- If the number is later used to claim through the QR, it matches this customer (the existing phone matching rule), so no duplicates.

### 11.7 Other states
| state | what shows |
|---|---|
| empty (nothing typed) | the input and a hint under it: "Type the number the customer says. Works with or without the 0 at the start." |
| too short | nothing searches yet; no error until blur or Enter, then "Check the number" with an AlertCircle |
| invalid number | "That doesn't look like a phone number" |
| rate-limited | "Too many searches, wait a minute." |
| restaurant inactive | the staff area is unchanged from v1, so this shouldn't happen |
| stamps not set up | a settings default of 5 applies, so this isn't a real state |

### 11.8 Settings (owner only, small)
- In `/admin/settings`, a "Stamp card" group: **Stamps per card** (number Input, 3–20, default 5 [PH]) and **Full-card reward** (text, default "Free dessert [PH]", 1–60). Changing the number applies to the next stamp and never removes stamps already given: customers with more stamps than the new number are treated as full.

### 11.9 Accessibility and testing hooks
- The result card is `role="status"` `aria-live="polite"`: it announces "Elira K., 3 of 5 stamps". The stamp circles are `aria-hidden`, and the text count carries the meaning.
- Every tap target is at least 44px. The main button is 64px. Success and error never rely on colour alone (icon and words).
- Test ids: `stamp-phone`, `stamp-card`, `stamp-add`, `stamp-undo`, `stamp-full`, `stamp-give-reward`, `stamp-not-found`, `stamp-new-name`, `stamp-add-new`, `stamp-cooldown`.
- The page is staff-only, so `noindex` and the login guard already apply. It uses the active theme variables only (no new tokens). Stamps are filled with `--primary`, and the full-card band with `--ticket` / `--ticket-foreground`.

### 11.10 Agreed with back end (2026-12-02)
- Lookup: `GET /api/contacts/by-phone?phone=` returns one match or 404. The response has `stampCount`, `stampsNeeded` (5 [PH]) and `rewardReady`. Cooldown 60 s per contact. Undo: a waiter can undo their own last stamp within 60 s, an owner any time; audit-logged. "Reward ready" is a staff tap on **Give reward & start new card**, which resets the count and is logged. Both N and that flow are [PH] until Drini answers.

### 11.11 Wish list that fed the above
- A per-customer stamp count and a stamp log (who, when), a lookup by normalised phone for this restaurant, add and undo stamp (undo: own stamp within 60 s, or owner any time), give card reward (resets the count, logged), create customer by staff (name + phone, consent `false`), and `stampsRequired` plus the reward title in settings.
- The lookup response needs: name, phone, stamp count, `stampsRequired`, the last stamp's time and staff name (for the duplicate guard), and the welcome reward status. **Exact match only**, with rate limiting.

### 11.12 Build calls approved (PR #6, 38d7dc0)
- A fixed `+355` prefix instead of a country Select (customers are local; an international number can still be typed with `+` or `00`).
- No undo for "Give reward" (the API has none). Staff can undo their own stamp from the strip or from the card.
- A screen-reader-only live region announces the stamp count.
- The cooldown button keeps its muted fill and gets a 2px border (6.3–6.9:1 on the card) so it reads as disabled but still visible. The redeem-by-phone screen shows "None yet. Added at the counter, no QR sign-up." for a customer with no reward. The tab bar has safe-area bottom padding and the full-card band is balanced.

## 12. Google Wallet stamp card (2026-12-05)
Drini approved a Google Wallet loyalty pass. Apple Wallet comes later. Phone lookup (§11) stays exactly as it is; the pass is an extra way in.
Assets (all placeholders except the stamp art) are in `/workspace/restaurant-loyalty-design/wallet/`. Front end copies them to `client/public/wallet/`. The mockup is `pass-mock-trattoria-3of5.png`; it's approximate, since Google draws the real pass.
Rules from Google's [loyalty brand guidelines](https://developers.google.com/wallet/retail/loyalty-cards/resources/brand-guidelines): logo min 660×660 px, masked to a circle with a 15% margin, never pre-masked; hero is a PNG, about 1032×812, transparent so the pass colour shows through, and no text in it; field labels under 20 characters and field values under 15; title case labels; avoid neon colours.

### 12.1 Pass layout (one `loyaltyClass` per restaurant, one `loyaltyObject` per customer card)
| where | field | value |
|---|---|---|
| class | `issuerName` | restaurant name, e.g. "Demo Bistro" [PH] |
| class | `programName` | "Stamp Card" |
| class | `programLogo` | restaurant logo. There is no logo upload yet, so use the monogram placeholder `logo-PH-{theme}.png` (660×660, first letter in DM Serif Display on the pass colour) [PH] |
| class | `hexBackgroundColor` | from the restaurant's saved theme (see 12.2), never from the demo switcher |
| class | `textModulesData` | header "How It Works", body "One stamp per visit. {N} stamps = {rewardTitle}." |
| object | `accountName` | customer name |
| object | `loyaltyPoints` | label "Stamps", `balance.string` "3 / 5" |
| object | `textModulesData` | header "Reward", body "{rewardTitle} at {N} stamps". When the card is full: header "Reward Ready", body "Show this card to staff for your {rewardTitle}." (The reward title can be 60 characters long, so it goes in a text module, not a field.) |
| object | `barcode` | `QR_CODE`, value = an **opaque random card token** (not the contact id, not the phone), no `alternateText` |
| object | `heroImage` | stamp art `stamps-{theme}-5-{count}.png` (white filled circles with a check, faint rings for empty; luxe uses gold). Only exists for N = 5. For any other N, leave out the hero; the "3 / 5" field still carries it |
| object | `state` | `ACTIVE` |
- Leave out `accountId`, the phone, email and birthday. Nothing personal goes on the pass except the name.
- **Updates:** patch the object on stamp, undo, and give reward + new card (count, hero, reward module). On the stamp that fills the card, add one message as a notification: title "Your Reward Is Ready" (20 characters), body "Show your card for {rewardTitle}." Don't notify on ordinary stamps or undo, so it doesn't spam them.
- Theme change by the owner: patch the class colour, and the objects' hero art.

### 12.2 Pass colour per theme
| theme | `hexBackgroundColor` | stamp art |
|---|---|---|
| trattoria | `#A4261C` | white |
| minimal | `#1A1A1A` (Google's recommended dark grey, softer than `#0A0A0A`) | white |
| luxe | `#181613` | gold `#C9A45C` |
| cafe | `#C2410C` | white |
| rustic | `#4A5D3A` | white |
Google picks the text colour itself; all five are dark enough for white text.

### 12.3 "Add to Google Wallet" on the reward screen (§3.2, `/r/:slug/reward/:token`)
- Position: right under the ticket card, above "Keep this page open…". `mt-6`, centred, with at least 8dp of clear space on every side.
- Use **Google's official button asset** (SVG, from the brand guidelines page), unaltered: no recolouring, no radius change, no custom text. It renders as a link to the signed save URL. Height `h-14` (56px; Google's minimum is 48dp). Use the English asset unless Google ships an Albanian one. Google ships only the black badge, so it's black on every theme. On luxe (near-black page) put it on a light plate behind it, `inline-flex rounded-xl bg-[#F3EDE2] p-2` (8px clear space), and leave the badge itself untouched.
- Under it, `text-sm text-muted-foreground`: "Your stamp card updates by itself when staff add a stamp."
- It shows on every reward state (active, redeemed, expired), because the stamp card is separate from the welcome reward.
- **Hidden** when: the device is iOS (Apple Wallet comes later), or the save-link request fails or Wallet isn't configured (mocks, no issuer yet). Hide it quietly, with no error. The reward screen must never wait on it: load the link after the ticket renders, and keep the slot height fixed so nothing shifts: reserve the badge's full 71px (55px badge + 8px clear space on each side) on every theme. QA L1, PR #8. Hide the badge on a 200 with no `saveUrl` or after a 10s timeout. The scan caption gets a dark backing.
- **Not on §3.3** (already claimed, other device). Only the device that proved ownership gets the card, so a phone number alone can't fetch someone's name or card.
- Customers that staff added (no QR sign-up) get no pass in this version. They can get one later by scanning the QR, which matches them by phone.
- Test id: `wallet-add`.

### 12.4 Stamp screen: scan option (`/admin/stamps`)
Yes, the stamp screen gets a scan option, because scanning beats typing at a busy counter. It's an exception to "no camera in v1", for staff only.
- A **Scan card** button sits to the right of the phone input: `size-16` (64px, the same height as the input), `variant="outline"`, with a `ScanLine` icon and `aria-label="Scan Google Wallet card"`. Hide it if the browser has no camera API.
- Tapping it opens a full-screen Dialog: a live camera view, a 240px rounded square guide, the caption "Point at the QR on the customer's Google Wallet card", and a `Cancel` button (`h-14`) at the bottom. Use the back camera.
- On a read: `navigator.vibrate?.(30)`, the dialog closes, and the **same result card as a phone lookup** shows (§11.3 onward: add stamp, cooldown, full card, undo all work the same). The phone line stays under the name so staff can confirm it's the right person.
- States:
  | state | what shows |
  |---|---|
  | camera permission asked | the browser's own prompt over the dialog |
  | permission denied | inside the dialog: "Camera is blocked. Allow it in the browser settings, or type the phone." with a `Type phone instead` button that closes it and focuses the input |
  | token unknown or from another restaurant | dialog closes, neutral card: "That card isn't one of ours." No customer data |
  | table QR scanned by mistake (a `/r/:slug` URL) | stays open, toast: "That's the table QR. Scan the customer's Wallet card." |
  | offline or server error | same Alert as §11.4 step 5 |
- Decoding: the native `BarcodeDetector` where it exists, otherwise a lazy-loaded fallback. It's staff-only, so it stays out of the landing bundle.
- Test ids: `stamp-scan`, `stamp-scan-dialog`, `stamp-scan-denied`, `stamp-scan-unknown`.

### 12.4b Build call (back end `2875bea`, 2026-12-05)
- The theme isn't stored in the db, so the pass uses the restaurant's `brand_color` and the fixed logo `/wallet/logo.png`. That's fine for v1; a `theme` column is Drini's call.
- The stamp art doesn't need the theme: use the neutral set `stamps-5-{count}.png` (white circles, the check cut out so the pass colour shows through) as `object.heroImage` when N = 5, with no hero otherwise.
- Dev manager's call: the logo path is generic, `/wallet/logo.png`. For demo-bistro it's a white "D" monogram on its `brand_color` `#B83A22` (5.73:1 with white) [PH]. Dev manager then confirmed the neutral `stamps-5-{count}.png` hero when N = 5, plus the contrast fallback.
- `brand_color` must keep white text readable (at least 4.5:1 with white). Otherwise fall back to `#1A1A1A`.

### 12.5 Open for Drini
- The restaurant's real logo (the monogram is [PH]), and whether to add a logo upload to settings.
- Stamp N is still 5 [PH]. The stamp art only exists for 5; if Drini picks another number, I'll draw that set.
- Google Wallet issuer account and service account key (back end requests these).

## 13. Serendiville stamp directions (preview only, 2026-12-05)
Serendiville is a real Tex-Mex restaurant in Tirana (since 2004, a villa with a big garden terrace, known for margaritas, "Little Mexico"). The vibe comes from public listings only. No logo, photos or brand assets are copied, and every motif below is our own [PH]. The Wallet bg must be at least 4.5:1 with white text (all checked).
| # | direction | Wallet bg / page | accents | filled stamp · empty stamp | fonts |
|---|---|---|---|---|---|
| 1 | **Talavera tile** (my pick) | cobalt `#1E4FA0` (7.8:1) / cream `#FBF5E9` | marigold `#F2B33D` | 8-petal tile rosette · dashed square tile | Fraunces + DM Sans |
| 2 | **Papel picado fiesta** | magenta `#B0145A` (6.8:1) / white | turquoise `#14A3A3`, marigold | cut-paper flag with punched holes · flag outline on a string | Lilita One + Nunito |
| 3 | **Lotería card** | ink `#1A1A1A` (17.4:1) / off-white `#F6F1E7` | chile red `#C8102E` | numbered card tile with a food icon (taco, chile, lime, cactus, margarita) · empty numbered frame | Rye (numbers only) + Karla |
| 4 | **Desert ranch** | terracotta `#9A3B1E` (7.0:1) / sand `#F1E2C6` | sage `#5F6F52` | branding-iron star "burn" mark · faint stitched circle | Alfa Slab One + Karla |
| 5 | **Garden cantina at night** | agave `#1F4D3A` (9.6:1) / `#F7F3E8` | lime `#A8C83A`, bulb `#F7D774` | glowing string-light bulb (lit) · unlit bulb outline on a wire | Playfair Display + Manrope |
- No sombreros or caricatures. Keep it craft and food, not costume.
- Wallet hero rules still apply: transparent PNG about 1032×812, no text in the art, a 3 + 2 layout for N = 5.

### 13.2 Serendiville round 2 (Drini rejected all of 13.1)
New motifs and new fonts, Google Fonts only. The references are inspiration only, not copied. Every Wallet colour passes 4.5:1 with white.
| # | direction | inspired by | Wallet bg / page / accent | stamp (filled · empty) | fonts |
|---|---|---|---|---|---|
| A | **Punched ticket** (my pick) | [Coffee Point Identity](https://www.behance.net/gallery/69244315/Coffee-Point-Identity) | navy `#22314A` (13.1:1) / kraft `#E9D8BF` / chile `#C8462B` | a real punched hole showing the card colour through · small dotted ring with the visit number | Space Grotesk + Space Mono |
| B | **Fill the taco** | [Rocco's gelato cone card](https://www.behance.net/gallery/254283563/Roccos-Italian-Gelateria-Brand-Identity) | burgundy `#7A1F2B` (10.2:1) / cream `#FFF7E8` / butter `#F5D77A`, olive `#6B7A3A` | a loaded taco · an empty shell outline | Bricolage Grotesque + Inter |
| C | **Linocut ink** | [Linocut stamps for a cafe](https://www.behance.net/gallery/28419421/A-Set-of-Linocut-Stamps-for-a-Cafe) | ink `#2B2B2B` (14.2:1) / paper `#F4EFE6` / red ink `#B3261E` | a rough hand-carved print (chile, lime, corn, agave, cup), slightly rotated with ink texture · faint pencil outline | Young Serif + Work Sans |
| D | **App-clean** | [Hoot stamp card app](https://www.darynadvirna.com/hoot-app) | teal `#0F6E6E` (6.0:1) / white / lime `#C6E86B` | a solid coin with a small icon plus a progress bar · a flat grey coin | Unbounded + Figtree |
| E | **Monogram seal** | [Bagel and Fox monogram stamps](https://www.behance.net/gallery/147920405/Bagel-and-Fox-Coffee) | smoke `#2A2623` (15.0:1) / `#F3EEE7` / copper `#B06A3B` | a round "S" seal [PH monogram, not their logo] · a debossed ghost seal | Instrument Serif + Geist |
- 13.2 calls (after the v2 preview): E Wallet hero uses an abstract mark (concentric ring + 8-point star), no letters; the "S" seal stays on the site card only. B adds coral `#D9473B` as an accent token (tomato only, never text).

### 13.3 Decision: Drini picked B, "Fill the taco" (2026-12-06) and how it is built
- Drini's pick, in his words: "Fill the tacos i love that put that". A, C, D and E are dropped; their previews stay outside the repo.
- **Per-restaurant, never per-slug.** The client reads the restaurant's stamp style key (`"B-taco"`, or null for the default look) from the restaurant data it already fetches. Unknown or null values fall back to the current theme. The API field is `walletHeroStyle` (`"B-taco"`, `"B-taco-photo"`, or null) on the public restaurant, login, `/auth/me`, and owner settings GET/PATCH. `"B-taco-photo"` uses the same site look (see 14.1).
- **Mechanism.** `lib/stamp-style.ts` sets `html[data-stamp-style="B-taco"]`; `styles/stamp-styles.css` overrides the same tokens as a theme (burgundy `#7A1F2B`, cream `#FFF7E8`, butter `#F5D77A`; olive and tomato live in the art only). The brand-colour tint is skipped for a styled restaurant, and the theme demo switcher turns the style off in that tab.
- **Fonts.** Bricolage Grotesque 600/700/800 + Inter 400/600 (OFL, `@fontsource` latin subsets), one lazy chunk that only styled restaurants download.
- **Stamp card (staff stamp screen, `data-testid="stamp-card"`).** Filled = loaded taco, empty = dashed shell, 3+2 for N = 5 (two even rows up to 8, rows of 5 beyond), 64px at N = 5, readable at 40px. The grid is `role="img"` labelled "X of N stamps collected". Test ids: `stamp-grid`, `stamp-row`, `taco-stamp` (`data-filled`, `data-next`).
- **Customer pages.** Same layout, themed through the tokens. The hero swaps the stock photo for a flat burgundy band with an original dashed-shell scatter (same box, same text slots, no photo credit).
- **Wallet.** Heroes are `client/public/wallet/<style>/stamps-5-{0..5}.png` (1032×812). `B-taco` is the taco strip (transparent, no text). `B-taco-photo` is the Restaurant photo pass (see 14.1): six identical `[PH photo]` frames until Drini's photo is swapped in. Back end owns the path, the generic fallback and the refresh for already-saved cards.
- Still [PH]: 5 stamps per card, the reward title, the Serendiville logo and name styling (the "S" monogram on the pass is [PH], not their logo).
- There is no customer-facing stamp card page in the app yet (the customer sees the reward ticket; the stamp card is staff-side and in Wallet). If one is added, reuse `TacoStamp` and `stampRows`.

## 14. Serendiville Wallet pass themes (preview, 2026-12-06)
Google Wallet gives us a flat `hexBackgroundColor`, a circle-masked logo and a hero image. Pass text is white; every bg must pass 4.5:1 vs white or the server swaps it to `#1A1A1A`. All heroes are 1032×812 PNGs with no text. The taco strip keeps the 3+2 layout.
Why it showed orange-red: the pass bg comes from `brand_color` (§12.4b), and Serendiville's is most likely still a seed value like `#B83A22`, not `walletHeroStyle`. Fix: the chosen pass theme sets `hexBackgroundColor`.
| # | theme | bg | text (Google auto) | logo [PH "S" until the real logo] | hero |
|---|---|---|---|---|---|
| 1 | **Burgundy classic** (my pick) | `#7A1F2B` | white, 10.2:1 | cream `#FFF7E8` disc, burgundy S | current taco strip (butter shells, coral tomatoes) |
| 2 | **Agave night** (replaces Cream day: the server swaps any bg under 4.5:1 vs white to `#1A1A1A`, so light bgs can't ship) | `#1F4A44` | white | butter disc, agave S | taco strip, butter shells |
| 3 | **Olive garden** | `#4E5A2B` | white, 7.4:1 | butter `#F5D77A` disc, olive S | taco strip, butter shells (5.3:1 on olive) |
| 4 | **Restaurant photo** | `#2A1A14` espresso (taken from a dark tone in the photo) | white, 16.7:1 | cream disc, espresso S | static photo of the villa/garden, cover-cropped to 1032×812, no faces, no text, no logos on signs. No stamp strip; progress is the "Stamps 3 / 5" row. One image, not 6. |
| 5 | **Midnight cantina** | `#1B2233` | white, 15.9:1 | butter disc, midnight S | taco strip with butter shells (11.3:1) and coral tomatoes |
Photo rules: the live pass only uses a photo Drini or the restaurant supplies, with their OK. A photo scraped from Google Maps, TripAdvisor or Instagram is someone else's copyright and can show guests' faces. Until Drini's photo arrives, the preview uses a clearly marked `[PH photo]` frame, never stock art passed off as Serendiville.

### 14.1 Decision: Drini picked 4, Restaurant photo (2026-12-06) and how it is built
- Style key `walletHeroStyle: "B-taco-photo"`. The site resolves it to the same B-taco look (taco stamps, burgundy/cream/butter tokens, Bricolage Grotesque + Inter). Only the Wallet hero differs. Unknown or null values still fall back to the current theme.
- Pass background `#2A1A14` (16.7:1 vs white). Back end exposes this as `walletBackgroundColor` (hex or null) on the public restaurant, login, `/auth/me` and owner settings. The client types the field but does not apply it; the pass colour is a server concern.
- Wallet heroes are `client/public/wallet/B-taco-photo/stamps-5-{0..5}.png` (1032×812). All six files are identical so the existing `/wallet/<style>/stamps-5-N.png` path works with no special case. There is no stamp strip in the photo hero; progress is the "Stamps N / 5" row on the pass.
- The committed files are a clearly marked `[PH photo]` / "Restaurant photo goes here" frame, never a scraped listing photo (Wanderlog, Tripadvisor, Instagram). The live pass only uses a photo Drini or the restaurant supplies, with their OK: no faces, no text, no logos on signs.
- To swap in Drini's photo: `node scripts/wallet-photo-hero.mjs path/to/photo.jpg` cover-crops to 1032×812, overwrites the six files, then commit that one change. If ImageMagick or Python 3 with Pillow is not available, crop to 1032×812 PNG first (the command is in the script header) and pass that file to the script. Do not commit a preview photo that is not cleared for shipping.
- Google caches pass images by URL, so replacing a file in place may not refresh already-saved cards. Back end documents the cache-busting rename (or the equivalent refresh).
