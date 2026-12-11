// #1668: compares a rage table entry with its item's own rule elements, field by field, where BOTH carry a value.
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const sorted = (a) => [...a].sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const damageSelector = (s) => /(^|-)damage$/.test(String(s));

/** `addToFormula("1d8+4", 4)` is "1d8+8": a Strike's damage with a flat bonus added. */
export function addToFormula(formula, bonus) {
  const m = /^(\d+d\d+)\s*([+-]\s*\d+)?$/.exec(String(formula).trim());
  if (!m) return null;
  const flat = Number((m[2] ?? '0').replace(/\s/g, '')) + bonus;
  return `${m[1]}${flat >= 0 ? '+' : ''}${flat}`;
}

/** The mismatches (`{ entry, field, entryValue, itemValue }`) between `entry` and `row.item`'s rules; with
 * `{ count: true }` the object `{ problems, compared }`. */
export function crossCheckRage(entry, row, { count = false } = {}) {
  const rules = row.item?.system?.rules ?? [];
  const problems = [];
  let compared = 0;
  const check = (field, entryValue, itemValue) => {
    compared += 1;
    if (!same(entryValue, itemValue)) problems.push({ entry: entry.key, field, entryValue, itemValue });
  };
  const tempRule = rules.find((r) => r.key === 'ActiveEffectLike' && r.path === 'flags.system.rageTempHP' && num(r.value));
  if (tempRule) {
    const own = num(entry.tempHp) ? entry.tempHp : entry.tempHp === null ? 0 : undefined;
    if (own !== undefined) check('tempHp', entry.tempHp, tempRule.value === 0 ? null : tempRule.value);
  }
  const acRule = rules.find((r) => r.key === 'FlatModifier' && r.selector === 'ac' && num(r.value));
  if (acRule && entry.ac?.delta !== undefined) check('ac', entry.ac.delta, acRule.value);
  const damageRules = rules.filter((r) => r.key === 'FlatModifier' && damageSelector(r.selector) && num(r.value) && r.slug !== 'agile-rage');
  if (damageRules.length) {
    const own = [...(entry.damage ?? []).filter((d) => d.bonus !== undefined).map((d) => d.bonus), ...(entry.modifiers ?? []).filter((m) => damageSelector(m.selector)).map((m) => m.value)];
    check('damage', sorted(own), sorted(damageRules.map((r) => r.value)));
  }
  const diceRules = rules.filter((r) => r.key === 'DamageDice');
  if (diceRules.length) {
    const own = (entry.damage ?? []).filter((d) => d.persistent).map((d) => `${d.persistent.formula} ${d.persistent.type}`);
    check('persistent', sorted(own), sorted(diceRules.map((r) => `${r.diceNumber}${r.dieSize} ${r.damageType}`)));
  }
  const speedRule = rules.find((r) => r.key === 'FlatModifier' && /speed$/.test(String(r.selector)) && num(r.value));
  if (speedRule) check('speedBonusFeet', entry.speedBonusFeet, speedRule.value);
  const weaknessRules = rules.filter((r) => r.key === 'Weakness');
  if (weaknessRules.length) check('weakness', sorted((entry.weakness ?? []).map((w) => [w.type, w.value])), sorted(weaknessRules.map((r) => [r.type, r.value])));
  return count ? { problems, compared } : problems;
}
