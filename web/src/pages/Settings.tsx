import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { api, errMsg, ROLES, type ListDetail, type Member, type Person, type Role } from "../api.ts";
import { useAuth } from "../components/Auth.tsx";
import { useFetch } from "../hooks.ts";
import { useToast } from "../components/Toast.tsx";
import { BackIcon, DownIcon, TrashIcon, UpIcon } from "../components/Icons.tsx";

export function Settings({ id }: { id: number }) {
  const { data: list, error, reload } = useFetch(() => api.getList(id), [id]);
  if (error && !list) return <p className="error-box">{error}</p>;
  if (!list) return <p className="page-note">Loading…</p>;
  const owner = list.role === "owner";

  return (
    <>
      <div className="list-head">
        <Link href={`/lists/${id}`} className="btn-icon head-back" aria-label="Back to list">
          <BackIcon />
        </Link>
        <div className="list-head-main">
          <h1>{list.name}</h1>
          <p className="summary">{owner ? "List settings" : "Members"}</p>
        </div>
      </div>

      <div className="two-col">
        <div className="col">
          {owner && <ListInfo list={list} onSaved={reload} />}
          <Members list={list} owner={owner} onChanged={reload} />
        </div>
        <div className="col">{owner && <PeopleSection list={list} onChanged={reload} />}</div>
        <div className="col span-all">{owner && <DangerZone list={list} />}</div>
      </div>
    </>
  );
}

