import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { api, errMsg } from "../api.ts";
import { useAuth } from "../components/Auth.tsx";

export function Login() {
  const { setUser } = useAuth();
  const [, nav] = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await api.login({ username: username.trim(), password });
      setUser(r.user);
      nav("/");
    } catch (e2) {
      setErr(errMsg(e2));
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>Sign in</h1>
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
            autoFocus
            required
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p className="muted center">
        New here? <Link href="/register">Create an account</Link>
      </p>
    </div>
  );
}
