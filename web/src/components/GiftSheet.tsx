import { useRef, useState, type FormEvent } from "react";
import { api, errMsg, fmtMoney, STATUSES, type Gift, type GiftStatus, type Person } from "../api.ts";
import { Sheet } from "./Sheet.tsx";
import { useToast } from "./Toast.tsx";
import { TrashIcon, WarnIcon } from "./Icons.tsx";

const NEW = "__new__";

/** "" → null (TBD); invalid → undefined. */
function parseCost(s: string): number | null | undefined {
  const t = s.trim().replace(/[$,\s]/g, "");
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n * 100) / 100;
}

interface Props {
  listId: number;
  people: Person[];
  myPersonId: number | null;
  /** Edit mode when provided. */
  gift?: Gift;
  /** Pre-selected person (add mode). */
  defaultPersonId?: number | null;
  onSaved: (gift: Gift | null) => Promise<void> | void;
  onClose: () => void;
}

export function GiftSheet({ listId, people, myPersonId, gift, defaultPersonId, onSaved, onClose }: Props) {
  const toast = useToast();
  const editing = !!gift;
  const descRef = useRef<HTMLInputElement>(null);

  const [personId, setPersonId] = useState<string>(() => {
    if (gift) return String(gift.person_id);
    if (defaultPersonId != null && people.some((p) => p.id === defaultPersonId)) return String(defaultPersonId);
    return people.length === 0 ? NEW : "";
  });
  const [newName, setNewName] = useState("");
  const [description, setDescription] = useState(gift?.description ?? "");
  const [cost, setCost] = useState(gift?.cost != null ? String(gift.cost) : "");
  const [quantity, setQuantity] = useState(gift?.quantity ?? 1);
  const [status, setStatus] = useState<GiftStatus>(gift?.status ?? "bought");
  const [giver, setGiver] = useState(gift?.giver ?? "");
  const [notes, setNotes] = useState(gift?.notes ?? "");
  const [priv, setPriv] = useState(gift?.private ?? false);
  const [hide, setHide] = useState(gift?.hidden_from_recipient ?? true);
  const [asSecret, setAsSecret] = useState(gift?.show_as_secret ?? false);
  const [hidePrice, setHidePrice] = useState(gift?.secret_hides_cost ?? true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selected = people.find((p) => String(p.id) === personId);
  const isMe = selected != null && selected.id === myPersonId;
  const costNum = parseCost(cost);
  const hideName = selected?.name ?? (personId === NEW && newName.trim() ? newName.trim() : "them");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setErr(null);
    const desc = description.trim();
    if (!desc) return setErr("What is the gift?");
    if (costNum === undefined) return setErr("Cost must be a number (0 if free, or leave blank if unknown).");
    if (personId === "") return setErr("Pick who it's for.");
    if (personId === NEW && !newName.trim()) return setErr("Enter the new person's name.");

    const body = {
      description: desc,
      cost: costNum,
      quantity,
      status,
      giver: giver.trim(),
      notes: notes.trim(),
      hidden_from_recipient: isMe ? false : hide,
      show_as_secret: asSecret,
      secret_hides_cost: hidePrice,
      private: priv,
      ...(personId === NEW ? { person_name: newName.trim() } : { person_id: Number(personId) }),
    };

    setBusy(true);
    try {
      if (gift) {
        const saved = await api.updateGift(listId, gift.id, body);
        await onSaved(saved);
        toast("Saved");
        onClose();
      } else {
        const saved = await api.createGift(listId, body);
        toast(`Added ${saved.description} for ${saved.person_name}`);
        // Keep the person, clear everything else.
        setPersonId(String(saved.person_id));
        setNewName("");
        setDescription("");
        setCost("");
        setQuantity(1);
        setStatus("bought");
        setGiver("");
        setNotes("");
        setPriv(false);
        setHide(true);
        setAsSecret(false);
        setHidePrice(true);
        await onSaved(saved);
        descRef.current?.focus();
      }
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!gift || busy) return;
    if (!window.confirm(`Delete "${gift.description}"?`)) return;
    setBusy(true);
    try {
      await api.deleteGift(listId, gift.id);
      await onSaved(null);
      toast("Deleted");
      onClose();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <Sheet title={editing ? "Edit gift" : "Add gift"} onClose={onClose}>
      <form onSubmit={submit} className="form" noValidate>
        <label className="field">
          <span>For</span>
          <select value={personId} onChange={(e) => setPersonId(e.target.value)} className="input">
            {personId === "" && <option value="">Who is it for?</option>}
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {!editing && <option value={NEW}>+ New person…</option>}
          </select>
        </label>
        {personId === NEW && (
          <label className="field">
            <span>New person's name</span>
            <input
              className="input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={100}
              autoComplete="off"
              autoFocus
            />
          </label>
        )}

        <label className="field">
          <span>Gift</span>
          <input
            ref={descRef}
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={200}
            autoComplete="off"
            autoFocus={personId !== NEW}
            enterKeyHint="done"
          />
        </label>

        <div className="row2">
          <label className="field">
            <span>Item cost</span>
            <div className="money-input">
              <span aria-hidden="true">$</span>
              <input
                className="input"
                inputMode="decimal"
                placeholder="unknown"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                autoComplete="off"
              />
            </div>
          </label>
          <div className="field">
            <span>Quantity</span>
            <div className="stepper">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={quantity <= 1}
                aria-label="Decrease quantity"
              >
                −
              </button>
              <output aria-live="polite">{quantity}</output>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setQuantity((q) => Math.min(99, q + 1))}
                aria-label="Increase quantity"
              >
                +
              </button>
            </div>
          </div>
        </div>
        {quantity > 1 && costNum != null && (
          <p className="field-hint">
            {quantity} × {fmtMoney(costNum)} = {fmtMoney(Math.round(costNum * quantity * 100) / 100)}
          </p>
        )}
        {cost.trim() === "" && (
          <p className="field-warn">
            <WarnIcon size={15} />
            <span>No price yet — it'll be flagged until you add one. If it was free, enter 0.</span>
          </p>
        )}

        <div className="field">
          <span>Status</span>
          <div className="seg" role="radiogroup" aria-label="Status">
            {STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={status === s}
                className={status === s ? "on" : ""}
                onClick={() => setStatus(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span>From (giver)</span>
          <input
            className="input"
            value={giver}
            onChange={(e) => setGiver(e.target.value)}
            maxLength={500}
            placeholder="Santa, Mom & Dad…"
            autoComplete="off"
          />
        </label>

        <label className="field">
          <span>Notes</span>
          <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} autoComplete="off" />
        </label>

        <label className="check">
          <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} />
          <span>Only me — hide this from everyone else on the list</span>
        </label>
        <p className="check-help">Nobody else sees it or any trace of it in counts or totals.</p>

        {!priv && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={isMe ? false : hide}
                disabled={isMe}
                onChange={(e) => setHide(e.target.checked)}
              />
              <span>
                {isMe ? "This is you, so it will be visible to you" : `Hide from ${hideName} if they have an account`}
              </span>
            </label>
            {!isMe && hide && (
              <div className="check-sub">
                <label className="check">
                  <input type="checkbox" checked={asSecret} onChange={(e) => setAsSecret(e.target.checked)} />
                  <span>Still count it for them as a secret gift</span>
                </label>
                <p className="check-help">They'll see "Secret gift" in their list instead of what it is.</p>
                {asSecret && (
                  <div className="check-sub">
                    <label className="check">
                      <input type="checkbox" checked={hidePrice} onChange={(e) => setHidePrice(e.target.checked)} />
                      <span>Hide the price too</span>
                    </label>
                    <p className="check-help">Counts as a gift for them, but adds nothing to the totals they see.</p>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}

        <div className="sheet-actions">
          {editing && (
            <button type="button" className="btn btn-danger" onClick={() => void remove()} disabled={busy} aria-label="Delete gift">
              <TrashIcon />
            </button>
          )}
          <button type="submit" className="btn btn-primary grow" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : "Add gift"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
