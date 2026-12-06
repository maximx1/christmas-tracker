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

// own-view totals without the `shared` part (that one is checked separately below)
const tot = (t: any) => {
  const { shared: _shared, ...rest } = t;
  return rest;
};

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
  assert.deepEqual(tot(d.totals), { people: 1, count: 2, total: 40, tbd_count: 1 });
  const s = (await call(who.token, "GET", "/lists", undefined, 200)).json[0];
  assert.deepEqual(tot(s.totals), { people: 1, count: 2, total: 40, tbd_count: 1 });
}
// B is Bea: sees only the non-hidden gift, and totals exclude the hidden one
assert.equal((await call(B.token, "GET", `${L}/gifts`, undefined, 200)).json.length, 1);
assert.deepEqual(tot((await call(B.token, "GET", L, undefined, 200)).json.totals), { people: 1, count: 1, total: 0, tbd_count: 1 });
assert.deepEqual(tot((await call(B.token, "GET", "/lists", undefined, 200)).json[0].totals), { people: 1, count: 1, total: 0, tbd_count: 1 });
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
  assert.deepEqual(tot((await call(A.token, "GET", P, undefined, 200)).json.totals), aTotals);
  assert.deepEqual(tot((await call(A.token, "GET", "/lists", undefined, 200)).json.find((l: any) => l.id === S.id).totals), aTotals);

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
  assert.deepEqual(tot((await call(B.token, "GET", P, undefined, 200)).json.totals), bTotals);
  assert.deepEqual(tot((await call(B.token, "GET", "/lists", undefined, 200)).json.find((l: any) => l.id === S.id).totals), bTotals);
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

