// Smoke test: `BASE_URL=http://localhost:3999 node server/smoke-test.ts` against a server with a FRESH database.
import assert from "node:assert/strict";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "") + "/api/v1";

async function call(token: string | null, method: string, path: string, body?: unknown, want?: number) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = text; }
  if (want !== undefined) assert.equal(res.status, want, `${method} ${path} -> ${res.status} ${text}`);
  return { status: res.status, json };
}

const suffix = Math.random().toString(36).slice(2, 7);
async function register(name: string): Promise<{ token: string; id: number; username: string }> {
  const username = `${name}_${suffix}`;
  const r = await call(null, "POST", "/auth/register", { username, password: "password123", display_name: name }, 201);
  return { token: r.json.token, id: r.json.user.id, username };
}

const A = await register("A");
const B = await register("B");
const C = await register("C");
const D = await register("D"); // non-member

// list + people + members
const list = (await call(A.token, "POST", "/lists", { name: "Christmas 2026", year: 2026 }, 201)).json;
const L = `/lists/${list.id}`;
const bea = (await call(A.token, "POST", `${L}/people`, { name: "Bea" }, 201)).json;
await call(A.token, "POST", `${L}/people`, { name: "bea" }, 409);
await call(A.token, "POST", `${L}/members`, { username: B.username, role: "editor", person_id: bea.id }, 201);
await call(A.token, "POST", `${L}/members`, { username: C.username, role: "viewer" }, 201);

// gifts: one hidden, one not
const hidden = (await call(A.token, "POST", `${L}/gifts`, { person_id: bea.id, description: "Secret", cost: 40 }, 201)).json;
assert.equal(hidden.hidden_from_recipient, true);
await call(A.token, "POST", `${L}/gifts`, { person_name: "BEA", description: "Open", cost: null, hidden_from_recipient: false }, 201);

for (const who of [A, C]) {
  assert.equal((await call(who.token, "GET", `${L}/gifts`, undefined, 200)).json.length, 2);
  const d = (await call(who.token, "GET", L, undefined, 200)).json;
  assert.deepEqual(d.totals, { people: 1, count: 2, total: 40, tbd_count: 1 });
  const s = (await call(who.token, "GET", "/lists", undefined, 200)).json[0];
  assert.deepEqual(s.totals, { people: 1, count: 2, total: 40, tbd_count: 1 });
}
// B is Bea: sees only the non-hidden gift, and totals exclude the hidden one
assert.equal((await call(B.token, "GET", `${L}/gifts`, undefined, 200)).json.length, 1);
assert.deepEqual((await call(B.token, "GET", L, undefined, 200)).json.totals, { people: 1, count: 1, total: 0, tbd_count: 1 });
assert.deepEqual((await call(B.token, "GET", "/lists", undefined, 200)).json[0].totals, { people: 1, count: 1, total: 0, tbd_count: 1 });
assert.equal((await call(B.token, "GET", `${L}/people`, undefined, 200)).json[0].count, 1);
for (const m of ["GET", "PATCH", "DELETE"]) await call(B.token, m, `${L}/gifts/${hidden.id}`, m === "PATCH" ? { notes: "x" } : undefined, 404);
// a gift B makes for Bea is forced visible
const mine = (await call(B.token, "POST", `${L}/gifts`, { person_id: bea.id, description: "Own", hidden_from_recipient: true }, 201)).json;
assert.equal(mine.hidden_from_recipient, false);

