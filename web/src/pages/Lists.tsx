import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { api, errMsg, fmtMoney, plural, sameAsShared } from "../api.ts";
import { useFetch } from "../hooks.ts";
import { WarnIcon } from "../components/Icons.tsx";

export function Lists() {
  const [, nav] = useLocation();
  const { data: lists, error, loading } = useFetch(() => api.listLists(), []);
  const year = new Date().getFullYear();
  const [name, setName] = useState(`Christmas ${year}`);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    setErr(null);
    try {
      const l = await api.createList({ name: n, year });
      nav(`/lists/${l.id}`);
    } catch (e2) {
      setErr(errMsg(e2));
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="page-title">My lists</h1>
      {loading && <p className="page-note">Loading…</p>}
      {error && <p className="error-box">{error}</p>}
      {lists && lists.length === 0 && <p className="page-note">No lists yet. Make your first one below.</p>}
      <div className="lists-wrap">
        <div className="stack">
          {lists?.map((l) => (
            <Link key={l.id} href={`/lists/${l.id}`} className="card list-card">
              <div className="list-card-top">
                <strong className="list-card-name">{l.name}</strong>
                <span className="chip">{l.role}</span>
              </div>
              <div className="list-card-stats">
                <span>{plural(l.totals.people, "person", "people")}</span>
                <span>{plural(l.totals.count, "gift")}</span>
                <span className="money">{fmtMoney(l.totals.total)}</span>
                {l.totals.tbd_count > 0 && (
                  <span className="warn" title="Gifts with no price yet">
                    <WarnIcon size={12} /> {l.totals.tbd_count} without a price
                  </span>
                )}
              </div>
              {!sameAsShared(l.totals, l.totals.shared) && (
                <div className="list-card-shared">
                  Everyone sees <span className="money">{fmtMoney(l.totals.shared.total)}</span>
                </div>
              )}
            </Link>
          ))}
        </div>

        <form onSubmit={create} className="card form new-list">
          <h2>New list</h2>
          <label className="field">
            <span>Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
          </label>
          {err && (
            <p className="error" role="alert">
              {err}
            </p>
          )}
          <button className="btn btn-primary" disabled={busy}>
            Create list
          </button>
        </form>
      </div>
    </>
  );
}
