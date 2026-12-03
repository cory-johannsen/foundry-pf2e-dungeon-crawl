// scripts/npc-ally-heal-parse.mjs
// #1056: pure recognizer for the "heal yourself or an ally in reach" ability
// family (Dero Medicine). It has no imports: the npc-self-parse helpers are
// injected so the two modules never form a cycle.

const UNIT_SECONDS = { round: 6, minute: 60, hour: 3600, day: 86400 };
const BESTIARY_EFFECT_RE = /^Compendium\.pf2e\.bestiary-effects\.Item\./;
const HEAL_SENTENCE_RE = new RegExp(
  String.raw`^(?:[^.@\d]*?,\s+)?healing (?:themselves|themself|himself|herself) or an ally in reach for HEAL(?: Hit Points)?\s*\.\s+` +
    String.raw`For (\d+) (round|minute|hour|day)s?, the target has ([a-z-]+) (weakness|resistance) (\d+) and is immune to (.+?)\.$`,
  "i",
);

/**
 * `{ family: "allyHeal", params: { formula, reach, rider }, conditions: [] }`
 * or `null`. Every sentence of the Effect block must be consumed: the closed
 * heal phrase, the rider sentence naming this ability's own immunity, and
 * one linked bestiary effect.
 */
export function recognizeAllyHeal(blocks, item, { renderPlain, findHealingEnrichers, replaceHealingEnrichers, normalizeHealingFormula }) {
  const html = String(blocks?.effect ?? "");
  if (/\[\[/.test(html)) return null;
  const heals = findHealingEnrichers(html);
  if (heals.length !== 1 || (html.match(/@Damage\[/g) ?? []).length !== 1) return null;
  const links = [...html.matchAll(/@UUID\[([^\]]+)\](?:\{[^}]*\})?/g)];
  if (links.length !== 1 || !BESTIARY_EFFECT_RE.test(links[0][1])) return null;
  const formula = normalizeHealingFormula(heals[0].formula);
  if (!formula) return null;
  const withoutLink = replaceHealingEnrichers(html, heals, " HEAL ").replace(links[0][0], " ");
  const plain = renderPlain(withoutLink);
  const match = HEAL_SENTENCE_RE.exec(plain);
  if (!match) return null;
  const [, amount, unit, type, kind, value, immuneTo] = match;
  if (immuneTo.trim().toLowerCase() !== String(item?.name ?? "").trim().toLowerCase()) return null;
  return {
    family: "allyHeal",
    params: {
      formula,
      reach: "melee",
      rider: {
        effectUuid: links[0][1],
        durationSeconds: Number(amount) * UNIT_SECONDS[unit.toLowerCase()],
        durationLabel: `${amount} ${unit.toLowerCase()}${Number(amount) === 1 ? "" : "s"}`,
        immuneTo: item.name,
        modifier: { kind: kind.toLowerCase(), type: type.toLowerCase(), value: Number(value) },
      },
    },
    conditions: [],
  };
}

/** `heals <name|itself> for <formula> (HP v/max); gives <kind> <type> <n> for <duration>` */
export function describeAllyHeal(descriptor, { targetName = null, targetHp = null } = {}) {
  const { formula, rider } = descriptor.params;
  const who = targetName ?? "itself";
  const hp = targetHp ? ` (HP ${targetHp.value}/${targetHp.max})` : "";
  const m = rider.modifier;
  return `heals ${who} for ${formula}${hp}; gives ${m.type} ${m.kind} ${m.value} for ${rider.durationLabel}`;
}
