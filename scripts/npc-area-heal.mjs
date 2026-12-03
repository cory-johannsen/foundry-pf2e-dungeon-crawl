// scripts/npc-area-heal.mjs
// #1057: pure recognizer for "choose one effect to impose on creatures in
// your aura" abilities (Halo Pulse). No imports: the npc-self-parse helpers
// are injected so the two modules never form a cycle.

const LEAD_RE = /^The [a-z' -]+? chooses one effect to impose on creatures in (?:their|its) ([a-z' -]+?) aura\.$/i;
const RESTORATION_RE = /^Restoration \(healing, vitality\) Each creature recovers HEAL\s*\.$/;
const REPULSION_RE = /^Repulsion Each creature must succeed at a SAVE save or be pushed until it(?:'|’)s no longer in the aura\.$/;

function titleCase(text) {
  return text.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function parseHealEffect(li, helpers) {
  if ((li.match(/@/g) ?? []).length !== 1) return null;
  const heals = helpers.findHealingEnrichers(li);
  if (heals.length !== 1) return null;
  const formula = helpers.normalizeHealingFormula(heals[0].formula);
  if (!formula) return null;
  const plain = helpers.renderPlain(helpers.replaceHealingEnrichers(li, heals, " HEAL "));
  if (!RESTORATION_RE.test(plain)) return null;
  return { name: "Restoration", kind: "heal", formula, recipients: "allCreatures" };
}

function parsePushEffect(li, helpers) {
  const checks = [...li.matchAll(/@Check\[(fortitude)\|dc:(\d+)\]/g)];
  if (checks.length !== 1 || (li.match(/@/g) ?? []).length !== 1) return null;
  const plain = helpers.renderPlain(li.replace(checks[0][0], " SAVE "));
  if (!REPULSION_RE.test(plain)) return null;
  return { name: "Repulsion", kind: "pushOut", save: checks[0][1], dc: Number(checks[0][2]) };
}

/**
 * `{ family: "areaHeal", params: { aura, effects }, rechargeFormula }` or
 * `null`. The lead sentence, the ability's own recharge sentence and a
 * closed `<ul>` of effects must account for the whole Effect block; each
 * effect is recognized individually (an unrecognized one -- Restriction --
 * is dropped, per-effect all-or-nothing).
 */
export function recognizeAreaHeal(blocks, item, helpers) {
  if (blocks?.requirements != null || blocks?.frequency != null) return null;
  const html = String(blocks?.effect ?? "");
  const rider = helpers.extractRechargeRider(html, item?.name);
  if (!rider.rechargeFormula) return null;
  const ul = /<ul>([\s\S]*)<\/ul>/.exec(rider.remaining);
  if (!ul) return null;
  const lead = helpers.renderPlain(rider.remaining.replace(ul[0], " "));
  const leadMatch = LEAD_RE.exec(lead);
  if (!leadMatch) return null;
  const effects = [];
  const items = [...ul[1].matchAll(/<li>([\s\S]*?)<\/li>/g)];
  // Everything inside the list must be an <li>.
  if (ul[1].replace(/<li>[\s\S]*?<\/li>/g, "").trim()) return null;
  for (const [, li] of items) {
    const effect = parseHealEffect(li, helpers) ?? parsePushEffect(li, helpers);
    if (effect) effects.push(effect);
  }
  if (!effects.length) return null;
  return {
    family: "areaHeal",
    params: { aura: titleCase(leadMatch[1].trim()), effects },
    rechargeFormula: rider.rechargeFormula,
    conditions: [],
  };
}

/**
 * The radius (feet) of the named aura item on `actor`. Shape found in the
 * empyreal dragon data (pathfinder-monster-core): the "Inspiring Presence"
 * action carries `system.rules: [{ key: "Aura", radius: 60, ... }]` and its
 * description opens with "60 feet." Null when the item or radius is absent.
 */
export function auraRadiusFeet(actor, auraName) {
  const items = actor?.items;
  if (!items) return null;
  const wanted = String(auraName).trim().toLowerCase();
  const item = [...items].find((i) => String(i?.name ?? "").trim().toLowerCase() === wanted);
  if (!item) return null;
  const rule = (item.system?.rules ?? []).find((r) => r?.key === "Aura");
  if (rule && Number.isFinite(Number(rule.radius)) && Number(rule.radius) > 0) return Number(rule.radius);
  const plain = String(item.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const match = /^(?:within )?(\d+) feet\b/i.exec(plain);
  return match ? Number(match[1]) : null;
}

/** `area effect on the <aura> aura: <effect names>` */
export function describeAreaHeal(descriptor) {
  const { aura, effects } = descriptor.params;
  return `area effect on the ${aura} aura: ${effects.map((e) => e.name).join(", ")}`;
}

/** Expected value of a plain dice/flat formula (`7d8`, `2d8+10`); null when
 * the formula needs actor data (`@actor.level`) or functions. */
export function averageHealFormula(formula) {
  const text = String(formula).replace(/\s+/g, "");
  if (!/^(?:\d+d\d+|\d+)(?:[+-](?:\d+d\d+|\d+))*$/.test(text)) return null;
  let total = 0;
  for (const [, sign, term] of text.matchAll(/([+-]?)(\d+d\d+|\d+)/g)) {
    const [count, sides] = term.includes("d") ? term.split("d").map(Number) : [null, null];
    const value = count === null ? Number(term) : (count * (sides + 1)) / 2;
    total += sign === "-" ? -value : value;
  }
  return total;
}
