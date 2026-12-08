# Restaurant QR Loyalty — API Contract

Base URL (local dev): `http://localhost:3001` (prefix `/api`).

## Global Conventions
- **Schemas & Types:** All request/response Zod schemas and TypeScript types live in `server/src/schemas.ts`.
- **Headers:** Every API response sets `X-Robots-Tag: noindex`.
- **Content-Type:** `application/json; charset=utf-8` (except `GET /api/contacts/export.csv` which returns `text/csv; charset=utf-8`).
- **Fixed Error Shape:**
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Human-readable message",
      "details": { "fields": { "phone": "Invalid phone number" } }
    }
  }
  ```
- **Stable Error Codes:**
  - `VALIDATION_ERROR` (`400`) — Zod validation error or malformed phone number
  - `INVALID_JSON` (`400`) — malformed JSON request body
  - `PAYLOAD_TOO_LARGE` (`413`) — request body exceeds 16kb limit
  - `UNAUTHORIZED` (`401`) — missing, malformed, invalid, or expired JWT / bad login credentials
  - `FORBIDDEN` (`403`) — authenticated `staff` user lacks `owner` role (or tried to undo another staff member's stamp / after 60s)
  - `NOT_FOUND` (`404`) — missing resource OR resource belongs to another restaurant (never `403` across tenants)
  - `ALREADY_REDEEMED` (`409`) — welcome reward already redeemed
  - `REWARD_EXPIRED` (`409`) — welcome reward past `expires_at`
  - `OFFER_ENDED` (`409`) — restaurant offer is currently switched off (`offerActive: false`)
  - `CONTACT_EXISTS` (`409`) — customer with this normalized phone already exists in the restaurant
  - `RECENT_STAMP` (`409`) — per-contact 60s stamp cooldown; `error.details = { retryAfterSeconds, lastStampAt, lastStampBy }` (see Stamp cards rules). There is no override
  - `CARD_FULL` (`409`) — active stamp card is already full (`stampCount >= stampsRequired`); give reward before stamping again
  - `CARD_NOT_FULL` (`409`) — card is not full yet, or reward was already given (double-tap idempotency)
  - `NO_STAMP_TO_UNDO` (`409`) — active stamp card has no stamp to undo
  - `RATE_LIMITED` (`429`)
  - `WALLET_NOT_CONFIGURED` (`503`) — Google Wallet is not set up on this server (front end: hide the Add to Google Wallet button)
  - `WALLET_UPSTREAM_ERROR` (`502`) — Google rejected or timed out creating the pass (front end: hide the button, retry later)
  - `INTERNAL_ERROR` (`500`)

---

## Data Model

- **`restaurants`**: `id` (uuid), `slug` (unique), `name`, `tagline`, `reward_title`, `reward_description`, `brand_color`, `consent_text`, `timezone` (default `Europe/Tirane`), `reward_expiry_days` (int nullable, default **`30` [PH]**; `null` = never expires), `offer_active` (boolean, default `true`), `stamps_required` (int 3..20, default **`5` [PH]**), `stamp_reward_title` (text, default **`"Free dessert [PH]"`**), `created_at`.
- **`staff_users`**: `id` (uuid), `restaurant_id` (fk -> restaurants), `email` (unique, lowercase), `name`, `password_hash` (bcrypt), `role` (`owner` | `staff`), `created_at`.
- **`contacts`**: `id` (uuid), `restaurant_id` (fk -> restaurants), `name`, `phone_e164` (E.164), `email` (lowercase nullable), `birth_month` (1–12 nullable), `birth_day` (1–31 nullable), `birth_year` (nullable), `marketing_consent` (boolean, default `false`), `consented_at` (timestamptz nullable), `consent_text` (text nullable), `created_at`, `updated_at`.
  - Unique constraints: `(restaurant_id, phone_e164)` and partial unique index `(restaurant_id, LOWER(email)) WHERE email IS NOT NULL`.
- **`rewards`**: `id` (uuid), `restaurant_id` (fk -> restaurants), `contact_id` (unique fk -> contacts), `code` (6-char crypto-random uppercase from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, no `0/O/1/I`), `title`, `expires_at` (timestamptz nullable), `redeemed_at` (timestamptz nullable), `redeemed_by` (nullable fk -> staff_users), `device_token_hash` (unique SHA-256 hex nullable), `created_at`.
  - Unique constraint: `(restaurant_id, code)`.
- **`reward_audit_logs`**: `id` (uuid), `restaurant_id` (fk), `reward_id` (fk), `action` (`redeem` | `undo_redeem`), `actor_staff_id` (fk), `actor_name`, `created_at`.
- **`stamp_cards`**: `id` (uuid), `restaurant_id` (fk -> restaurants), `contact_id` (fk -> contacts), `card_number` (int >= 1), `stamps_required_snapshot` (int 3..20), `reward_title` (text), `reward_given_at` (timestamptz nullable), `reward_given_by` (nullable fk -> staff_users), `created_at`.
  - Partial unique index `(contact_id) WHERE reward_given_at IS NULL` guarantees at most one open stamp card per contact.
- **`stamps`**: `id` (uuid), `restaurant_id` (fk -> restaurants), `contact_id` (fk -> contacts), `card_id` (fk -> stamp_cards), `added_by` (nullable fk -> staff_users), `created_at`, `undone_at` (timestamptz nullable), `undone_by` (nullable fk -> staff_users).
- **`stamp_audit_logs`**: `id` (uuid), `restaurant_id` (fk -> restaurants), `contact_id` (fk -> contacts), `card_id` (nullable fk -> stamp_cards), `stamp_id` (nullable fk -> stamps), `action` (`add_stamp` | `undo_stamp` | `give_reward` | `create_customer`), `actor_staff_id` (nullable fk -> staff_users), `actor_name`, `details` (jsonb nullable), `created_at`.
- **`campaigns`**: `id` (uuid), `restaurant_id` (fk -> restaurants), `title`, `message`, `audience_type` (`all_consented` | `birthdays_this_week`), `status` (`draft` | `ready` | `sending_not_connected`), `last_attempted_at` (nullable), `created_by` (nullable fk), `created_at`, `updated_at`.

### Domain Rules & Anti-Leak Device Token Flow
1. **Phone normalization & matching (E.164, default region `AL` / `+355`):**
   - Phone is **required**. Normalization strips spaces, hyphens, parentheses, and dots; replaces leading `00` with `+`; converts local `0[1-9]...` to `+355...`; converts bare 9-digit AL mobile `6[6-9]\d{7}` to `+3556...`; converts bare `355...` (11–12 digits) to `+355...`; requires `^\+[1-9]\d{7,14}$`.
   - Email is optional (`""` normalized to `null`) and lowercased/trimmed.
   - An existing guest matches on **normalized `phone_e164` OR `LOWER(email)`** per restaurant. If phone matches one contact and email matches a different contact, **the phone match wins**.
2. **Claim & `deviceToken` anti-leak flow (for front end):**
   - On a **new claim** (`201`): server generates a 32-byte `base64url` `deviceToken`, stores only its **SHA-256 hash** (`device_token_hash`) on the `rewards` row, and returns `{ isExisting: false, alreadyClaimed: false, firstName, deviceToken, reward }`.
   - Front end stores `deviceToken` in `localStorage` scoped by restaurant `slug` (e.g. `loyalty_device_token:${slug}`).
   - **Staff-created contact joining via QR later:** If a customer was first created at the counter via `POST /api/contacts` (so they have a `contacts` row with `marketingConsent: false` and no `rewards` row yet) and later scans the QR and submits `POST /api/public/restaurants/:slug/signups` with the same phone, **no duplicate contact is created**. Instead, the existing contact is matched by `phone_e164`, any blank optional fields (`email`, `birthday`, `marketingConsent`) are filled if supplied, and their single welcome `rewards` row + `deviceToken` is issued (`201`).
   - On **re-submit** (when a `rewards` row already exists), front end sends `deviceToken` from `localStorage`:
     - If `sha256(deviceToken)` matches the matched reward's `device_token_hash` -> `200` `{ isExisting: true, alreadyClaimed: false, firstName, deviceToken, reward }`.
     - Otherwise -> `200` `{ isExisting: true, alreadyClaimed: true, maskedCode: "••••N9", last2: "N9", status, message: "Already claimed — ask your waiter" }`, with **no** full code, name, or PII.
   - Repeat claims **never** overwrite stored contact details; without a matching `deviceToken`, **nothing** changes on the contact (not even consent). Consent upgrades (`false` → `true` with `consented_at` + `consent_text`) happen **only** when the supplied `deviceToken` matches the reward (or on first welcome-reward creation for a staff-created contact).
   - Guest ticket status polling uses `GET /api/public/claims/:deviceToken` (never the reward code), returning `{ status, redeemedAt }` only.
3. **Stamp card rules (`DESIGN.md §11`):**
   - Each restaurant configures `stampsRequired` (default **`5` [PH]**, allowed `3..20`) and `stampRewardTitle` (default **`"Free dessert [PH]"`**). Changing `stampsRequired` or `stampRewardTitle` applies to active cards immediately; `stamp_cards.stamps_required_snapshot` and `reward_title` record the values in effect when a card is opened/completed.
   - **Cooldown (anti-double-tap):** a stamp is rejected with `409 RECENT_STAMP` if the contact's last active (non-undone) stamp on the active card is **less than 60 seconds** old. There is **no override** (no `confirmRepeat` flag). `error.details = { retryAfterSeconds, lastStampAt, lastStampBy }`: `retryAfterSeconds` is an integer, rounded **up** (min `1`); `lastStampAt` is an ISO timestamp; `lastStampBy` is the staff member's display name (or `null`). The check and the insert run in one transaction with the contact row locked (`SELECT ... FOR UPDATE`), so simultaneous taps (same or different devices) give exactly one `201` and the rest `409 RECENT_STAMP`. Undoing the last stamp clears the cooldown (an undone stamp does not count). A freshly opened card (after give-reward) has no stamp and no cooldown. `CARD_FULL` is checked before the cooldown.
   - **Live countdown:** `nextStampAvailableAt` (ISO string, or `null` when no cooldown is active) is returned by lookup, add stamp, undo, create and give-reward; the UI counts down to it ("Next stamp in 0:42").
   - **Undo rules:** `staff` may undo **only their own** last active stamp on the active card within **60 seconds** (`403 FORBIDDEN` otherwise). `owner` may undo **any** last active stamp on the active card at any time.
   - **Giving the card reward:** Allowed only when `stampCount >= stampsRequired` (`rewardReady === true`). Marks the active `stamp_cards` row rewarded (`reward_given_at`, `reward_given_by`) inside a row-locked transaction so a double tap returns `409 CARD_NOT_FULL`. The next customer card state immediately starts at `cardNumber + 1` with `0` stamps.
4. **Consent:** `marketingConsent` defaults to `false` if omitted. Non-consented contacts are **never** included in any campaign audience or send.
5. **Birthdays this week:** Evaluated in the restaurant's timezone (`Europe/Tirane` default) over the **Monday–Sunday calendar week** containing today. Feb 29 birthdays count as **Feb 28** in non-leap years. Dec/Jan week wraps are handled.
6. **CSV export:** Owner-only. Uses the same filter params (`q`, `consent`, `reward`, `sort`) as `GET /api/contacts`, includes `marketing_consent` and `consented_at`, RFC 4180 quoting, and prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`.

