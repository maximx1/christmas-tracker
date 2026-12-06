# Christmas Tracker API

JSON HTTP API for tracking Christmas gifts: lists, the people on them, and the gifts bought for each person.
Everything lives under `/api/v1`. This document is served at `GET /api/v1/help` and `GET /llms.txt` (no auth).

Examples use two placeholders:

```sh
BASE_URL=http://localhost:3000     # wherever the server runs
TOKEN=xmas_...                     # an API token (see below)
```

## Concepts

- **List**: one gift-giving season, e.g. "Christmas 2026". Each list has members with a role: `owner` (everything, incl. members/rename/delete), `editor` (add/change people and gifts, import), `viewer` (read only).
- **Person**: someone gifts are bought *for*. People are not accounts. A member's account can optionally be linked to one person on a list ("this account IS that person").
- **Gift**: one line item: description, cost, quantity, status, giver, notes.
- **Money** is in **dollars** as a JSON number (`12.5`). `null` means unknown / TBD. `cost` is the cost of **one item**; the line total is `cost * quantity` (returned as `line_total`). All totals sum `cost * quantity` over gifts with a known cost.
- **Status**: `planned`, `bought` (default), `wrapped`, `given`.
- Errors are `{"error": "message"}` with status 400, 401, 403, 404, 409, 415 or 429.

### Gift visibility rule (surprises!)

Every gift has `hidden_from_recipient` (default `true`). If your account is linked to person P on a list (you are "the recipient"),
the gift is kept from you in one of three ways, chosen by `show_as_secret` (default `false`) and `secret_hides_cost` (default `true`).
Everyone who is not the recipient always sees everything.

| mode | fields | what the recipient sees |
|---|---|---|
| hidden | `hidden_from_recipient: true`, `show_as_secret: false` | Nothing. The gift is invisible: missing from gift lists, counts and totals, and `GET`/`PATCH`/`DELETE` on it return `404`. |
| secret, price hidden | `hidden_from_recipient: true`, `show_as_secret: true`, `secret_hides_cost: true` | A redacted gift. It adds its `quantity` to their count but nothing to their money total or no-price (`tbd_count`) count. |
| secret, price shown | `hidden_from_recipient: true`, `show_as_secret: true`, `secret_hides_cost: false` | A redacted gift with its real price. It counts like a normal gift (count, total, and `tbd_count` if the cost is null). |
| not hidden | `hidden_from_recipient: false` | A normal gift. |

A secret gift is redacted on the server for the recipient: `description` is `"Secret gift"`, `giver` and `notes` are `""`,
`created_by` is `null`, `secret` is `true`, and when its price is hidden `cost` and `line_total` are `null` with `cost_hidden: true`.
`status` and `quantity` are kept. The recipient can `GET` it but `PATCH`/`DELETE` return `404`.
If `hidden_from_recipient` is `false`, `show_as_secret` and `secret_hides_cost` are stored as `false` / `true`.
Gifts you create for your own linked person are always created with `hidden_from_recipient: false`. Non-members get `404` for anything on a list.

**Only me.** A gift with `private: true` ("Only me", default `false`) is visible **only** to the account that set it (the caller who created
it, or who PATCHed `private` to `true`). To everyone else it does not exist: it is missing from gift lists, counts, totals and no-price counts,
`GET`/`PATCH`/`DELETE` on it return `404`, and import duplicate detection ignores it. Its owner sees it unredacted with `private: true`, even if
they are also its recipient; `hidden_from_recipient`, `show_as_secret` and `secret_hides_cost` are stored as sent but ignored while it is private.
`PATCH {"private": false}` makes it visible to the list again. `private` is only ever `true` in responses for its owner.

**Everyone sees.** Every total above is your own view. Each person, the list `totals` and each `/lists` entry's `totals` also carry
`shared: {count, total}`: what is counted for *every* member whatever their hidden/secret/private rules (private gifts count for nobody,
gifts hidden from a person with a linked account count for nobody, secret gifts with a hidden price add only their count). It is
identical in every member's response and never reveals anything, so it is the number to quote when comparing notes.

