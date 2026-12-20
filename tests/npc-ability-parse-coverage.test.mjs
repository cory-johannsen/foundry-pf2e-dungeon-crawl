// tests/npc-ability-parse-coverage.test.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSaveAbility, describeNpcAbility } from '../scripts/npc-ability-parse.mjs';
import { findRandomRoll } from '../scripts/npc-random-table.mjs';
import { auraLinkedAuditRows } from '../scripts/npc-aura-linked-abilities.mjs';
import { areaMoveAuditRows } from '../scripts/npc-area-move-abilities.mjs';
import { setSaveOverridesTable, validateSaveOverridesTable } from '../scripts/npc-save-overrides-table.mjs';
import { validateInitiativeSpellTable, initiativeSpellFor } from '../scripts/npc-initiative-spells.mjs';

// #915: the spec's data-driven coverage audit. The fixture is the full
// 369-ability slice (active 1-3 action / free NPC actions with a
// fortitude/reflex/will @Check and no @Damage) from the PF2e system's own
// source data for Monster Core 1-2 and Bestiary 1-3 -- the same population
// the spec counted. Each entry's `expected` mode is a snapshot of this
// parser's classification. Note the source data spells condition links by
// name (`Item.Frightened`, no label) where compiled runtime text carries an
// id plus a `{Label}`; the parser handles both. A live item has a name (the
// override table matches on it), so the audit adds the entry's name.
//
// #935: the ratchet. tests/fixtures/npc-save-ability-audit.json is the
// committed golden audit -- one row per slice ability with its mode, family
// ("blocks" | "inline" | "override" when automatic, "reportOnly", or null
// when not offered), the deterministic summary the reasoning model sees, and
// why a reportOnly ability is not automatic. Every parser change shows up
// as a reviewable diff of that file. Regenerate it after a deliberate
// change with:
//   UPDATE_NPC_SAVE_AUDIT=1 npx vitest run tests/npc-ability-parse-coverage.test.mjs
// The automatic count may never drop below MIN_AUTO_COUNT; raising coverage
// raises the golden file's own autoCount, and MIN_AUTO_COUNT is raised with
// it in the same change.
const MIN_AUTO_COUNT = 125;

const SLICE_URL = new URL('./fixtures/npc-save-ability-slice.json', import.meta.url);
const AUDIT_URL = new URL('./fixtures/npc-save-ability-audit.json', import.meta.url);
const { entries } = JSON.parse(readFileSync(SLICE_URL, 'utf8'));

// #1613: the audit runs with the shipped reviewed table loaded, as the module does at ready.
setSaveOverridesTable(validateSaveOverridesTable(JSON.parse(readFileSync(new URL('../data/npc-save-overrides.json', import.meta.url), 'utf8'))).entries);

// #1903: the reviewed initiative-spell table (Diplomatic Solution) runs these at initiative, not as save abilities.
const initiativeSpellTable = validateInitiativeSpellTable(JSON.parse(readFileSync(new URL('../data/npc-initiative-spells.json', import.meta.url), 'utf8'))).entries;

const parse = (entry) => parseSaveAbility({ ...entry.item, name: entry.name });
const classify = (entry) => parse(entry)?.mode ?? null;

const effectKinds = (descriptor) => [
  ...new Set(Object.values(descriptor.degrees).flatMap((d) => (d?.effects ?? []).map((e) => e.kind))),
].sort();

/** #1097: the GM-noted pieces of an aura-linked descriptor (normal and greater blocks). */
const auraGmNotes = (descriptor) => [
  ...new Set(
    [...Object.values(descriptor.degrees), ...Object.values(descriptor.greater ?? {})]
      .map((block) => block?.gmNote)
      .filter(Boolean),
  ),
];