---

## Routes

### Role Matrix

| Method & Path | `owner` | `staff` | Notes |
| --- | :---: | :---: | --- |
| `POST /api/auth/login` | Public | Public | Rate-limited |
| `GET /api/auth/me` | Yes | Yes | |
| `GET /api/contacts/by-phone` | Yes | Yes | Exact E.164 lookup, rate-limited (30/min per IP+user), no PII beyond name/phone/counts |
| `POST /api/contacts` | Yes | Yes | Staff-created counter contact (`marketingConsent=false`), rate-limited |
| `GET /api/contacts` | Yes | Yes | `reward` may be `null` for staff-created contacts before QR signup |
| `GET /api/contacts/export.csv` | Yes | `403` | Owner only |
| `GET /api/contacts/:id/stamps` | Yes | Yes | Contact stamp audit log |
| `POST /api/contacts/:id/stamps` | Yes | Yes | Add stamp (60s cooldown, no override), rate-limited |
| `POST /api/contacts/:id/stamps/undo` | Yes (anytime) | Own + `<= 60s` only | Otherwise `403 FORBIDDEN` |
| `POST /api/contacts/:id/stamps/give-reward` | Yes | Yes | Full card only; resets to new card; rate-limited |
| `GET /api/rewards/:code` | Yes | Yes | Rate-limited |
| `POST /api/rewards/:code/redeem` | Yes | Yes | Rate-limited |
| `POST /api/rewards/:code/undo-redeem` | Yes | `403` | Owner only |
| `GET /api/qr` | Yes | Yes | |
| `PATCH /api/restaurant/settings` | Yes | `403` | Owner only (includes `stampsRequired`, `stampRewardTitle`, `walletHeroStyle`, `walletBackgroundColor`) |
| `GET /api/campaigns` | Yes | Yes | |
| `GET /api/campaigns/audience-counts` | Yes | Yes | |
| `GET /api/campaigns/:id/audience-preview` | Yes | Yes | |
| `POST /api/campaigns` | Yes | `403` | Owner only |
| `PATCH /api/campaigns/:id` | Yes | `403` | Owner only |
| `DELETE /api/campaigns/:id` | Yes | `403` | Owner only |
| `POST /api/campaigns/:id/send` | Yes | `403` | Owner only |

