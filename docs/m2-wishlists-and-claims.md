# M2 design: wishlist import, ideas and claiming

Status: **proposal, nothing built.** Written 2026-12-06 against the working tree that has "Only me"
(`private_to`) and the shared "Everyone sees" totals.

## TL;DR

- **Ideas become their own pool**, separate from gifts. An *idea* is "something we could get Mom": a
  description, a link, a listed price. Ideas never count toward any total, any "without a price" warning,
  or "Everyone sees". They sit in a collapsed **Ideas** section under each person.
- **Claiming an idea turns it into a gift.** "I'll get this" creates a normal `planned` gift, linked back
  to the idea, hidden from the recipient. From then on it counts and behaves like any other gift. Unclaim
  deletes that gift, and the idea goes back to unclaimed.
- **The recipient can never see a claim.** A claim is a separate, hidden gift row. Nothing is written to
  the idea when it's claimed, so the recipient's view of an idea is identical whether or not anyone
  claimed it.
- **Gifts get a real `url` field.** Ideas have one too, and claiming copies it across. Links don't go in
  `notes`.
- **Wishlist import: paste first, fetch maybe later.** One "Add ideas" box per person accepts product
  links and/or the text you get by selecting and copying an Amazon wishlist page. The server parses it
  with no network calls, you check a preview, and it saves. Fetching a wishlist from its **URL** on the
  server is the nicest UX but the least reliable (Amazon bot-blocks it and its Conditions of Use forbid
  scrapers). That part waits for a one-afternoon spike from the real server, and the paste box is always
  there as the fallback. The LLM import API gains an `ideas` array for messy inputs such as screenshots.
- **The solo "Dad" mode stays simple.** With no ideas, the only new UI is one small "Add ideas…" link.
  On a list with a single editor, the claim button reads "Add to gifts" and no names are shown.

