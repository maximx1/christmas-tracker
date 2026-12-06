# Christmas Tracker — implementation spec

A small self-hosted site for tracking Christmas gifts: who we bought for, what, and
how much. Mobile-first. One Node process serves both the API and the web app.

## Stack (already decided — do not change)

- **Node ≥ 24**, server written in **TypeScript run directly by Node** (type stripping).
  - Only *erasable* TS syntax: no `enum`, no `namespace`, no constructor parameter properties.
  - Relative imports **must include the `.ts` extension** (`import { db } from "./db.ts"`).
  - Type-only imports must use `import type`.
- **SQLite via the built-in `node:sqlite`** (`DatabaseSync`). No native deps, no ORM.
- **Express 5** for HTTP.
- **React 19 + Vite + wouter** for the web app in `web/`. TypeScript (`.tsx`).
- Already installed: `express react react-dom wouter vite @vitejs/plugin-react typescript @types/*`.
  Do **not** add other dependencies without a strong reason.
- Scripts (in `package.json`, already present):
  - `npm run dev` → `node --watch-path=server server/index.ts` — one process: API + Vite in middleware mode (HMR).
  - `npm run build` → `vite build` → `web/dist`.
  - `npm start` → production: API + static `web/dist` with SPA fallback.
  - `npm run typecheck` → `tsc --noEmit`.
  - `npm run cli -- <cmd>` → `server/cli.ts`.

## Layout

```
server/
  index.ts        app setup, dev/prod static wiring, listen
  config.ts       env parsing
  db.ts           open DB, run migrations (schema below), PRAGMAs
  auth.ts         password hashing, sessions, API tokens, auth middleware
  access.ts       list role checks + THE gift visibility rule (single source of truth)
  routes/*.ts     auth, me, tokens, lists, members, people, gifts, import, help
  cli.ts          create-user, reset-password, list-users
web/
  index.html      (exists)
  src/main.tsx, src/App.tsx, src/api.ts, src/snow.ts, src/styles.css, src/pages/*.tsx, src/components/*.tsx
docs/
  API.md          human + LLM readable API guide (also served at GET /api/v1/help and /llms.txt)
  LLM-IMPORT.md   instructions for an LLM doing bulk imports (written separately)
data/             SQLite DB lives here (gitignored)
import/           real-data import files (gitignored)
```

## Config (env vars, `server/config.ts`)

| var | default | meaning |
|---|---|---|
| `PORT` | `3000` | |
| `HOST` | `0.0.0.0` | so phones on the LAN can reach it |
| `DB_PATH` | `./data/christmas.db` | create parent dir if missing |
| `ALLOW_SIGNUP` | `true` | `false` disables `POST /auth/register` (403) |
| `COOKIE_SECURE` | `false` | set `Secure` on the session cookie (when behind HTTPS) |
| `NODE_ENV` | — | `production` → serve `web/dist`; otherwise Vite middleware |

## Data model (`server/db.ts`)

Enable `PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;`. Use a `schema_version`
via `PRAGMA user_version` so future migrations can be appended. Timestamps are ISO strings
(`strftime('%Y-%m-%dT%H:%M:%fZ','now')`).

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,            -- sha256 hex of the raw token
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (...),
  expires_at TEXT NOT NULL                -- 60 days, sliding is not required
);

CREATE TABLE lists (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,                     -- e.g. "Christmas 2026"
  year INTEGER,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (...)
);

CREATE TABLE people (                     -- gift recipients on a list; NOT accounts
  id INTEGER PRIMARY KEY,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (...),
  UNIQUE (list_id, name)
);

CREATE TABLE list_members (               -- which accounts can open a list, and as whom
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,  -- "this account IS that person on this list"
  created_at TEXT NOT NULL DEFAULT (...),
  PRIMARY KEY (list_id, user_id)
);
CREATE UNIQUE INDEX list_members_person ON list_members(list_id, person_id) WHERE person_id IS NOT NULL;