## Authentication

Send `Authorization: Bearer <token>` on every request.

**Get an API token**
- In the web app: **Account** page, **API tokens**, create one (shown once; copy it).
- Or with a session:

```sh
# 1. log in (or POST /auth/register with {"username","password","display_name"})
curl -s $BASE_URL/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"username":"alex","password":"secret-password"}'
# -> {"user":{...},"token":"sess_..."}   use that sess_ token as the Bearer token below

# 2. create an API token (optional: "list_id" to restrict to one list, "read_only": true)
curl -s $BASE_URL/api/v1/tokens -H "Authorization: Bearer $SESSION" -H 'Content-Type: application/json' \
  -d '{"name":"import bot","list_id":1,"read_only":false}'
# -> 201 {"id":3,"name":"import bot","token_prefix":"xmas_ab12cd3","list_id":1,"read_only":false,...,"token":"xmas_..."}
```

API token limits: a `read_only` token can only make `GET` requests (others get `403 {"error":"token is read-only"}`).
A token with a `list_id` can only see that list (other lists: `404`, `GET /lists` shows only it, `POST /lists` is `403`).
API tokens cannot use `/auth/*`, `/tokens*` or `PATCH /me` (`403`).

## Endpoints

All paths are relative to `$BASE_URL/api/v1`. Add `-H "Authorization: Bearer $TOKEN"` (and
`-H 'Content-Type: application/json'` for bodies). `H` below is shorthand for those headers:

```sh
H=(-H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json')
```

### Health and help (no auth)

```sh
curl -s $BASE_URL/api/v1/health         # {"ok":true}
curl -s $BASE_URL/api/v1/help           # this document (markdown); also $BASE_URL/llms.txt
```

### Account

| method | path | body | returns |
|---|---|---|---|
| POST | `/auth/register` | `{username, password, display_name}` | `201 {user, token}` (403 if signup disabled, 409 if taken) |
| POST | `/auth/login` | `{username, password}` | `{user, token}` (401 on bad credentials, 429 after 10 failures/15 min) |
| POST | `/auth/logout` | none | `{ok:true}` |
| GET | `/me` | none | `{user:{id,username,display_name}, auth_kind:"session"\|"api_token"}` |
| PATCH | `/me` | `{display_name?, new_password?, current_password}` | `{user}` |

Usernames are 2-32 chars of `[a-zA-Z0-9_.-]`; passwords at least 8 characters.

```sh
curl -s "${H[@]}" $BASE_URL/api/v1/me
```

### API tokens (session auth only)

```sh
curl -s "${H[@]}" $BASE_URL/api/v1/tokens                      # list (no plaintext tokens)
curl -s "${H[@]}" -X POST $BASE_URL/api/v1/tokens -d '{"name":"viewer","read_only":true}'
curl -s "${H[@]}" -X DELETE $BASE_URL/api/v1/tokens/3         # revoke
```

### Lists

```sh
# all my lists with totals (people, count, total, tbd_count, shared)
curl -s "${H[@]}" $BASE_URL/api/v1/lists
# create (you become owner). year is optional
curl -s "${H[@]}" -X POST $BASE_URL/api/v1/lists -d '{"name":"Christmas 2026","year":2026}'
# detail: people with per-person count/total/tbd_count, plus grand totals
curl -s "${H[@]}" $BASE_URL/api/v1/lists/1
# rename / delete (owner)
curl -s "${H[@]}" -X PATCH $BASE_URL/api/v1/lists/1 -d '{"name":"Xmas 2026","year":2026}'
curl -s "${H[@]}" -X DELETE $BASE_URL/api/v1/lists/1
```

`GET /lists/1` returns:

```json
{"id":1,"name":"Christmas 2026","year":2026,"role":"editor","my_person_id":3,
 "people":[{"id":3,"name":"Ava","notes":"","sort_order":0,"linked_user":{"id":2,"display_name":"Ava"},
            "count":6,"total":110.0,"tbd_count":1,"shared":{"count":6,"total":110.0}}],
 "totals":{"people":17,"count":23,"total":755.0,"tbd_count":2,"shared":{"count":21,"total":700.0}}}
```

Totals only include gifts visible to you (secret gifts follow the rules above): `count` = sum of quantities,
`total` = sum of `cost * quantity` in dollars over gifts with a known cost, `tbd_count` = number of gift lines with `cost: null`.

### Members (owner only, except leaving)

```sh
curl -s "${H[@]}" $BASE_URL/api/v1/lists/1/members                      # any member
# add by username; role owner|editor|viewer; person_id optional = "this account is that person"
curl -s "${H[@]}" -X POST $BASE_URL/api/v1/lists/1/members -d '{"username":"ava","role":"editor","person_id":3}'
curl -s "${H[@]}" -X PATCH $BASE_URL/api/v1/lists/1/members/2 -d '{"role":"viewer","person_id":null}'
curl -s "${H[@]}" -X DELETE $BASE_URL/api/v1/lists/1/members/2          # owner, or yourself to leave
```

`404` unknown username, `409` already a member / person already linked / would remove the last owner.

### People (editor+ to write)

```sh
curl -s "${H[@]}" $BASE_URL/api/v1/lists/1/people
curl -s "${H[@]}" -X POST $BASE_URL/api/v1/lists/1/people -d '{"name":"Leo","notes":"loves dinosaurs"}'
curl -s "${H[@]}" -X PATCH $BASE_URL/api/v1/lists/1/people/4 -d '{"notes":"now into trains","sort_order":2}'
curl -s "${H[@]}" -X DELETE $BASE_URL/api/v1/lists/1/people/4           # also deletes their gifts
```

Names are unique per list, case-insensitive (`409` on duplicates). People are ordered by `sort_order`, then name.

### Gifts (editor+ to write)

A gift looks like:

```json
{"id":9,"person_id":3,"person_name":"Ava","description":"Lego kit","cost":15.0,"line_total":30.0,"quantity":2,
 "status":"bought","giver":"","notes":"","hidden_from_recipient":true,"show_as_secret":false,"secret_hides_cost":true,
 "private":false,"secret":false,"cost_hidden":false,
 "created_by":{"id":1,"display_name":"Alex"},"created_at":"...","updated_at":"..."}
```

```sh
# list (newest first), optionally for one person
curl -s "${H[@]}" "$BASE_URL/api/v1/lists/1/gifts?person_id=3"
# create: use person_id OR person_name (case-insensitive match; the person is created if missing)
curl -s "${H[@]}" -X POST $BASE_URL/api/v1/lists/1/gifts \
  -d '{"person_name":"Ava","description":"Lego kit","cost":15,"quantity":1,"status":"bought","giver":"Santa","notes":"","hidden_from_recipient":true}'
# cost unknown yet:
curl -s "${H[@]}" -X POST $BASE_URL/api/v1/lists/1/gifts -d '{"person_id":3,"description":"Surprise","cost":null,"status":"planned"}'
curl -s "${H[@]}" $BASE_URL/api/v1/lists/1/gifts/9
curl -s "${H[@]}" -X PATCH $BASE_URL/api/v1/lists/1/gifts/9 -d '{"status":"wrapped","cost":17.5}'
curl -s "${H[@]}" -X DELETE $BASE_URL/api/v1/lists/1/gifts/9
```

