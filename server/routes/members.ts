import { Router } from "express";
import { paramId, parseId, requireList } from "../access.ts";
import type { Role } from "../access.ts";
import { all, get, run } from "../db.ts";
import { asObject, cleanString, has, HttpError, parseIntStrict, ROLES, throwIfErrors } from "../util.ts";
import type { FieldError } from "../util.ts";

export const membersRouter = Router();

interface MemberRow {
  user_id: number;
  username: string;
  display_name: string;
  role: Role;
  person_id: number | null;
}

const SELECT = `SELECT m.user_id, u.username, u.display_name, m.role, m.person_id
  FROM list_members m JOIN users u ON u.id = m.user_id`;

function getMember(listId: number, userId: number): MemberRow | undefined {
  return get<MemberRow>(`${SELECT} WHERE m.list_id = ? AND m.user_id = ?`, listId, userId);
}

function parseRole(v: unknown): Role {
  if (typeof v === "string" && (ROLES as readonly string[]).includes(v)) return v as Role;
  throw new HttpError(400, `role must be one of ${ROLES.join(", ")}`);
}

/** Validates a person_id belongs to the list and isn't already linked to someone else. */
function checkPersonLink(listId: number, personId: number, exceptUserId: number | null): void {
  if (!get("SELECT 1 FROM people WHERE id = ? AND list_id = ?", personId, listId)) {
    throw new HttpError(400, "person_id is not a person on this list");
  }
  const other = get<{ user_id: number }>("SELECT user_id FROM list_members WHERE list_id = ? AND person_id = ?", listId, personId);
  if (other && other.user_id !== exceptUserId) throw new HttpError(409, "that person is already linked to another account");
}

function parsePersonId(v: unknown): number | null {
  if (v === null) return null;
  const n = parseIntStrict(v);
  if (n === null) throw new HttpError(400, "person_id must be an integer or null");
  return n;
}

function ownerCount(listId: number): number {
  return get<{ n: number }>("SELECT COUNT(*) AS n FROM list_members WHERE list_id = ? AND role = 'owner'", listId)!.n;
}

membersRouter.get("/lists/:id/members", (req, res) => {
  const ctx = requireList(req);
  res.json(all<MemberRow>(`${SELECT} WHERE m.list_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.display_name`, ctx.listId));
});

membersRouter.post("/lists/:id/members", (req, res) => {
  const ctx = requireList(req, "owner");
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const username = cleanString(body.username, "username", 32, errors, true);
  throwIfErrors(errors);
  const role = parseRole(body.role);
  const personId = has(body, "person_id") ? parsePersonId(body.person_id) : null;
  const user = get<{ id: number }>("SELECT id FROM users WHERE username = ?", username!);
  if (!user) throw new HttpError(404, "no such user");
  if (get("SELECT 1 FROM list_members WHERE list_id = ? AND user_id = ?", ctx.listId, user.id)) {
    throw new HttpError(409, "user is already a member of this list");
  }
  if (personId !== null) checkPersonLink(ctx.listId, personId, null);
  run("INSERT INTO list_members (list_id, user_id, role, person_id) VALUES (?, ?, ?, ?)", ctx.listId, user.id, role, personId);
  res.status(201).json(getMember(ctx.listId, user.id));
});

membersRouter.patch("/lists/:id/members/:userId", (req, res) => {
  const ctx = requireList(req, "owner");
  const userId = paramId(req, "userId", "member");
  const current = getMember(ctx.listId, userId);
  if (!current) throw new HttpError(404, "member not found");
  const body = asObject(req.body);
  const role = has(body, "role") ? parseRole(body.role) : undefined;
  const personId = has(body, "person_id") ? parsePersonId(body.person_id) : undefined;
  if (role !== undefined && current.role === "owner" && role !== "owner" && ownerCount(ctx.listId) <= 1) {
    throw new HttpError(409, "a list needs at least one owner");
  }
  if (personId !== undefined && personId !== null) checkPersonLink(ctx.listId, personId, userId);
  if (role !== undefined) run("UPDATE list_members SET role = ? WHERE list_id = ? AND user_id = ?", role, ctx.listId, userId);
  if (personId !== undefined) run("UPDATE list_members SET person_id = ? WHERE list_id = ? AND user_id = ?", personId, ctx.listId, userId);
  res.json(getMember(ctx.listId, userId));
});

membersRouter.delete("/lists/:id/members/:userId", (req, res) => {
  const ctx = requireList(req);
  const userId = parseId(req.params.userId);
  if (userId === null) throw new HttpError(404, "member not found");
  if (ctx.role !== "owner" && userId !== ctx.userId) throw new HttpError(403, "requires owner role");
  const target = getMember(ctx.listId, userId);
  if (!target) throw new HttpError(404, "member not found");
  if (target.role === "owner" && ownerCount(ctx.listId) <= 1) throw new HttpError(409, "a list needs at least one owner");
  run("DELETE FROM list_members WHERE list_id = ? AND user_id = ?", ctx.listId, userId);
  res.json({ ok: true });
});
