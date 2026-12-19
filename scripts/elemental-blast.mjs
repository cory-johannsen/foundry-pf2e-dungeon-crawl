// #2494: Elemental Blast as an AI action. This file holds the pure ranking
// (Task 1); the vocabulary entries and the executor are added by later tasks.
// No Foundry globals here.

// OWNER APPROVAL NEEDED: the vocabulary cap (the planner's reading, not rules
// text) so a four-element kineticist does not flood the prompt.
export const ELEMENTAL_BLAST_VOCABULARY_CAP = 8;

// OWNER APPROVAL NEEDED: the damage-type preference order (planner's reading,
// not rules text): weak, then neutral, then resisted, then immune.
const STANDING_RANK = { weak: 0, neutral: 1, resisted: 2, immune: 3 };

const entriesOf = (v) => (v instanceof Set ? [...v] : Array.isArray(v) ? v : []);
const typeOf = (e) => (typeof e === "string" ? e : e?.type);
const has = (v, damageType) => entriesOf(v).some((e) => typeOf(e) === damageType);

// Live (read-only query): `attributes.weaknesses/resistances/immunities` are
// Arrays of `{ type, value?, exceptions, ... }`; a Set is accepted for older
// shapes, and `system.attributes` for compendium-shaped actors.
export function damageTypeStanding(targetActor, damageType) {
  const a = targetActor?.attributes ?? targetActor?.system?.attributes;
  if (!a || !damageType) return "neutral";
  if (has(a.immunities, damageType)) return "immune";
  if (has(a.weaknesses, damageType)) return "weak";
  if (has(a.resistances, damageType)) return "resisted";
  return "neutral";
}

// blasts: { element, damageType, dieFaces, melee, cost, rangeFeet, standing }.
// Order: standing, larger die, ranged first unless adjacent (melee first then),
// the 2-action blast first only when exactly 2 actions remain. Stable.
export function rankBlasts(blasts, { adjacent = false, actionsRemaining = 3 } = {}) {
  const key = (x) => [
    STANDING_RANK[x.standing] ?? STANDING_RANK.neutral,
    -(x.dieFaces ?? 0),
    (x.melee ? 1 : 0) * (adjacent ? -1 : 1),
    actionsRemaining === 2 ? -(x.cost ?? 1) : (x.cost ?? 1),
  ];
  return blasts
    .map((x, i) => ({ x, i, k: key(x) }))
    .sort((p, q) => {
      for (let n = 0; n < p.k.length; n++) if (p.k[n] !== q.k[n]) return p.k[n] - q.k[n];
      return p.i - q.i;
    })
    .map((p) => p.x);
}
