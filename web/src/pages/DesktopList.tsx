import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { fmtMoney, plural, sameAsShared, secrecyLabel, STATUSES, type Gift, type ListDetail, type Person } from "../api.ts";
import { useToast } from "../components/Toast.tsx";
import { AddPerson } from "../components/AddPerson.tsx";
import { GiftPrice } from "../components/GiftPrice.tsx";
import { BackIcon, DownIcon, GearIcon, GiftIcon, LockIcon, PlusIcon, UpIcon, WarnIcon } from "../components/Icons.tsx";

type Selection = number | "all";
type SortKey = "gift" | "person" | "price" | "status";

interface Props {
  list: ListDetail;
  gifts: Gift[];
  error: string | null;
  editable: boolean;
  /** A gift dialog is open (disables the `n` shortcut). */
  sheetOpen: boolean;
  reload: () => Promise<void>;
  onAdd: (personId: number | null) => void;
  onEdit: (g: Gift) => void;
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
}

export function DesktopList({ list, gifts, error, editable, sheetOpen, reload, onAdd, onEdit }: Props) {
  const toast = useToast();
  const [path, navigate] = useLocation();
  const search = useSearch();

  // ----- selection, mirrored in ?p=<personId> -----
  const rawP = new URLSearchParams(search).get("p");
  const wantedId = rawP != null && /^\d+$/.test(rawP) ? Number(rawP) : null;
  const selectedPerson = wantedId != null ? list.people.find((p) => p.id === wantedId) : undefined;
  const selected: Selection = selectedPerson ? selectedPerson.id : "all";

  const select = (s: Selection) => navigate(s === "all" ? path : `${path}?p=${s}`, { replace: true });

  // ----- filters / sort -----
  const [query, setQuery] = useState("");
  const [noPriceOnly, setNoPriceOnly] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(null);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s && s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  const personIndex = useMemo(() => new Map(list.people.map((p, i) => [p.id, i])), [list.people]);
  const peopleById = useMemo(() => new Map(list.people.map((p) => [p.id, p])), [list.people]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = gifts.filter((g) => selected === "all" || g.person_id === selected);
    if (noPriceOnly) out = out.filter((g) => g.cost == null && !g.cost_hidden);
    if (q) {
      out = out.filter((g) =>
        [g.description, g.giver, g.notes, g.person_name].some((f) => f.toLowerCase().includes(q)),
      );
    }
    const defaultCmp = (a: Gift, b: Gift) =>
      (personIndex.get(a.person_id) ?? 0) - (personIndex.get(b.person_id) ?? 0) ||
      b.created_at.localeCompare(a.created_at) ||
      b.id - a.id;
    const cmpFor = (key: SortKey) => (a: Gift, b: Gift): number => {
      switch (key) {
        case "gift":
          return a.description.localeCompare(b.description, undefined, { sensitivity: "base" });
        case "person":
          return (personIndex.get(a.person_id) ?? 0) - (personIndex.get(b.person_id) ?? 0);
        case "status":
          return STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status);
        case "price":
          // Sorts by line total (cost × quantity). Unknown or hidden prices sort below every known price.
          return (a.line_total ?? -1) - (b.line_total ?? -1);
      }
    };
    const sign = sort?.dir === "desc" ? -1 : 1;
    return [...out].sort((a, b) => (sort ? sign * cmpFor(sort.key)(a, b) || defaultCmp(a, b) : defaultCmp(a, b)));
  }, [gifts, selected, noPriceOnly, query, sort, personIndex]);

  // ----- `n` shortcut -----
  const onAddRef = useRef(onAdd);
  onAddRef.current = onAdd;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    if (!editable || sheetOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "n" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (isTypingTarget(e.target) || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      const s = selectedRef.current;
      onAddRef.current(s === "all" ? null : s);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [editable, sheetOpen]);

  // ----- ↑/↓ in the left column -----
  const sideRef = useRef<HTMLDivElement>(null);
  const onSideKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const t = e.target as HTMLElement;
    if (!t.matches("button[data-sel]")) return;
    e.preventDefault();
    const order: Selection[] = ["all", ...list.people.map((p) => p.id)];
    const cur = order.indexOf(selected);
    const next = order[Math.min(order.length - 1, Math.max(0, cur + (e.key === "ArrowDown" ? 1 : -1)))]!;
    if (next === selected) return;
    select(next);
    sideRef.current?.querySelector<HTMLElement>(`button[data-sel="${next}"]`)?.focus();
  };

  const t = list.totals;
  const showLock =
    (selectedPerson ? !!selectedPerson.linked_user : list.people.some((p) => p.linked_user)) ||
    gifts.some((g) => g.private && (selected === "all" || g.person_id === selected));
  const showPerson = selected === "all";

  const sortHead = (key: SortKey, label: string, cls?: string) => (
    <th
      scope="col"
      className={cls}
      aria-sort={sort?.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button type="button" className="th-sort" onClick={() => toggleSort(key)}>
        {label}
        {sort?.key === key && (sort.dir === "asc" ? <UpIcon size={14} /> : <DownIcon size={14} />)}
      </button>
    </th>
  );

  const emptyText =
    gifts.length === 0 || (selectedPerson && selectedPerson.count === 0 && !query && !noPriceOnly)
      ? selectedPerson
        ? `No gifts yet for ${selectedPerson.name}.`
        : "No gifts yet."
      : "No gifts match.";

  return (
    <div className="dl">
      <div className="dl-head">
        <Link href="/" className="btn-icon head-back" aria-label="My lists">
          <BackIcon />
        </Link>
        <h1>{list.name}</h1>
        {list.role === "owner" && (
          <Link href={`/lists/${list.id}/settings`} className="btn-icon" aria-label="List settings">
            <GearIcon />
          </Link>
        )}
        {editable && (
          <button
            type="button"
            className="btn btn-primary dl-add"
            onClick={() => onAdd(selected === "all" ? null : selected)}
            title="Add gift (n)"
          >
            <PlusIcon size={18} /> Add gift
          </button>
        )}
      </div>
      {error && <p className="error-box">{error}</p>}

      <div className="dl-stats">
        <div className="stat">
          <span className="stat-label">Your total</span>
          <span className="stat-value stat-money">{fmtMoney(t.total)}</span>
        </div>
        <div className="stat" title="The same for every member of the list; never includes anything hidden from anyone">
          <span className="stat-label">Everyone sees</span>
          <span className="stat-value stat-money">{fmtMoney(t.shared.total)}</span>
          <span className="stat-sub">{plural(t.shared.count, "gift")}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Gifts</span>
          <span className="stat-value">{t.count}</span>
        </div>
        <div className="stat">
          <span className="stat-label">People</span>
          <span className="stat-value">{list.people.length}</span>
        </div>
        {t.tbd_count > 0 ? (
          <button
            type="button"
            className="stat stat-warn"
            onClick={() => {
              select("all");
              setNoPriceOnly(true);
            }}
            title="Show gifts without a price"
          >
            <span className="stat-label">Without a price</span>
            <span className="stat-value">
              <WarnIcon size={20} /> {t.tbd_count}
            </span>
          </button>
        ) : (
          <div className="stat">
            <span className="stat-label">Without a price</span>
            <span className="stat-value">0</span>
          </div>
        )}
      </div>

      <div className="dl-body">
        <aside className="dl-side" ref={sideRef} onKeyDown={onSideKey} aria-label="People">
          <button
            type="button"
            data-sel="all"
            className={`side-row ${selected === "all" ? "on" : ""}`}
            aria-current={selected === "all" ? "true" : undefined}
            onClick={() => select("all")}
          >
            <span className="side-name">All gifts</span>
            <SideMeta count={t.count} total={t.total} tbd={t.tbd_count} />
          </button>
          {list.people.map((p) => (
            <button
              key={p.id}
              type="button"
              data-sel={p.id}
              className={`side-row ${selected === p.id ? "on" : ""}`}
              aria-current={selected === p.id ? "true" : undefined}
              onClick={() => select(p.id)}
            >
              <span className="side-name">
                {p.name}
                {p.id === list.my_person_id && <span className="you"> (you)</span>}
              </span>
              {p.linked_user && (
                <span className="side-lock" title={`Linked to ${p.linked_user.display_name}`}>
                  <LockIcon size={13} />
                </span>
              )}
              <SideMeta count={p.count} total={p.total} tbd={p.tbd_count} />
            </button>
          ))}
          {list.people.length === 0 && <p className="muted side-empty">No people yet.</p>}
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
        </aside>

        <section className="dl-main">
          {selectedPerson && (
            <PersonPanel person={selectedPerson} editable={editable} onAdd={() => onAdd(selectedPerson.id)} />
          )}

          <div className="dl-tools">
            <input
              type="search"
              className="input dl-search"
              placeholder={selectedPerson ? `Search ${selectedPerson.name}'s gifts…` : "Search gifts, givers, notes, people…"}
              aria-label="Search gifts"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
            />
            <label className="check dl-check">
              <input type="checkbox" checked={noPriceOnly} onChange={(e) => setNoPriceOnly(e.target.checked)} />
              <span>Only without a price</span>
            </label>
          </div>

          {rows.length === 0 ? (
            <p className="card page-note dl-empty">{emptyText}</p>
          ) : (
            <div className="card dl-table-card">
              <table className="gift-table">
                <thead>
                  <tr>
                    {showPerson && sortHead("person", "Person", "col-person")}
                    {sortHead("gift", "Gift", "col-gift")}
                    {sortHead("status", "Status", "col-status")}
                    {sortHead("price", "Price", "num col-price")}
                    <th scope="col" className="col-notes">Notes</th>
                    {showLock && (
                      <th scope="col" className="lock-col">
                        <span className="sr-only">Hidden from recipient</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((g) => {
                    const person = peopleById.get(g.person_id);
                    const linked = person?.linked_user ?? null;
                    const label = secrecyLabel(g, linked?.display_name ?? null);
                    const canOpen = editable && !g.secret; // secret gifts (as seen by the recipient) are read-only
                    const activate = canOpen
                      ? {
                          onClick: () => onEdit(g),
                          onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onEdit(g);
                            }
                          },
                          tabIndex: 0,
                        }
                      : {};
                    return (
                      <tr key={g.id} className={canOpen ? "clickable" : undefined} {...activate}>
                        {showPerson && <td className="cell-person">{g.person_name}</td>}
                        <td className={`cell-gift ${g.secret ? "secret" : ""}`}>
                          {g.secret && <GiftIcon size={14} />}
                          {g.description}
                          {g.quantity > 1 && <span className="qty"> ×{g.quantity}</span>}
                          {g.giver && <span className="cell-giver">from {g.giver}</span>}
                        </td>
                        <td className="cell-status">
                          <span className={`chip status-${g.status}`}>{g.status}</span>
                        </td>
                        <td className="num">
                          <GiftPrice gift={g} />
                        </td>
                        <td className="cell-notes" title={g.notes || undefined}>
                          <span>{g.notes}</span>
                        </td>
                        {showLock && (
                          <td className="lock-col">
                            {label && (
                              <span title={label}>
                                <LockIcon size={14} />
                                <span className="sr-only">{label}</span>
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function SideMeta({ count, total, tbd }: { count: number; total: number; tbd: number }) {
  return (
    <span className="side-meta">
      <span className="count">{count}</span>
      <span className="money">{fmtMoney(total)}</span>
      {tbd > 0 && (
        <span className="warn" title={`${tbd} with no price yet`}>
          <WarnIcon size={12} /> {tbd}
        </span>
      )}
    </span>
  );
}

function PersonPanel({ person: p, editable, onAdd }: { person: Person; editable: boolean; onAdd: () => void }) {
  return (
    <div className="card dl-person">
      <div className="dl-person-top">
        <div className="dl-person-main">
          <h2>{p.name}</h2>
          <p className="summary">
            {plural(p.count, "gift")} · <span className="money">{fmtMoney(p.total)}</span>
            {p.tbd_count > 0 && (
              <>
                {" "}
                <span className="warn">
                  <WarnIcon size={13} /> {p.tbd_count} without a price
                </span>
              </>
            )}
          </p>
          {!sameAsShared(p, p.shared) && (
            <p className="muted dl-shared">
              Everyone sees: {plural(p.shared.count, "gift")} · <span className="money">{fmtMoney(p.shared.total)}</span>
            </p>
          )}
          {p.linked_user && (
            <p className="muted dl-linked">
              <LockIcon size={13} /> Linked to {p.linked_user.display_name} — gifts hidden from them are not shown (secret ones show as "Secret gift").
            </p>
          )}
          {p.notes && <p className="person-notes">{p.notes}</p>}
        </div>
        {editable && (
          <button type="button" className="btn btn-secondary" onClick={onAdd}>
            <PlusIcon size={18} /> Add gift for {p.name}
          </button>
        )}
      </div>
    </div>
  );
}