### `GET /api/health`
- Auth: Public
- `200`: `{ "ok": true }`

### Public Customer Flow

#### `GET /api/public/restaurants/:slug`
- Auth: Public
- `200`: `{ "restaurant": { id, slug, name, tagline, rewardTitle, rewardDescription, brandColor, consentText, offerActive, rewardExpiryDays, walletHeroStyle, walletBackgroundColor } }`
  - `walletHeroStyle`: `"B-taco"`, `"B-taco-photo"`, or `null`. The front end uses this to theme the customer page and to know which stamp-hero set to serve. `null` means the generic art. `B-taco-photo` uses the same strip rule as `B-taco`.
  - `walletBackgroundColor`: `"#RRGGBB"` or `null`. Optional Google Wallet pass background. `null` means the pass uses `brandColor`. The site theme still uses `brandColor`.
- Errors: `404 NOT_FOUND`

#### `POST /api/public/restaurants/:slug/signups`
- Auth: Public (rate-limited)
- Body: `{ name, phone, email?, birthday?, marketingConsent?, deviceToken? }`
  - `birthday` (optional/nullable): `"YYYY-MM-DD"`, `"MM-DD"`, or `{ month, day, year? }`.
  - `marketingConsent` (optional boolean, defaults `false`).
  - `deviceToken` (optional string from `localStorage` for same-device recovery).
- `201` (new contact + reward, or first welcome reward for an existing staff-created contact):
  `{ isExisting: false, alreadyClaimed: false, firstName, deviceToken, reward: { id, code, title, status, expiresAt, redeemedAt, createdAt } }`
- `200` (existing guest with reward, matching `deviceToken`):
  `{ isExisting: true, alreadyClaimed: false, firstName, deviceToken, reward: { id, code, title, status, expiresAt, redeemedAt, createdAt } }`
- `200` (existing guest with reward, missing/mismatched `deviceToken`):
  `{ isExisting: true, alreadyClaimed: true, maskedCode: "••••K9", last2: "K9", status: "active" | "redeemed" | "expired", message: "Already claimed — ask your waiter" }`