function auditRow(entry) {
  const descriptor = parse(entry);
  const mode = descriptor?.mode ?? null;
  return {
    creature: entry.actor,
    ability: entry.name,
    mode,
    family: mode === 'auto' ? descriptor.family : mode,
    summary: descriptor ? describeNpcAbility(descriptor) : null,
    reasons: mode === 'reportOnly' ? descriptor.reportReasons : [],
    // #987: which custom outcome kinds an automatic ability applies.
    ...(mode === 'auto' && effectKinds(descriptor).length ? { effectKinds: effectKinds(descriptor) } : {}),
    // #1097: the pieces of an aura-linked ability left to the GM.
    ...(mode === 'auto' && (descriptor.family === 'auraLinked' || descriptor.family === 'override') && auraGmNotes(descriptor).length ? { gmNotes: auraGmNotes(descriptor) } : {}),
  };
}

/** #988: the remainder inventory -- every ability that is still reportOnly or
 * not offered, grouped by ability name, ranked by how many creatures carry
 * it. `shape` classifies why; `blockedBy` names the missing capability. */
function remainderShape(row, entry) {
  if (row.mode === null) {
    if (initiativeSpellFor({ ...entry.item, name: entry.name }, initiativeSpellTable)) {
      return { shape: 'initiativeSpell', blockedBy: "cast when its creature rolls initiative by the reviewed table (#1903, npc-initiative-spells), never as an in-turn save ability; hostility from another creature ending Calm and the suppression of emotion effects are not modelled" };
    }
    return findRandomRoll(entry.item.system?.description?.value ?? '')
      ? { shape: 'randomTable', blockedBy: 'no spell-effects item for a spell outcome (#1105)' }
      : { shape: 'notOffered', blockedBy: 'outside the offered shapes (touch/burst range, requirements, basic save, target counts)' };
  }
  const r = row.reasons;
  if (r.includes('unparsedBlock')) return { shape: 'blockUnparsed', blockedBy: 'outcome text outside the #935/#987 grammars' };
  if (r.includes('unparsedInline')) return { shape: 'inlineUnparsed', blockedBy: 'no recognizable outcome text' };
  return { shape: r[0] ?? 'reportOnly', blockedBy: r.join(', ') };
}

function buildRemainder(rows, sliceEntries) {
  const groups = new Map();
  rows.forEach((row, i) => {
    if (row.mode === 'auto') return;
    const g = groups.get(row.ability) ?? { ability: row.ability, creatureCount: 0, ...remainderShape(row, sliceEntries[i]) };
    g.creatureCount += 1;
    groups.set(row.ability, g);
  });
  const all = [...groups.values()].sort((a, b) => b.creatureCount - a.creatureCount || a.ability.localeCompare(b.ability));
  const shapeCounts = {};
  for (const g of all) shapeCounts[g.shape] = (shapeCounts[g.shape] ?? 0) + g.creatureCount;
  return { shapeCounts: Object.fromEntries(Object.entries(shapeCounts).sort(([a], [b]) => a.localeCompare(b))), ranked: all };
}

function buildAudit(rows) {
  const count = (pred) => rows.filter(pred).length;
  const reasonCounts = {};
  for (const row of rows) for (const reason of row.reasons) reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
  return {
    autoCount: count((r) => r.mode === 'auto'),
    reportOnlyCount: count((r) => r.mode === 'reportOnly'),
    notOfferedCount: count((r) => r.mode === null),
    familyCounts: {
      blocks: count((r) => r.family === 'blocks'),
      inline: count((r) => r.family === 'inline'),
      override: count((r) => r.family === 'override'),
      auraLinked: count((r) => r.family === 'auraLinked'),
      areaMove: count((r) => r.family === 'areaMove'),
    },
    // #1097: aura-linked save abilities (Focus Gaze / Focus Beauty) and the
    // pieces of them the module leaves to the GM.
    auraLinked: {
      count: count((r) => r.family === 'auraLinked'),
      gmNoted: rows.filter((r) => r.family === 'auraLinked' && r.gmNotes?.length).map((r) => ({ creature: r.creature, ability: r.ability, notes: r.gmNotes })),
    },
    // #1103: the pieces of a reviewed override (Flash Web, Steal Breath) left to the GM.
    overrideGmNoted: rows.filter((r) => r.family === 'override' && r.gmNotes?.length).map((r) => ({ creature: r.creature, ability: r.ability, notes: r.gmNotes })),
    // #987: one counter per custom outcome kind (abilities using it).
    effectKindCounts: Object.fromEntries(
      Object.entries(
        rows.flatMap((r) => r.effectKinds ?? []).reduce((acc, k) => ({ ...acc, [k]: (acc[k] ?? 0) + 1 }), {}),
      ).sort(([x], [y]) => x.localeCompare(y)),
    ),
    reasonCounts: Object.fromEntries(Object.entries(reasonCounts).sort(([a], [b]) => a.localeCompare(b))),
    // #988: ranked remainder inventory.
    remainder: buildRemainder(rows, entries),
    rows,
  };
}

