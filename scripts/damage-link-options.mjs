// #3636 / #3635: the `@Damage[...]` and basic `@Check[...]` enrichers with their optional `|options:<o1,o2,...>` tail
// (Avatar of Yig's Erosion Aura: `@Damage[6d10[bludgeoning]|options:area-damage]` with
// `@Check[fortitude|dc:43|basic|options:area-effect]`). A leaf: it imports nothing and never the combat core (#2388).
//
// The grammar is deliberately small; everything outside it returns null so a caller fails closed:
//   @Damage[<formula>[<type>](|options:<opts>)?]   one dice term with an optional +/-N (parentheses allowed), one lowercase type
//   @Check[(fortitude|reflex|will)|dc:N|basic(|options:<opts>)?]
// `<opts>` is a comma list of lowercase option tokens; an empty list, an empty entry, a second `|options:` or any other
// extra segment is outside the grammar.

const OPTION = /^[a-z0-9][a-z0-9:_-]*$/;
const FORMULA = /^(?:(\d+d\d+(?:[+-]\d+)?)|\((\d+d\d+(?:[+-]\d+)?)\))$/;

/** Every `@Damage[<formula>[<type>](|options:<raw>)?]` (structure only; callers validate the pieces): groups 1 formula, 2 type, 3 raw option list. */
export const DAMAGE_LINK_PATTERN = /@Damage\[([^\[\]|]+)\[([\w-]+)\](?:\|options:([^|\]]*))?\]/g;
/** Every `@Check[<save>|dc:N|basic(|options:<raw>)?]` (structure only): groups 1 save, 2 DC, 3 raw option list. */
export const BASIC_CHECK_LINK_PATTERN = /@Check\[(fortitude|reflex|will)\|dc:(\d+)\|basic(?:\|options:([^|\]]*))?\]/g;

/** The option list of a raw `options:` tail (`undefined` = no tail -> `[]`): trimmed, deduplicated, in text order; null when any entry is empty or not a lowercase token. */
export function parseOptionList(raw) {
  if (raw === undefined) return [];
  const out = [];
  for (const part of raw.split(",")) {
    const option = part.trim();
    if (!OPTION.test(option)) return null;
    if (!out.includes(option)) out.push(option);
  }
  return out;
}

/** The enricher that starts at the FIRST `marker` in `text`, anchored there: a malformed first enricher is not rescued by a later one. */
function firstAnchored(text, marker, pattern) {
  if (typeof text !== "string") return null;
  const at = text.indexOf(marker);
  if (at === -1) return null;
  const re = new RegExp(pattern.source, "y");
  re.lastIndex = at;
  return re.exec(text);
}

/** `{ formula, damageType, rollOptions }` of the first `@Damage` enricher of `text`, or null when it is missing or outside the grammar. */
export function parseDamageLink(text) {
  const m = firstAnchored(text, "@Damage[", DAMAGE_LINK_PATTERN);
  if (!m) return null;
  const formula = FORMULA.exec(m[1]);
  if (!formula || !/^[a-z-]+$/.test(m[2])) return null;
  const rollOptions = parseOptionList(m[3]);
  if (!rollOptions) return null;
  return { formula: formula[1] ?? formula[2], damageType: m[2], rollOptions };
}

/** `{ save, dc, options }` of the first `@Check` enricher of `text` when it is a basic save in the grammar, else null. */
export function parseBasicCheckLink(text) {
  const m = firstAnchored(text, "@Check[", BASIC_CHECK_LINK_PATTERN);
  if (!m) return null;
  const options = parseOptionList(m[3]);
  if (!options) return null;
  return { save: m[1], dc: Number(m[2]), options };
}
