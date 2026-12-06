import { Router } from "express";
import { paramId, requireList } from "../access.ts";
import type { ListCtx } from "../access.ts";
import { get, nowIso, run, tx } from "../db.ts";
import { getEditableGift, getVisibleGift, listGifts } from "../queries.ts";
import { nextSortOrder } from "./people.ts";
import { asObject, cleanString, has, HttpError, normalizeSecrecy, parseGiftFields, parseIntStrict, throwIfErrors } from "../util.ts";
import type { FieldError, GiftFields } from "../util.ts";

export const giftsRouter = Router();

giftsRouter.get("/lists/:id/gifts", (req, res) => {
  const ctx = requireList(req);
  let personId: number | undefined;
  if (req.query.person_id !== undefined) {
    const n = parseIntStrict(req.query.person_id);
    if (n === null) throw new HttpError(400, "person_id must be an integer");
    personId = n;
  }
  res.json(listGifts(ctx, personId));
});

/**
 * Inserts one gift for `personId` (already checked to be on the list) on behalf of the caller. The single place
 * that applies the create rules: defaults, secrecy normalization (a gift for your own linked person is never
 * hidden from you), private_to = the caller when `fields.private`. Must run inside a transaction.
 */
function insertGift(ctx: ListCtx, personId: number, fields: GiftFields): number {
  const sec = normalizeSecrecy(
    // a gift for yourself must be visible to you
    personId === ctx.personId ? false : (fields.hidden_from_recipient ?? true),
    fields.show_as_secret ?? false,
    fields.secret_hides_cost ?? true,
  );
  return run(
    `INSERT INTO gifts (list_id, person_id, description, cost_cents, quantity, status, giver, notes,
                        hidden_from_recipient, show_as_secret, secret_hides_cost, private_to, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ctx.listId,
    personId,
    fields.description!,
    fields.cost_cents ?? null,
    fields.quantity ?? 1,
    fields.status ?? "bought",
    fields.giver ?? "",
    fields.notes ?? "",
    sec.hidden ? 1 : 0,
    sec.showAsSecret ? 1 : 0,
    sec.secretHidesCost ? 1 : 0,
    fields.private ? ctx.userId : null,
    ctx.userId,
  ).id;
}

giftsRouter.post("/lists/:id/gifts", (req, res) => {
  const ctx = requireList(req, "editor");
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const fields = parseGiftFields(body, errors, true);
  let personName: string | undefined;
  let personId: number | null = null;
  if (has(body, "person_id") && body.person_id !== null) {
    personId = parseIntStrict(body.person_id);
    if (personId === null) errors.push({ field: "person_id", message: "person_id must be an integer" });
  } else if (body.person_name === undefined || body.person_name === null) {
    errors.push({ field: "person_name", message: "person_id or person_name is required" });
  } else {
    personName = cleanString(body.person_name, "person_name", 100, errors, true);
  }
  throwIfErrors(errors);

  const id = tx(() => {
    let pid = personId;
    if (pid !== null) {
      if (!get("SELECT 1 FROM people WHERE id = ? AND list_id = ?", pid, ctx.listId)) throw new HttpError(400, "person_id is not a person on this list");
    } else {
      const existing = get<{ id: number }>("SELECT id FROM people WHERE list_id = ? AND name = ?", ctx.listId, personName!);
      pid = existing
        ? existing.id
        : run("INSERT INTO people (list_id, name, sort_order) VALUES (?, ?, ?)", ctx.listId, personName!, nextSortOrder(ctx.listId)).id;
    }
    return insertGift(ctx, pid, fields);
  });
  res.status(201).json(getVisibleGift(ctx, id));
});

function giftId(req: Parameters<typeof paramId>[0]): number {
  return paramId(req, "giftId", "gift");
}

giftsRouter.get("/lists/:id/gifts/:giftId", (req, res) => {
  const ctx = requireList(req);
  const gift = getVisibleGift(ctx, giftId(req));
  if (!gift) throw new HttpError(404, "gift not found");
  res.json(gift);
});

giftsRouter.patch("/lists/:id/gifts/:giftId", (req, res) => {
  const ctx = requireList(req, "editor");
  const id = giftId(req);
  const current = getEditableGift(ctx, id); // invisible gifts (and secret gifts for their recipient) behave as if they don't exist
  if (!current) throw new HttpError(404, "gift not found");
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const fields = parseGiftFields(body, errors, false);
  let newPersonId: number | undefined;
  if (has(body, "person_id")) {
    const n = parseIntStrict(body.person_id);
    if (n === null) errors.push({ field: "person_id", message: "person_id must be an integer" });
    else newPersonId = n;
  }
  throwIfErrors(errors);
  if (newPersonId !== undefined && !get("SELECT 1 FROM people WHERE id = ? AND list_id = ?", newPersonId, ctx.listId)) {
    throw new HttpError(400, "person_id is not a person on this list");
  }

  const personId = newPersonId ?? current.person_id;
  const sec = normalizeSecrecy(
    // never let a caller hide a gift from themselves (they'd lose it)
    personId === ctx.personId ? false : (fields.hidden_from_recipient ?? current.hidden_from_recipient),
    fields.show_as_secret ?? current.show_as_secret,
    fields.secret_hides_cost ?? current.secret_hides_cost,
  );

  run(
    `UPDATE gifts SET person_id = ?, description = ?, cost_cents = ?, quantity = ?, status = ?, giver = ?, notes = ?,
            hidden_from_recipient = ?, show_as_secret = ?, secret_hides_cost = ?, private_to = ?, updated_at = ? WHERE id = ? AND list_id = ?`,
    personId,
    fields.description ?? current.description,
    fields.cost_cents !== undefined ? fields.cost_cents : current.cost === null ? null : Math.round(current.cost * 100),
    fields.quantity ?? current.quantity,
    fields.status ?? current.status,
    fields.giver ?? current.giver,
    fields.notes ?? current.notes,
    sec.hidden ? 1 : 0,
    sec.showAsSecret ? 1 : 0,
    sec.secretHidesCost ? 1 : 0,
    (fields.private ?? current.private) ? ctx.userId : null,
    nowIso(),
    id,
    ctx.listId,
  );
  res.json(getVisibleGift(ctx, id));
});

giftsRouter.delete("/lists/:id/gifts/:giftId", (req, res) => {
  const ctx = requireList(req, "editor");
  const id = giftId(req);
  if (!getEditableGift(ctx, id)) throw new HttpError(404, "gift not found");
  run("DELETE FROM gifts WHERE id = ? AND list_id = ?", id, ctx.listId);
  res.json({ ok: true });
});

const MAX_COPY_TARGETS = 50;

// "I got each of the kids a Gameboy": copy one gift to several other people on the list.
giftsRouter.post("/lists/:id/gifts/:giftId/copy", (req, res) => {
  const ctx = requireList(req, "editor");
  const source = getEditableGift(ctx, giftId(req)); // invisible gifts (and secret gifts for their recipient) behave as if they don't exist
  if (!source) throw new HttpError(404, "gift not found");
  const body = asObject(req.body);
  const raw = body.person_ids;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_COPY_TARGETS) {
    throw new HttpError(400, `person_ids must be an array of 1 to ${MAX_COPY_TARGETS} person ids`);
  }
  const ids: number[] = [];
  for (const v of raw) {
    const n = typeof v === "number" || typeof v === "string" ? parseIntStrict(v) : null;
    if (n === null) throw new HttpError(400, "person_ids must be integers");
    if (!ids.includes(n)) ids.push(n);
  }
  const bad = ids.filter((n) => !get("SELECT 1 FROM people WHERE id = ? AND list_id = ?", n, ctx.listId));
  if (bad.length > 0) throw new HttpError(400, `person_ids not on this list: ${bad.join(", ")}`, { bad_person_ids: bad });

  // what the caller sees is exactly what is stored (the source is editable, so it is not redacted)
  const fields: GiftFields = {
    description: source.description,
    cost_cents: source.cost === null ? null : Math.round(source.cost * 100),
    quantity: source.quantity,
    status: source.status as GiftFields["status"],
    giver: source.giver,
    notes: source.notes,
    hidden_from_recipient: source.hidden_from_recipient,
    show_as_secret: source.show_as_secret,
    secret_hides_cost: source.secret_hides_cost,
    private: source.private,
  };
  const newIds = tx(() => ids.filter((pid) => pid !== source.person_id).map((pid) => insertGift(ctx, pid, fields)));
  res.status(201).json({ gifts: newIds.map((id) => getVisibleGift(ctx, id)).filter((g) => g !== undefined) });
});
