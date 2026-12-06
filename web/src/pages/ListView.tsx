import { useMemo, useState } from "react";
import { Link } from "wouter";
import { api, canEdit, fmtMoney, plural, sameAsShared, secrecyLabel, type Gift, type ListDetail, type Person } from "../api.ts";
import { DESKTOP_QUERY, useFetch, useMediaQuery } from "../hooks.ts";
import { useToast } from "../components/Toast.tsx";
import { GiftSheet } from "../components/GiftSheet.tsx";
import { AddPerson } from "../components/AddPerson.tsx";
import { GiftPrice } from "../components/GiftPrice.tsx";
import { DesktopList } from "./DesktopList.tsx";
import { BackIcon, ChevronIcon, GearIcon, GiftIcon, LockIcon, PlusIcon, WarnIcon } from "../components/Icons.tsx";

type SheetState = { mode: "add"; personId: number | null } | { mode: "edit"; gift: Gift } | null;

export function ListView({ id }: { id: number }) {
  const toast = useToast();
  const { data, error, reload } = useFetch(async () => {
    const [list, gifts] = await Promise.all([api.getList(id), api.listGifts(id)]);
    return { list, gifts };
  }, [id]);

  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const [sheet, setSheet] = useState<SheetState>(null);
  const [lastPerson, setLastPerson] = useState<number | null>(null);
  const desktop = useMediaQuery(DESKTOP_QUERY);

  const giftsByPerson = useMemo(() => {
    const m = new Map<number, Gift[]>();
    for (const g of data?.gifts ?? []) {
      const arr = m.get(g.person_id);
      if (arr) arr.push(g);
      else m.set(g.person_id, [g]);
    }
    return m;
  }, [data]);

  if (error && !data) {
    return (
      <>
        <p className="error-box">{error}</p>
        <p>
          <Link href="/" className="page-link">
            ← My lists
          </Link>
        </p>
      </>
    );
  }
  if (!data) return <p className="page-note">Loading…</p>;

  const { list } = data;
  const editable = canEdit(list.role);

  const toggle = (pid: number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(pid)) n.delete(pid);
      else n.add(pid);
      return n;
    });

  const fabPerson = open.size === 1 ? [...open][0]! : lastPerson;

  const sheetEl =
    sheet && editable ? (
      <GiftSheet
        key={sheet.mode === "edit" ? `e${sheet.gift.id}` : "add"}
        listId={list.id}
        people={list.people}
        myPersonId={list.my_person_id}
        gift={sheet.mode === "edit" ? sheet.gift : undefined}
        defaultPersonId={sheet.mode === "add" ? sheet.personId : null}
        onSaved={async (g) => {
          if (g) setLastPerson(g.person_id);
          await reload();
        }}
        onClose={() => setSheet(null)}
      />
    ) : null;

  if (desktop) {
    return (
      <>
        <DesktopList
          list={list}
          gifts={data.gifts}
          error={error}
          editable={editable}
          sheetOpen={sheet != null}
          reload={reload}
          onAdd={(personId) => setSheet({ mode: "add", personId })}
          onEdit={(g) => setSheet({ mode: "edit", gift: g })}
        />
        {sheetEl}
      </>
    );
  }

  return (
    <>
      <div className="list-head">
        <Link href="/" className="btn-icon head-back" aria-label="My lists">
          <BackIcon />
        </Link>
        <div className="list-head-main">
          <h1>{list.name}</h1>
          <Summary list={list} />
        </div>
        {list.role === "owner" && (
          <Link href={`/lists/${list.id}/settings`} className="btn-icon" aria-label="List settings">
            <GearIcon />
          </Link>
        )}
      </div>
      {error && <p className="error-box">{error}</p>}

      <div className="stack">
        {list.people.length === 0 && (
          <p className="page-note">{editable ? "No people yet. Add someone below, or tap + to add a gift." : "No people yet."}</p>
        )}
        {list.people.map((p) => (
          <PersonCard
            key={p.id}
            person={p}
            gifts={giftsByPerson.get(p.id) ?? []}
            isMe={p.id === list.my_person_id}
            expanded={open.has(p.id)}
            editable={editable}
            onToggle={() => toggle(p.id)}
            onAdd={() => setSheet({ mode: "add", personId: p.id })}
            onEdit={(g) => setSheet({ mode: "edit", gift: g })}
          />
        ))}
      </div>

      {editable && (
        <AddPerson
          listId={list.id}
          nextOrder={list.people.length}
          onAdded={async (name) => {
            await reload();
            toast(`Added ${name}`);
          }}
        />
      )}

      {editable && (
        <button
          type="button"
          className="fab"
          aria-label="Add gift"
          onClick={() => setSheet({ mode: "add", personId: fabPerson })}
        >
          <PlusIcon size={28} />
        </button>
      )}

      {sheetEl}
    </>
  );
}