// per-item cost, and three levels of secrecy for the recipient
{
  const S = (await call(A.token, "POST", "/lists", { name: "Secrets" }, 201)).json;
  const P = `/lists/${S.id}`;
  const sbea = (await call(A.token, "POST", `${P}/people`, { name: "Bea" }, 201)).json;
  await call(A.token, "POST", `${P}/members`, { username: B.username, role: "editor", person_id: sbea.id }, 201);
  const make = async (body: object) => (await call(A.token, "POST", `${P}/gifts`, { person_id: sbea.id, ...body }, 201)).json;

  const hiddenG = await make({ description: "Hidden one", cost: 10, notes: "n0" });
  const secretHidden = await make({ description: "Real secret", cost: 20, quantity: 3, giver: "Santa", notes: "n1", show_as_secret: true });
  const secretShown = await make({ description: "Real shown", cost: 5, quantity: 2, giver: "Mom", notes: "n2", show_as_secret: true, secret_hides_cost: false });
  const secretNoCost = await make({ description: "Real nocost", cost: null, show_as_secret: true });
  const secretShownNoCost = await make({ description: "Real shown nocost", cost: null, show_as_secret: true, secret_hides_cost: false });
  const open = await make({ description: "Open", cost: 1, quantity: 2, hidden_from_recipient: false, show_as_secret: true, secret_hides_cost: false });

  // cost is per item; line_total = cost * quantity
  assert.equal(open.cost, 1);
  assert.equal(open.quantity, 2);
  assert.equal(open.line_total, 2);
  // normalization: not hidden -> secret options reset to defaults
  assert.equal(open.hidden_from_recipient, false);
  assert.equal(open.show_as_secret, false);
  assert.equal(open.secret_hides_cost, true);
  // A (owner) sees everything for real
  const aGifts = (await call(A.token, "GET", `${P}/gifts`, undefined, 200)).json;
  assert.equal(aGifts.length, 6);
  for (const g of aGifts) assert.ok(!g.secret && !g.cost_hidden);
  const aSecret = aGifts.find((g: any) => g.id === secretHidden.id);
  assert.equal(aSecret.description, "Real secret");
  assert.equal(aSecret.cost, 20);
  assert.equal(aSecret.line_total, 60);
  assert.equal(aSecret.giver, "Santa");
  assert.equal(aSecret.notes, "n1");
  assert.equal(aSecret.show_as_secret, true);
  assert.equal(aSecret.secret_hides_cost, true);
  assert.equal(aSecret.created_by.id, A.id);
  assert.equal(aGifts.find((g: any) => g.id === secretShownNoCost.id).line_total, null);
  const aTotals = { people: 1, count: 10, total: 82, tbd_count: 2 };
  assert.deepEqual((await call(A.token, "GET", P, undefined, 200)).json.totals, aTotals);
  assert.deepEqual((await call(A.token, "GET", "/lists", undefined, 200)).json.find((l: any) => l.id === S.id).totals, aTotals);

  // B (the recipient): the hidden gift is invisible, secret gifts are redacted
  const bGifts = (await call(B.token, "GET", `${P}/gifts`, undefined, 200)).json;
  assert.equal(bGifts.length, 5);
  assert.ok(!bGifts.some((g: any) => g.id === hiddenG.id));
  const byId = (id: number) => bGifts.find((g: any) => g.id === id);
  const bHidden = byId(secretHidden.id);
  assert.equal(bHidden.description, "Secret gift");
  assert.equal(bHidden.cost, null);
  assert.equal(bHidden.line_total, null);
  assert.equal(bHidden.cost_hidden, true);
  assert.equal(bHidden.secret, true);
  assert.equal(bHidden.quantity, 3);
  assert.equal(bHidden.giver, "");
  assert.equal(bHidden.notes, "");
  assert.equal(bHidden.created_by, null);
  assert.equal(bHidden.status, "bought");
  assert.equal(bHidden.hidden_from_recipient, true);
  assert.equal(bHidden.show_as_secret, true);
  const bShown = byId(secretShown.id);
  assert.equal(bShown.description, "Secret gift");
  assert.equal(bShown.cost, 5);
  assert.equal(bShown.line_total, 10);
  assert.equal(bShown.cost_hidden, false);
  assert.equal(bShown.secret, true);
  assert.equal(bShown.giver, "");
  assert.equal(bShown.notes, "");
  assert.equal(bShown.created_by, null);
  const bOpen = byId(open.id);
  assert.equal(bOpen.description, "Open");
  assert.equal(bOpen.secret, false);
  assert.equal(bOpen.line_total, 2);
  assert.ok(!JSON.stringify(bGifts).includes("Real "));
  // GET by id returns the redacted object too
  const one = (await call(B.token, "GET", `${P}/gifts/${secretHidden.id}`, undefined, 200)).json;
  assert.equal(one.description, "Secret gift");
  assert.equal(one.cost_hidden, true);
  await call(B.token, "GET", `${P}/gifts/${hiddenG.id}`, undefined, 404);

  // totals for B: secret+price hidden adds count only (and no tbd); secret+price shown counts like a normal gift
  const bTotals = { people: 1, count: 9, total: 12, tbd_count: 1 };
  assert.deepEqual((await call(B.token, "GET", P, undefined, 200)).json.totals, bTotals);
  assert.deepEqual((await call(B.token, "GET", "/lists", undefined, 200)).json.find((l: any) => l.id === S.id).totals, bTotals);
  const bPerson = (await call(B.token, "GET", `${P}/people`, undefined, 200)).json[0];
  assert.deepEqual({ count: bPerson.count, total: bPerson.total, tbd_count: bPerson.tbd_count }, { count: 9, total: 12, tbd_count: 1 });

  // B cannot modify or delete a secret gift (404, same as an invisible one)
  for (const g of [secretHidden, secretShown]) {
    await call(B.token, "PATCH", `${P}/gifts/${g.id}`, { notes: "x", show_as_secret: false }, 404);
    await call(B.token, "DELETE", `${P}/gifts/${g.id}`, undefined, 404);
  }
  assert.equal((await call(A.token, "GET", `${P}/gifts/${secretHidden.id}`, undefined, 200)).json.description, "Real secret");

  // A can switch modes with PATCH; un-hiding normalizes the secret options
  const flipped = (await call(A.token, "PATCH", `${P}/gifts/${secretShown.id}`, { show_as_secret: false }, 200)).json;
  assert.equal(flipped.show_as_secret, false);
  await call(B.token, "GET", `${P}/gifts/${secretShown.id}`, undefined, 404); // hidden mode now
  const unhidden = (await call(A.token, "PATCH", `${P}/gifts/${secretHidden.id}`, { hidden_from_recipient: false }, 200)).json;
  assert.equal(unhidden.show_as_secret, false);
  assert.equal(unhidden.secret_hides_cost, true);
  assert.equal((await call(B.token, "GET", `${P}/gifts/${secretHidden.id}`, undefined, 200)).json.description, "Real secret");

  // import accepts the new fields
  const imp = (await call(A.token, "POST", `${P}/import`, { gifts: [{ person: "Cal", description: "Imported", cost: 3, quantity: 2, show_as_secret: true }] }, 200)).json;
  assert.equal(imp.gifts_created, 1);
  const calId = (await call(A.token, "GET", `${P}/people`, undefined, 200)).json.find((x: any) => x.name === "Cal").id;
  const calGift = (await call(A.token, "GET", `${P}/gifts?person_id=${calId}`, undefined, 200)).json[0];
  assert.equal(calGift.show_as_secret, true);
  assert.equal(calGift.line_total, 6);
}