function ListInfo({ list, onSaved }: { list: ListDetail; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [name, setName] = useState(list.name);
  const [year, setYear] = useState(list.year != null ? String(list.year) : "");
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    const y = year.trim() === "" ? null : Number(year);
    if (y !== null && !Number.isInteger(y)) return toast("Year must be a whole number", "error");
    setBusy(true);
    try {
      await api.updateList(list.id, { name: name.trim(), year: y });
      await onSaved();
      toast("Saved");
    } catch (e2) {
      toast(errMsg(e2), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="card form section">
      <h2>List</h2>
      <div className="row2 wide-first">
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
        </label>
        <label className="field">
          <span>Year</span>
          <input className="input" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} />
        </label>
      </div>
      <button className="btn btn-primary" disabled={busy}>
        Save
      </button>
    </form>
  );
}

function PersonSelect({
  people,
  members,
  value,
  selfUserId,
  onChange,
  disabled,
  label,
}: {
  people: Person[];
  members: Member[];
  value: number | null;
  selfUserId?: number;
  onChange: (v: number | null) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <select
      className="input"
      aria-label={label}
      disabled={disabled}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
    >
      <option value="">— not a person —</option>
      {people.map((p) => {
        const taken = members.some((m) => m.person_id === p.id && m.user_id !== selfUserId);
        return (
          <option key={p.id} value={p.id} disabled={taken}>
            {p.name}
            {taken ? " (taken)" : ""}
          </option>
        );
      })}
    </select>
  );
}

function Members({ list, owner, onChanged }: { list: ListDetail; owner: boolean; onChanged: () => Promise<void> }) {
  const { user } = useAuth();
  const toast = useToast();
  const [, nav] = useLocation();
  const { data: members, error, reload } = useFetch(() => api.listMembers(list.id), [list.id]);
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const [personId, setPersonId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    await Promise.all([reload(), onChanged()]);
  };

  async function run(fn: () => Promise<unknown>, ok?: string) {
    try {
      await fn();
      await refresh();
      if (ok) toast(ok);
    } catch (e) {
      toast(errMsg(e), "error");
      await reload();
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const u = username.trim();
    if (!u) return;
    setBusy(true);
    await run(async () => {
      await api.addMember(list.id, { username: u, role, person_id: personId });
      setUsername("");
      setPersonId(null);
    }, `Added ${u}`);
    setBusy(false);
  }

  async function leave() {
    if (!user || !window.confirm(`Leave "${list.name}"?`)) return;
    try {
      await api.removeMember(list.id, user.id);
      nav("/");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  return (
    <section className="card section">
      <h2>Members</h2>
      {error && <p className="error">{error}</p>}
      {!members && !error && <p className="muted">Loading…</p>}
      <ul className="rows">
        {members?.map((m) => {
          const self = m.user_id === user?.id;
          const person = list.people.find((p) => p.id === m.person_id);
          return (
            <li key={m.user_id} className="member">
              <div className="member-name">
                <strong>{m.display_name}</strong> <span className="muted">@{m.username}</span>
                {self && <span className="you"> (you)</span>}
              </div>
              {owner ? (
                <div className="member-controls">
                  <select
                    className="input"
                    aria-label={`Role for ${m.display_name}`}
                    value={m.role}
                    onChange={(e) =>
                      void run(() => api.updateMember(list.id, m.user_id, { role: e.target.value as Role }))
                    }
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <PersonSelect
                    label={`Person for ${m.display_name}`}
                    people={list.people}
                    members={members}
                    value={m.person_id}
                    selfUserId={m.user_id}
                    onChange={(pid) => void run(() => api.updateMember(list.id, m.user_id, { person_id: pid }))}
                  />
                  <button
                    type="button"
                    className="btn btn-danger"
                    aria-label={`Remove ${m.display_name}`}
                    onClick={() => {
                      if (!window.confirm(`Remove ${m.display_name} from this list?`)) return;
                      void run(async () => {
                        await api.removeMember(list.id, m.user_id);
                        if (self) nav("/");
                      }, "Removed");
                    }}
                  >
                    <TrashIcon />
                  </button>
                </div>
              ) : (
                <div className="muted">
                  <span className="chip">{m.role}</span>
                  {person && <span> is {person.name}</span>}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {owner ? (
        <form onSubmit={add} className="form add-member">
          <h3>Add a member</h3>
          <label className="field">
            <span>Username</span>
            <input
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
            />
          </label>
          <div className="row2">
            <label className="field">
              <span>Role</span>
              <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Is person…</span>
              <PersonSelect
                label="Is person"
                people={list.people}
                members={members ?? []}
                value={personId}
                onChange={setPersonId}
              />
            </label>
          </div>
          <button className="btn btn-primary" disabled={busy || !username.trim()}>
            Add member
          </button>
        </form>
      ) : (
        <button type="button" className="btn btn-danger-outline" onClick={() => void leave()}>
          Leave list
        </button>
      )}
    </section>
  );
}

function PeopleSection({ list, onChanged }: { list: ListDetail; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const people = list.people;

  async function move(index: number, dir: -1 | 1) {
    const j = index + dir;
    if (j < 0 || j >= people.length) return;
    const order = people.slice();
    [order[index], order[j]] = [order[j]!, order[index]!];
    try {
      await Promise.all(
        order.map((p, i) => (p.sort_order === i ? null : api.updatePerson(list.id, p.id, { sort_order: i }))),
      );
      await onChanged();
    } catch (e) {
      toast(errMsg(e), "error");
      await onChanged();
    }
  }

  return (
    <section className="card section">
      <h2>People</h2>
      {people.length === 0 && <p className="muted">No people yet.</p>}
      <ul className="rows">
        {people.map((p, i) => (
          <PersonRow
            key={`${p.id}:${p.name}:${p.notes}`}
            listId={list.id}
            person={p}
            first={i === 0}
            last={i === people.length - 1}
            onMove={(d) => void move(i, d)}
            onChanged={onChanged}
          />
        ))}
      </ul>
    </section>
  );
}

function PersonRow({
  listId,
  person: p,
  first,
  last,
  onMove,
  onChanged,
}: {
  listId: number;
  person: Person;
  first: boolean;
  last: boolean;
  onMove: (d: -1 | 1) => void;
  onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const [name, setName] = useState(p.name);
  const [notes, setNotes] = useState(p.notes);
  const dirty = name.trim() !== p.name || notes.trim() !== p.notes;

  async function save() {
    try {
      await api.updatePerson(listId, p.id, { name: name.trim(), notes: notes.trim() });
      await onChanged();
      toast("Saved");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  async function remove() {
    const n = p.count;
    const msg = n > 0 ? `Delete ${p.name} and their ${plural1(n)}?` : `Delete ${p.name}?`;
    if (!window.confirm(msg)) return;
    try {
      await api.deletePerson(listId, p.id);
      await onChanged();
      toast("Deleted");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  return (
    <li className="person-row">
      <input className="input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" maxLength={100} />
      <input
        className="input"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        aria-label={`Notes for ${p.name}`}
        placeholder="Notes"
        maxLength={500}
      />
      <div className="person-row-actions">
        <button type="button" className="btn btn-secondary btn-sq" onClick={() => onMove(-1)} disabled={first} aria-label={`Move ${p.name} up`}>
          <UpIcon />
        </button>
        <button type="button" className="btn btn-secondary btn-sq" onClick={() => onMove(1)} disabled={last} aria-label={`Move ${p.name} down`}>
          <DownIcon />
        </button>
        <button type="button" className="btn btn-primary grow" onClick={() => void save()} disabled={!dirty || !name.trim()}>
          Save
        </button>
        <button type="button" className="btn btn-danger btn-sq" onClick={() => void remove()} aria-label={`Delete ${p.name}`}>
          <TrashIcon />
        </button>
      </div>
    </li>
  );
}

function plural1(n: number) {
  return `${n} gift${n === 1 ? "" : "s"}`;
}

function DangerZone({ list }: { list: ListDetail }) {
  const toast = useToast();
  const [, nav] = useLocation();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  async function remove(e: FormEvent) {
    e.preventDefault();
    if (confirm !== list.name) return;
    setBusy(true);
    try {
      await api.deleteList(list.id);
      nav("/");
    } catch (e2) {
      toast(errMsg(e2), "error");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={remove} className="card form section danger-zone">
      <h2>Delete list</h2>
      <p className="muted">This permanently deletes the list, all its people and gifts. Type the list name (“{list.name}”) to confirm.</p>
      <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type the list name to confirm" autoComplete="off" />
      <button className="btn btn-danger-outline" disabled={busy || confirm !== list.name}>
        Delete this list
      </button>
    </form>
  );
}
