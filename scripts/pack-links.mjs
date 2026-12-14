// scripts/pack-links.mjs
// #2819 (extracted from npc-dying-abilities, #1680): the one set of patterns for a pf2e compendium item link.
// pf2e 8.7.2 ships id-form links with labels (`@UUID[Compendium.pf2e.conditionitems.Item.yZRUzMqrMmfLu0V1]{Dying}`);
// earlier text used name-form (`Item.Dying]`). A name-form link may omit its label; an id-form link must carry the
// label, which is what pins it to the right item (the id itself is not compared, so a future re-keyed pack keeps
// working). Pure; imports nothing.

const ID = "[A-Za-z0-9]{16}";

/** Regex source for one item link, `name` being a regex source (a plain name, or an alternation). */
export const itemLink = (pack, name) =>
  String.raw`@UUID\[Compendium\.pf2e\.${pack}\.Item\.(?:${name}\](?:\{${name}\})?|${ID}\]\{${name}\})`;

/**
 * A counted condition link: the braced label (`{Doomed 2}`) is present in both forms. `n` is a regex source for the
 * value and is always captured. With `capture`, the label's name is captured first (so the groups are name, value);
 * `name` must then be a plain source with no capture group of its own.
 */
export const countedLink = (pack, name, n, capture = false) =>
  String.raw`@UUID\[Compendium\.pf2e\.${pack}\.Item\.(?:${name}|${ID})\]\{${capture ? `(${name})` : name} (${n})\}`;
