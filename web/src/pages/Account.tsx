import { useRef, useState, type FormEvent } from "react";
import { api, errMsg, type NewApiToken } from "../api.ts";
import { useAuth } from "../components/Auth.tsx";
import { useFetch } from "../hooks.ts";
import { useToast } from "../components/Toast.tsx";
import { TrashIcon } from "../components/Icons.tsx";

function fmtDate(s: string | null): string {
  if (!s) return "never";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function Account() {
  return (
    <>
      <h1 className="page-title">Account</h1>
      <div className="two-col">
        <div className="col">
          <Profile />
          <Password />
        </div>
        <div className="col">
          <Tokens />
        </div>
      </div>
    </>
  );
}

function Profile() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user?.display_name ?? "");
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const r = await api.updateMe({ display_name: name.trim() });
      setUser(r.user);
      toast("Saved");
    } catch (e2) {
      toast(errMsg(e2), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="card form section">
      <h2>Profile</h2>
      <p className="muted">Signed in as @{user?.username}</p>
      <label className="field">
        <span>Display name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
      </label>
      <button className="btn btn-primary" disabled={busy || name.trim() === user?.display_name}>
        Save
      </button>
    </form>
  );
}

function Password() {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (next.length < 8) return setErr("New password must be at least 8 characters.");
    setBusy(true);
    try {
      await api.updateMe({ current_password: current, new_password: next });
      setCurrent("");
      setNext("");
      toast("Password changed");
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="card form section">
      <h2>Change password</h2>
      <label className="field">
        <span>Current password</span>
        <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      </label>
      <label className="field">
        <span>New password (8+ characters)</span>
        <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
      </label>
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
      <button className="btn btn-primary" disabled={busy}>
        Change password
      </button>
    </form>
  );
}

function Tokens() {
  const toast = useToast();
  const { data: tokens, error, reload } = useFetch(() => api.listTokens(), []);
  const { data: lists } = useFetch(() => api.listLists(), []);
  const [name, setName] = useState("");
  const [scope, setScope] = useState("");
  const [readOnly, setReadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<NewApiToken | null>(null);
  const boxRef = useRef<HTMLInputElement>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const t = await api.createToken({
        name: name.trim(),
        list_id: scope === "" ? null : Number(scope),
        read_only: readOnly,
      });
      setCreated(t);
      setName("");
      await reload();
    } catch (e2) {
      toast(errMsg(e2), "error");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    const v = created?.token ?? "";
    try {
      await navigator.clipboard.writeText(v);
      toast("Copied");
    } catch {
      boxRef.current?.select();
      toast("Press and hold to copy", "error");
    }
  }

  async function revoke(id: number, n: string) {
    if (!window.confirm(`Revoke token "${n}"? Anything using it will stop working.`)) return;
    try {
      await api.deleteToken(id);
      if (created?.id === id) setCreated(null);
      await reload();
      toast("Revoked");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  return (
    <section className="card section">
      <h2>API tokens</h2>
      <p className="muted">
        For scripts and bots. See the <a href="/api/v1/help" target="_blank" rel="noreferrer">API guide</a>.
      </p>

      {created && (
        <div className="token-reveal" role="status">
          <p>
            <strong>Copy this token now.</strong> It won't be shown again.
          </p>
          <div className="token-row">
            <input ref={boxRef} className="input mono" readOnly value={created.token} onFocus={(e) => e.currentTarget.select()} aria-label="New API token" />
            <button type="button" className="btn btn-primary" onClick={() => void copy()}>
              Copy
            </button>
          </div>
          <button type="button" className="linklike" onClick={() => setCreated(null)}>
            I've saved it
          </button>
        </div>
      )}

      {error && <p className="error">{error}</p>}
      {tokens && tokens.length === 0 && <p className="muted">No tokens yet.</p>}
      <ul className="rows">
        {tokens?.map((t) => (
          <li key={t.id} className="token-item">
            <div>
              <strong>{t.name}</strong>
              <div className="muted mono">{t.token_prefix}…</div>
              <div className="muted">
                {t.list_name ?? "All my lists"} · {t.read_only ? "read-only" : "read/write"} · last used {fmtDate(t.last_used_at)}
              </div>
            </div>
            <button type="button" className="btn btn-danger btn-sq" onClick={() => void revoke(t.id, t.name)} aria-label={`Revoke ${t.name}`}>
              <TrashIcon />
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={create} className="form add-member">
        <h3>New token</h3>
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Import bot" maxLength={100} required />
        </label>
        <label className="field">
          <span>Access</span>
          <select className="input" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">All my lists</option>
            {lists?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
          <span>Read-only</span>
        </label>
        <button className="btn btn-primary" disabled={busy || !name.trim()}>
          Create token
        </button>
      </form>
    </section>
  );
}