// roles and non-members
await call(C.token, "POST", `${L}/gifts`, { person_id: bea.id, description: "nope" }, 403);
await call(B.token, "PATCH", L, { name: "x" }, 403);
for (const path of [L, `${L}/gifts`, `${L}/people`, `${L}/members`]) await call(D.token, "GET", path, undefined, 404);
await call(D.token, "POST", `${L}/import`, { gifts: [] }, 404);
assert.deepEqual((await call(D.token, "GET", "/lists", undefined, 200)).json, []);

// API tokens
const ro = (await call(A.token, "POST", "/tokens", { name: "ro", read_only: true }, 201)).json;
assert.ok(ro.token.startsWith("xmas_"));
assert.equal((await call(ro.token, "GET", `${L}/gifts`, undefined, 200)).json.length, 3);
assert.equal((await call(ro.token, "POST", `${L}/gifts`, { person_id: bea.id, description: "x" }, 403)).json.error, "token is read-only");
await call(ro.token, "GET", "/tokens", undefined, 403);
const L2 = (await call(A.token, "POST", "/lists", { name: "Other" }, 201)).json;
const scoped = (await call(A.token, "POST", "/tokens", { name: "scoped", list_id: list.id }, 201)).json;
await call(scoped.token, "GET", `${L}/gifts`, undefined, 200);
await call(scoped.token, "GET", `/lists/${L2.id}`, undefined, 404);
await call(scoped.token, "POST", "/lists", { name: "n" }, 403);
await call(scoped.token, "PATCH", "/me", { display_name: "z" }, 403);
assert.deepEqual((await call(scoped.token, "GET", "/lists", undefined, 200)).json.map((l: any) => l.id), [list.id]);
assert.equal((await call(null, "GET", "/lists", undefined, 401)).status, 401);

// import: dry run, real run, re-run (duplicates), invalid writes nothing
const L3 = (await call(A.token, "POST", "/lists", { name: "Import" }, 201)).json;
const I = `/lists/${L3.id}`;
const payload = {
  people: [{ name: "Leo" }],
  gifts: [
    { person: "Ava", description: "Lego kit", cost: 15 },
    { person: "ava", description: "Lego Kit ", cost: 15 }, // same-batch duplicate
    { person: "Leo", description: "Book", cost: null, quantity: 2 },
  ],
};
const dry = (await call(A.token, "POST", `${I}/import`, { ...payload, dry_run: true }, 200)).json;
assert.deepEqual(dry, { dry_run: true, people_created: ["Leo", "Ava"], gifts_created: 2, gifts_skipped: [{ index: 1, reason: "duplicate" }] });
assert.equal((await call(A.token, "GET", `${I}/gifts`, undefined, 200)).json.length, 0);
const real = (await call(A.token, "POST", `${I}/import`, payload, 200)).json;
assert.deepEqual({ ...real, dry_run: true }, dry);
assert.equal((await call(A.token, "GET", `${I}/gifts`, undefined, 200)).json.length, 2);
const again = (await call(A.token, "POST", `${I}/import`, payload, 200)).json;
assert.equal(again.gifts_created, 0);
assert.equal(again.gifts_skipped.length, 3);
const bad = await call(A.token, "POST", `${I}/import`, { gifts: [{ person: "New", description: "ok" }, { person: "New", description: "bad", cost: "abc" }] }, 400);
assert.equal(bad.json.errors[0].index, 1);
assert.equal(bad.json.errors[0].field, "cost");
assert.equal((await call(A.token, "GET", `${I}/people`, undefined, 200)).json.length, 2);

// help
const help = await fetch(BASE + "/help");
assert.equal(help.status, 200);
assert.match(help.headers.get("content-type") ?? "", /text\/markdown/);
assert.match(await help.text(), /Christmas Tracker API/);

console.log("smoke test passed");