- Errors: `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `409 OFFER_ENDED`, `429 RATE_LIMITED`

#### `GET /api/public/claims/:deviceToken`
- Auth: Public (generous rate limit for ~5s polling, zero PII)
- `200`: `{ "status": "active" | "redeemed" | "expired", "redeemedAt": string | null }`
- Errors: `404 NOT_FOUND`, `429 RATE_LIMITED`

### Staff Auth

#### `POST /api/auth/login`
- Auth: Public (rate-limited)
- Body: `{ email, password }`
- `200`: `{ token, staff: { id, email, name, role, restaurantId }, restaurant: { ..., timezone, stampsRequired, stampRewardTitle, walletHeroStyle, walletBackgroundColor } }`
- Errors: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `429 RATE_LIMITED`

#### `GET /api/auth/me`
- Auth: Staff JWT (`owner` | `staff`)
- `200`: `{ staff, restaurant }`

### Counter Stamp Lookup & Stamp Cards (`DESIGN.md §11`)

#### `StampCustomerStateResponse` shape (returned by lookup, create, add stamp, undo stamp)
```json
{
  "contact": {
    "id": "uuid",
    "name": "Elena Kola",
    "phoneE164": "+355691001001"
  },
  "card": {
    "id": "uuid | null",
    "cardNumber": 1,
    "stampCount": 3,
    "stampsRequired": 5,
    "stampsNeeded": 5,
    "rewardTitle": "Free dessert [PH]",
    "rewardReady": false,
    "completedCardsCount": 0
  },
  "lastStamp": {
    "id": "uuid",
    "addedAt": "2026-12-02T14:00:00.000Z",
    "addedById": "uuid | null",
    "addedByName": "Besa Waiter",
    "withinCooldown": false,
    "cooldownSecondsRemaining": 0
  },
  "nextStampAvailableAt": "2026-12-02T14:01:00.000Z | null",
  "welcomeReward": {
    "id": "uuid",
    "code": "AB7K2Q",
    "title": "Free House Appetizer",
    "status": "active",
    "expiresAt": "2027-01-01T14:00:00.000Z",
    "redeemedAt": null,
    "createdAt": "2026-12-02T14:00:00.000Z"
  }
}
```
- **Privacy guarantee:** `contact` never includes `email`, `birthMonth`, `birthDay`, `birthYear`, `marketingConsent`, or `consentText`.
- `welcomeReward` is `null` for staff-created contacts who have not claimed a QR welcome reward yet.
- `lastStamp` is `null` if the active card currently has `0` active stamps.
- `withinCooldown` is true for `60s` after the last stamp (same 60s as the stamp cooldown and the staff Undo window); `cooldownSecondsRemaining` is the integer seconds left (rounded up, `0` when clear).
- `nextStampAvailableAt` is `lastStamp.addedAt + 60s` while the cooldown is active, otherwise `null` (also `null` when `lastStamp` is `null`). It sits at the top level of the response, next to `lastStamp`.
- The old `withinRecentWindow` / `recentWindowSecondsRemaining` fields (10-minute window) are removed.

#### `GET /api/contacts/by-phone?phone=...`
- Auth: Staff JWT (`owner` | `staff`), rate-limited (`30/min` per IP + staff user)
- Query (`LookupByPhoneQuerySchema`): `phone` (string, length 5..32). Any format (e.g. `069 100 1001`, `00355691001001`, `691001001`, `+355691001001`) is normalized to E.164 and matched **exactly** within the staff member's `restaurantId`. Never returns a list.
- `200`: `StampCustomerStateResponse`
- Errors: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 NOT_FOUND` (`"No customer with +355..."` — also returned when phone exists only at another restaurant), `429 RATE_LIMITED`

#### `POST /api/contacts`
- Auth: Staff JWT (`owner` | `staff`), rate-limited
- Body (`CreateStaffContactRequestSchema`):
  ```json
  {
    "name": "Arben Hoxha",
    "phone": "069 333 4444",
    "addStamp": true
  }
  ```
  - `addStamp` is optional (`boolean`, default `false`). When `true`, atomically creates the contact (`email = null`, `marketingConsent = false`), logs `create_customer`, opens card #1, and adds the first stamp (`stampCount: 1`).
- `201`: `StampCustomerStateResponse`
- Errors: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `409 CONTACT_EXISTS`, `429 RATE_LIMITED`

#### `GET /api/contacts/:id/stamps`
- Auth: Staff JWT (`owner` | `staff`)
- `200` (`StampHistoryResponseSchema`):
  ```json
  {
    "contact": { "id": "uuid", "name": "Elena Kola", "phoneE164": "+355691001001" },
    "entries": [
      {
        "id": "uuid",
        "action": "add_stamp",
        "actorName": "Besa Waiter",
        "cardId": "uuid",
        "stampId": "uuid",
        "details": { "cardNumber": 1, "stampCount": 3, "stampsRequired": 5 },
        "createdAt": "2026-12-02T14:00:00.000Z"
      }
    ]
  }
  ```
- Errors: `401 UNAUTHORIZED`, `404 NOT_FOUND`

#### `POST /api/contacts/:id/stamps`
- Auth: Staff JWT (`owner` | `staff`), rate-limited
- Body: empty (any body is ignored; the old `confirmRepeat` flag no longer exists and cannot bypass the cooldown)
- Behavior:
  - Rejects with `409 CARD_FULL` if `stampCount >= stampsRequired`.
  - Rejects with `409 RECENT_STAMP` if the last active stamp on the active card was `< 60 seconds` ago:
    ```json
    {
      "error": {
        "code": "RECENT_STAMP",
        "message": "Stamp just added — wait before adding another.",
        "details": {
          "retryAfterSeconds": 42,
          "lastStampAt": "2026-12-02T14:00:00.000Z",
          "lastStampBy": "Besa Waiter"
        }
      }
    }
    ```
  - Otherwise inserts the stamp, logs `add_stamp` in `stamp_audit_logs`, and returns `201`: `StampCustomerStateResponse` (with `lastStamp.addedAt` = now and `nextStampAvailableAt` = now + 60s).
