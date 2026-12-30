// #4353: a Juggernaut's armor power source (the Power Source item's four suboptions) and the per-source variants its Energy Projector text lists. Pure, Foundry-free leaf.

/** The damage types a Power Source offers (its four suboptions). */
export const POWER_SOURCES = ["cold", "electricity", "fire", "poison"];

/**
 * The actor's power source: `flags.system.powerSource` (pf2e aliases `flags.system` to `flags.pf2e`; both are read, system first), lower-cased and accepted only when it is one of
 * `POWER_SOURCES`. Null for a missing or invalid flag: nothing that depends on the source may run on a guessed type.
 */
export function readPowerSource(actor) {
  const raw = actor?.flags?.system?.powerSource ?? actor?.flags?.pf2e?.powerSource;
  const source = typeof raw === "string" ? raw.toLowerCase() : null;
  return POWER_SOURCES.includes(source) ? source : null;
}

/** True for a damage line whose type is the placeholder `[@actor.flags.system.powerSource]` (the Energy Projector's). */
export const POWER_SOURCE_DAMAGE = /@Damage\[(\d+d\d+)\[@actor\.flags\.system\.powerSource\]/;

/**
 * The four variants of a power-source text, one `<li><strong>Name</strong> ...</li>` each: `{ [source]: { areaType, distanceFeet, save, dc } }` from that bullet's own
 * `@Template[type:T|distance:N]` and `@Check[stat|basic|dc:N...]` (either option order). Null unless all four sources are present with both enrichers.
 */
export function parsePowerSourceVariants(html) {
  const variants = {};
  for (const m of String(html ?? "").matchAll(/<li>\s*<strong>(\w+)<\/strong>(.*?)<\/li>/gs)) {
    const source = m[1].toLowerCase();
    if (!POWER_SOURCES.includes(source)) continue;
    const template = /@Template\[type:(\w+)\|distance:(\d+)\]/.exec(m[2]);
    const check = /@Check\[(\w+)\|basic\|dc:(\d+)/.exec(m[2]) ?? /@Check\[(\w+)\|dc:(\d+)\|basic\b/.exec(m[2]);
    if (!template || !check) return null;
    variants[source] = { areaType: template[1], distanceFeet: Number(template[2]), save: check[1], dc: Number(check[2]) };
  }
  return POWER_SOURCES.every((s) => variants[s]) ? variants : null;
}