function Summary({ list }: { list: ListDetail }) {
  const t = list.totals;
  const s = t.shared;
  return (
    <>
      <p className="summary">
        {plural(t.count, "gift")} · <span className="money">{fmtMoney(t.total)}</span>
        {t.tbd_count > 0 && (
          <>
            {" "}
            <span className="warn" title="Gifts with no price yet">
              <WarnIcon size={13} /> {t.tbd_count} without a price
            </span>
          </>
        )}
      </p>
      <p className="summary shared-line">
        {sameAsShared(t, s) ? (
          "Everyone sees the same totals"
        ) : (
          <>
            Everyone sees: {plural(s.count, "gift")} · <span className="money">{fmtMoney(s.total)}</span>
          </>
        )}
      </p>
    </>
  );
}

interface PersonCardProps {
  person: Person;
  gifts: Gift[];
  isMe: boolean;
  expanded: boolean;
  editable: boolean;
  onToggle: () => void;
  onAdd: () => void;
  onEdit: (g: Gift) => void;
}

function PersonCard({ person: p, gifts, isMe, expanded, editable, onToggle, onAdd, onEdit }: PersonCardProps) {
  return (
    <section className={`card person ${expanded ? "open" : ""}`}>
      <button type="button" className="person-head" onClick={onToggle} aria-expanded={expanded}>
        <span className="person-name">
          {p.name}
          {isMe && <span className="you"> (you)</span>}
        </span>
        <span className="person-meta">
          <span className="count">{p.count}</span>
          <span className="money">{fmtMoney(p.total)}</span>
          {p.tbd_count > 0 && (
            <span className="warn" title={`${p.tbd_count} with no price yet`}>
              <WarnIcon size={12} /> {p.tbd_count}
            </span>
          )}
        </span>
        <ChevronIcon className="chev" />
      </button>
      {expanded && (
        <div className="person-body">
          {p.notes && <p className="person-notes">{p.notes}</p>}
          {gifts.length === 0 ? (
            <p className="muted">No gifts yet.</p>
          ) : (
            <ul className="gifts">
              {gifts.map((g) => (
                <li key={g.id}>
                  <GiftRow gift={g} person={p} editable={editable} onEdit={() => onEdit(g)} />
                </li>
              ))}
            </ul>
          )}
          {editable && (
            <button type="button" className="btn btn-secondary add-for" onClick={onAdd}>
              <PlusIcon size={18} /> Add gift for {p.name}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function GiftRow({ gift: g, person, editable, onEdit }: { gift: Gift; person: Person; editable: boolean; onEdit: () => void }) {
  const label = secrecyLabel(g, person.linked_user?.display_name ?? null);
  const inner = (
    <>
      <div className="gift-main">
        <span className={`gift-desc ${g.secret ? "secret" : ""}`}>
          {g.secret && <GiftIcon size={14} />}
          {g.description}
          {g.quantity > 1 && <span className="qty"> ×{g.quantity}</span>}
        </span>
        <GiftPrice gift={g} />
      </div>
      <div className="gift-sub">
        <span className={`chip status-${g.status}`}>{g.status}</span>
        {g.giver && <span className="muted">from {g.giver}</span>}
        {label && (
          <span className="hidden-note" title={label}>
            <LockIcon size={13} /> {label}
          </span>
        )}
      </div>
      {g.notes && <div className="gift-notes">{g.notes}</div>}
    </>
  );
  // Secret gifts (as seen by the recipient) are read-only.
  return editable && !g.secret ? (
    <button type="button" className="gift" onClick={onEdit}>
      {inner}
    </button>
  ) : (
    <div className="gift">{inner}</div>
  );
}
