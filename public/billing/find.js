// Finds the fitted part in a technician note, with the audit script's rules (scripts/audit_unbilled_parts.py).
const REF = /[A-Z]{4,5}-[A-Z]{3}-\d{3}/;
const REPLACED = /remplac|chang/i;
// Stricter than the audit: it only reads resolved visits, a pasted note may describe work still to do.
const NOT_DONE = /[àa] +(remplacer|changer|commander)/i;

const words = (text) => ` ${text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

export function findPart(note, catalogue) {
  if (!REPLACED.test(note) || NOT_DONE.test(note)) return { part: null, reason: "No replacement in the note" };
  const ref = note.toUpperCase().match(REF)?.[0];
  if (ref) {
    const part = catalogue.find((p) => p.ref === ref);
    // Never echo a reference that is not in the catalogue.
    return part ? { part, how: "reference" } : { part: null, reason: "Reference not in catalogue" };
  }
  const text = words(note);
  const named = catalogue.filter((p) => text.includes(words(p.libelle)));
  const longest = Math.max(0, ...named.map((p) => words(p.libelle).length));
  const best = named.filter((p) => words(p.libelle).length === longest);
  if (best.length === 1) return { part: best[0], how: "name" };
  return { part: null, reason: best.length ? "Name matches several parts" : "No catalogue part named" };
}
