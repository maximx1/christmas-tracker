# Instructions for an LLM importing gifts

You are helping a family record Christmas gifts in their Christmas Tracker. You will be given
(a) a base URL, (b) an API token, and usually (c) a JSON import file or some messy notes
(spreadsheet dump, photo of a handwritten list, chat message). Your job is to get those gifts into
the right list **without duplicating anything**.

The full API reference is at `$BASE_URL/api/v1/help` (same as `docs/API.md`). Read it if anything
here is unclear.

## 0. Setup

- `BASE_URL` — e.g. `http://localhost:3000` or the family's server.
- `TOKEN` — starts with `xmas_`. A person creates it on the **Account → API tokens** page. It must not
  be read-only, and the person who made it must be an **owner or editor** of the target list.
- Every request: `Authorization: Bearer $TOKEN` and `Content-Type: application/json`.
- Never print the token back in your answer or put it in a URL.

## 1. Find the list

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/v1/lists"
```

Pick the list by name (e.g. "Christmas 2026") and note its `id` and your `role`
(must be `owner` or `editor`). If there's no suitable list and the token isn't list-scoped,
create one:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Christmas 2026","year":2026}' "$BASE_URL/api/v1/lists"
```

Look at the existing people so you reuse their exact names:

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/v1/lists/$LIST_ID"
```

## 2. Build (or check) the import body

If you were handed a ready file (e.g. `import/christmas-2026.json`), use it as-is. Otherwise build:

```json
{
  "dry_run": true,
  "people": [{"name": "Leo", "notes": "optional"}],
  "gifts": [
    {"person": "Ava", "description": "Lego kit", "cost": 15, "quantity": 1,
     "status": "bought", "giver": "", "notes": "", "hidden_from_recipient": true}
  ]
}
```

Rules for turning messy notes into gifts:
- **One gift line per recipient.** "Lego kits for both kids, $15 each" → two lines, `cost: 15` each.
- `cost` is the **cost of ONE item in dollars** (number); the app multiplies it by `quantity` for the line total.
  Unknown → `null` (the app flags it as "No price" until someone fills it in). Free / handmade with no cost → `0`.
  "2 books $10 each" → `quantity: 2, cost: 10`. "2 books $10 total" → `quantity: 2, cost: 5`.
- `quantity` is how many of the item (default 1); it counts toward the gift count and multiplies `cost`.
- `status`: `planned` (not bought yet / idea), `bought` (default), `wrapped`, `given`.
- `giver`: who it's from when the notes say so ("Santa", "Grandma (handmade)"). Otherwise `""`.
- `hidden_from_recipient`: keep `true` unless told otherwise — it hides the gift from the recipient
  if they have an account linked to their person. Leave `show_as_secret` (default `false`) and
  `secret_hides_cost` (default `true`) alone unless told that the recipient should still see it counted as a "Secret gift".
- `"private": true` hides a gift from everyone but you (the account that runs the import). Leave it out unless told.
- Match person names to the existing ones (case doesn't matter; nicknames like "Liz" → "Elizabeth" do).
  Unknown names are created automatically, so be careful with typos.
- Anything you had to guess: still import it, but start `notes` with `REVIEW:` and say what you assumed.
  If you can't tell who a gift is for at all, **don't import it** — list it in your reply instead.
- Fix obvious handwriting misspellings in descriptions.

## 3. Dry run first, always

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  --data @import/christmas-2026.json "$BASE_URL/api/v1/lists/$LIST_ID/import"
```

With `"dry_run": true` nothing is written. The response tells you
`people_created`, `gifts_created`, and `gifts_skipped` (duplicates already in the list).
A `400` with `errors` means fix those items (by `index`) and dry-run again.

Check: are the new people expected (no typo duplicates like "Elizabeth" vs "Elisabeth")? Are the counts what
you expect? If not, fix the body.

## 4. Real run

Send the same body with `"dry_run": false`. It's one transaction — all or nothing.
Re-sending the same body is safe: identical gifts (same person, description, cost, giver) are skipped.
Only use `"allow_duplicates": true` if the family really bought the same thing twice and you can't
express it with `quantity`.

## 5. Report back

Tell the human: people created, gifts created, gifts skipped as duplicates, every `REVIEW:` guess, and
anything you did not import. Then show the totals:

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/v1/lists/$LIST_ID"
```

## Single edits (no import needed)

- Add one gift: `POST /api/v1/lists/$LIST_ID/gifts` with `{"person_name":"Ava","description":"Slime","cost":5}`
- Fix a gift: `GET /api/v1/lists/$LIST_ID/gifts?person_id=…` to find its `id`, then
  `PATCH /api/v1/lists/$LIST_ID/gifts/$GIFT_ID` with only the fields to change.
- Same gift for several people: add it once, then `POST /api/v1/lists/$LIST_ID/gifts/$GIFT_ID/copy` with `{"person_ids":[3,5]}`.
- Delete: `DELETE /api/v1/lists/$LIST_ID/gifts/$GIFT_ID` — only when the human clearly asked.

Note: you only see what the token's owner can see. If they are linked to a person on the list,
gifts hidden from that person are invisible to you too — a "missing" gift may just be hidden — and
secret gifts for them appear redacted ("Secret gift") and cannot be edited.