CREATE TABLE gifts (
  id INTEGER PRIMARY KEY,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,  -- recipient
  description TEXT NOT NULL,
  cost_cents INTEGER,                     -- cost of ONE item (line total = cost_cents * quantity); NULL = unknown / TBD
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  status TEXT NOT NULL DEFAULT 'bought' CHECK (status IN ('planned','bought','wrapped','given')),
  giver TEXT NOT NULL DEFAULT '',         -- free text: "Santa", "Grandma (handmade)", "Mom & Dad"
  notes TEXT NOT NULL DEFAULT '',
  hidden_from_recipient INTEGER NOT NULL DEFAULT 1,
  show_as_secret INTEGER NOT NULL DEFAULT 0,      -- (migration 2) hidden gifts only: recipient sees a redacted "Secret gift"
  secret_hides_cost INTEGER NOT NULL DEFAULT 1,   -- (migration 2) ...and its price is hidden from them
  private_to INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- (migration 3) "Only me": visible only to this user; NULL = not private
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (...),
  updated_at TEXT NOT NULL DEFAULT (...)
);
CREATE INDEX gifts_list_person ON gifts(list_id, person_id);

CREATE TABLE api_tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,        -- sha256 hex
  token_prefix TEXT NOT NULL,             -- first 12 chars, for display ("xmas_ab12cd3…")
  list_id INTEGER REFERENCES lists(id) ON DELETE CASCADE,  -- NULL = all the user's lists
  read_only INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (...),
  last_used_at TEXT
);
```

## Auth (`server/auth.ts`)

- Passwords: `crypto.scrypt` (N=16384, r=8, p=1, keylen 64) with a 16-byte random salt; store
  `scrypt$<saltHex>$<hashHex>`; verify with `timingSafeEqual`. Min password length 8.
  Usernames: 2–32 chars, `[a-zA-Z0-9_.-]`.
- **Session tokens**: `sess_` + 32 random bytes base64url. Stored as sha256 hex. Returned in the
  login/register response body **and** set as cookie `xmas_session` (`HttpOnly; SameSite=Lax; Path=/;
  Max-Age=60d`, `Secure` when `COOKIE_SECURE=true`).
- **API tokens**: `xmas_` + 32 random bytes base64url. Shown once on creation, stored hashed.
- Middleware resolves the caller from `Authorization: Bearer <token>` (either kind) first, else the
  cookie. Result on `req` (use a typed helper, e.g. `getAuth(req)`):
  `{ user: {id, username, display_name}, kind: 'session' | 'api_token', tokenListId: number|null, readOnly: boolean }`.
  Expired sessions are rejected (and deleted). Update `api_tokens.last_used_at` on use.
- API-token restrictions, enforced centrally:
  - `readOnly` → any non-GET request → 403 `{"error":"token is read-only"}`.
  - `tokenListId` set → any list-scoped route for another list → 404; `GET /lists` returns only that list;
    `POST /lists` → 403.
  - API tokens cannot call `/auth/*` (except they work as auth), `/me` PATCH, or `/tokens*` → 403.
- CSRF: for cookie-authenticated non-GET requests require `Content-Type: application/json` (415 otherwise).
  Bearer-authenticated requests are exempt.
- Login failures return 401 `{"error":"invalid username or password"}` (same message either way).
  Add a tiny in-memory limiter: max 10 failed logins per username per 15 minutes → 429.

## Access rules (`server/access.ts`) — keep these in ONE place

Roles on a list: `owner` (everything, incl. members/rename/delete), `editor` (CRUD people + gifts +
import), `viewer` (read only). Non-members get **404** for anything about the list (don't leak existence).

**Gift privacy — the core rule.** For caller `U` on list `L`, let
`myPersonId = list_members(L, U).person_id`. The caller is the gift's *recipient* when
`g.hidden_from_recipient = 1 AND g.person_id = myPersonId`; everyone else sees every gift as stored.
For a recipient there are three modes (plus "not hidden", `hidden_from_recipient = 0`, a normal gift):

- **hidden** (`show_as_secret = 0`): invisible. visible = `NOT (hidden_from_recipient = 1 AND person_id IS myPersonId AND show_as_secret = 0)`.
- **secret, price hidden** (`show_as_secret = 1, secret_hides_cost = 1`): redacted row; adds its quantity to the
  recipient's count, nothing to their money total, and does not count as no-price.
- **secret, price shown** (`show_as_secret = 1, secret_hides_cost = 0`): redacted row with its price; counts like a normal gift.

- Implement as SQL fragments/helpers in `access.ts` (`giftSql`) used by **every** query that reads gifts or aggregates them
  (gift lists, single gift fetch, people totals, list totals, `/lists` overview totals, import duplicate
  checks that report back to the caller).
- Invisible gifts behave as if they don't exist: GET/PATCH/DELETE by id → 404; they are excluded from all
  counts and totals. A secret gift is readable by its recipient (redacted) but PATCH/DELETE → 404.
- Redaction happens on the server: for the recipient of a secret gift the API returns `description: "Secret gift"`,
  `giver: ""`, `notes: ""`, `created_by: null`, `secret: true`, and when the price is hidden `cost: null`,
  `line_total: null`, `cost_hidden: true` (status and quantity are kept).
- When a caller creates a gift for their own linked person, force `hidden_from_recipient = 0`
  (otherwise they'd create something they can't see). On write, if `hidden_from_recipient` is false then
  `show_as_secret = 0` and `secret_hides_cost = 1`.
- Import duplicate detection only considers gifts the importer sees unredacted (not their own invisible or secret gifts).
- **Only me** (`private_to`): a gift with `private_to` set exists ONLY for that user. `giftSql(alias, me, uid)` takes the caller's
  user id too, and `visible` gains `AND (private_to IS NULL OR private_to = uid)`; `forMe`/`secret`/`hidesCost` require
  `private_to IS NULL`, so the owner sees their private gift unredacted even if they are its recipient and the hidden/secret flags are
  ignored while private. For everyone else it is a 404 on GET/PATCH/DELETE and contributes nothing to any count, total, no-price
  count or import duplicate check. API: `private: boolean` on the gift (true only for its owner) and writable on POST/PATCH
  gifts and import items; on create / PATCH-to-true `private_to` = the caller, `false` clears it. The "own linked person gets
  `hidden_from_recipient = 0`" rule is unaffected.

Totals (computed over gifts visible to the caller):
- `count` = SUM(quantity)
- `total` = SUM(cost_cents * quantity) / 100 over gifts with a known cost (dollars, number); 0 for a secret gift with its price hidden
- `tbd_count` = number of gift rows with `cost_cents IS NULL`; 0 for a secret gift with its price hidden

**Shared totals ("Everyone sees").** The totals above are the caller's own view. `sharedSql()` (next to `giftSql` in `access.ts`) gives a
second pair, identical for every member of the list: per gift, the minimum it contributes for ANY member. With
`linked(g)` = a list member is linked to `g.person_id` on `g.list_id`:
`shared_visible = private_to IS NULL AND NOT (hidden_from_recipient = 1 AND linked(g) AND show_as_secret = 0)`;
`shared_count = quantity` when shared_visible, else 0;
`shared_money = cost_cents * quantity` when shared_visible AND the cost is known AND NOT (hidden_from_recipient = 1 AND linked(g) AND
show_as_secret = 1 AND secret_hides_cost = 1), else 0. (A gift hidden from a person with no linked account is hidden from nobody, so it counts.)
Exposed as `shared: {count, total}` on each person, in the list detail `totals`, and in each `/lists` entry's `totals`.

## HTTP API — all under `/api/v1`, JSON in/out

Money in the API is **dollars** as a number (`12.5`) or `null` for TBD; convert to/from cents in the
server (`Math.round(x*100)`). Errors: `{"error": "message"}` with 400/401/403/404/409/415/429.
Validate input; trim strings; cap lengths (names 100, description 200, notes/giver 500).

### Auth & account
| method | path | body | returns |
|---|---|---|---|
| POST | `/auth/register` | `{username, password, display_name}` | `201 {user, token}` + cookie. 403 if signup disabled, 409 if taken |
| POST | `/auth/login` | `{username, password}` | `{user, token}` + cookie |
| POST | `/auth/logout` | – | `{ok:true}`; deletes the session, clears cookie |
| GET | `/me` | – | `{user, auth_kind}` |
| PATCH | `/me` | `{display_name?, new_password?, current_password}` (`current_password` required if `new_password`) | `{user}` |

`user` = `{id, username, display_name}`.

### API tokens (session auth only)
| GET | `/tokens` | – | `[{id, name, token_prefix, list_id, list_name, read_only, created_at, last_used_at}]` |
| POST | `/tokens` | `{name, list_id?, read_only?}` (list_id must be a list the user belongs to) | `201 {…same fields, token}` — plaintext only here |
| DELETE | `/tokens/:id` | – | `{ok:true}` |

### Lists
| GET | `/lists` | – | `[{id, name, year, role, my_person_id, totals:{people, count, total, tbd_count, shared:{count, total}}}]` |
| POST | `/lists` | `{name, year?}` | `201 list` — creator becomes `owner` |
| GET | `/lists/:id` | – | **List detail** (below) |
| PATCH | `/lists/:id` | `{name?, year?}` owner | `list` |
| DELETE | `/lists/:id` | owner | `{ok:true}` |

**List detail** (`GET /lists/:id`) — one call that powers the main screen:
```json
{
  "id": 1, "name": "Christmas 2026", "year": 2026,
  "role": "editor", "my_person_id": 3,
  "people": [
    {"id": 3, "name": "Ava", "notes": "", "sort_order": 0,
     "linked_user": {"id": 2, "display_name": "Ava"} ,
     "count": 6, "total": 110.0, "tbd_count": 1, "shared": {"count": 6, "total": 110.0}}
  ],
  "totals": {"people": 17, "count": 23, "total": 755.0, "tbd_count": 2, "shared": {"count": 21, "total": 700.0}}
}
```
`shared` is what every member sees (the same in every member's response; see "Shared totals" above); `count`/`total`/`tbd_count` are the caller's own view.
People ordered by `sort_order, name`.

### Members (owner only, except self-leave)
| GET | `/lists/:id/members` | any member | `[{user_id, username, display_name, role, person_id}]` |
| POST | `/lists/:id/members` | `{username, role, person_id?}` | `201 member`; 404 unknown username; 409 already member or person already linked |
| PATCH | `/lists/:id/members/:userId` | `{role?, person_id? (null to unlink)}` | `member` |
| DELETE | `/lists/:id/members/:userId` | owner, or the user themselves | `{ok:true}`; 409 if it would remove the last owner |

### People (editor+ to write)
| GET | `/lists/:id/people` | – | same `people` array as list detail |
| POST | `/lists/:id/people` | `{name, notes?, sort_order?}` | `201 person`; 409 duplicate name (case-insensitive) |
| PATCH | `/lists/:id/people/:personId` | `{name?, notes?, sort_order?}` | `person` |
| DELETE | `/lists/:id/people/:personId` | – | `{ok:true}` (cascades gifts) |

### Gifts (editor+ to write)
Gift object:
```json
{"id": 9, "person_id": 3, "person_name": "Ava", "description": "Lego kit",
 "cost": 15.0, "line_total": 30.0, "quantity": 2, "status": "bought", "giver": "", "notes": "",
 "hidden_from_recipient": true, "show_as_secret": false, "secret_hides_cost": true,
 "private": false, "secret": false, "cost_hidden": false, "created_by": {"id": 1, "display_name": "Alex"},
 "created_at": "…", "updated_at": "…"}
```
| GET | `/lists/:id/gifts` | query `?person_id=` optional | visible gifts, newest first |
| POST | `/lists/:id/gifts` | `{person_id` **or** `person_name, description, cost?` (per item)`, quantity?, status?, giver?, notes?, hidden_from_recipient?, show_as_secret?, secret_hides_cost?, private?}` — `person_name` matches case-insensitively and **creates the person if missing** | `201 gift` |
| GET | `/lists/:id/gifts/:giftId` | – | `gift` |
| PATCH | `/lists/:id/gifts/:giftId` | any subset of the writable fields (incl. `person_id`) | `gift` |
| DELETE | `/lists/:id/gifts/:giftId` | – | `{ok:true}` |
| POST | `/lists/:id/gifts/:giftId/copy` | `{person_ids: [3, 5]}` (1–50 ids) | `201 {gifts: [gift]}` |

**Copy** gives one gift to several people ("a Gameboy for each kid"). The source must be one the caller may edit (visible and not a
redacted secret), else 404. Every id must be a person on the list, else 400 with `bad_person_ids` and nothing written; duplicate ids
collapse and the source's own person is skipped. Each copy takes the source's description, cost (per item), quantity, status, giver,
notes, `hidden_from_recipient`, `show_as_secret`, `secret_hides_cost` and `private` (private source → private copies owned by the
caller), with `created_by` = caller, through the same create helper as `POST /gifts` (so the "own linked person gets
`hidden_from_recipient = 0`" and secrecy-reset rules apply per copy). One transaction; the response has the gifts as the caller sees them.

### Bulk import (editor+) — used by LLM bots
`POST /lists/:id/import`
```json
{
  "dry_run": true,
  "people": [{"name": "Leo", "notes": "optional"}],
  "gifts": [
    {"person": "Ava", "description": "Lego kit", "cost": 15, "quantity": 1,
     "status": "bought", "giver": "", "notes": "", "hidden_from_recipient": true,
     "show_as_secret": false, "secret_hides_cost": true, "private": false}
  ]
}
```
- `people` optional; each is created if no case-insensitive match exists.
- Each gift's `person` is matched case-insensitively; missing people are auto-created.
- Duplicate detection: a gift is skipped if the list already has (or this same batch already contains)
  a gift with the same person, same description (case-insensitive, trimmed), same `cost_cents`
  (NULL equals NULL) and same giver (case-insensitive). Unless `"allow_duplicates": true`.
- Validate everything first. If any item is invalid → `400 {"error":"validation failed","errors":[{"index":3,"field":"cost","message":"…"}]}` and write nothing.
- Writes happen in a single transaction.
- Response (same shape for dry run, with nothing written):
  `{"dry_run": bool, "people_created": ["Leo"], "gifts_created": 12, "gifts_skipped": [{"index": 2, "reason": "duplicate"}]}`

### Help
- `GET /api/v1/help` and `GET /llms.txt` → `text/markdown` contents of `docs/API.md` (no auth).
- `GET /api/v1/health` → `{ok:true}` (no auth).

## Server wiring (`server/index.ts`)

```ts
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use("/api/v1", apiRouter);           // 404 JSON for unknown /api routes
if (production) {
  app.use(express.static(webDist));
  app.get("/{*splat}", (req, res) => res.sendFile(path.join(webDist, "index.html")));  // Express 5 syntax
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({ configFile: path.resolve("vite.config.ts"), server: { middlewareMode: true }, appType: "spa" });
  app.use(vite.middlewares);
}
```
Log `Christmas Tracker on http://HOST:PORT` at startup.

## CLI (`server/cli.ts`)
`npm run cli -- create-user <username> <display_name> <password>`,
`npm run cli -- reset-password <username> <password>`, `npm run cli -- list-users`.

---

## Web app (`web/src`)

Mobile-first (design at 375px wide first; must still look fine on desktop with a centered ~640px
column). Not fancy — clean and quick to use with one thumb while shopping.

### Theme — green, red, gold, silver
CSS custom properties in `styles.css`:
`--pine: #0b3d2a` (page background), `--pine-2: #14532d`, `--red: #b3132b`, `--red-dark: #7f0d1e`,
`--gold: #d4af37`, `--silver: #c9ced6`, `--snow: #fbfaf5` (card background), `--ink: #1d2320`.
Dark green page, cream cards with a thin gold border, red primary buttons, gold for totals/money,
silver for secondary text/borders. System font stack; big tap targets (≥44px). Use `env(safe-area-inset-*)`.

### Data access (`api.ts`)
`fetch` wrapper with `credentials: "same-origin"`, JSON bodies, throws `Error(message)` from
`{error}`; on 401 redirect to `/login`. Typed functions for every endpoint above.
Format money as `$1,234.50`; `null` → "TBD".

### Routes (wouter)
- `/login`, `/register` — simple forms. After success go to `/`.
- `/` — **My lists**: cards showing name, my role, people count, gift count, total `$`.
  "New list" form (name defaults to `Christmas <current year>`). If the user has exactly one list,
  still show this page (don't auto-redirect).
- `/lists/:id` — **the main screen**:
  - Sticky header: list name, grand totals (`N gifts · $X` and `TBD: n` if any), and a muted line "Everyone sees: N gifts · $X"
    (the shared totals), or "Everyone sees the same totals" when they equal the caller's own. Desktop: stat cards "Your total" and
    "Everyone sees"; the person panel shows "Everyone sees: …" when it differs; My lists cards show "Everyone sees $X" only when it differs.
  - People as cards/rows: name, count, total. Tap to expand → that person's gifts (description,
    qty if >1, line total with "$X each" when qty > 1, status chip, giver, a small lock label when hidden and the
    person is linked: "Hidden from <name>" / "Secret to <name>" / "Secret to <name> (price shown)").
    Secret gifts seen by their recipient show as an italic "Secret gift" with "Hidden" as the price and are not editable. Tap a gift → edit sheet (editor+). Delete with a confirm.
  - Floating red "+" button (editor+) → **Add gift sheet** (bottom sheet on mobile): person select
    (with "+ New person…" option that reveals a name field), description (autofocus), cost (numeric
    keypad `inputmode="decimal"`, blank = TBD; labelled "Item cost", with a "2 × $1.00 = $2.00" hint when qty > 1),
    quantity stepper, status (segmented: planned / bought /
    wrapped / given; default bought), giver, notes, first a top-level "Only me — hide this from everyone else on the list" checkbox
    (default off; when on, the three boxes below are hidden and ignored; private gifts show an "Only you" lock label), then "Hide from <person> if they have an account"
    toggle (default on); when on, a sub-option "Still count it for them as a secret gift" (default off); when that is on,
    a further sub-option "Hide the price too" (default on). Pre-select the person when opened from an expanded person card.
    Below "For", an "Also give to:" row of toggle chips (every other person; none selected; hidden when there is nobody else) makes the
    save also copy the gift to those people (create, then the copy endpoint); toast "Added Gameboy for Rosie, Teddy and Ginny".
    The edit sheet has a "Copy to…" button next to Delete that reveals the same chips and a confirm button (toast "Copied to Rosie and Teddy").
    After save: keep the sheet's person, clear the rest (chips included), show a small toast — fast repeated entry.
  - "Add person" (editor+) inline at the bottom of the people list.
  - Link to settings (owner) via a gear icon.
  - Viewer role: no add/edit controls.
- `/lists/:id/settings` — owner: rename list/year; members table (add by username with role
  owner/editor/viewer and optional "is person…" select; change role; link/unlink person; remove);
  people management (rename, notes, reorder via up/down buttons, delete with confirm); delete list
  (type the list name to confirm). Non-owners see members read-only + a "Leave list" button.
- `/account` — change display name/password; **API tokens**: list (name, prefix, scope, read-only,
  last used, revoke), create form (name, list scope select "All my lists"/specific list, read-only
  checkbox) → show the token once in a copyable box with a warning; link to `/api/v1/help`.
- Top bar on every signed-in page: app name (links `/`), account link, sign out.

### Snow easter egg (`snow.ts`)
- `shouldSnow(now = new Date(), rand = Math.random)`: local date. Dec 25 → `true`.
  Dec 1–24 → `rand() < 0.05`. Otherwise `false`. URL override `?snow=1` forces on, `?snow=0` off.
- Decide once per page load (not per route change).
- When on: a fixed full-viewport `<canvas>` behind the content (`z-index: 0; pointer-events: none`;
  app content `position: relative; z-index: 1`), ~120 flakes of varying size/speed/drift, white with
  some transparency, `requestAnimationFrame`, handles resize and pauses when the tab is hidden.
  If `prefers-reduced-motion: reduce`, use ~40 slow flakes.
- On Dec 25 only, also show a small "Merry Christmas!" line in the top bar.

### Quality bar
- `npm run typecheck` passes. `npm run build` passes.
- No console errors. Works at 375×812.