Writable fields: `person_id`/`person_name` (create only; `person_id` also on PATCH), `description` (required, max 200),
`cost` (dollars **per item** or null, default null), `quantity` (integer >= 1, default 1), `status` (default `bought`),
`giver` (free text, max 500, e.g. "Santa", "Grandma (handmade)"), `notes` (max 500), `hidden_from_recipient` (default `true`),
`show_as_secret` (default `false`), `secret_hides_cost` (default `true`), `private` (default `false`; "Only me", see above).
`line_total`, `secret` and `cost_hidden` are read-only.

**Copy a gift to other people** (editor+): "I got each of the 3 kids a Gameboy": enter it once, then
`POST /lists/:id/gifts/:giftId/copy` with `{"person_ids": [3, 5]}` (1 to 50 ids; duplicates are ignored). Each new gift copies the
source's `description`, `cost` (per item), `quantity`, `status`, `giver`, `notes`, `hidden_from_recipient`, `show_as_secret`,
`secret_hides_cost` and `private` (a private source makes private copies), is created by you, and goes through the same rules as
`POST /gifts` (a copy for your own linked person is never hidden from you). The source's own person is skipped. All in one
transaction. Returns `201 {"gifts": [...]}` (the new gifts, in `person_ids` order). `404` if you can't see or edit the source
gift (including a secret gift for you); `400` (nothing written) if any id is not a person on this list (the response has `bad_person_ids`).

```sh
curl -s "${H[@]}" -X POST $BASE_URL/api/v1/lists/1/gifts/9/copy -d '{"person_ids":[3,5]}'
```

### Bulk import (editor+): for LLM bots and spreadsheets

`POST /lists/:id/import`. **Always run with `"dry_run": true` first**, check the response, then send the same body
without `dry_run` (or with `false`).

```sh
cat > import.json <<'EOF'
{
  "dry_run": true,
  "people": [{"name": "Leo", "notes": "optional"}],
  "gifts": [
    {"person": "Ava", "description": "Lego kit", "cost": 15, "quantity": 1, "status": "bought",
     "giver": "", "notes": "", "hidden_from_recipient": true},
    {"person": "Leo", "description": "Dinosaur book", "cost": null}
  ]
}
EOF
curl -s "${H[@]}" -X POST $BASE_URL/api/v1/lists/1/import -d @import.json
# {"dry_run":true,"people_created":["Leo"],"gifts_created":2,"gifts_skipped":[]}
# then set "dry_run": false (or remove it) and POST again to write.
```

- `people` is optional; people that don't exist (case-insensitive) are created. A gift's `person` is matched the same
  way and missing people are auto-created. Gift fields are the same as above (`description` required; `person` is the recipient's name).
- **Duplicates are skipped**: a gift with the same person, description (case-insensitive, trimmed), `cost` (null equals null) and giver
  (case-insensitive) as an existing gift you can see, or as an earlier gift in the same batch, is reported in `gifts_skipped`
  as `{"index": 2, "reason": "duplicate"}`. Re-running an import is therefore safe. (Edge case: gifts the importer cannot see unredacted, such as secret gifts for their own linked person, are never matched, so they are not reported as duplicates.) Pass `"allow_duplicates": true` to disable this.
- **All or nothing**: if anything is invalid you get `400 {"error":"validation failed","errors":[{"section":"gifts","index":3,"field":"cost","message":"..."}]}`
  (`index` is the position in that section's array) and nothing is written. Fix and retry. A real run is a single transaction.
- The response has the same shape for dry and real runs: `{dry_run, people_created, gifts_created, gifts_skipped}`.
- Up to 5000 people and 5000 gifts per request (1 MB body limit).

## Tips for bots

1. `GET /me`, then `GET /lists` to find the list id and your `role` (you need `editor` or `owner` to write).
2. Prefer `/import` for more than a couple of gifts; use `dry_run` first.
3. Costs are dollars **per item** as numbers (`15`, `12.5`), not strings with currency symbols. Unknown cost is `null`, not `0`.
4. Remember the visibility rule: hidden gifts for the person your token's account represents will not appear for you.