- Errors: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 NOT_FOUND`, `409 RECENT_STAMP`, `409 CARD_FULL`, `429 RATE_LIMITED`

#### `POST /api/contacts/:id/stamps/undo`
- Auth: Staff JWT (`owner` | `staff`), rate-limited
- Body: empty
- Behavior:
  - Finds the latest non-undone stamp on the contact's active card. If none: `409 NO_STAMP_TO_UNDO`.
  - **Role gate:** If caller is `staff` and either `stamp.added_by !== req.auth.sub` OR elapsed time `> 60 seconds`, returns `403 FORBIDDEN`. `owner` may undo any last stamp at any time.
  - Marks `stamps.undone_at` + `stamps.undone_by`, logs `undo_stamp` in `stamp_audit_logs`, and returns `200`: `StampCustomerStateResponse`.
- Errors: `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 NO_STAMP_TO_UNDO`, `429 RATE_LIMITED`

#### `POST /api/contacts/:id/stamps/give-reward`
- Auth: Staff JWT (`owner` | `staff`), rate-limited
- Body: empty
- Behavior:
  - Locks the active card row (`SELECT ... FOR UPDATE`). If there is no active card or `stampCount < stampsRequired`, returns `409 CARD_NOT_FULL` (also makes a double tap return `409 CARD_NOT_FULL`).
  - Sets `reward_given_at` + `reward_given_by` on the completed card, logs `give_reward` in `stamp_audit_logs`, and returns `200` (`GiveStampRewardResponseSchema`):
    `StampCustomerStateResponse` (with a newly created active card at `cardNumber: previous + 1, stampCount: 0, rewardReady: false, completedCardsCount: previous + 1`, `lastStamp: null`, `nextStampAvailableAt: null`) plus:
    ```json
    "givenReward": {
      "cardId": "uuid",
      "cardNumber": 1,
      "rewardTitle": "Free dessert [PH]",
      "givenAt": "2026-12-02T14:05:00.000Z",
      "givenByName": "Besa Waiter"
    }
    ```
- Errors: `401 UNAUTHORIZED`, `404 NOT_FOUND`, `409 CARD_NOT_FULL`, `429 RATE_LIMITED`

### Google Wallet

Customers who signed up by QR can add a Google Wallet stamp card. Pass fields follow `DESIGN.md §12`. Apple Wallet is not built. Customers staff added at the counter (no QR sign-up, so no `deviceToken`) get no pass. Phone lookup is unchanged; `by-pass` is an extra way in.

#### Setup (Drini)
Until these are done the server runs in mock mode (`GOOGLE_WALLET_MODE=mock`) or answers `503 WALLET_NOT_CONFIGURED`.
- [ ] A Google Pay & Wallet Console issuer account. Copy its **issuer id**. → `GOOGLE_WALLET_ISSUER_ID`
- [ ] A Google Cloud project with the **Google Wallet API** enabled.
- [ ] A **service account** in that project with a **JSON key**. Add the service account's email as a user in the Wallet Console (Users → Invite, access: Developer or Admin). Then base64 the JSON key file and put it in `GOOGLE_WALLET_SA_KEY_B64` (secret: env var only, never in git or chat).
- [ ] While the issuer is in **demo mode**, add every Google account that will save a pass (Drini's own) as a **test user** in the Wallet Console. Until Google approves the issuer, passes show a **TEST ONLY** banner, and accounts that are not test users cannot save them.
- [ ] `PUBLIC_BASE_URL` must be a **public https origin** (the funnel link works). Google fetches the logo and (when N = 5) the stamp hero from here, so the front end must serve these under `client/public/wallet/`:
  - `/wallet/logo.png` — restaurant logo, 660×660 (demo-bistro: white "D" monogram on `#B83A22` [PH])
  - `/wallet/stamps-5-0.png` … `/wallet/stamps-5-5.png` — neutral stamp art for a 5-stamp card (white circles, check cut out so the pass colour shows through)
  - `/wallet/B-taco/stamps-5-0.png` … `stamps-5-5.png` and `/wallet/B-taco-photo/stamps-5-0.png` … `stamps-5-5.png` — the same six-frame strip for those styles. The server does not ship the PNGs.

#### Env vars
| var | required | meaning |
|---|---|---|
| `GOOGLE_WALLET_MODE` | no | `mock` (any case, trimmed) = in-memory mock client, fake save links, nothing sent to Google. Use for local dev and tests. Wins over the real vars. An unknown value is ignored (real or off, depending on the other vars) and logs a warning once. |
| `GOOGLE_WALLET_MOCK_FAIL` | no | Dev only, and only when `GOOGLE_WALLET_MODE=mock`. Set to `1` to make mock `upsertObject` and `patchObject` throw. Use it on a running server to prove a stamp still returns `201` and `wallet_passes.last_sync_error` is set. Ignored in real mode. |
| `GOOGLE_WALLET_ISSUER_ID` | real mode | Wallet Console issuer id. Prefixes every class and object id. |
| `GOOGLE_WALLET_SA_KEY_B64` | real mode | base64 of the service account JSON key. Never logged. |
| `GOOGLE_WALLET_ORIGINS` | no | comma list put in the save JWT `origins`. Default: origin of `PUBLIC_BASE_URL`. |
| `PUBLIC_BASE_URL` | no | public https origin for the logo. Default: `PUBLIC_APP_ORIGIN`. |

Mode is picked at startup: `GOOGLE_WALLET_MODE=mock` (case-insensitive, trimmed) → mock; else both real vars set → real Google, after checks; else wallet is off (save-link `503`, sync is a no-op). The startup log says which (`Google Wallet: mock mode | configured | not configured`).

In real mode the server parses `GOOGLE_WALLET_SA_KEY_B64` at boot (base64 JSON with `client_email` and a `private_key` that Node can load) and requires `PUBLIC_BASE_URL` or its fallback to be an `https` origin. If a check fails it logs one clear error (no key material) and treats Wallet as not configured (`503 WALLET_NOT_CONFIGURED` on save-link). A bad key never crashes the process.

