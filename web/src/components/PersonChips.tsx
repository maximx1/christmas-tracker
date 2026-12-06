import type { Person } from "../api.ts";

/** "Rosie", "Rosie and Teddy", "Rosie, Teddy and Ginny". */
export function joinNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A wrapping row of toggle pills, one per person, for picking several people at once. */
export function PersonChips({
  people,
  selected,
  onChange,
  label,
}: {
  people: Person[];
  selected: number[];
  onChange: (ids: number[]) => void;
  label: string;
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {people.map((p) => {
        const on = selected.includes(p.id);
        return (
          <button
            key={p.id}
            type="button"
            className="chip"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((id) => id !== p.id) : [...selected, p.id])}
          >
            {p.name}
          </button>
        );
      })}
    </div>
  );
}
