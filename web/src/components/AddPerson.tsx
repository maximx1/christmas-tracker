import { useState, type FormEvent } from "react";
import { api, errMsg } from "../api.ts";
import { useToast } from "./Toast.tsx";

export function AddPerson({ listId, nextOrder, onAdded }: { listId: number; nextOrder: number; onAdded: (name: string) => Promise<void> }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      await api.createPerson(listId, { name: n, sort_order: nextOrder });
      setName("");
      await onAdded(n);
    } catch (e2) {
      toast(errMsg(e2), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="add-person">
      <input
        className="input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Add a person…"
        aria-label="New person's name"
        maxLength={100}
        autoComplete="off"
      />
      <button className="btn btn-secondary" disabled={busy || !name.trim()}>
        Add
      </button>
    </form>
  );
}
