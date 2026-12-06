import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { api, errMsg } from "../api.ts";
import { useAuth } from "../components/Auth.tsx";

export function Register() {
  const { setUser } = useAuth();
  const [, nav] = useLocation();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (password.length < 8) return setErr("Password must be at least 8 characters.");
    setBusy(true);
    try {
      const u = username.trim();
      const r = await api.register({ username: u, password, display_name: displayName.trim() || u });
      setUser(r.user);
      nav("/");
    } catch (e2) {
      setErr(errMsg(e2));
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>Create account</h1>
      <form onSubmit={submit} className="form">
        <label className="field">
          <span>Username</span>
          <input
            className="input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            minLength={2}
            maxLength={32}
            pattern="[a-zA-Z0-9_.\-]+"
            title="Letters, numbers, dot, dash, underscore"
            autoFocus
            required
          />
        </label>
        <label className="field">
          <span>Display name</span>
          <input
            className="input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
            maxLength={100}
            placeholder="Shown to others"
          />
        </label>
        <label className="field">
          <span>Password (8+ characters)</span>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>
        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Creating…" : "Create account"}
        </button>
      </form>
      <p className="muted center">
        Already have an account? <Link href="/login">Sign in</Link>
      </p>
    </div>
  );
}