// "Only me" gifts, and the shared ("Everyone sees") totals that are the same for every member
{
  const S = (await call(A.token, "POST", "/lists", { name: "Private" }, 201)).json;
  const P = `/lists/${S.id}`;
  const pbea = (await call(A.token, "POST", `${P}/people`, { name: "Bea" }, 201)).json;
  const pcal = (await call(A.token, "POST", `${P}/people`, { name: "Cal" }, 201)).json;
  await call(A.token, "POST", `${P}/members`, { username: B.username, role: "editor", person_id: pbea.id }, 201);
  await call(A.token, "POST", `${P}/members`, { username: C.username, role: "viewer" }, 201);
  const make = async (who: { token: string }, body: object) => (await call(who.token, "POST", `${P}/gifts`, body, 201)).json;

  // mix (all by A): plain, hidden-from-linked, secret+price hidden, secret+price shown, hidden-from-unlinked
  await make(A, { person_id: pbea.id, description: "Plain Bea", cost: 10, quantity: 2, hidden_from_recipient: false }); //          shared 2 / $20
  await make(A, { person_id: pbea.id, description: "Hidden Bea", cost: 7 }); //                                                   shared 0
  await make(A, { person_id: pbea.id, description: "Secret nopr", cost: 20, quantity: 3, show_as_secret: true }); //              shared 3 / $0
  await make(A, { person_id: pbea.id, description: "Secret price", cost: 5, quantity: 2, show_as_secret: true, secret_hides_cost: false }); // shared 2 / $10
  await make(A, { person_id: pcal.id, description: "Hidden Cal", cost: 30 }); //                                                  shared 1 / $30 (Cal has no account)
  await make(A, { person_id: pcal.id, description: "Plain Cal nocost", cost: null, hidden_from_recipient: false }); //             shared 1 / $0
  // private gifts: for a linked and an unlinked person (the secrecy flags are ignored while private)
  const privBea = await make(A, { person_id: pbea.id, description: "Mine Bea", cost: 100, quantity: 2, private: true });
  const privCal = await make(A, { person_id: pcal.id, description: "Mine Cal", cost: null, private: true, hidden_from_recipient: false });
  assert.equal(privBea.private, true);
  assert.equal(privBea.description, "Mine Bea");
  assert.equal(privBea.secret, false);
  assert.equal(privBea.hidden_from_recipient, true); // stored unchanged, but ignored
  assert.equal(privBea.line_total, 200);
  assert.equal(privCal.private, true);

  const shared = { count: 9, total: 60 };
  // A (owner): sees everything, 6 normal + 2 private
  const aGifts = (await call(A.token, "GET", `${P}/gifts`, undefined, 200)).json;
  assert.equal(aGifts.length, 8);
  assert.equal(aGifts.filter((g: any) => g.private).length, 2);
  assert.deepEqual(tot((await call(A.token, "GET", P, undefined, 200)).json.totals), { people: 2, count: 13, total: 327, tbd_count: 2 });
  // B (Bea): sees plain, secret x2 (redacted), not hidden/private-of-A
  const bGifts = (await call(B.token, "GET", `${P}/gifts`, undefined, 200)).json;
  assert.equal(bGifts.length, 5); // plain bea, 2 secrets, 2 cal gifts
  assert.ok(!JSON.stringify(bGifts).includes("Mine"));
  assert.ok(bGifts.every((g: any) => g.private === false));
  // C (viewer, unlinked): everything except A's private gifts
  const cGifts = (await call(C.token, "GET", `${P}/gifts`, undefined, 200)).json;
  assert.equal(cGifts.length, 6);
  assert.ok(!JSON.stringify(cGifts).includes("Mine"));
  assert.ok(cGifts.every((g: any) => g.private === false));
  for (const who of [B, C]) {
    for (const id of [privBea.id, privCal.id]) {
      await call(who.token, "GET", `${P}/gifts/${id}`, undefined, 404);
      await call(who.token, "PATCH", `${P}/gifts/${id}`, { notes: "x" }, who === B ? 404 : 403);
      await call(who.token, "DELETE", `${P}/gifts/${id}`, undefined, who === B ? 404 : 403);
    }
  }
  // C is a viewer: counts are everything but A's private gifts: 2+1+3+2+1+1 = 10 gifts, $20+7+60+10+30 = $127, 1 tbd
  const cView = { people: 2, count: 10, total: 127, tbd_count: 1 };
  assert.deepEqual(tot((await call(C.token, "GET", P, undefined, 200)).json.totals), cView);
  assert.deepEqual(tot((await call(C.token, "GET", "/lists", undefined, 200)).json.find((l: any) => l.id === S.id).totals), cView);
  assert.deepEqual((await call(C.token, "GET", `${P}/people`, undefined, 200)).json.map((x: any) => [x.name, x.count, x.total, x.tbd_count]), [["Bea", 8, 97, 0], ["Cal", 2, 30, 1]]);
  // B (Bea): hidden gift invisible; secrets redacted (price-hidden adds count only): plain 2/$20, secret nopr 3/$0, secret price 2/$10, Cal 1/$30 + 1 tbd
  const bView = { people: 2, count: 9, total: 60, tbd_count: 1 };
  assert.deepEqual(tot((await call(B.token, "GET", P, undefined, 200)).json.totals), bView);
  assert.deepEqual(tot((await call(B.token, "GET", "/lists", undefined, 200)).json.find((l: any) => l.id === S.id).totals), bView);

  // shared totals: identical for everybody, and equal to the hand-computed value
  const sharedOf = async (who: { token: string }) => {
    const d = (await call(who.token, "GET", P, undefined, 200)).json;
    const lst = (await call(who.token, "GET", "/lists", undefined, 200)).json.find((l: any) => l.id === S.id);
    const people = (await call(who.token, "GET", `${P}/people`, undefined, 200)).json;
    assert.deepEqual(d.people.map((x: any) => x.shared), people.map((x: any) => x.shared));
    assert.deepEqual(lst.totals.shared, d.totals.shared);
    return { totals: d.totals.shared, people: d.people.map((x: any) => [x.name, x.shared]) };
  };
  const sa = await sharedOf(A);
  assert.deepEqual(sa.totals, shared);
  assert.deepEqual(sa.people, [["Bea", { count: 7, total: 30 }], ["Cal", { count: 2, total: 30 }]]);
  assert.deepEqual(await sharedOf(B), sa);
  assert.deepEqual(await sharedOf(C), sa);

  // B can make his own private gift: only B sees it, and it changes nobody's shared numbers
  const bPriv = await make(B, { person_id: pcal.id, description: "B only", cost: 9, private: true });
  assert.equal(bPriv.private, true);
  await call(A.token, "GET", `${P}/gifts/${bPriv.id}`, undefined, 404);
  assert.ok(!JSON.stringify((await call(A.token, "GET", `${P}/gifts`, undefined, 200)).json).includes("B only"));
  assert.equal((await call(B.token, "GET", `${P}/gifts`, undefined, 200)).json.length, 6);
  assert.equal((await call(A.token, "GET", `${P}/gifts`, undefined, 200)).json.length, 8);
  assert.deepEqual((await call(A.token, "GET", `${P}/people`, undefined, 200)).json.map((x: any) => x.count), [10, 3]);
  assert.deepEqual(await sharedOf(A), sa);
  assert.deepEqual(await sharedOf(C), sa);

  // PATCH private true -> false makes it visible to others again (and the shared numbers follow); false -> true hides it
  const shown = (await call(A.token, "PATCH", `${P}/gifts/${privCal.id}`, { private: false }, 200)).json;
  assert.equal(shown.private, false);
  assert.equal((await call(C.token, "GET", `${P}/gifts/${privCal.id}`, undefined, 200)).json.description, "Mine Cal");
  assert.deepEqual((await sharedOf(C)).totals, { count: 10, total: 60 });
  assert.equal((await call(A.token, "PATCH", `${P}/gifts/${privCal.id}`, { private: true }, 200)).json.private, true);
  await call(C.token, "GET", `${P}/gifts/${privCal.id}`, undefined, 404);
  assert.deepEqual((await sharedOf(C)).totals, shared);

  // a private gift for yourself (B is Bea) is shown to you, and nobody else, not even the list owner
  const mineB = await make(B, { person_id: pbea.id, description: "Bea's own", cost: 1, private: true });
  assert.equal((await call(B.token, "GET", `${P}/gifts/${mineB.id}`, undefined, 200)).json.description, "Bea's own");
  // A (owner) cannot see it either
  await call(A.token, "GET", `${P}/gifts/${mineB.id}`, undefined, 404);

  // import: "private": true is private to the importer, and other people's private gifts are ignored by duplicate detection
  const item = { person: "Cal", description: "Imported private", cost: 4, private: true };
  assert.equal((await call(B.token, "POST", `${P}/import`, { gifts: [item] }, 200)).json.gifts_created, 1);
  assert.equal((await call(B.token, "POST", `${P}/import`, { gifts: [item] }, 200)).json.gifts_created, 0); // B sees its own: duplicate
  assert.equal((await call(A.token, "POST", `${P}/import`, { gifts: [{ ...item, private: false }] }, 200)).json.gifts_created, 1); // A can't see B's
  const aAfter = (await call(A.token, "GET", `${P}/gifts?person_id=${pcal.id}`, undefined, 200)).json.filter((g: any) => g.description === "Imported private");
  assert.equal(aAfter.length, 1);
  assert.equal(aAfter[0].private, false);
  const bAfter = (await call(B.token, "GET", `${P}/gifts?person_id=${pcal.id}`, undefined, 200)).json.filter((g: any) => g.description === "Imported private");
  assert.deepEqual(bAfter.map((g: any) => g.private).sort(), [false, true]);
  await call(A.token, "POST", `${P}/gifts`, { person_id: pcal.id, description: "bad", private: "yes" }, 400);
}

