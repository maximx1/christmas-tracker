import { Router } from "express";
import { giftSqlFor, requireList } from "../access.ts";
import { all, run, tx } from "../db.ts";
import { nextSortOrder } from "./people.ts";
import { asObject, cleanString, has, HttpError, normalizeSecrecy, parseGiftFields } from "../util.ts";
import type { FieldError, GiftFields } from "../util.ts";

export const importRouter = Router();

const MAX_ITEMS = 5000;

interface ImportError {
  section: "people" | "gifts" | "body";
  index: number;
  field: string;
  message: string;
}

interface PersonItem {
  name: string;
  notes: string;
}
interface GiftItem {
  person: string;
  fields: GiftFields;
}

function dupKey(personId: number, description: string, costCents: number | null, giver: string): string {
  return [personId, description.trim().toLowerCase(), costCents ?? "null", giver.trim().toLowerCase()].join("\u0000");
}

importRouter.post("/lists/:id/import", (req, res) => {
  const ctx = requireList(req, "editor");
  const body = asObject(req.body);
  const errors: ImportError[] = [];
  const addErrors = (section: ImportError["section"], index: number, list: FieldError[]) => {
    for (const e of list) errors.push({ section, index, field: e.field, message: e.message });
  };

  for (const key of ["dry_run", "allow_duplicates"]) {
    if (has(body, key) && typeof body[key] !== "boolean") errors.push({ section: "body", index: -1, field: key, message: `${key} must be true or false` });
  }
  const dryRun = body.dry_run === true;
  const allowDuplicates = body.allow_duplicates === true;

  const rawPeople = body.people ?? [];
  const rawGifts = body.gifts ?? [];
  if (!Array.isArray(rawPeople)) errors.push({ section: "body", index: -1, field: "people", message: "people must be an array" });
  if (!Array.isArray(rawGifts)) errors.push({ section: "body", index: -1, field: "gifts", message: "gifts must be an array" });
  if (Array.isArray(rawPeople) && rawPeople.length > MAX_ITEMS) errors.push({ section: "body", index: -1, field: "people", message: `at most ${MAX_ITEMS} people per import` });
  if (Array.isArray(rawGifts) && rawGifts.length > MAX_ITEMS) errors.push({ section: "body", index: -1, field: "gifts", message: `at most ${MAX_ITEMS} gifts per import` });
  if (errors.length) throw new HttpError(400, "validation failed", { errors });

  const people: PersonItem[] = [];
  (rawPeople as unknown[]).forEach((item, index) => {
    const fe: FieldError[] = [];
    if (typeof item === "string") item = { name: item };
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      addErrors("people", index, [{ field: "name", message: "each person must be an object with a name" }]);
      return;
    }
    const o = item as Record<string, unknown>;
    const name = cleanString(o.name, "name", 100, fe, true);
    const notes = o.notes === null ? "" : cleanString(o.notes, "notes", 500, fe);
    if (fe.length) addErrors("people", index, fe);
    else people.push({ name: name!, notes: notes ?? "" });
  });

  const gifts: GiftItem[] = [];
  (rawGifts as unknown[]).forEach((item, index) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      addErrors("gifts", index, [{ field: "gift", message: "each gift must be an object" }]);
      return;
    }
    const o = item as Record<string, unknown>;
    const fe: FieldError[] = [];
    const person = cleanString(o.person, "person", 100, fe, true);
    const fields = parseGiftFields(o, fe, true);
    if (fe.length) addErrors("gifts", index, fe);
    else gifts.push({ person: person!, fields });
  });

  if (errors.length) throw new HttpError(400, "validation failed", { errors });

  // Everything is validated; apply in one transaction (rolled back for dry runs so the numbers match a real run).
  const result = tx(() => {
    const byName = new Map<string, number>();
    for (const p of all<{ id: number; name: string }>("SELECT id, name FROM people WHERE list_id = ?", ctx.listId)) {
      byName.set(p.name.toLowerCase(), p.id);
    }
    const created: string[] = [];
    let sort = nextSortOrder(ctx.listId);

    const ensurePerson = (name: string, notes: string): number => {
      const key = name.toLowerCase();
      const existing = byName.get(key);
      if (existing !== undefined) return existing;
      const id = run("INSERT INTO people (list_id, name, notes, sort_order) VALUES (?, ?, ?, ?)", ctx.listId, name, notes, sort++).id;
      byName.set(key, id);
      created.push(name);
      return id;
    };

    for (const p of people) ensurePerson(p.name, p.notes);

    // duplicate detection only looks at gifts the caller sees unredacted (never a secret gift of their own, nor someone else's private gift)
    const seen = new Set<string>();
    if (!allowDuplicates) {
      const existing = all<{ person_id: number; description: string; cost_cents: number | null; giver: string }>(
        `SELECT g.person_id, g.description, g.cost_cents, g.giver FROM gifts g WHERE g.list_id = ? AND ${giftSqlFor(ctx).plain}`,
        ctx.listId,
      );
      for (const g of existing) seen.add(dupKey(g.person_id, g.description, g.cost_cents, g.giver));
    }

    const skipped: { index: number; reason: string }[] = [];
    let createdCount = 0;
    gifts.forEach((g, index) => {
      const f = g.fields;
      const personId = ensurePerson(g.person, "");
      const cost = f.cost_cents ?? null;
      const giver = f.giver ?? "";
      if (!allowDuplicates) {
        const key = dupKey(personId, f.description!, cost, giver);
        if (seen.has(key)) {
          skipped.push({ index, reason: "duplicate" });
          return;
        }
        seen.add(key);
      }
      const sec = normalizeSecrecy(
        personId === ctx.personId ? false : (f.hidden_from_recipient ?? true),
        f.show_as_secret ?? false,
        f.secret_hides_cost ?? true,
      );
      run(
        `INSERT INTO gifts (list_id, person_id, description, cost_cents, quantity, status, giver, notes,
                            hidden_from_recipient, show_as_secret, secret_hides_cost, private_to, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ctx.listId,
        personId,
        f.description!,
        cost,
        f.quantity ?? 1,
        f.status ?? "bought",
        giver,
        f.notes ?? "",
        sec.hidden ? 1 : 0,
        sec.showAsSecret ? 1 : 0,
        sec.secretHidesCost ? 1 : 0,
        f.private ? ctx.userId : null,
        ctx.userId,
      );
      createdCount++;
    });
    return { dry_run: dryRun, people_created: created, gifts_created: createdCount, gifts_skipped: skipped };
  }, dryRun);

  res.json(result);
});