#### Ids, barcode, tables
- Class id: `<issuerId>.rl_<slug>`. Object id: `<issuerId>.rl_<slug>_<24 hex random chars>`. No phone, email or contact id in any id. The pass token (`rlp_…`) and the Google object id are **per contact** and stay the same across give-reward and a new card: the existing pass is patched back to `"0 / N"`, it is not replaced.
- **The barcode is a QR code that encodes exactly `rlp_<32 chars>`**: the literal prefix `rlp_` then 32 URL-safe base64 characters (`[A-Za-z0-9_-]`, regex `^rlp_[A-Za-z0-9_-]{32}$`, 36 chars total). It is a random per-contact token, stored in `wallet_passes.pass_token` (unique). The prefix lets the scanner tell it from the table QR (a `/r/:slug` URL). Feed the scanned string unchanged to `GET /api/contacts/by-pass?code=`.
- Table `wallet_passes` (migration `004_wallet_passes.sql`): `contact_id` unique, `pass_token` unique, `object_id` unique, `created_at`, `last_synced_at`, `last_sync_error`, `reward_notified_card_id`. Run `npm run db:setup --prefix server` to apply it.
- Class (per restaurant): `issuerName` = restaurant name, `programName` = `"Stamp Card"`, `hexBackgroundColor` = `passBackgroundColor(walletBackgroundColor ?? brandColor)` — the optional override when set, otherwise `brandColor`. That colour is used only when it is a `#RRGGBB` hex with at least 4.5:1 contrast against white text; otherwise the class gets `#1A1A1A`. `programLogo` from `${PUBLIC_BASE_URL}/wallet/logo.png`, `reviewStatus: UNDER_REVIEW`, text module "How It Works". `walletBackgroundColor` lives on `restaurants.wallet_background_color` (migration `006_wallet_background_color.sql`, nullable text). It does not change `brandColor` or the site.
- Object: `accountName` = customer name, `loyaltyPoints` = label `Stamps`, value `"X / N"` (note the spaces, e.g. `"3 / 5"`; N = restaurant `stampsRequired`). **X is clamped to N**: the pass shows `min(count, N) / N`, never `"6 / 5"`, if the owner later lowers N below the stamp count. The staff API still returns the raw `stampCount`. Reward Ready stays true when `count >= N`. The hero (when N = 5) uses `min(count, 5)`.
- Reward text module: "Reward" / `"<title> at N stamps"`, or "Reward Ready" / `"Show this card to staff for your <title>."` when `count >= N`. `barcode` `QR_CODE`, `state: ACTIVE`.
- `heroImage` (when N = 5; `count` is `min(stampCount, 5)`):
  - if `walletHeroStyle` is set (`B-taco` or `B-taco-photo`): `${PUBLIC_BASE_URL}/wallet/<style>/stamps-5-{count}.png` (e.g. `/wallet/B-taco/stamps-5-3.png`, `/wallet/B-taco-photo/stamps-5-3.png`)
  - if `walletHeroStyle` is `null`: the generic `${PUBLIC_BASE_URL}/wallet/stamps-5-{count}.png`
  - The styled URL is a new path, so Google's image cache will not keep serving the old generic art after a style change.
  - When N is anything else, the hero is omitted on insert. On every later PATCH the field is always sent: the Image when N = 5, or `"heroImage": null` when N ≠ 5. That is Google's documented PATCH delete semantics (set the field to `null`); do not send an empty Image object, and do not use a full PUT/update just to clear it. `updateMask` is not required for the raw REST client because `JSON.stringify` keeps the null.
- `walletHeroStyle` lives on `restaurants.wallet_hero_style` (migration `005_wallet_hero_style.sql`; `007_wallet_hero_style_b_taco_photo.sql` adds `B-taco-photo` to the check). Known values are the zod enum `['B-taco', 'B-taco-photo']`; `null` is the generic set. Both styles use the strip rule above (`/wallet/<style>/stamps-5-{n}.png` when N = 5, no hero when N ≠ 5). Demo-bistro is seeded with `null`. For Serendiville: as the restaurant owner, `PATCH /api/restaurant/settings` with `{ "walletHeroStyle": "B-taco" }` or `{ "walletHeroStyle": "B-taco-photo" }`, then run `npm run wallet:resync -- <slug>` so already-saved passes are patched with the new hero URL. The front end must serve `client/public/wallet/B-taco/stamps-5-0.png` … `stamps-5-5.png` and `client/public/wallet/B-taco-photo/stamps-5-0.png` … `stamps-5-5.png` (and the generic `/wallet/stamps-5-*.png` for restaurants with no style).