// copy a gift to other people
{
  const S = (await call(A.token, "POST", "/lists", { name: "Copy" }, 201)).json;
  const P = `/lists/${S.id}`;
  const mk = async (name: string) => (await call(A.token, "POST", `${P}/people`, { name }, 201)).json;
  const [rosie, teddy, ginny, kid] = [await mk("Rosie"), await mk("Teddy"), await mk("Ginny"), await mk("Kid")];
  const other = (await call(A.token, "POST", "/lists", { name: "Elsewhere" }, 201)).json;
  const foreign = (await call(A.token, "POST", `/lists/${other.id}/people`, { name: "Zed" }, 201)).json;
  await call(A.token, "POST", `${P}/members`, { username: B.username, role: "editor", person_id: kid.id }, 201);
  await call(A.token, "POST", `${P}/members`, { username: C.username, role: "viewer" }, 201);
  const src = (await call(A.token, "POST", `${P}/gifts`, { person_id: rosie.id, description: "Gameboy", cost: 59.99, quantity: 2, status: "wrapped", giver: "Santa", notes: "n", show_as_secret: true, secret_hides_cost: false }, 201)).json;
  const count = async () => (await call(A.token, "GET", `${P}/gifts`, undefined, 200)).json.length;
  const copyTo = (who: { token: string }, id: number, ids: unknown, want?: number) => call(who.token, "POST", `${P}/gifts/${id}/copy`, { person_ids: ids }, want);

  // copy to two people (the source's own person in the list is ignored; duplicates collapse)
  const r = (await copyTo(A, src.id, [teddy.id, rosie.id, ginny.id, teddy.id], 201)).json;
  assert.equal(r.gifts.length, 2);
  assert.deepEqual(r.gifts.map((g: any) => g.person_id), [teddy.id, ginny.id]);
  for (const g of r.gifts) {
    assert.notEqual(g.id, src.id);
    for (const k of ["description", "cost", "line_total", "quantity", "status", "giver", "notes", "hidden_from_recipient", "show_as_secret", "secret_hides_cost", "private"]) {
      assert.deepEqual(g[k], src[k], k);
    }
    assert.equal(g.created_by.id, A.id);
    assert.deepEqual((await call(A.token, "GET", `${P}/gifts/${g.id}`, undefined, 200)).json, g);
  }
  assert.equal(r.gifts[0].line_total, 119.98);
  assert.equal(await count(), 3);
  const people = (await call(A.token, "GET", `${P}/people`, undefined, 200)).json;
  for (const [id, n] of [[rosie.id, 2], [teddy.id, 2], [ginny.id, 2]]) assert.equal(people.find((x: any) => x.id === id).count, n);
  assert.equal(people.find((x: any) => x.id === teddy.id).total, 119.98);
  assert.deepEqual(tot((await call(A.token, "GET", P, undefined, 200)).json.totals), { people: 4, count: 6, total: 359.94, tbd_count: 0 });
  // an unknown cost stays unknown
  const tbd = (await call(A.token, "POST", `${P}/gifts`, { person_id: rosie.id, description: "TBD thing" }, 201)).json;
  assert.equal((await copyTo(A, tbd.id, [ginny.id], 201)).json.gifts[0].cost, null);
  // only the source person: nothing to do
  assert.deepEqual((await copyTo(A, src.id, [rosie.id], 201)).json, { gifts: [] });

  // a copy for somebody else keeps its secrecy flags (A has no linked person here, so Kid, who is B, just gets a hidden/secret gift)
  assert.equal(src.hidden_from_recipient, true);
  const forKid = (await copyTo(A, src.id, [kid.id], 201)).json.gifts[0];
  assert.deepEqual([forKid.hidden_from_recipient, forKid.show_as_secret, forKid.secret_hides_cost], [true, true, false]);
  assert.equal((await call(B.token, "GET", `${P}/gifts/${forKid.id}`, undefined, 200)).json.secret, true);
  const hid = (await call(A.token, "POST", `${P}/gifts`, { person_id: rosie.id, description: "Hidden", cost: 1 }, 201)).json;
  const hc = (await copyTo(A, hid.id, [kid.id, teddy.id], 201)).json.gifts;
  assert.deepEqual(hc.map((g: any) => g.hidden_from_recipient), [true, true]);
  await call(B.token, "GET", `${P}/gifts/${hc[0].id}`, undefined, 404);
  // the caller's own linked person never gets a gift hidden from them: B copying to Kid (B's own person) forces it visible and resets the secrecy flags
  const own = (await copyTo(B, src.id, [kid.id, teddy.id], 201)).json.gifts;
  assert.deepEqual(own.map((g: any) => g.person_id), [kid.id, teddy.id]);
  assert.deepEqual([own[0].hidden_from_recipient, own[0].show_as_secret, own[0].secret_hides_cost], [false, false, true]);
  assert.equal(own[0].secret, false);
  assert.deepEqual([own[1].hidden_from_recipient, own[1].show_as_secret, own[1].secret_hides_cost], [true, true, false]);
  assert.equal((await call(B.token, "GET", `${P}/gifts/${own[0].id}`, undefined, 200)).json.description, "Gameboy");
  assert.equal(own[0].created_by.id, B.id);

  // a private source makes private copies, invisible to others
  const priv = (await call(B.token, "POST", `${P}/gifts`, { person_id: rosie.id, description: "Private Switch", cost: 10, private: true }, 201)).json;
  const pc = (await copyTo(B, priv.id, [teddy.id, ginny.id], 201)).json.gifts;
  assert.ok(pc.every((g: any) => g.private === true));
  for (const g of pc) {
    await call(A.token, "GET", `${P}/gifts/${g.id}`, undefined, 404);
    await call(C.token, "GET", `${P}/gifts/${g.id}`, undefined, 404);
  }
  assert.ok(!JSON.stringify((await call(A.token, "GET", `${P}/gifts`, undefined, 200)).json).includes("Private Switch"));
  await copyTo(A, priv.id, [teddy.id], 404); // A can't see it

  // validation: nothing is written
  const before = await count();
  const badId = (await copyTo(A, src.id, [teddy.id, foreign.id, 999999], 400)).json;
  assert.deepEqual(badId.bad_person_ids, [foreign.id, 999999]);
  assert.match(badId.error, new RegExp(String(foreign.id)));
  await copyTo(A, src.id, [], 400);
  await copyTo(A, src.id, "3", 400);
  await copyTo(A, src.id, [teddy.id, "x"], 400);
  await copyTo(A, src.id, Array.from({ length: 51 }, (_, i) => i + 1), 400);
  await call(A.token, "POST", `${P}/gifts/${src.id}/copy`, {}, 400);
  assert.equal(await count(), before);

  // roles: viewers can't copy; a secret gift can't be copied by its recipient; unknown gift = 404
  await copyTo(C, src.id, [teddy.id], 403);
  const sec = (await call(A.token, "POST", `${P}/gifts`, { person_id: kid.id, description: "Kid secret", cost: 5, show_as_secret: true }, 201)).json;
  assert.equal((await call(B.token, "GET", `${P}/gifts/${sec.id}`, undefined, 200)).json.secret, true);
  await copyTo(B, sec.id, [teddy.id], 404);
  await copyTo(A, 999999, [teddy.id], 404);
  await call(D.token, "POST", `${P}/gifts/${src.id}/copy`, { person_ids: [teddy.id] }, 404);
  assert.equal((await call(A.token, "GET", `${P}/gifts`, undefined, 200)).json.filter((g: any) => g.description === "Kid secret").length, 1);

  // API tokens: read-only can't copy; a token scoped to another list can't either
  const roTok = (await call(A.token, "POST", "/tokens", { name: "ro-copy", read_only: true }, 201)).json;
  assert.equal((await copyTo({ token: roTok.token }, src.id, [teddy.id], 403)).json.error, "token is read-only");
  const otherTok = (await call(A.token, "POST", "/tokens", { name: "other", list_id: other.id }, 201)).json;
  await copyTo({ token: otherTok.token }, src.id, [teddy.id], 404);
  const okTok = (await call(A.token, "POST", "/tokens", { name: "this", list_id: S.id }, 201)).json;
  assert.equal((await copyTo({ token: okTok.token }, tbd.id, [teddy.id], 201)).json.gifts.length, 1);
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
