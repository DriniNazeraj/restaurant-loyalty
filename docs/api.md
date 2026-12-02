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
| `PATCH /api/restaurant/settings` | Yes | `403` | Owner only (includes `stampsRequired`, `stampRewardTitle`) |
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
- `200`: `{ "restaurant": { id, slug, name, tagline, rewardTitle, rewardDescription, brandColor, consentText, offerActive, rewardExpiryDays } }`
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
- `200`: `{ token, staff: { id, email, name, role, restaurantId }, restaurant: { ..., timezone, stampsRequired, stampRewardTitle } }`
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
- Body (`UpdateRestaurantSettingsRequestSchema`): partial `{ name?, tagline?, rewardTitle?, rewardDescription?, brandColor?, consentText?, offerActive?, rewardExpiryDays?, stampsRequired? (int 3..20, default 5 [PH]), stampRewardTitle? (1..60 chars, default "Free dessert [PH]") }`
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
