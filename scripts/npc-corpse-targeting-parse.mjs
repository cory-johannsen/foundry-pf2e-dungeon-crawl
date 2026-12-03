// scripts/npc-corpse-targeting-parse.mjs
// #1063: pure recognition of the three corpse-targeting NPC abilities
// (Necro Puppeteer, Font of Death, Ravenous Repast), their deterministic
// summaries, and the GM Core standard-AC table used for a corpse with no
// actor. Imports nothing; the npc-self-parse helpers are injected so this
// module never forms a cycle with npc-self-parse.mjs.

const strip = (html) =>
  String(html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const DAMAGE = String.raw`@Damage\[(\d+d\d+)\[void\]\|options:area-damage\]`;

const PUPPETEER_RE = new RegExp(
  String.raw`^The dragon siphons energy into an undead creature, a dying creature, or a corpse they can see within (\d+) feet\. ` +
    String.raw`The dragon moves the target creature (\d+) feet and causes it to unleash a wave of void energy in a @Template\[type:emanation\|distance:(\d+)\], ` +
    String.raw`dealing ${DAMAGE} damage \(@Check\[reflex\|dc:(\d+)\|basic(?:\|options:area-effect)?\] save\)\.$`,
);

const FONT_RE = new RegExp(
  String.raw`^The tomb giant turns the spiritual tide on a creature that has just died, temporarily transforming it into a volatile vessel (?:of void energy|powered by the Void)\. ` +
    String.raw`The tomb giant touches a creature that died (?:in|within) the past (\d+) hours, infusing its flesh and bone with void energy\. ` +
    String.raw`Once during the next hour, the tomb giant can spend a single action \(from any distance\) to release this (?:void energy|void) from the corpse in an explosion that deals ${DAMAGE} damage(?: energy)? ` +
    String.raw`in a @Template\[(?:type:)?burst\|distance:(\d+)\] \(@Check\[fortitude\|dc:(\d+)\|basic(?:\|options:area-effect)?\](?: save)?\); ` +
    String.raw`if not released before the end of the hour, the energy dissipates harmlessly\. ` +
    String.raw`The tomb giant can['’]t use Font of Death while a previous corpse remains infused\.$`,
);

const REPAST_RE = new RegExp(
  String.raw`^The ravener husk makes a jaws Strike against a deceased creature that has been dead no longer than (\d+) minutes?, was holy, and was at least level (\d+) in life\. ` +
    String.raw`The ravener attempts a @Check\[flat\|dc:(\d+)\]; if successful, they transform back into a ravener with 1 Hit Point in their soul ward\.$`,
);

/**
 * `{ family, params }` for Necro Puppeteer (`corpseMoveBlast`), Font of Death
 * (`corpseInfuse`) or Ravenous Repast (`corpseStrikeTransform`), or `null`.
 * All-or-nothing: the whole description must match one closed structure, and
 * the numbers (formula, DC, feet) are read from the text.
 */
export function recognizeCorpseTargeting(item, helpers) {
  if (!item || !helpers?.splitAbilityBlocks) return null;
  const html = String(item.system?.description?.value ?? "");
  const blocks = helpers.splitAbilityBlocks(html);
  if (blocks.requirements != null || blocks.trigger != null || blocks.other) return null;
  const text = strip(blocks.effect);

  if (blocks.frequency == null) {
    let m = PUPPETEER_RE.exec(text);
    if (m) {
      return {
        family: "corpseMoveBlast",
        params: {
          rangeFeet: Number(m[1]), moveFeet: Number(m[2]), area: { shape: "emanation", feet: Number(m[3]) },
          formula: m[4], damageType: "void", save: "reflex", dc: Number(m[5]),
        },
      };
    }
    m = FONT_RE.exec(text);
    if (m && Number(m[1]) === 24) {
      return {
        family: "corpseInfuse",
        params: {
          windowSeconds: 86400, releaseWindowSeconds: 3600, area: { shape: "burst", feet: Number(m[3]) },
          formula: m[2], damageType: "void", save: "fortitude", dc: Number(m[4]),
        },
      };
    }
    return null;
  }
  if (!/^once per day$/i.test(strip(blocks.frequency))) return null;
  const m = REPAST_RE.exec(text);
  if (!m) return null;
  return {
    family: "corpseStrikeTransform",
    params: {
      windowSeconds: Number(m[1]) * 60, minLevel: Number(m[2]), requiredTrait: "holy", flatDc: Number(m[3]),
      strike: "jaws", transformInto: "Ravener",
    },
  };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The deterministic one-line summaries the reasoning model sees. `blast` is
 * `{ enemies, allies }` for the families that hit an area. */
export function describeCorpseTargeting(descriptor, { blast = null } = {}) {
  const p = descriptor.params ?? {};
  const counts = blast ? ` (~${plural(blast.enemies, "enemy", "enemies")}${descriptor.family === "corpseMoveBlast" ? `, ${plural(blast.allies, "ally", "allies")}` : ""})` : "";
  switch (descriptor.family) {
    case "corpseMoveBlast":
      return `moves a corpse ${p.moveFeet} ft and blasts ${p.formula} ${p.damageType} in ${p.area?.feet} ft${counts}`;
    case "corpseInfuse":
      return "infuse a fresh corpse";
    case "corpseRelease":
      return `release the infused corpse: ${p.formula} ${p.damageType} burst${counts}`;
    case "corpseStrikeTransform":
      return `feed on a holy corpse and attempt to become a ravener (flat DC ${p.flatDc})`;
    default:
      return null;
  }
}

// GM Core "Building Creatures" Armor Class table, Moderate column, levels -1..24.
const MODERATE_AC = [14, 15, 15, 17, 18, 20, 21, 23, 24, 26, 27, 29, 30, 32, 33, 35, 36, 38, 39, 41, 42, 44, 45, 47, 48, 50];

/** The Moderate standard AC for `level` (clamped to -1..24). */
export function standardArmorClass(level) {
  const n = Math.max(-1, Math.min(24, Math.trunc(Number(level) || 0)));
  return MODERATE_AC[n + 1];
}