#### Swapping the photo hero
Google Wallet caches hero images by URL, so overwriting `client/public/wallet/B-taco-photo/stamps-5-0.png` … `stamps-5-5.png` under the same URL does not reliably refresh already-saved passes. The safe swap is a new URL:
- Add a new style key (for example `B-taco-photo-2`) to the `walletHeroStyle` zod enum (`WalletHeroStyleSchema`, one line) and to the `restaurants_wallet_hero_style_known` check (a migration in the same shape as `007_wallet_hero_style_b_taco_photo.sql`). The check has to allow the value or the owner PATCH fails.
- The front end only recognises keys listed in `client/src/lib/stamp-style-registry.ts` (that file is on PR #10). Otherwise the customer site falls back to the default theme. Do these in order:
  1. Add the new key (for example `B-taco-photo-2`) to `WALLET_HERO_STYLE_IDS`.
  2. Map it to `"B-taco"` in `SITE_THEME`.
  3. `scripts/wallet-photo-hero.mjs <photo>` (also on PR #10) always writes six identical frames to `client/public/wallet/B-taco-photo/`. Run `node scripts/wallet-photo-hero.mjs <photo>`, then copy `stamps-5-0.png` … `stamps-5-5.png` into `client/public/wallet/<new-key>/` (for example `client/public/wallet/B-taco-photo-2/`).
- As the owner, `PATCH /api/restaurant/settings` with `{ "walletHeroStyle": "B-taco-photo-2" }`, then `npm run wallet:resync -- <slug>`.

A fresh database has `walletBackgroundColor` null, so the pass uses `brandColor` until the owner sets it (for example `#2A1A14` for the photo theme) and resyncs.

#### `POST /api/public/restaurants/:slug/wallet/google`
- Auth: customer `deviceToken` from QR signup, as header `Authorization: Bearer <deviceToken>` (same token the claim flow uses; must belong to this restaurant). Rate-limited `15/min` per IP.
- Body: none.
- `200` (`WalletSaveLinkResponseSchema`): `{ saveUrl: string, mock: boolean }`
  - real: `saveUrl = "https://pay.google.com/gp/v/save/<jwt>"`, `mock: false`. The JWT is RS256, signed with the service account key, claims `iss` = service account email, `aud: "google"`, `typ: "savetowallet"`, `origins`, `iat`, `payload.loyaltyObjects: [{ id }]`. The class and object are created through the REST API before the link is returned.
  - mock: `saveUrl = "https://mock-wallet.invalid/gp/v/save/<jwt>"` (signed with a throwaway dev key, does not open in Google), `mock: true`. The front end should not show it as a working button outside dev.
  - Calling again returns a fresh link to the same pass (same object id, same barcode token).
- Errors: `401 UNAUTHORIZED` (missing, malformed or other-restaurant token), `404 NOT_FOUND` (unknown slug), `429 RATE_LIMITED`, `502 WALLET_UPSTREAM_ERROR` (Google failed), `503 WALLET_NOT_CONFIGURED` (not set up and not in mock mode).
- The slug is checked first, so an unknown slug is always `404`, even with a bad token and even when Wallet is not configured (you will not get `503` for a typo).

#### `GET /api/contacts/by-pass?code=rlp_...`
- Auth: Staff JWT (`owner` | `staff`), rate-limited `30/min` per IP + staff user (its own counter, same limit as by-phone).
- Query (`LookupByPassQuerySchema`): `code` = the exact string the pass QR encodes, `^rlp_[A-Za-z0-9_-]{32}$`.
- `200`: `StampCustomerStateResponse`, the same body as `GET /api/contacts/by-phone` (add stamp, undo and give reward work on `contact.id` as usual).
- Errors: `400 VALIDATION_ERROR` (not an `rlp_` code, e.g. a table QR URL or a phone), `401 UNAUTHORIZED`, `404 NOT_FOUND` (well-formed but unknown, or the pass belongs to another restaurant), `429 RATE_LIMITED`.

#### Sync behaviour
- After a successful stamp add, undo or give reward (new card), and **after the DB transaction committed**, the server patches the contact's pass with the new `"X / N"` value, name, reward module and `heroImage` (or `heroImage: null` when N ≠ 5). It does not wait for Google: the staff request answers first.
- **"Your Reward Is Ready" message:** sent once per stamp card id, the first time that card's stamp count reaches or exceeds N (`stampsRequired`). That is usually the stamp that fills the card. Lowering N (`PATCH /api/restaurant/settings` `stampsRequired`) can also make an existing card reach the threshold: the following settings sync sends the one message for that card id. The id is stored in `wallet_passes.reward_notified_card_id`. Raising N later never resends the message for the same card, even if N is lowered again or the count crosses the threshold a second time (including undo then re-stamp). A new message is sent only for a new card, after give-reward, when that new card first reaches N. If the customer first saves the pass when the card is already full, that card id is recorded immediately and no message is sent, so a later settings sync does not fire one.
- After the owner changes `name`, `brandColor`, `stampsRequired`, `stampRewardTitle`, `walletHeroStyle` or `walletBackgroundColor` via `PATCH /api/restaurant/settings`, the class and every pass of that restaurant are patched (best effort, in the background). Lowering `stampsRequired` is what can trigger the reward message above. A `walletHeroStyle` change updates every pass's `heroImage` URL. A `walletBackgroundColor` change updates the class `hexBackgroundColor` (the 4.5:1 rule still applies; clearing it with `null` falls back to `brandColor`).
- **Resync already-saved passes:** `npm run wallet:resync -- <slug>` (root or `server/`) re-patches the class and every pass for that restaurant. It works in `GOOGLE_WALLET_MODE=mock`. It logs the restaurant, style, and patched/failed counts; it never logs keys or pass tokens. Exit code 1 if the slug is missing, Wallet is not configured, or any pass failed to sync.
- Contacts without a pass: no wallet call at all.
- A wallet failure never fails the staff request. It is logged (message only, no keys or tokens) and saved in `wallet_passes.last_sync_error`; the next successful sync clears it. Syncs for one contact run one at a time and each reads the current card from the DB, so the pass always ends on the latest state.

#### Mock mode
`GOOGLE_WALLET_MODE=mock` swaps in an in-memory client and prints one line per call (`[wallet:mock] patchObject <objectId> 3 / 5`, never the barcode token). Tests use the same mock client and also verify the JWT with a generated RSA key. `GOOGLE_WALLET_MOCK_FAIL=1` (mock mode only) makes `upsertObject` and `patchObject` throw; `ensureClass` and `addMessage` still succeed. Restart the server after changing it.

### Contacts & CSV Export

#### `GET /api/contacts?q=&consent=all&reward=all&sort=newest&page=1&limit=50`
- Auth: Staff JWT (`owner` | `staff`)
- Query: `q` (search name, email, or phone in any format — e.g. `069...`, `+35569...`, `00355...`, with spaces), `consent` (`all`|`consented`|`not_consented`), `reward` (`all`|`active`|`redeemed`|`expired`), `sort` (`newest`|`name`), `page` (>=1), `limit` (1..100, default 50)
- `200`: `{ contacts: [...], pagination: { page, limit, total, totalPages } }`
  - Note: `contact.reward` may be `null` for counter-created contacts who have not signed up via QR yet.

#### `GET /api/contacts/export.csv?q=&consent=all&reward=all&sort=newest`
- Auth: Staff JWT (**`owner` only**, `403 FORBIDDEN` for `staff`)
- `200` (`text/csv; charset=utf-8`): Columns `name,phone,email,birthday,marketing_consent,consented_at,reward_code,reward_status,reward_redeemed_at,reward_expires_at,created_at`

### Rewards & Redemption

All `:code` params are normalized server-side by stripping all whitespace and dashes and uppercasing before validation (e.g. `ab7-k2q` or `AB7 K2Q` → `AB7K2Q`).

#### `GET /api/rewards/:code`
- Auth: Staff JWT (`owner` | `staff`, rate-limited)
- `200`: `{ reward: { id, code, title, status, expiresAt, redeemedAt, redeemedBy, createdAt }, contact: { id, name, phoneE164, email } }`
  (`redeemedBy` is the redeeming staff user's display name or `null`)
- Errors: `401 UNAUTHORIZED`, `404 NOT_FOUND`, `429 RATE_LIMITED`

#### `POST /api/rewards/:code/redeem`
- Auth: Staff JWT (`owner` | `staff`, rate-limited)
- Atomic conditional `UPDATE ... WHERE redeemed_at IS NULL AND (expires_at IS NULL OR expires_at > now())`.
- `200`: `{ reward: { id, code, title, status: "redeemed", expiresAt, redeemedAt, redeemedBy }, contact }`
- Errors: `401 UNAUTHORIZED`, `404 NOT_FOUND`, `409 ALREADY_REDEEMED`, `409 REWARD_EXPIRED`, `429 RATE_LIMITED`

#### `POST /api/rewards/:code/undo-redeem`
- Auth: Staff JWT (**`owner` only**, `403 FORBIDDEN` for `staff`)
- Clears `redeemed_at` and `redeemed_by` and logs `{ actorStaffId, actorName, timestamp }` in `reward_audit_logs`.
- `200`: `{ reward: { id, code, title, status: "active" | "expired", expiresAt, redeemedAt: null, redeemedBy: null }, contact }`
- Errors: `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`

### QR Card & Restaurant Settings

#### `GET /api/qr`
- Auth: Staff JWT (`owner` | `staff`)
- `200`: `{ landingUrl, qrSvg, qrDataUrl, restaurant }`

#### `PATCH /api/restaurant/settings`
- Auth: Staff JWT (**`owner` only**, `403 FORBIDDEN` for `staff`)
- Body (`UpdateRestaurantSettingsRequestSchema`): partial `{ name?, tagline?, rewardTitle?, rewardDescription?, brandColor?, consentText?, offerActive?, rewardExpiryDays?, stampsRequired? (int 3..20, default 5 [PH]), stampRewardTitle? (1..60 chars, default "Free dessert [PH]"), walletHeroStyle? (`"B-taco"` | `"B-taco-photo"` or `null` to clear), walletBackgroundColor? (`#RRGGBB` or `null` to clear) }`
  - `walletHeroStyle` and `walletBackgroundColor` are also returned on login and `GET /api/auth/me` (there is no separate GET settings route). A value that is not a 6-digit hex (`^#[0-9A-Fa-f]{6}$`) or `null` is `400 VALIDATION_ERROR`.
- `200`: `{ restaurant }`

### Campaigns & MessageProvider Stub

#### `GET /api/campaigns/audience-counts`
- Auth: Staff JWT (`owner` | `staff`)
- `200`: `{ timezone, weekRange: { start, end }, counts: { all_consented: number, birthdays_this_week: number } }`

#### `GET /api/campaigns`
- Auth: Staff JWT (`owner` | `staff`)
- `200`: `{ campaigns: [...] }`

#### `POST /api/campaigns`
- Auth: Staff JWT (**`owner` only**, `403 FORBIDDEN` for `staff`)
- Body: `{ title, message, audienceType: "all_consented" | "birthdays_this_week", status?: "draft" | "ready" }`
- `201`: `{ campaign }`

#### `PATCH /api/campaigns/:id`
- Auth: Staff JWT (**`owner` only**, `403 FORBIDDEN` for `staff`)
- Body: partial `{ title?, message?, audienceType?, status? }`
- `200`: `{ campaign }`

#### `DELETE /api/campaigns/:id`
- Auth: Staff JWT (**`owner` only**, `403 FORBIDDEN` for `staff`)
- `200`: `{ deleted: true, id }`

#### `GET /api/campaigns/:id/audience-preview`
- Auth: Staff JWT (`owner` | `staff`)
- `200`: `{ campaignId, audienceType, timezone, weekRange, count, sample: [...] }`

#### `POST /api/campaigns/:id/send`
- Auth: Staff JWT (**`owner` only**, `403 FORBIDDEN` for `staff`)
- Calls `MessageProvider` (`LogOnlyMessageProvider`), saves attempt (`status = "sending_not_connected"`), returns `200`:
  `{ campaign, dispatch: { status: "sending_not_connected", code: "SENDING_NOT_CONNECTED", message: "sending not connected yet", provider: "log-only", recipientCount, loggedAt } }`