/** Rows whose automatic outcome was lost or silently changed meaning, and a
 * total that dropped below the floor -- what the ratchet fails on. */
function ratchetViolations(liveRows, goldenRows, floor) {
  const violations = [];
  const live = new Map(liveRows.map((r) => [`${r.creature}::${r.ability}`, r]));
  for (const golden of goldenRows) {
    const row = live.get(`${golden.creature}::${golden.ability}`);
    if (golden.mode === 'auto' && row?.mode !== 'auto') violations.push(`lost: ${golden.creature}: ${golden.ability}`);
    else if (golden.mode === 'auto' && row.summary !== golden.summary) violations.push(`changed: ${golden.creature}: ${golden.ability}`);
  }
  const autoCount = liveRows.filter((r) => r.mode === 'auto').length;
  if (autoCount < floor) violations.push(`auto count ${autoCount} < ${floor}`);
  return violations;
}

const liveRows = entries.map(auditRow);
if (process.env.UPDATE_NPC_SAVE_AUDIT) {
  writeFileSync(AUDIT_URL, `${JSON.stringify(buildAudit(liveRows), null, 2)}\n`);
}
const golden = JSON.parse(readFileSync(AUDIT_URL, 'utf8'));

describe('npc save-ability parser coverage (#915)', () => {
  it('covers the spec\'s whole 369-ability slice', () => {
    expect(entries).toHaveLength(369);
  });

<<<<<<< HEAD
  it('classifies the slice as 125 auto / 78 reportOnly / 166 not offered (#2874: the Poltergeist Frighten is auto via a reviewed row with a roll-option requirement, 1 slice row; 124 / 78 / 167; #2449: Funereal Dirge is auto via a reviewed row that grants its pack effect item, 1 slice row; 123 / 79 / 167; #2448: Melody On The Wind, Light Pulse and Torturous Buzz are auto via reviewed rows with a rolled duration, 3 slice rows; 120 / 82 / 167; #2447: Blinding Mane is auto via a reviewed row with the targetNextTurnStart duration, 1 slice row; 119 / 83 / 167; #2450: the Vrock Stunning Screech and the Korred Otherworldly Laugh are auto via reviewed burst rows whose size is the range, 2 slice rows; 117 / 83 / 169; #2390: Piercing Shriek, Regal Shriek, Sickening Display, Trumpet Blast, Fascinating Display and Radiant Wings are auto via the reviewed override table, 7 slice rows; 110 / 90 / 169; #1613 batch 1: Hellcat Menacing Growl, Skunk and Giant Skunk musk sprays and the terror shrike Stunning Screech are auto via the hash-pinned save override table; 106 / 94 / 169; #1612: the four Whisper Dragon Unveil Secret rows are auto via a reviewed override with the unveilSecret outcome (Frightened lock plus a reveal reaction); 94 / 106 / 169; #1611: the four Rune Dragon Entangling Rune rows are auto via the reviewed area-move table with a trigger-Region rune; 98 / 102 / 169; #1610: the four Black Dragon Corrupt Water rows are auto via a reviewed override with a destroyLiquids outcome the GM confirms; 94 / 106 / 169; #1609: the six Whisper Dragon Steal Knowledge rows are auto via a reviewed override with the chosenSkillPair outcome; 88 / 112 / 169; #1608: the six White Dragon Shape Ice rows are auto via a reviewed override with an alternative Reflex-or-Acrobatics check; 82 / 118 / 169; #1607: Petrifying Gaze on the Basilisk and the five Dracolisks is auto via the aura-linked table with a tagged Slowed; 76 / 124 / 169; #1103: Flash Web and Steal Breath are auto via reviewed overrides that GM-note their unmodeled riders; 74 / 125 / 170; Spit Venom is auto via the expose kind and the "to a range of N feet" shape; 73 / 125 / 171; #1102: Haunting Melody, Soul Scream, Hypnosis and Mark Target are auto via the sustained table; 69 / 129 / 171; #1104: Hurricane Blast x2 and Solidify Mist are auto via the reviewed area-move table; 66 / 129 / 174; #1097: the eight aura-linked Focus Gaze / Focus Beauty rows are auto via the reviewed aura-linked table; 58 / 133 / 178; #1096: both Curse of Darkness rows are auto via the override; #988: Draxie Dust leaves reportOnly -- unresolvable spell outcomes mean not offered; #935: 51 / 139 / 179; #915 baseline: 16 / 174 / 179)', () => {
=======
  it('classifies the slice as 125 auto / 78 reportOnly / 166 not offered (#2885: Derghodaemon\'s Stare is auto via a reviewed line-of-sight row, 1 slice row; 124 / 78 / 167; #2449: Funereal Dirge is auto via a reviewed row that grants its pack effect item, 1 slice row; 123 / 79 / 167; #2448: Melody On The Wind, Light Pulse and Torturous Buzz are auto via reviewed rows with a rolled duration, 3 slice rows; 120 / 82 / 167; #2447: Blinding Mane is auto via a reviewed row with the targetNextTurnStart duration, 1 slice row; 119 / 83 / 167; #2450: the Vrock Stunning Screech and the Korred Otherworldly Laugh are auto via reviewed burst rows whose size is the range, 2 slice rows; 117 / 83 / 169; #2390: Piercing Shriek, Regal Shriek, Sickening Display, Trumpet Blast, Fascinating Display and Radiant Wings are auto via the reviewed override table, 7 slice rows; 110 / 90 / 169; #1613 batch 1: Hellcat Menacing Growl, Skunk and Giant Skunk musk sprays and the terror shrike Stunning Screech are auto via the hash-pinned save override table; 106 / 94 / 169; #1612: the four Whisper Dragon Unveil Secret rows are auto via a reviewed override with the unveilSecret outcome (Frightened lock plus a reveal reaction); 94 / 106 / 169; #1611: the four Rune Dragon Entangling Rune rows are auto via the reviewed area-move table with a trigger-Region rune; 98 / 102 / 169; #1610: the four Black Dragon Corrupt Water rows are auto via a reviewed override with a destroyLiquids outcome the GM confirms; 94 / 106 / 169; #1609: the six Whisper Dragon Steal Knowledge rows are auto via a reviewed override with the chosenSkillPair outcome; 88 / 112 / 169; #1608: the six White Dragon Shape Ice rows are auto via a reviewed override with an alternative Reflex-or-Acrobatics check; 82 / 118 / 169; #1607: Petrifying Gaze on the Basilisk and the five Dracolisks is auto via the aura-linked table with a tagged Slowed; 76 / 124 / 169; #1103: Flash Web and Steal Breath are auto via reviewed overrides that GM-note their unmodeled riders; 74 / 125 / 170; Spit Venom is auto via the expose kind and the "to a range of N feet" shape; 73 / 125 / 171; #1102: Haunting Melody, Soul Scream, Hypnosis and Mark Target are auto via the sustained table; 69 / 129 / 171; #1104: Hurricane Blast x2 and Solidify Mist are auto via the reviewed area-move table; 66 / 129 / 174; #1097: the eight aura-linked Focus Gaze / Focus Beauty rows are auto via the reviewed aura-linked table; 58 / 133 / 178; #1096: both Curse of Darkness rows are auto via the override; #988: Draxie Dust leaves reportOnly -- unresolvable spell outcomes mean not offered; #935: 51 / 139 / 179; #915 baseline: 16 / 174 / 179)', () => {
>>>>>>> 9510bfacf (feat(#2885): Derghodaemon's Stare reaches any creature in line of sight (reviewed row, lineOfSightOnly))
    const counts = { auto: 0, reportOnly: 0, none: 0 };
    for (const entry of entries) counts[classify(entry) ?? 'none'] += 1;
    expect(counts).toEqual({ auto: 125, reportOnly: 78, none: 166 });
  });

  it('matches every entry\'s snapshot classification', () => {
    const mismatches = entries
      .filter((entry) => classify(entry) !== entry.expected)
      .map((entry) => `${entry.actor}: ${entry.name} (${entry.expected} -> ${classify(entry)})`);
    expect(mismatches).toEqual([]);
  });

  it('classifies the abilities checked by hand against their real text', () => {
    const find = (actor, name) => entries.find((e) => e.actor === actor && e.name === name);
    // Clean degree blocks; the Off-Guard rider is reported to the GM.
    expect(classify(find('Megaprimatus', 'Terrifying Display'))).toBe('auto');
    expect(classify(find('Owlbear', 'Bloodcurdling Screech'))).toBe('auto');
    // "Creatures within 30 feet of the aqudel" -- an emanation.
    expect(parse(find('Aqudel', 'Strobe')).shape).toEqual({ areaType: 'emanation', distanceFeet: 30 });
    // Burst "centered on a corner within reach" -- no stated range.
    expect(classify(find('Mokele-Mbembe', 'Whip Tail'))).toBeNull();
    // #935: inline outcomes, an override, and bespoke outcomes left to the GM.
    expect(parse(find('Boggard Warrior', 'Terrifying Croak')).family).toBe('inline');
    expect(parse(find('Argorth', 'Unnatural Shriek')).family).toBe('override');
    // #987: the custom outcome kinds (waste actions, action restriction and
    // suffocation, roll-twice, damage-type curse) are automatic now.
    for (const [actor, name] of [['Gnome Bard', 'Do a Jig!'], ['Sarglagon', 'Drown'], ['Divine Warden of Pharasma', 'Mask of Fate'], ['Cinder Dragon (Ancient)', 'All Becomes Flame']]) {
      expect(classify(find(actor, name))).toBe('auto');
    }
    // Ravener's curse also changes spell traits and items, which no outcome kind models.
    expect(classify(find('Ravener', 'All Becomes Flame'))).toBe('reportOnly');
  });
});

describe('initiativeSpell shape (#1903)', () => {
  it('names the six Diplomatic Solution rows as run at initiative, with what is not modelled, and keeps them out of the "notOffered" count', () => {
    const row = golden.remainder.ranked.find((g) => g.ability === 'Diplomatic Solution');
    expect(row).toMatchObject({ shape: 'initiativeSpell', creatureCount: 6, blockedBy: expect.stringContaining('#1903') });
    expect(row.blockedBy).toMatch(/hostility from another creature/);
    expect(golden.remainder.shapeCounts.initiativeSpell).toBe(6);
    // they are still not offered as save abilities: no in-turn double use as a free action
    expect(liveRows.filter((r) => r.ability === 'Diplomatic Solution').map((r) => r.mode)).toEqual([null, null, null, null, null, null]);
  });
});

describe('randomTable shape and remainder inventory (#988)', () => {
  it('Draxie Dust is not offered while Charm/Sleep have no effect item, and the inventory names the blocker', () => {
    const row = liveRows.find((r) => r.ability === 'Draxie Dust');
    expect(row.mode).toBeNull();
    expect(golden.remainder.ranked.find((g) => g.ability === 'Draxie Dust')).toMatchObject({ shape: 'randomTable', blockedBy: expect.stringContaining('#1105'), creatureCount: 1 });
  });

  it('the inventory covers every non-automatic row and is ranked by creature count', () => {
    const counted = golden.remainder.shapeCounts;
    expect(Object.values(counted).reduce((a, b) => a + b, 0)).toBe(golden.reportOnlyCount + golden.notOfferedCount);
    const counts = golden.remainder.ranked.map((g) => g.creatureCount);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });
});

describe('custom outcome kind counters (#987)', () => {
  it('counts the abilities using each new outcome kind', () => {
    expect(golden.effectKindCounts).toEqual({
      auraMarker: 4, breath: 2, chosenSkillPair: 6, damageTypeCurse: 2, destroyLiquids: 4, dropHeldItems: 1, forcedMove: 2, grantEffect: 1, restrictActions: 1, rollTwiceModifier: 1, nextRollModifier: 1, wasteActions: 1, traitCurse: 2, expose: 3, unveilSecret: 4, flashWeb: 1, cantSpeak: 1,
    });
  });
});

describe('aura-linked counter and gmNoted pieces (#1097)', () => {
  it('counts the fourteen Focus Gaze / Focus Beauty / Petrifying Gaze rows served by the reviewed aura-linked table', () => {
    expect(golden.familyCounts.auraLinked).toBe(14);
    expect(golden.auraLinked.count).toBe(14);
    expect(golden.rows.filter((r) => r.family === 'auraLinked').map((r) => r.creature).sort()).toEqual([
      'Basilisk', 'Black Dracolisk', 'Blue Dracolisk', 'Dryad Queen', 'Evangelist', 'Giylea', 'Green Dracolisk', 'Hesperid Queen', 'Lampad Queen', 'Medusa', 'Naiad Queen', 'Red Dracolisk', 'Thanadaemon', 'White Dracolisk',
    ]);
  });

  it('lists every gmNoted piece so the remaining gaps stay visible', () => {
    const noted = Object.fromEntries(golden.auraLinked.gmNoted.map((g) => [g.creature, g.notes]));
    expect(Object.keys(noted).sort()).toEqual(['Basilisk', 'Black Dracolisk', 'Blue Dracolisk', 'Dryad Queen', 'Evangelist', 'Giylea', 'Green Dracolisk', 'Lampad Queen', 'Medusa', 'Naiad Queen', 'Red Dracolisk', 'White Dracolisk']);
    expect(noted['Thanadaemon']).toBeUndefined();
    // #1214: the Hesperid Queen's greater effect is modeled, no GM note left; the Lampad keeps only its normal-outcome note.
    expect(noted['Hesperid Queen']).toBeUndefined();
    expect(noted['Lampad Queen'].join(' ')).not.toMatch(/flat check/);
    expect(noted['Evangelist'].join(' ')).toMatch(/concealed from this creature/);
  });

  it('agrees with the table\'s own audit rows', () => {
    // #1773: the sibling-save entries' creatures are not in the slice golden.
    const fromTable = auraLinkedAuditRows().filter((r) => !r.siblingSave && r.gmNotes.length).flatMap((r) => r.creatures).sort();
    expect(golden.auraLinked.gmNoted.map((g) => g.creature).sort()).toEqual(fromTable);
  });
});

describe('override gmNoted pieces (#1103)', () => {
  it('the dragons stay auto overrides whose unmodeled riders are GM-noted; Flash Web (#1663) and Steal Breath (#1664) no longer are', () => {
    const noted = Object.fromEntries(golden.overrideGmNoted.map((g) => [g.creature, g.notes.join(' ')]));
    // #1608: plus the six White Dragons' Shape Ice (critical failure move-off note).
    // #1610: and the four Black Dragons' Corrupt Water (the befouled liquid is environmental).
    // #1613: and the Skunk and Giant Skunk (the musk lasts until it is scrubbed off, ended by hand).
    // #2390: and the Mandragora (Slowed floor) and Shoggti (no reactions while fascinated).
    expect(Object.keys(noted).sort()).toEqual([
      'Black Dragon (Adult)', 'Black Dragon (Adult, Spellcaster)', 'Black Dragon (Ancient)', 'Black Dragon (Ancient, Spellcaster)',
      'Giant Skunk', 'Mandragora', 'Shoggti', 'Skunk', 'White Dragon (Adult)', 'White Dragon (Adult, Spellcaster)', 'White Dragon (Ancient)',
      'White Dragon (Ancient, Spellcaster)', 'White Dragon (Young)', 'White Dragon (Young, Spellcaster)',
    ]);
    expect(noted['White Dragon (Young)']).toMatch(/move the creature off the ice by hand/);
    expect(noted['Black Dragon (Adult)']).toMatch(/permanently befouled/);
    for (const creature of ['Shriezyx', 'Kurobozu']) {
      expect(golden.rows.find((r) => r.creature === creature && r.mode === 'auto')?.family).toBe('override');
    }
  });
});

describe('area-move family counter (#1104)', () => {
  it('counts the Hurricane Blast (x2), Solidify Mist and (#1611) four Entangling Rune rows served by the reviewed area-move table', () => {
    expect(golden.familyCounts.areaMove).toBe(7);
    expect(golden.rows.filter((r) => r.family === 'areaMove').map((r) => `${r.creature}: ${r.ability}`).sort()).toEqual([
      'Djinni: Hurricane Blast', 'Jaathoom: Hurricane Blast', 'Mist Stalker: Solidify Mist',
      'Rune Dragon (Adult): Entangling Rune', 'Rune Dragon (Adult, Spellcaster): Entangling Rune',
      'Rune Dragon (Ancient): Entangling Rune', 'Rune Dragon (Ancient, Spellcaster): Entangling Rune',
    ]);
  });

  it('leaves the remainder inventory: neither ability is "notOffered" any more', () => {
    const names = golden.remainder.ranked.map((g) => g.ability);
    expect(names).not.toContain('Hurricane Blast');
    expect(names).not.toContain('Solidify Mist');
    expect(names).not.toContain('Entangling Rune');
  });

  it('agrees with the table\'s own audit rows', () => {
    const fromTable = areaMoveAuditRows().flatMap((r) => r.creatures).sort();
    expect(golden.rows.filter((r) => r.family === 'areaMove').map((r) => r.creature).sort()).toEqual(fromTable);
  });
});

describe('npc save-ability outcome coverage ratchet (#935)', () => {
  it('matches the committed golden audit row for row (regenerate it deliberately, see the header)', () => {
    expect(golden.rows).toHaveLength(entries.length);
    const mismatches = liveRows
      .map((row, i) => ({ row, golden: golden.rows[i] }))
      .filter(({ row, golden: g }) => JSON.stringify(row) !== JSON.stringify(g))
      .map(({ row }) => `${row.creature}: ${row.ability}`);
    expect(mismatches).toEqual([]);
    expect(buildAudit(liveRows)).toEqual(golden);
  });

  it('never drops below the floor, and the golden file never claims less than it', () => {
    expect(golden.autoCount).toBe(golden.rows.filter((r) => r.mode === 'auto').length);
    expect(golden.autoCount).toBeGreaterThanOrEqual(MIN_AUTO_COUNT);
    expect(ratchetViolations(liveRows, golden.rows, MIN_AUTO_COUNT)).toEqual([]);
  });

  it('a deliberate regression fails the ratchet: a lost or re-meant automatic ability, or a lower count', () => {
    const autoIndex = liveRows.findIndex((r) => r.mode === 'auto');
    const lost = liveRows.map((r, i) => (i === autoIndex ? { ...r, mode: 'reportOnly', family: 'reportOnly' } : r));
    expect(ratchetViolations(lost, golden.rows, MIN_AUTO_COUNT)).toEqual([
      `lost: ${liveRows[autoIndex].creature}: ${liveRows[autoIndex].ability}`,
      `auto count ${MIN_AUTO_COUNT - 1} < ${MIN_AUTO_COUNT}`,
    ].filter((v) => golden.autoCount === MIN_AUTO_COUNT || !v.startsWith('auto count')));
    const changed = liveRows.map((r, i) => (i === autoIndex ? { ...r, summary: `${r.summary}; extra` } : r));
    expect(ratchetViolations(changed, golden.rows, MIN_AUTO_COUNT)).toEqual([
      `changed: ${liveRows[autoIndex].creature}: ${liveRows[autoIndex].ability}`,
    ]);
  });
});