Open questions are [at the end](#open-questions-for-the-owner). Most have a recommended default.

---

## 1. Why ideas aren't just `planned` gifts

The request was "it could be a 'planned' thing when you import them". `planned` already exists, but it
**counts toward totals today**: it means "we've decided to get this, it'll cost about $X". Importing a
30-item Amazon wishlist as planned gifts would add something like $800 to Mom's total and 30 to her gift
count, with nothing bought. That's the muddying to avoid. Existing planned gifts must also keep meaning
what they mean now.

So the flow is **idea → (claim) → planned gift → bought → wrapped → given**. The "planned when imported"
intuition still holds, one tap later. For the solo case, the import preview also offers **"Add as planned
gifts instead"** for when you paste only what you've decided to buy (see §4).

| | Idea | Gift (any status) |
|---|---|---|
| Counts in totals / gift count | never | yes (as today) |
| "Without a price" warning | never | yes (as today) |
| "Everyone sees" | never | as today |
| Has a link | yes | yes (new) |
| Status chip | no | yes |
| Can be claimed | yes | — (it *is* the claim) |

---

## 2. Wishlist import per person

### What's realistically available

| Approach | Works for | Reliability | Notes |
|---|---|---|---|
| **A. Server fetches a public wishlist URL** (`amazon.com/hz/wishlist/ls/<ID>`) | Amazon lists set to *Public* or *Shared*; *Private* lists need a login | **Low and unpredictable** | Amazon uses AWS WAF, CAPTCHAs, IP reputation and TLS fingerprinting. One 2026 write-up reports ~70% of plain requests to product pages blocked, even from residential IPs. Lists load about 10 items per request through a pagination endpoint, so the parser depends on markup and endpoints that change without notice. Amazon's Conditions of Use prohibit robots and data-extraction tools. A family app making a few user-initiated fetches is low-stakes, but it is against the letter. The countermeasures (rotating proxies, headless browsers, CAPTCHA solvers) are out of bounds for this project anyway: new dependencies, a paid service, and evasion. |
| **B. Official Amazon API** | — | n/a | There's no wishlist API. PA-API 5 was retired in 2026 in favour of the Creators API, which needs an Associates account with qualifying sales and covers product lookups, not lists. Dead end. |
| **C. Paste the page's copied text** (open the list, Select All, Copy, paste) | Any list you can open in your own browser, private ones included | **Medium-high** | No bot blocking, because the user's browser already fetched the page. The text is noisy (title, "by Brand", rating, price, "Added Nov 3", "Add to Cart"…) but regular enough for a forgiving line parser, and the preview catches mistakes. It doesn't carry links, though. Clumsy on a phone, easy on a desktop. |
| **D. Paste product links**, one per line (from the share button) | Amazon and any store | **High** for the link, **medium** for title/price | Amazon URLs usually contain a title slug and ASIN (`/Some-Product-Name/dp/B0ABC12345`), so a description comes from the URL alone with no fetch. `a.co/d/…` short links need one redirect lookup (read the `Location` header, don't load the page). Non-Amazon stores often publish `og:title` / JSON-LD `Product.offers.price`, so a best-effort fetch fills price; if it fails, the item lands with price unknown. |
| **E. Bookmarklet** run on the wishlist page | Amazon, any list the user can see | Medium | Runs in the user's logged-in browser, so it handles private lists and isn't blocked. It still breaks when Amazon changes its markup, is awkward to install on phones, and is one more thing to maintain. Worth it only if C/D turn out annoying in practice. |
| **F. LLM via the existing import API** | Anything, including screenshots | High (with a human checking the dry run) | Already almost there: add an `ideas` array to `/import` and a section to `LLM-IMPORT.md`. Needs an LLM and an API token, so it's a power-user path. |
| Other registries (Target, Walmart, Etsy, Babylist, MyRegistry…) | — | varies | No common format. D (links plus generic `og`/JSON-LD) covers most of them reasonably. Walmart and Target also bot-block heavily, so expect description-from-link only. |

### Recommendation

**Primary: one paste box ("Add ideas for Mom") that accepts any mix of links and copied text (C + D).**
The server splits the input into candidate items, with no network for C and only `a.co` redirect
resolution plus optional `og`/JSON-LD enrichment for D. You get an editable preview, untick what you
don't want, and save.

**Fallback / power path: the LLM import API (F)** for screenshots, handwritten lists and anything the
parser chokes on.

**Wishlist-URL fetch (A): build only after a spike passes.** Spend an afternoon fetching a few real
public lists *from the actual server* (home IP versus VPS matters a lot). If it mostly works, the same
paste box accepts the list URL and tries to fetch it. When Amazon blocks it, the box says so in plain
words with the fallback: *"Amazon didn't let us read that list. Open it, press Select All, Copy, and
paste the text here."* No retries, proxies or CAPTCHA handling. If the spike fails, skip A for good.

### Parsing rules (C + D)

- A line that contains a URL becomes one item. Text on the same line before the URL becomes the
  description; otherwise the description comes from the URL slug (dashes → spaces), or the store page's
  title if enrichment ran.
- Copied Amazon text is split into blocks at the "Add to Cart" / "See all buying options" / "Added
  <date>" markers. In each block the first long line is the title, the first `$1,234.56` is the price,
  and "Quantity: N" / "Needs: N" (if present) is the quantity. Noise lines are dropped: ratings, "by …",
  "Prime", "Sponsored", "Delete", "Move".
- Anything unparseable becomes a raw-text item with a warning in the preview, never a silent drop.
- **Dedupe key** (`source_key`): the ASIN for Amazon links (`/dp/<ASIN>`, `/gp/product/<ASIN>`), else the
  URL without query string or fragment, else the lowercased description. Re-pasting the same list adds
  only new items. Dedupe only looks at ideas the importer can see (same rule as gift import), so
  it never reveals a hidden or "Only me" idea. That means there's no DB-level unique index (see §5).
- Prices are stored as the **listed price at import time**, shown muted ("$24.99 listed"). USD only. Other
  currency symbols are kept in the description and the price is left blank.

### Link-fetching safety (only D-enrichment and A make server requests)

Server-side fetching of user-supplied URLs is an SSRF risk on a home server. Allow `http(s)` only;
resolve DNS and refuse private, loopback and link-local addresses (`10/8`, `192.168/16`, `127/8`,
`169.254/16`, `::1`, `fc00::/7`, and the Docker bridge); re-check after every redirect, with at most 3
redirects. Cap time at 5 s and the body at 1 MB, send no cookies, and use a plain identifying
User-Agent with no browser spoofing. Allow editor+ only, and add a small per-user rate limit, like the
login limiter.

---

## 3. Claiming

### The model

A **claim is a gift with `idea_id` set**. "I'll get this" on an idea creates, in one transaction:

```
gift { person_id = idea.person_id, description = idea.description, url = idea.url,
       cost = idea.price, quantity = 1, status = 'planned', giver = <my display name>,
       idea_id = idea.id, created_by = me, hidden_from_recipient = 1 }
```

- **Who claimed it** = the claim gift's `created_by`. No new column is needed.
  `giver` pre-fills with the claimer's name and can be changed: "Leo & Ava", or "Leo" when a parent
  claims on behalf of a kid with no account.
- **Unclaim** = delete that gift (the existing `DELETE /gifts/:id`). The UI offers "Unclaim" while it's
  `planned`. Once it's bought, the button becomes plain "Edit" and deleting asks for confirmation as usual.
- **Convert to bought** = edit the claim gift like any gift. The idea row also offers a one-tap "Mark
  bought" for the claimer.
- **Totals**: an unclaimed idea counts nowhere. The claim gift counts exactly like any gift of its status,
  privacy and price. A claimed gift for a linked Mom counts in Dad's and the kids' totals but not in
  "Everyone sees", which is already the rule for gifts hidden from a linked person.
- **Deleting an idea** leaves its claim gifts alone (`ON DELETE SET NULL`). Someone bought it; that's
  still true.
- **Moving a claim gift to another person** (PATCH `person_id`) clears `idea_id`.

### Who sees a claim

| Viewer | Sees the idea? | Sees that it's claimed / by whom? |
|---|---|---|
| Other members (not the recipient) | yes, unless it's "Only me" | yes: "Claimed by Dad · planned" |
| The recipient (account linked to that person) | only ideas visible to them (their own wishes, §3.3) | **never** |
| Viewer role | yes | yes (read-only, can't claim; see open question 5) |
| API token | as its owner | as its owner |

### Privacy rules (the critical part)

These go into `access.ts` next to `giftSql`, as `ideaSql()` plus a claim fragment, so the rules still
live in one place.

1. **Ideas follow the gift rules where they make sense.** `hidden_from_recipient` defaults to 1, so the
   recipient doesn't see it at all. It is forced to 0 when the creator *is* the recipient: Mom adding her
   own wishes, the same rule gifts have today. `private_to` ("Only me") works as for gifts. *Secret*
   modes don't apply to ideas, which have no totals to redact.
2. **Claims are always hidden from the recipient.** A claim gift is created with
   `hidden_from_recipient = 1`. The claimer chooses only *hidden* (default) or *secret gift* (price hidden
   or shown), the existing modes. "Hide from Mom" is locked on while the gift is linked to an idea.
3. **Claim state is derived, never stored on the idea.** `claims` for an idea = gifts with
   `idea_id = idea.id` that are **`plain`-visible to the caller** (the existing `giftSql().plain`). For the
   recipient, every claim is hidden or redacted, so the set is empty. Their own wish looks exactly as it
   did before anyone claimed it, and the idea row's `updated_at` never changes on a claim.
4. **Redacted rows drop the link.** A secret claim gift shown to the recipient as "Secret gift" returns
   `idea_id: null` and `url: ""`, along with the existing redactions.
5. **The claim endpoint must not be an oracle.** If the caller is the idea's recipient, `POST …/claim`
   returns the same `403 "you can't claim your own idea"` **before** looking at existing claims, so a
   recipient can't probe "already claimed" via a 409.
6. **Claims can't go private.** A claim exists to tell others "I've got this", so PATCH `private: true` on
   a claim gift returns 400 ("unclaim it first"). The exception is claims of an *Only me* idea, which are
   created private and stay that way.
7. **Nothing auto-archives an idea when it's bought.** If Mom's own wish vanished from her list when
   someone bought it, that would leak. Only the idea's creator can delete or edit a recipient-visible
   wish. Others can claim it, nothing else.
8. **Tests** (`smoke-test.ts`): the recipient's `GET /ideas`, `GET /lists/:id` person `ideas` counts,
   `GET /gifts`, `/import` dry-run dedupe, and `POST /claim` responses must be byte-identical before and
   after another member claims one of her wishes.

### 3.3 The recipient's own wishlist

Because of rule 1, if Mom pastes **her own** Amazon list onto her own person, she sees it as "Your
wishlist", the kids see it as ideas they can claim, and Mom never learns which ones they claimed. The
data model gets this for free. The open question is whether to expose it in the M2 UI (question 2).

A known wrinkle: Mom's own wish and Dad's hidden idea for the same item can both exist, because dedupe
can't look at rows she can't see. Non-recipients get a "Same item as on Mom's wishlist" hint (matching
`source_key`) and the claim warning covers both rows.

### Conflicts: two people claim the same idea

Use a **soft lock**. `POST …/claim` on an idea that already has a claim visible to the caller returns
`409 {"error":"already claimed","claims":[{by, giver, status}]}` unless the body has `"confirm": true`.
The UI turns that into "Dad already claimed this. Claim it too?" Both claims then exist and the idea
shows "Claimed ×2". That's legitimate for "needs 2" items or split gifts, and harmless otherwise. The
check and insert happen in one `BEGIN IMMEDIATE` transaction (the existing `tx()`), so two simultaneous
taps can't both slip through without the second seeing the first.

---

## 4. The two usage modes

**Collaborative**: Mom, Dad and older kids on one list. Ideas are a shared brainstorm, and claims stop
two people buying the same thing.

**Solo**: Dad alone (maybe Mom too), one person per kid, kids with no accounts. Ideas are a parking lot
for the kid's Amazon list, and claiming is just "I'm getting this one".

The UI decides without a setting:

| Thing | When it appears |
|---|---|
| "Add ideas…" | Always, but as a small secondary text link at the bottom of an expanded person card / desktop person panel, never on the FAB |
| Ideas section | Only for a person who has ideas; collapsed by default, with a header like "Ideas · 12 (3 claimed)" |
| Claimer names, "Claimed by…", conflict prompt | Only when the list has 2+ members who can edit; otherwise the button says **"Add to gifts"** and a claimed idea just shows a check "In gifts" |
| Desktop Gifts / Ideas switch | Only when the list has any ideas |
| "Add as planned gifts instead" (import preview) | Always; the shortcut for solo Dad who pastes only what he'll buy |
| Link field on the gift sheet | Always (one more input, after Notes); links show as a small ↗ on rows |

A list nobody imports into looks and works exactly as now, plus one link and one optional input.

---

## 5. Data model (migration 4, additive)

Appended to `migrations` in `server/db.ts`. Existing rows keep their meaning: `url` defaults to `''` and
`idea_id` to `NULL`, so every existing gift is a plain, unlinked gift, and no totals change.

```sql
CREATE TABLE ideas (
  id INTEGER PRIMARY KEY,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,   -- who it's for
  description TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  price_cents INTEGER,                         -- listed price when added; NULL = unknown. Never in any total.
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),   -- "needs N" on a wishlist
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','paste','link','wishlist','api')),
  source_key TEXT,                             -- ASIN / normalized URL / lowercased description, for re-import dedupe
  hidden_from_recipient INTEGER NOT NULL DEFAULT 1,
  private_to INTEGER REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ideas_list_person ON ideas(list_id, person_id);

ALTER TABLE gifts ADD COLUMN url TEXT NOT NULL DEFAULT '';
ALTER TABLE gifts ADD COLUMN idea_id INTEGER REFERENCES ideas(id) ON DELETE SET NULL;
CREATE INDEX gifts_idea ON gifts(idea_id) WHERE idea_id IS NOT NULL;
```

Why a separate table rather than an `is_idea` flag on `gifts`: every existing gift query, total, import
dedupe and API consumer (including LLM scripts reading `GET /gifts`) stays correct without changes. An
idea can't leak into a total because no total ever reads the table. The cost is a small `ideaSql()` in
`access.ts`, which is simpler than `giftSql` (no secret modes).

There's deliberately **no unique index on `source_key`**: a unique conflict against a row the caller
can't see would reveal it. Dedupe is done in code over visible ideas, as for gifts.

Validation: `url` must be `http(s)://…` and at most 2000 chars (rejecting `javascript:` and similar);
it renders with `target="_blank" rel="noopener noreferrer nofollow"`. Description, notes and person
name caps are the same as for gifts.

---

## 6. API additions (`/api/v1`)

**Gift object** gains `url` (string) and `idea_id` (number|null; null and `url: ""` on redacted rows).
`url` is writable on POST/PATCH gifts and import gifts.

**Idea object**
```json
{"id": 4, "person_id": 3, "person_name": "Mom", "description": "Silver hoop earrings",
 "url": "https://www.amazon.com/dp/B0ABC12345", "price": 45.0, "quantity": 1, "notes": "",
 "source": "paste", "hidden_from_recipient": true, "private": false,
 "claims": [{"gift_id": 31, "by": {"id": 2, "display_name": "Dad"}, "giver": "Dad", "status": "planned"}],
 "created_by": {"id": 1, "display_name": "Ava"}, "created_at": "…", "updated_at": "…"}
```
`claims` is always computed with the `plain` rule, so it is always `[]` for the recipient.

| method | path | body | returns |
|---|---|---|---|
| GET | `/lists/:id/ideas` | `?person_id=` optional | visible ideas, newest first |
| POST | `/lists/:id/ideas` | `{person_id` or `person_name, description, url?, price?, quantity?, notes?, hidden_from_recipient?, private?}` | `201 idea` |
| PATCH | `/lists/:id/ideas/:ideaId` | any writable subset | `idea`; recipient-visible wishes: creator only |
| DELETE | `/lists/:id/ideas/:ideaId` | – | `{ok:true}`; claim gifts are kept |
| POST | `/lists/:id/ideas/parse` | `{text}` (later `{url}`) | `{items:[{description, url, price, quantity, source_key, duplicate, warning}]}`, writes nothing |
| POST | `/lists/:id/ideas/:ideaId/claim` | `{giver?, status? (planned\|bought), cost?, quantity?, show_as_secret?, secret_hides_cost?, confirm?}` | `201 {gift, idea}`; `409 already claimed` without `confirm`; `403` for the recipient (checked first) |

Unclaim is `DELETE /lists/:id/gifts/:giftId` (existing).

**People / list detail**: each person gains `ideas: {count, claimed}` over ideas visible to the caller,
with `claimed` computed with the `plain` rule. Ideas are **not** added to `totals`.

**Import** (`POST /lists/:id/import`) gains an optional `ideas` array:
```json
"ideas": [{"person": "Mom", "description": "Silver hoop earrings",
           "url": "https://www.amazon.com/dp/B0ABC12345", "price": 45, "quantity": 1,
           "notes": "", "hidden_from_recipient": true, "private": false}]
```
Ideas are deduped by `source_key` against ideas the caller sees, and the response adds `ideas_created`
and `ideas_skipped`. Same transaction and dry-run semantics as gifts.

---

## 7. UI sketches

### Mobile: person card (expanded)

```
┌ Mom ─────────────────────── 3   $140  ▾ ┐
│  Scarf                 $30  [bought]     │
│  Candle set ×2   $44 ($22 each) [planned]│
│     from Dad · 🔒 Hidden from Mom  ↗      │
│  [+ Add gift for Mom]                    │
│                                          │
│  💡 Ideas · 12 (3 claimed)            ▸  │  ← collapsed; only if Mom has ideas
│  Add ideas…                              │  ← small text link
└──────────────────────────────────────────┘
```

Ideas expanded (muted, dashed left border, no status chip, grey price):

```
│  💡 Ideas · 12 (3 claimed)            ▾  │
│  Silver hoop earrings   $45 listed  ↗    │
│                       [I'll get this]    │
│  Bath bomb set          $18 listed  ↗    │
│                  ✓ Claimed by Ava · planned │
│  Show 10 more                            │
```

Tapping an idea opens a small **idea sheet** (edit fields, link, delete). The claim button opens a
**claim sheet**:

```
I'll get this for Mom
  Silver hoop earrings · $45 listed ↗
  From      [Ava            ]
  Price     [$45.00]   Qty [1]
  Status    (planned) bought
  🔒 Hidden from Mom  (always, while it's a claim)
     ☐ Still count it for her as a secret gift
  [ Claim it ]
```

### Mobile: "Add ideas" sheet (paste → preview)

```
Add ideas for Mom
  Paste product links, or copy everything on a wishlist page and paste it here.
  ┌──────────────────────────────────────┐
  │ https://a.co/d/3xYz…                 │
  │ Silver hoop earrings $45.00 …        │
  └──────────────────────────────────────┘
  [ Read it ]                              or  add one idea by hand ▸

  Found 14 · 2 already in Mom's ideas
  ☑ Silver hoop earrings        $45.00  ↗
  ☑ Bath bomb set               $18.00  ↗
  ☐ Kindle case  (duplicate)    $22.00  ↗
  ⚠ "Prime Video…"  couldn't read this one   ✎
  ☑ Hide these from Mom   ← only shown if Mom has an account
  ☐ Add as planned gifts instead
  [ Add 12 ideas ]
```

### Desktop

- The left column stays unchanged. No idea counts go in the money column.
- Above the table, a **Gifts | Ideas (12)** segmented switch appears when the list has ideas. The Ideas
  table has columns Person (in "All"), Idea, Listed price, Link ↗, Claim. Claim holds either an
  `I'll get this` button or "Ava · planned". Filter: "Unclaimed only". The person panel gets an
  "Add ideas…" secondary button next to "Add gift for…".
- The gift table gains a ↗ link icon in the Gift cell when `url` is set.

---

## 8. Changes to `docs/LLM-IMPORT.md`

Add a section **"Wishlists and ideas"**:

- If you're given a wishlist (Amazon text, a screenshot, a list of links, "things Mom said she wants"),
  import its items as **`ideas`**, not `gifts`. Gifts are things someone has decided to buy.
- Put the product link in `url`, never in `notes`. `price` is the listed price, or `null`. Don't guess.
- Keep `hidden_from_recipient: true` unless the human says the wishlist owner is entering their own list.
- Never claim ideas or turn them into gifts unless asked. If asked, use `POST …/ideas/:id/claim`.
- Re-importing the same wishlist is safe: items with the same link or ASIN are skipped.
- Gifts also accept `url` now.

Add `ideas_created` / `ideas_skipped` to the dry-run checklist. `docs/API.md` and `SPEC.md` get the
§5/§6 content.

---

## 9. Phased plan

Each phase ships on its own and leaves the app coherent.

| Phase | Scope | Size |
|---|---|---|
| **1. Ideas + links (solo mode complete)** | Migration 4; `gifts.url` (gift sheet field, ↗ on rows); `ideas` table and CRUD; `ideaSql()` in `access.ts`; collapsed Ideas section; "Add ideas" sheet with the **link-per-line** parser (no network, slug titles); "Add to gifts" (= claim, single editor wording); unclaim; recipient-leak smoke tests | M |
| **2. Collaboration** | Claimer names, "Claimed by", soft-lock 409 + confirm, claim sheet with secret modes, the "can't go private" and "hide locked" rules, desktop Gifts/Ideas switch and Ideas table, `ideas` in `/import`, LLM-IMPORT/API docs | M |
| **3. Better import** | Amazon copied-text parser; `a.co` short-link resolution; `og`/JSON-LD title and price enrichment with the SSRF guard; duplicate hints; "Same item as on Mom's wishlist" | M |
| **4. Wishlist URL fetch** (spike-gated) | Afternoon spike from the real server against 3–4 real public lists. Ship only if it mostly works, with the paste fallback message built in | S if it works, otherwise drop it |
| Later / maybe | Recipient "My wishlist" UI (§3.3); bookmarklet; carry unclaimed ideas to next year's list | — |

---

## Open questions for the owner

1. **Separate ideas pool** (excluded from all totals; claiming makes a planned gift), rather than importing
   wishlist items straight in as `planned` gifts? *Recommended: yes, with "add as planned gifts instead"
   in the import preview.*
2. **Recipient's own wishlist**: should Mom be able to paste and see her *own* wishlist in the app (others
   claim from it secretly) in M2, or leave that for later? *The data model supports it either way.*
3. **Double claims**: soft lock (warn, then allow), or hard lock (one claim per idea)? *Recommended: soft.*
4. **Unclaiming someone else's claim**: any editor (as with gifts today), or only the claimer and the
   owner? *Recommended: claimer + owner.*
5. **Can viewers claim?** Kids may be `viewer`s, and claiming creates a gift, which today needs `editor`.
   Options: kids become editors; or add a narrow rule "viewers may claim and unclaim their own claims".
   *Recommended: the narrow rule, if the kids will have accounts.*
6. **Claimer names**: show "Claimed by Ava" to all non-recipients, or just "Claimed"? *Recommended: names.*
7. **Claims always hidden from the recipient**: OK to lock "Hide from Mom" on for claimed gifts?
   *Recommended: yes.*
8. **Wishlist-URL fetching**: worth the spike, given it's against Amazon's Conditions of Use and may be
   blocked? And is the server on a home connection or a VPS? (A VPS is far more likely to be blocked.)
9. **Other stores**: is Amazon (.com only) enough for now, or do you use Target, Walmart or Etsy lists
   too? Other Amazon domains (.ca, .co.uk)?
10. **"A single list for each kid"**: one list with each kid as a person (assumed here), or literally a
    separate list per kid? Both work, but it changes where "Add ideas" is most useful.

## Risks

- **A privacy leak to the recipient** is the one that really matters. Mitigations: claims are separate
  hidden rows; claim state is derived through the existing `plain` rule; nothing on the idea changes when
  it's claimed; the recipient's 403 on claim comes first; no unique index; redacted rows drop
  `idea_id`/`url`; byte-identical before/after smoke tests. Every new read of ideas or claims has to go
  through `access.ts`.
- **Amazon fragility**: the text parser and any URL fetch break when Amazon changes its pages. Mitigated
  by the preview step, raw-text fallback items, the LLM path, and not depending on A.
- **Terms of use**: server-side fetching of Amazon pages is against Amazon's Conditions of Use; paste
  and links are not. That's another reason A is optional and spike-gated.
- **SSRF** from server-side link enrichment on a home network. Mitigated by the §2 guard; this needs a
  test with `http://127.0.0.1`, `http://192.168.x.x` and a redirect to one.
- **Clutter**: two more sheets and a section. Mitigated by appear-on-use, collapsed defaults and the
  single-editor wording. Worth a real-phone check after phase 1.
- **Stale prices**: listed prices drift. They're labelled "listed" and never counted, and the claim
  sheet makes you confirm the price.

---

Sources for §2: [How to scrape Amazon in 2026 (HackerNoon)](https://hackernoon.com/i-tried-every-way-to-scrape-amazon-in-2026-here-is-what-actually-works),
[Amazon wishlist scraper notes (Apify)](https://apify.com/truenorth/amazon-wishlist-scraper),
[PA-API v5 deprecation (Amazon Associates)](https://affiliate-program.amazon.com/creatorsapi/docs/en-us/paapiv5-deprecation),
[PA-API 5 shutdown write-up (DEV)](https://dev.to/th3nate/amazon-pa-api-v5-is-shutting-down-april-30-2026-here-is-what-changes-at-the-auth-layer-22ek).
