import { fmtMoney, type Gift } from "../api.ts";
import { WarnIcon } from "./Icons.tsx";

/** The price of a gift line: the line total, with the per-item cost when quantity > 1. */
export function GiftPrice({ gift: g }: { gift: Gift }) {
  if (g.cost_hidden) return <span className="price-hidden">Hidden</span>;
  if (g.cost == null || g.line_total == null) {
    return (
      <span className="warn" title="Price unknown — add it when you know it (0 if it was free)">
        <WarnIcon size={13} /> No price
      </span>
    );
  }
  return (
    <span className="price">
      <span className="money">{fmtMoney(g.line_total)}</span>
      {g.quantity > 1 && <span className="each">{fmtMoney(g.cost)} each</span>}
    </span>
  );
}
