// TypeScript port of public/parts/model.js, itself a twin of pipeline/parts_model.py.
export interface PartModel {
  alpha: number;
  temperature: number;
  parts: string[];
  n: number[];
  total: number[];
  counts: Record<string, number[]>;
}

const STOP = new Set("le la les l de des du d un une on a au aux en et est qui que se s ne n y il elle ce c nous notre dans sur".split(" "));

const words = (text: string): string[] =>
  (text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[a-z0-9]+/g) || []).filter((w) => !STOP.has(w));

/** Top parts, best first. Returns [] when nothing in the input is known to the model. */
export function predict(
  model: PartModel,
  { type, brand, symptom }: { type: string; brand: string; symptom: string },
  k = 3,
): { ref: string; p: number }[] {
  const machine = type ? ["T=" + type, "B=" + brand, "TB=" + type + "|" + brand] : [];
  const known = [...machine, ...words(symptom).map((w) => "w=" + w)].filter((f) => Object.hasOwn(model.counts, f));
  if (!known.length) return [];
  const { alpha, temperature, parts, n, total } = model;
  const vocab = Object.keys(model.counts).length;
  const score = parts.map((_, i) => Math.log(n[i]) - known.length * Math.log(total[i] + alpha * vocab) + known.length * Math.log(alpha));
  for (const f of known) {
    const c = model.counts[f];
    for (let i = 0; i < c.length; i += 2) score[c[i]] += Math.log(c[i + 1] + alpha) - Math.log(alpha);
  }
  const max = Math.max(...score);
  const e = score.map((s) => Math.exp((s - max) / temperature));
  const z = e.reduce((a, b) => a + b, 0);
  return e.map((x, i) => ({ ref: parts[i], p: x / z })).sort((a, b) => b.p - a.p || (a.ref < b.ref ? -1 : 1)).slice(0, k);
}
