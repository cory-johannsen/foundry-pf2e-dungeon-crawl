/**
 * #1105: compendium UUIDs for the pf2e `conditionitems` pack. Foundry resolves
 * `Compendium.<pack>.Item.<id>` by DOCUMENT ID only, so a UUID built from a
 * capitalised slug ("...Item.Unconscious") resolves to null and a GrantItem rule
 * that points at it never grants anything. This table is the slug -> id map of the
 * pf2e 8.7.2 pack, pinned against tests/fixtures/pf2e-condition-ids.json.
 */
export const CONDITION_PACK_UUID = "Compendium.pf2e.conditionitems.Item";

export const CONDITION_IDS = Object.freeze({
  blinded: "XgEqL1kFApUbl5Z2",
  broken: "6dNUvdb1dhToNDj3",
  clumsy: "i3OJZU2nk64Df3xm",
  concealed: "DmAIPqOBomZ7H95W",
  confused: "yblD8fOR1J8rDwEQ",
  controlled: "9qGBRpbX9NEwtAAr",
  cursebound: "zXZjC8HLaRoLR17U",
  dazzled: "TkIyaNPgTZFBCCuh",
  deafened: "9PR9y0bi4JPKnHPR",
  doomed: "3uh1r86TzbQvosxv",
  drained: "4D2KBtexWXa6oUMR",
  dying: "yZRUzMqrMmfLu0V1",
  encumbered: "D5mg6Tc7Jzrj6ro7",
  enfeebled: "MIRkyAjyBeXivMa7",
  fascinated: "AdPVz7rbaVSRxHFg",
  fatigued: "HL2l2VRSaQHu9lUw",
  fleeing: "sDPxOjQ9kx2RZE8D",
  friendly: "v66R7FdOf11l94im",
  frightened: "TBSHQspnbcqxsmjL",
  grabbed: "kWc1fhmv9LBiTuei",
  helpful: "v44P3WUcU1j0115l",
  hidden: "iU0fEDdBp3rXpTMC",
  hostile: "ud7gTLwPeklzYSXG",
  immobilized: "eIcWbB5o3pP6OIMe",
  indifferent: "fuG8dgthlDWfWjIA",
  invisible: "zJxUflt9np0q4yML",
  observed: "1wQY3JYyhMYeeV2G",
  "off-guard": "AJh5ex99aV6VTggg",
  paralyzed: "6uEgoh53GbXuHpTF",
  "persistent-damage": "lDVqvLKA6eF3Df60",
  petrified: "dTwPJuKgBQCMxixg",
  prone: "j91X7x0XSomq8d60",
  quickened: "nlCjDvLMf2EkV2dl",
  restrained: "VcDeM8A5oI6VqhbM",
  sickened: "fesd1n5eVhpCSS18",
  slowed: "xYTAsEpcJE1Ccni3",
  stunned: "dfCMdR4wnpbYNTix",
  stupefied: "e1XGnhKNSQIm5IXg",
  unconscious: "fBnFDH2MTzgFijKf",
  undetected: "VRSef5y1LmL2Hkjf",
  unfriendly: "I1ffBVISxLr2gC4u",
  unnoticed: "9evPzg9E6muFcoSk",
  wounded: "Yl48xTdMh3aeQYL2",
});

/** The resolvable compendium UUID of the condition `slug`, or null when the slug is
 * not a pf2e condition (the caller skips it rather than granting nothing). */
export function conditionItemUuid(slug) {
  const id = CONDITION_IDS[String(slug ?? "")];
  return id ? `${CONDITION_PACK_UUID}.${id}` : null;
}
