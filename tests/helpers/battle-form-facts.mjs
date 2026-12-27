import { readdirSync, readFileSync } from "node:fs";
import { resolvePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

// #3958: what a battle-form spell row says about each form, derived FROM the pf2e 8.7.2 pack effect rules (BattleForm overrides + brackets, ChoiceSet,
// DamageDice), never hand-typed. The brackets are keyed by the spell effect's level (the cast rank): the form at rank r is `overrides` with the bracket of
// the highest `start` <= r merged over it (pf2e BattleFormRuleElement), so a tier is listed at the base rank and at every bracket start above it.
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Deep merge, `over` winning; arrays and scalars are replaced. */
export function mergeDeep(base, over) {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(base[k]) ? mergeDeep(base[k], v) : v;
  return out;
}

let EFFECTS = null;
/** Every pack spell effect by _id, and by name (the pack's bare `@UUID[Compendium.pf2e.spell-effects.Item.Spell Effect: X]` links are keyed by name). */
export function packSpellEffects() {
  if (EFFECTS) return EFFECTS;
  const byId = new Map(), byName = new Map();
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${f.name}`;
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith(".json") && f.name !== "_folders.json") {
        const j = JSON.parse(readFileSync(p, "utf8"));
        if (j._id && j.type === "effect") { byId.set(j._id, j); byName.set(j.name, j); }
      }
    }
  };
  walk(`${resolvePf2eDataDir().packsDir}/spell-effects`);
  return (EFFECTS = { byId, byName });
}

/** The `Spell Effect: X` names (or ids) a spell description links, in order, deduplicated. */
export function linkedEffectRefs(html) {
  return [...new Set([...String(html ?? "").matchAll(/@UUID\[Compendium\.pf2e\.spell-effects\.Item\.([^\]]+)\]/g)].map((m) => m[1]))];
}

/** Tri-state predicate evaluation against the single chosen roll option: true, false, or "cond" (needs live roll options the choice does not fix). */
export function evalPredicate(pred, option, prefix) {
  const term = (t) => {
    if (typeof t === "string") return t === option ? true : t.startsWith(`${prefix}:`) ? false : "cond";
    if (isObj(t) && "not" in t) { const r = term(t.not); return r === "cond" ? "cond" : !r; }
    if (isObj(t) && Array.isArray(t.or)) { const rs = t.or.map(term); return rs.includes(true) ? true : rs.includes("cond") ? "cond" : false; }
    return "cond";
  };
  const rs = (pred ?? []).map(term);
  return rs.includes(false) ? false : rs.includes("cond") ? "cond" : true;
}

const num = (v) => (typeof v === "number" ? v : null);
const avg = (die, dice, bonus) => (dice * (Number(String(die).slice(1)) + 1)) / 2 + bonus;

const SIZES = { tiny: "tiny", sm: "sm", small: "sm", med: "med", medium: "med", lg: "lg", large: "lg", huge: "huge", grg: "grg", gargantuan: "grg" }; // the pack spells Demon Form's size "large"

function tierAt(bf, rank, option, prefix) {
  const brackets = [...(bf.brackets ?? [])].sort((a, b) => a.start - b.start);
  const hit = brackets.filter((b) => b.start <= rank).pop();
  const o = mergeDeep(bf.overrides ?? {}, hit?.value ?? {});
  // a strike may carry its own predicate on the chosen option (Demon Form: the claw is abrikandilu and vloriak only)
  const strikes = Object.entries(o.strikes ?? {}).filter(([, s]) => !s.predicate || evalPredicate(s.predicate, option, prefix) === true).map(([name, s]) => {
    const d = s.damage ?? {};
    const dice = d.die ? (num(d.dice) ?? 1) : null, bonus = d.die ? (num(d.modifier) ?? 0) : null; // a strike with no damage die (Web, Trunk) deals none itself
    return { name, modifier: num(s.modifier), dice, die: d.die ?? null, bonus, damageType: d.damageType ?? null, traits: s.traits ?? [], averageDamage: d.die ? avg(d.die, dice, bonus) : null };
  });
  const best = [...strikes].sort((a, b) => (b.averageDamage ?? 0) - (a.averageDamage ?? 0))[0];
  return { from: rank, size: o.size ? (SIZES[o.size] ?? o.size) : null, armorClass: o.armorClass?.modifier ?? null, tempHP: num(o.tempHP), strikes, bestStrike: best?.name ?? null };
}

/** The forms one pack effect offers: one per ChoiceSet choice, or a single form (value null) when it has no ChoiceSet. `baseRank` is the spell's rank. */
export function effectForms(effect, baseRank) {
  const rules = effect.system.rules;
  const cs = rules.find((r) => r.key === "ChoiceSet");
  const bfs = rules.filter((r) => r.key === "BattleForm");
  const dmg = rules.filter((r) => r.key === "DamageDice");
  const values = cs ? (Array.isArray(cs.choices) ? cs.choices.map((c) => c.value) : null) : [null];
  if (!values) throw new Error(`${effect.name}: ChoiceSet choices are not a literal list`);
  const forms = [...new Set(values)].map((value) => {
    const option = cs ? `${cs.rollOption}:${value}` : null;
    const prefix = cs?.rollOption ?? "";
    const matched = bfs.filter((b) => (cs ? evalPredicate(b.predicate, option, prefix) === true : true));
    if (matched.length !== 1) throw new Error(`${effect.name} ${value}: ${matched.length} BattleForm rules match`);
    const bf = matched[0];
    const starts = [...new Set([baseRank, ...(bf.brackets ?? []).map((b) => b.start).filter((s) => s > baseRank)])].sort((a, b) => a - b);
    const tiers = starts.map((r) => tierAt(bf, r, option, prefix));
    const speeds = bf.overrides?.speeds ?? {};
    const landSpeed = num(speeds.land) > 0;
    const names = new Set(tiers.flatMap((t) => t.strikes.map((x) => x.name)));
    const lands = (r) => [r.selector].flat().some((sel) => sel === "strike-damage" || sel === "{item|id}-damage" || (sel.endsWith("-damage") && names.has(sel.slice(0, -7)))); // a DamageDice for a strike this form does not have is not this form's
    const extra = dmg.filter(lands).map((r) => ({ r, m: cs ? evalPredicate(r.predicate, option, prefix) : (r.predicate ? "cond" : true) })).filter((x) => x.m !== false)
      .map(({ r, m }) => ({ selector: r.selector, dice: r.diceNumber ?? null, die: r.dieSize ?? null, damageType: r.damageType ?? null, category: r.category ?? null, conditional: m === "cond" }));
    const form = { value, rollOption: option, speeds, landSpeed, hasHands: !!bf.hasHands, canCast: !!bf.canCast, usable: landSpeed, tiers, extraDamage: extra };
    if (!landSpeed) form.reason = `no land speed (${Object.keys(speeds).join(", ") || "none"} only): the form cannot walk the grid`;
    return form;
  });
  return { choiceSet: cs ? { flag: cs.flag ?? null, rollOption: cs.rollOption, prompt: cs.prompt ?? null } : null, forms };
}
