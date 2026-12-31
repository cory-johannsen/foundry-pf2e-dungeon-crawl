// tests/npc-self-parse-coverage.test.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { validateProseTable } from '../scripts/npc-prose-table.mjs';
import { validateUndyingMythTable } from '../scripts/undying-myth.mjs';
import { validateCorpseTable, setCorpseTable, LEFT_OUT_CORPSE_ABILITIES } from '../scripts/npc-corpse-table.mjs';
import { validateTimedTable, setTimedTable } from '../scripts/npc-timed-self-state.mjs';
import { validateOwnStateTable, setOwnStateTable, LEFT_OUT as OWN_STATE_LEFT_OUT } from '../scripts/npc-own-state.mjs';
import { validateRageTable, setRageTable, LEFT_OUT_RAGE } from '../scripts/npc-rage.mjs';
import { validateNearbyTable } from '../scripts/npc-nearby-creature.mjs';
import { validateAllyAreaTable, setAllyAreaTable, LEFT_OUT as ALLY_AREA_LEFT_OUT } from '../scripts/npc-ally-area-table.mjs';
import { validateAllySingleTable, setAllySingleTable } from '../scripts/npc-ally-single-table.mjs';
import { validateDrainTable } from '../scripts/npc-drain.mjs';
import { validateGrabSaveTable } from '../scripts/npc-grab-save.mjs'; // #2023
import { validateAreaDegreeTable } from '../scripts/npc-area-degree.mjs'; // #2846
import { validateCastTable } from '../scripts/npc-cast-with-ability.mjs';
import { validateGatedTable } from '../scripts/npc-gated-self.mjs';
import { validateMarkedTable } from '../scripts/npc-marked-target.mjs';
import { validateCheckTable } from '../scripts/npc-check-abilities.mjs';
import { validatePossessionTable } from '../scripts/npc-fungal-possession.mjs';
import { validateEventTable, LEFT_OUT as EVENT_LEFT_OUT } from '../scripts/npc-event-history.mjs';
import { validateTriggerTable, LEFT_OUT as TRIGGER_LEFT_OUT } from '../scripts/npc-trigger-abilities.mjs';
import { validateRiderTable, LEFT_OUT as RIDER_LEFT_OUT } from '../scripts/npc-spell-weapon-riders.mjs';
import { validateChooseOneTable, LEFT_OUT as CHOOSE_ONE_LEFT_OUT } from '../scripts/npc-choose-one.mjs'; // #1701
import { validateInitiativeActionsTable } from '../scripts/npc-initiative-actions.mjs'; // #2051
import { validateWordTable } from '../scripts/word-of-advice.mjs'; // #2831
import { validateGrantTable } from '../scripts/ally-reaction-grants.mjs'; // #1949
import { validateSoulTable } from '../scripts/consume-soul.mjs'; // #2832
import { validateOngoingTable } from '../scripts/npc-ongoing-effects.mjs'; // #2381
import { SOURCES, HELD, packItem, heldItem } from './helpers/ongoing-fixture.mjs'; // #2381
import { validateEndedByTable } from '../scripts/npc-ended-by.mjs'; // #2382
import { SOURCES as ENDED_SOURCES, packItem as endedPackItem } from './helpers/ended-by-fixture.mjs'; // #2382
import { auditRow, buildAudit, ratchetViolations, GAP_SHAPES, SCREENED_SHAPES, SCREEN_ABILITY_TICKETS, UNMODELED_TARGET_GROUPS, isOwned } from '../tools/npc-self-audit.mjs';

// #3225: the slice fixture is generated from the pinned pf2e packs by tools/gen-npc-self-slice.mjs (tests/gen-npc-self-slice.test.mjs keeps it equal to a regeneration); never edit it by hand.
// #934: the spec's data-driven coverage audit. The fixture is every active
// (1-3 action or free) NPC action in the installed pf2e system's compiled
// bestiary packs that carries a system.selfEffect, links an effect item in
// its text, or has a healing enricher -- deduplicated by (name, text). Each
// entry's `expected` family (null = not offered) is a snapshot of this
// parser's classification, so any grammar or compendium change is an
// explicit diff and #1024 can measure widened coverage against it. (Some
// parsed effect abilities are still dropped at runtime by the effect's own
// rule checks -- isUnsafeSelfEffectForNpc -- which this pure audit can't see.)
//
// #1024: the ratchet. tests/fixtures/npc-self-ability-audit.json is the
// committed golden audit -- one row per slice ability with its family and the
// deterministic summary the reasoning model sees (offered), or the classified
// remainder shape and the capability that blocks it (not offered), plus a
// ranked remainder inventory and the gap-shape -> ticket map. Every parser
// change shows up as a reviewable diff of that file. Regenerate it after a
// deliberate change with:
//   UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs
// The offered count may never drop below MIN_OFFERED_COUNT; widening the
// grammar raises the golden file's own offeredCount and MIN_OFFERED_COUNT is
// raised with it in the same change. (The plan's 93 predates #1176's four
// checkHeal rows; the live count when this was written was 97.)
const MIN_OFFERED_COUNT = 243; // #4549: +2 (Bark Orders, Flight Commander of Dis; ally-area rows). #1945: +1 (Song of the Skies, the Warden of Peaks and Skies row; the ally-area table's effectUuids and moduleEffect). #3356: +1 (Obvious Flattery, the Spriggan Stooge row; single-ally table, event-striker). // #3271: +1 (Chant of Dominance, the Orc Skullcrushers row; own-state table + the rider). // #3224: +1 (the Ninth Army Bodyguard's Defense; single-ally table, whileAdjacent); #3047: +1 (Close Ranks, the Oprak Firestorm Battalion row; own-state table; Chant of Dominance is never offered); #3044: +2 (No Quarter!, Reminder of Doom; ally-area table, expiry turn-end); #1949: +1 (Artificer's Command, the Ulistul row; the single-ally table; I Am the Law! and Bark Orders are scan-offered, not self-parse rows); #3225: +1 net (+2: Awaken Sword, the Wild Hunt Huntsman's selfEffect row, and Activate Defenses, the Clockwork Soldier's new text; -1: Amiri's Rage, a character sheet in pf2e 8.7.2, not an NPC row); #3042: +2 (Bodyguard's Defense, the Bodyguard row, and Activate Defenses, the Clockwork Soldier row; both the single-ally table; Mend Soul is the grab-save family's, handledElsewhere, so it adds none); #3045: +1 (Carrion Eater, the Riftweasel row: a plain corpse-table entry); #3142: +1 (Call Dancers, the ally-area table); #1946: +4 (Stay in the Fight! and the three Prepare Fangs texts, the ally-area table); #3041: +4 (Consume Flesh of the Skaveling, Kanker, Ghast Cultist and Yurgak; There, There is the grab-save family's, handledElsewhere, so it adds none); #2382: +0 (Hair Snare and the two Stick a Fork in It rows move from notSelfBuff to handledElsewhere, which the offered count does not include); #2835: +1 (Stoke the Fervent, the High Tormentor row; the Tormentor's text is not in the slice); #2834: +1 (the Drunkard's Drunken Rage, the rage family); #2833: +4 (the four Fanatical Frenzy rows, the rage family); #2340: +1 (Synthetic Khismar's Technology Control, the reviewed free action); #2271: +1 (the Theater Phantasm's Spotlight, the reviewed free action); #2270: +2 (Commanding Shout, the reviewed Vofnir entry, and the Clockwork Infantry's Raise Defenses); #2260: +1 (Scent of Blood, the Beast Eidolon row); #2028: +6 (the Consume Flesh rows whose rider names He, She or a name, and the Ghoul Crocodile's HP wording); #1967: +1 (Chaotic Spawning, the Vescavor Queen row); // #2088: +2 (Blood Soak on the Redcap and Carl the Cobbler rows); #1759: +16 (the reviewed single-ally buffs, temp HP and heals); #1747: +12 (Harden Chitin, Crimson Shroud x2, Beseech the Spirits, Pray to the Rotting God, Recalibrate, Defensive Slam, Hunter's Precision, Imbue Righteousness, Monologue x2, Hobgoblin Phalanx); #1758: +9 (the reviewed ally-area effects, Healing Pulse's heal); #1668: +24 (the rage and frenzy family: 24 reviewed texts); #1685: +7 (the corpse-family exceptions); #1674: +3 (the Abandon Body rows); #1743: +11 (Ectoplasmic Form x2, Death Gasp x8 more, Shed Armor); #1686: +8 (the own-state rows); #1671: +4 (Forced Regeneration); #1935: +3 (Dunk in Wax, Absorb the Bloom, Consume Berries); #1965: +0 (Sanguine Rain moves from unmodeledTarget to handledElsewhere, which the offered count does not include); #2033: +0 (Feed on Sorrow moves two rows from multiStep to handledElsewhere, which the offered count does not include)

const SLICE_URL = new URL('./fixtures/npc-self-ability-slice.json', import.meta.url);
const AUDIT_URL = new URL('./fixtures/npc-self-ability-audit.json', import.meta.url);
const { entries } = JSON.parse(readFileSync(SLICE_URL, 'utf8'));
const proseEntries = validateProseTable(
  JSON.parse(readFileSync(new URL('../data/npc-prose-abilities.json', import.meta.url), 'utf8')),
).entries;
const undyingTable = validateUndyingMythTable(
  JSON.parse(readFileSync(new URL('../data/npc-undying-myth.json', import.meta.url), 'utf8')),
).entries;
// #1685: the reviewed corpse exceptions are part of what the parser offers.
setCorpseTable(validateCorpseTable(JSON.parse(readFileSync(new URL('../data/npc-corpse-abilities.json', import.meta.url), 'utf8'))).entries);
// #1743: ... and the reviewed timed self-states (Ectoplasmic Form, Death Gasp, Shed Armor) and teleports.
setTimedTable(validateTimedTable(JSON.parse(readFileSync(new URL('../data/npc-timed-self-states.json', import.meta.url), 'utf8'))).entries);
// #1758: the reviewed ally-area effects (and Healing Pulse's heal) are part of what the parser offers.
setAllyAreaTable(validateAllyAreaTable(JSON.parse(readFileSync(new URL('../data/npc-ally-area-effects.json', import.meta.url), 'utf8'))).entries);
// #1759: ... and the reviewed single-ally buffs, temp HP and heals.
setAllySingleTable(validateAllySingleTable(JSON.parse(readFileSync(new URL('../data/npc-ally-single-effects.json', import.meta.url), 'utf8'))).entries);
// #1686: the reviewed own-state abilities are part of what the parser offers.
setOwnStateTable(validateOwnStateTable(JSON.parse(readFileSync(new URL('../data/npc-own-state-abilities.json', import.meta.url), 'utf8'))).entries);
// #1668: ... and the reviewed rage and frenzy family.
setRageTable(validateRageTable(JSON.parse(readFileSync(new URL('../data/npc-rage-abilities.json', import.meta.url), 'utf8'))).entries);
const eventTable = validateEventTable(
  JSON.parse(readFileSync(new URL('../data/npc-event-history-abilities.json', import.meta.url), 'utf8')),
).entries;
const triggerTable = validateTriggerTable(
  JSON.parse(readFileSync(new URL('../data/npc-trigger-abilities.json', import.meta.url), 'utf8')),
).entries;
// #1687: the reviewed nearby-creature table.
const nearbyTable = validateNearbyTable(JSON.parse(readFileSync(new URL('../data/npc-nearby-creature-abilities.json', import.meta.url), 'utf8'))).entries;
// #1700: the reviewed spell weapon rider table.
const riderTable = validateRiderTable(JSON.parse(readFileSync(new URL('../data/npc-spell-weapon-riders.json', import.meta.url), 'utf8'))).entries;
// #1684: the reviewed drain table.
const drainTable = validateDrainTable(JSON.parse(readFileSync(new URL('../data/npc-drain-abilities.json', import.meta.url), 'utf8'))).entries;
// #2023: the reviewed grabbed-creature save table.
const grabSaveTable = validateGrabSaveTable(JSON.parse(readFileSync(new URL('../data/npc-grab-save-abilities.json', import.meta.url), 'utf8'))).entries;
// #1701: the reviewed choose-one table (Wicked Bite, Debilitating Strike, Precise Debilitations).
const chooseOneTable = validateChooseOneTable(JSON.parse(readFileSync(new URL('../data/npc-choose-one-abilities.json', import.meta.url), 'utf8'))).entries;
// #1760: the reviewed marked-target table.
const markedTable = validateMarkedTable(JSON.parse(readFileSync(new URL('../data/npc-marked-target-abilities.json', import.meta.url), 'utf8'))).entries;
// #1761: the reviewed check-and-debuff table.
const checkTable = validateCheckTable(JSON.parse(readFileSync(new URL('../data/npc-check-abilities.json', import.meta.url), 'utf8'))).entries;
// #1702: the reviewed Fungal Possession table.
const possessionTable = validatePossessionTable(JSON.parse(readFileSync(new URL('../data/npc-fungal-possession.json', import.meta.url), 'utf8'))).entries;
// #1744: the reviewed gated self-ability table.
const gatedTable = validateGatedTable(JSON.parse(readFileSync(new URL('../data/npc-gated-self-abilities.json', import.meta.url), 'utf8'))).entries;
// #1748: the reviewed cast-with-ability table.
const castTable = validateCastTable(JSON.parse(readFileSync(new URL('../data/npc-cast-with-ability.json', import.meta.url), 'utf8'))).entries;
// #2051: the reviewed initiative-timing free actions (Read the Cards, Warning Hoot).
const initiativeActionTable = validateInitiativeActionsTable(JSON.parse(readFileSync(new URL('../data/npc-initiative-actions.json', import.meta.url), 'utf8'))).entries;
// #2846: the reviewed area-degree table (Zogototaru's Thrash).
const areaDegreeTable = validateAreaDegreeTable(JSON.parse(readFileSync(new URL('../data/npc-area-degree-abilities.json', import.meta.url), 'utf8'))).entries;
// #2831: the reviewed Word of Advice texts (the Vizier dragons) are part of what the parser offers.
const wordTable = validateWordTable(JSON.parse(readFileSync(new URL('../data/npc-word-of-advice.json', import.meta.url), 'utf8'))).entries;
// #1949: the reviewed I Am the Law! and Bark Orders texts are part of what the module offers.
const grantTable = validateGrantTable(JSON.parse(readFileSync(new URL('../data/npc-ally-reaction-grants.json', import.meta.url), 'utf8'))).entries;
// #2832: the reviewed Consume Soul text (the Obcisidaemon) is part of what the parser offers.
const soulTable = validateSoulTable(JSON.parse(readFileSync(new URL('../data/npc-consume-soul.json', import.meta.url), 'utf8'))).entries;
// #2381: the reviewed ongoing-effect table (18 texts) is part of what the module offers.
const ongoingTable = validateOngoingTable(JSON.parse(readFileSync(new URL('../data/npc-ongoing-effects.json', import.meta.url), 'utf8'))).entries;
// #2382: the reviewed ended-by table (10 rows) is part of what the module offers.
const endedByTable = validateEndedByTable(JSON.parse(readFileSync(new URL('../data/npc-ended-by-abilities.json', import.meta.url), 'utf8'))).entries;
const liveRows = entries.map((entry) => auditRow(entry, proseEntries, undyingTable, eventTable, triggerTable, nearbyTable, riderTable, drainTable, chooseOneTable, markedTable, checkTable, possessionTable, gatedTable, castTable, grabSaveTable, initiativeActionTable, wordTable, areaDegreeTable, soulTable, ongoingTable, endedByTable, grantTable));
if (process.env.UPDATE_NPC_SELF_AUDIT) {
  let existingTickets = {};
  let existingAbilityTickets = SCREEN_ABILITY_TICKETS;
  try {
    const existing = JSON.parse(readFileSync(AUDIT_URL, 'utf8'));
    existingTickets = existing.shapeTickets ?? {};
    if (existing.abilityTickets && Object.keys(existing.abilityTickets).length) existingAbilityTickets = { ...existing.abilityTickets, ...SCREEN_ABILITY_TICKETS };
  } catch {
    // no golden yet
  }
  writeFileSync(AUDIT_URL, `${JSON.stringify(buildAudit(liveRows, existingTickets, existingAbilityTickets), null, 2)}\n`);
}
const golden = JSON.parse(readFileSync(AUDIT_URL, 'utf8'));

const classify = (entry) => parseSelfAbility(entry.item)?.family ?? null;

describe('npc self-buff/heal parser coverage (#934)', () => {
  it('covers the whole 744-ability slice', () => {
    expect(entries).toHaveLength(744); // #3225: regenerated from pf2e 8.7.2: 711 - 1 (Amiri, a character sheet now) + 34 new rows
  });

  it('classifies the slice as 27 selfEffectAction / 5 linkedEffectSelf / 67 selfHeal / 30 allyEffectArea / 27 allyEffectSingle / 5 allyHeal / 4 areaHeal / 1 corpseCollect / 4 checkHeal / 1 corpseTempHp / 1 corpseHealEffect / 1 corpseExtractBones / 2 corpseSelfEffect / 1 corpseClaim / 1 dyingFeed / 24 timedSelfState / 13 ownState / 29 rage / 501 not offered', () => {
    const counts = { selfEffectAction: 0, linkedEffectSelf: 0, selfHeal: 0, allyEffectArea: 0, allyEffectSingle: 0, allyHeal: 0, areaHeal: 0, corpseCollect: 0, checkHeal: 0, corpseTempHp: 0, corpseHealEffect: 0, corpseExtractBones: 0, corpseSelfEffect: 0, corpseClaim: 0, dyingFeed: 0, timedSelfState: 0, ownState: 0, rage: 0, none: 0 };
    for (const entry of entries) counts[classify(entry) ?? 'none'] += 1;
    expect(counts).toEqual({ selfEffectAction: 27, linkedEffectSelf: 5, selfHeal: 67, allyEffectArea: 30, allyEffectSingle: 27, allyHeal: 5, areaHeal: 4, corpseCollect: 1, checkHeal: 4, corpseTempHp: 1, corpseHealEffect: 1, corpseExtractBones: 1, corpseSelfEffect: 2, corpseClaim: 1, dyingFeed: 1, timedSelfState: 24, ownState: 13, rage: 29, none: 501 }); // #3356: Obvious Flattery is allyEffectSingle (-1 not offered, +1 allyEffectSingle); #3271: Chant of Dominance is ownState (-1 not offered, +1 ownState); // #3224: the Ninth Army Bodyguard's Defense is allyEffectSingle (-1 not offered, +1 allyEffectSingle); #3047: Close Ranks is ownState (-1 not offered, +1 ownState); #3225: +1 selfEffectAction (Awaken Sword), +1 allyEffectSingle (the Clockwork Soldier's new Activate Defenses text), -1 rage (Amiri's Rage: a character sheet in 8.7.2), +32 not offered // #1945: Song of the Skies is allyEffectArea (-1 not offered, +1 allyEffectArea)
  });

  it("matches every entry's snapshot classification", () => {
    const mismatches = entries
      .filter((entry) => classify(entry) !== entry.expected)
      .map((entry) => `${entry.actor}: ${entry.name} (${entry.expected} -> ${classify(entry)})`);
    expect(mismatches).toEqual([]);
  });
});

describe('npc self-parse golden audit ratchet (#1024)', () => {
  it('matches the committed golden audit row for row, and the golden is fresh (regenerate deliberately, see the header)', () => {
    expect(golden.rows).toHaveLength(entries.length);
    const mismatches = liveRows
      .map((row, i) => ({ row, golden: golden.rows[i] }))
      .filter(({ row, golden: g }) => JSON.stringify(row) !== JSON.stringify(g))
      .map(({ row }) => `${row.creature}: ${row.ability}`);
    expect(mismatches).toEqual([]);
    expect(buildAudit(liveRows, golden.shapeTickets, golden.abilityTickets)).toEqual(golden);
  });

  it('never drops below the floor, and the golden file never claims less than it', () => {
    expect(golden.offeredCount).toBeGreaterThanOrEqual(MIN_OFFERED_COUNT);
    expect(golden.offeredCount).toBe(golden.rows.filter((r) => r.family).length);
    expect(ratchetViolations(liveRows, golden.rows, MIN_OFFERED_COUNT)).toEqual([]);
  });

  it('offered plus not offered is the whole 744-row slice', () => {
    expect(golden.offeredCount + golden.notOfferedCount).toBe(744);
  });

  it('classifies every not-offered row (no unclassified)', () => {
    expect(golden.rows.filter((r) => r.shape === 'unclassified').map((r) => `${r.creature}: ${r.ability}`)).toEqual([]);
  });

  it('has a ticket for every gap shape that still has rows', () => {
    const missing = GAP_SHAPES.filter((shape) => golden.shapeCounts[shape] > 0 && typeof golden.shapeTickets[shape] !== 'number');
    expect(missing).toEqual([]);
  });

  // #1584: a screened gap shape's abilities each name the ticket that owns
  // them (or a reason they are never offered), not just the shape ticket.
  it.each(SCREENED_SHAPES)('every %s ability has an owning ticket or a neverOffered reason (#1584)', (shape) => {
    const abilities = [...new Set(golden.rows.filter((r) => r.shape === shape).map((r) => r.ability))];
    // #2835: the last characterLinkedEffect ability (Stoke the Fervent) is modeled, so that shape is now empty; every other screened shape still has rows.
    if (shape !== 'characterLinkedEffect') expect(abilities.length).toBeGreaterThan(0);
    const unowned = abilities.filter((a) => !isOwned(golden.abilityTickets?.[a]));
    expect(unowned).toEqual([]);
    for (const g of golden.remainder.ranked.filter((x) => x.shape === shape)) {
      expect(typeof g.ticket === 'number' || Array.isArray(g.tickets) || typeof g.neverOffered === 'string').toBe(true);
    }
  });

  it('the conditionalRider abilities each name their owners (#1587)', () => {
    const abilities = [...new Set(golden.rows.filter((r) => r.shape === 'conditionalRider').map((r) => r.ability))];
    expect(abilities).toHaveLength(16); // #2799: Suck Blood (the Flea Swarm's text, the last one) moved to handledElsewhere (event-history table); #3225: +3 (Lasting Debilitating Strike, Triumphant Roar, Decreed Strikes: new in pf2e 8.7.2); #2845: Unleash Psyche (Tisbah, both texts) moved to handledElsewhere (trigger table); #2846: Thrash (Zogototaru) moved to handledElsewhere (area-degree table); #2847: Drink Blood (Vikandian) moved to handledElsewhere (drain table); #1587: Feed (the Vampire Rival Necromancer) moved to handledElsewhere (event-history table); #2051: Read the Cards and Warning Hoot moved to handledElsewhere (initiative-actions table); #2088: Bloodletting moved to handledElsewhere (trigger table); #1702: Fungal Possession is modeled (its own table); #1759: Inspiring Display is modeled; #1688: seven, #1699: six, #1700: seven and #1701: three moved to handledElsewhere
    expect(abilities.filter((a) => !isOwned(golden.abilityTickets[a]))).toEqual([]);
    const t = golden.abilityTickets;
    expect(t['Wicked Bite']).toBeUndefined(); // #1701: handled by the choose-one table
    expect(t['Warning Hoot']).toBeUndefined(); // #2051: handled by the initiative-actions table
    expect(t['Precise Debilitations']).toBeUndefined(); // #1701
    expect(t.Thrash).toBe(1613);
    expect(t['Inspiring Display']).toBeUndefined(); // #1759: modeled (single-ally table)
    expect(t['Rime Shield']).toBeUndefined(); // #1688: handled by the event-history family
    expect(t['Suck Blood']).toBe(2799); // #1587: the Giant Flea is modeled; #2799 models the Flea Swarm's (the audit's abilityTickets keep the ticket as its own record)
    expect(t['Volcanic Purge']).toBeUndefined(); // #1700: handled by the weapon rider table
    // #1702: the Busoborn Akata and Shrewd Busoborn Akata texts are built (prose table); Mu Spore's different text and
    // the Suhko familiar abilities are reviewed and left out; Fungal Possession is modeled.
    expect(t['Grasping Tendrils']).toEqual({ neverOffered: expect.stringMatching(/Mu Spore.*reaction.*Improved Grab/) });
    expect(t['Restorative Familiar']).toEqual({ neverOffered: expect.stringMatching(/familiar/) });
    expect(t['Fungal Possession']).toBeUndefined();
    expect(t['Drink Blood']).toBe(1684); // #1684: the left-out texts keep the ticket
    expect(t['Drink Essence']).toBeUndefined(); // #1684: modeled (drain family)
    expect(t['Slurp Blood']).toBeUndefined();
    expect(t['Share Defenses']).toEqual({ neverOffered: 'requires a creature riding the shantak (mounting state, not modeled)' });
    expect(golden.shapeTickets.conditionalRider).toBe(1587);
  });

  it('the multiStep abilities each name their owners (#1588)', () => {
    const abilities = [...new Set(golden.rows.filter((r) => r.shape === 'multiStep').map((r) => r.ability))];
    expect(abilities).toHaveLength(1); // #2832: Consume Soul (Obcisidaemon) is modeled (the reviewed table, offered as one mode); #2831: Word of Advice is modeled (the reviewed table, offered per ally); #1956: Drain Light is modeled (prose table); #2033: Feed on Sorrow is modeled (nearbyCreature, healPerMatch); #1744: Swig (Dockhand), Wallow and Jury-Rig are modeled (gated table); // #1761: Unbelievable Connection is modeled (check-first mark); #1759: Words of Encouragement is modeled; #1743: Ectoplasmic Form and Ride the Moonbeams are modeled
    expect(abilities.filter((a) => !isOwned(golden.abilityTickets[a]))).toEqual([]);
    const t = golden.abilityTickets;
    expect(t['Feed on Sorrow']).toBeUndefined(); // #2033: modeled (nearbyCreature, healPerMatch)
    expect(golden.rows.filter((r) => r.ability === 'Feed on Sorrow').map((r) => [r.shape, r.handlers])).toEqual([['handledElsewhere', ['nearbyCreature']], ['handledElsewhere', ['nearbyCreature']]]); // #2033: Popobawa, Ndede
    expect(t['Word of Advice']).toBe(1759);
    expect(golden.rows.filter((r) => r.ability === 'Word of Advice').map((r) => [r.creature, r.shape, r.handlers])).toEqual([ // #2831: the four Vizier dragon rows are handled by the reviewed table
      ['Vizier Archdragon (Spellcaster)', 'handledElsewhere', ['wordOfAdvice']], ['Vizier Dragon (Adult)', 'handledElsewhere', ['wordOfAdvice']],
      ['Vizier Dragon (Ancient)', 'handledElsewhere', ['wordOfAdvice']], ['Vizier Dragon (Young)', 'handledElsewhere', ['wordOfAdvice']],
    ]);
    expect(t['Consume Soul']).toBe(1701); // #2832: the ticket entry stays with the ability (Word of Advice's does); the Obcisidaemon row is modeled
    expect(golden.rows.filter((r) => r.ability === 'Consume Soul').map((r) => [r.creature, r.shape, r.handlers])).toEqual([['Obcisidaemon', 'handledElsewhere', ['consumeSoul']]]);
    expect(t['Ectoplasmic Form']).toBeUndefined(); // #1743: modeled (timedSelfState)
    expect(t.Swig).toBe(1744);
    expect(t['Jury-Rig']).toBe(1744);
    expect(t['Self-Repair']).toHaveProperty('neverOffered');
    // #3061, #3452: Aethusa's Prison is recorded as correctly never offered (a hazard routine, modelled by the hazard rows), with the whole reason (two places in the golden: the ability map and the ranked remainder).
    for (const reason of [t['Self-Repair'].neverOffered, golden.remainder.ranked.find((g) => g.shape === 'multiStep' && g.ability === 'Self-Repair').neverOffered]) {
      expect(reason).toMatch(/Revenge of the Runelords/);
      expect(reason).toMatch(/not .*pf2e\.hazards/);
      expect(reason).toMatch(/GM-placed one joins the combat \(isComplex\) and its routine/); // #3452: the routine now runs (data/hazard-routines.json), no longer a GM card
      expect(reason).toMatch(/regains 30 HP/);
      expect(reason).toMatch(/Lockdown Protocol and Energy Immunity reactions run from data\/hazard-routines\.json and data\/hazard-reactions\.json \(#3452, #3061\)/);
      expect(reason).not.toMatch(/gets a GM card|needs capability I/);
    }
    const gapRepair = golden.remainder.ranked.find((g) => g.shape === 'multiStep' && g.ability === 'Self-Repair');
    expect(gapRepair).not.toHaveProperty('ticket');
    expect(typeof gapRepair.neverOffered).toBe('string');
    expect(golden.shapeTickets.multiStep).toBe(1588);
  });

  it('the offered Self-Repair rows are unchanged (#1588)', () => {
    const offered = golden.rows.filter((r) => r.ability === 'Self-Repair' && r.family);
    expect(offered.length).toBeGreaterThan(0);
    for (const r of offered) expect(r.summary).toBeTruthy();
  });

  it('the selfEffectOutsideGrammar abilities each name their owners (#1589)', () => {
    const abilities = [...new Set(golden.rows.filter((r) => r.shape === 'selfEffectOutsideGrammar').map((r) => r.ability))];
    expect(abilities).toHaveLength(4); // #1949: Artificer's Command is modeled (the single-ally table, two new filters); #3142: Call Dancers is modeled (the ally-area table); #2266: All Are One is modeled (the gated table, stacks; its abilityTickets echo stays in the golden); #2301: Claim Corpse is modeled (corpse table); #1935: Dunk in Wax, Consume Berries and Absorb the Bloom are modeled (own-state table); #1931: Change Shape (Greater Barghest), Fold Form and Metabolize Mutagen are modeled (prose table); // #1748: Don Mask and Telepathic Ballad are modeled (cast-with-ability table); #1744: Silver Sustenance, Rebuild and the Cultist Swig are modeled (gated table); // #1758: Enraging Whistle is modeled; #1743: Death Gasp, Shed Armor and Shadow Step are modeled; #1747: Harden Chitin, Crimson Shroud, Beseech the Spirits, Pray to the Rotting God, Recalibrate and Defensive Slam too
    expect(abilities.filter((a) => !isOwned(golden.abilityTickets[a]))).toEqual([]);
    const t = golden.abilityTickets;
    expect(t['Death Gasp']).toBeUndefined(); // #1743: modeled (timedSelfState)
    expect(t.Rebuild).toBe(1744);
    expect(t['Enraging Whistle']).toBeUndefined(); // #1758: modeled (ally-area table)
    expect(t['Shadow Rapier']).toBe(1700);
    expect(t['All Are One']).toBe(1672);
    expect(t['Harden Chitin']).toBeUndefined(); // #1747: modeled (timedSelfState)
    expect(t['Don Mask']).toBe(1748);
    expect(t['Claim Corpse']).toBeUndefined(); // #2301: modeled (corpse table)
    expect(t['Bully the Departed']).toEqual([1671, 1700]);
    expect(t['Telepathic Ballad']).toEqual([1748, 1758]);
    expect(t.Swig).toBe(1744);
    expect(golden.shapeTickets.selfEffectOutsideGrammar).toBe(1589);
  });

  it('the unmodeledTarget groups partition the golden abilities and each is owned (#1590)', () => {
    // #3142: an ability recorded as never offered (an explicit SCREEN_ABILITY_TICKETS reason, Body Shield) is owned by that reason, not by a group
    const golden_set = [...new Set(golden.rows.filter((r) => r.shape === 'unmodeledTarget' && typeof golden.abilityTickets[r.ability]?.neverOffered !== 'string').map((r) => r.ability))].sort();
    const groups = Object.values(UNMODELED_TARGET_GROUPS);
    const all = groups.flatMap((g) => g.abilities);
    expect(all).toHaveLength(0); // #4549: groups A, D and L are gone (Bark Orders, Flight Commander of Dis, Witty Repartee modeled; the Sublime Breath's Change Shape is recorded never offered); #3094: group K is gone (Cleansing Earth is a reviewed prose entry); #3224: group B is gone (the Ninth Army Bodyguard's Defense is modeled); #3047: group G is gone (Close Ranks is modeled, Chant of Dominance is never offered); #3044: group A is Bark Orders and Flight Commander of Dis; // #1949: I Am the Law! leaves group B; // #3225: +4 (Flight Commander of Dis in group A, Stalk Prey in group C, Witty Repartee in group D, Change Shape in the new group L: new in pf2e 8.7.2), -1 (Challenge Foe: every row is now handledElsewhere, the marked-target table matches the 8.7.2 text); #3042: group B keeps Bodyguard's Defense (the Ninth Army text) and I Am the Law! (Bodyguard's Defense, Activate Defenses and Mend Soul are modeled; the fourteen never-offered abilities left their group); #3045: Carrion Eater is modeled and group E1's other five are reviewed and never offered (group E1 is gone); #3142: Body Shield is reviewed and never offered (group L is gone); #1946: Stay in the Fight! and Prepare Fangs are modeled (the ally-area table); // #2340: Technology Control (group F) is modeled (the prose table's chooseControlTarget op); #2369: Drain Blood (the Fulthrethu's, group E2) is modeled (the grab-save table); #2271: Spotlight (the Theater Phantasm's) is modeled (the single-ally table, replacesPrevious); #2270: Commanding Shout is modeled (the ally-area table); #2272: Asp Stance (Irabel) is modeled (the gated table, stance true); #1965: Sanguine Rain is modeled (prose table, zone flags concealsWithin and bleedLock); #1967: Chaotic Spawning is modeled (the ally-area table); #1966: Catchy Slogan is modeled (prose buffHazards op); #1956: Arcane Consumption and Inhale Light are modeled (prose table); #2088: Blood Soak is modeled (the corpse table), and Icy Protection is split to #2149; #2149: Icy Protection is modeled; // #1761: Call to Halt, Goblin Song, Fiery Rhetoric, Pyre's Mercy and Remember, You're Under Oath are modeled (check-ability table); #1762: Conductive Downpour and Scraping Clamor are modeled; #1759: Word of Heroism, Word of Caution, the four Commands, Sting of the Lash, Medic! and Damned Restoration are modeled; #1760: Denounce, Guiding Words, Davai! and Magnificent…! are modeled (marked-target table); #1758: six ally-area abilities are modeled; #1743: Forest Step is a reviewed teleport now; #1747: Hunter's Precision, Imbue Righteousness, Monologue and Hobgoblin Phalanx are modeled; #3046: the five #1761 abilities in group D are reviewed and never offered (group D keeps Witty Repartee); #3043: -11 (the eleven #1760 abilities are reviewed and never offered, group C keeps Stalk Prey);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(golden_set);
    expect(Object.values(UNMODELED_TARGET_GROUPS).map((g) => g.abilities.length)).toEqual([]); // #4549: no group is left; #3094: group K is gone (Cleansing Earth is modeled); #3224: group B is gone; #3047: group G is gone (Close Ranks modeled, Chant of Dominance never offered); #3043: group C is gone (Stalk Prey is never offered); // #3044: group A is 2; // #1949: group B is Bodyguard's Defense alone; // #3225: +1 in groups A and D, +0 in C (Stalk Prey in, Challenge Foe out), and the new group L (Change Shape); #3042: group B is Bodyguard's Defense and I Am the Law!; #3045: group E1 is gone; #3142: Body Shield is never offered, so group L is gone; // #1946: group A loses Stay in the Fight!, Prepare Fangs and Cleansing Earth (modeled, modeled, now group K / #3094); // #2340: group F (Technology Control) is gone; #2369: group E2 (Drain Blood) is gone; #2271: group B loses Spotlight; #2270: group G loses Commanding Shout; #2272: group G loses Asp Stance; #1965: group F loses Sanguine Rain; #1967: group F loses Chaotic Spawning; #1966: group F loses Catchy Slogan; #1956: group D loses Arcane Consumption and Inhale Light; #2088: group H is Icy Protection alone; #2149: group H is gone (Icy Protection is modeled); #3046: group D loses the five #1761 abilities; #3043: group C keeps Stalk Prey alone;
    for (const a of golden_set) expect(isOwned(golden.abilityTickets[a])).toBe(true);
    const t = golden.abilityTickets;
    expect(t['No Quarter!']).toBeUndefined(); // #3044: No Quarter! and Reminder of Doom are modeled (the ally-area table, expiry turn-end)
    expect(typeof t['Call to Action'].neverOffered).toBe('string'); // #3044: reviewed and recorded never offered (was owned by #1758), like Recount Epic, Song of the Skies and Living Shields
    expect(typeof t['Word of Vigor'].neverOffered).toBe('string'); // #3042: reviewed and recorded never offered (was owned by #1759); Word of Heroism, Word of Caution and the rest of the accepted entries are modeled
    expect(t['Word of Heroism']).toBeUndefined();
    expect(typeof t['Hunt Prey'].neverOffered).toBe('string'); // #3043: reviewed and recorded never offered (was owned by #1760)
    expect(t['Call to Halt']).toBe(1761);
    expect(typeof t['Soul Lock'].neverOffered).toBe('string'); // #3045: recorded never offered (was owned by #1685)
    expect(t['Drain Blood']).toBe(1684);
    expect(t['Sanguine Rain']).toBe(1762);
    expect(t['Asp Stance']).toBe(1747);
    expect(t['Icy Protection']).toBe(2149); // #2088: split from #1699; #2149: now handledElsewhere (triggerAbility), the ticket echo stays
    expect(t['Forest Step']).toBe(1743); // #1743: now handledElsewhere (a reviewed teleport), the ticket echo stays
    expect(golden.shapeTickets.unmodeledTarget).toBe(1590);
  });

  // #3043: the eleven #1760 abilities that were never modeled are reviewed against their real pf2e 8.7.2 text and recorded never offered, each reason
  // naming the capability that is missing. Challenge Foe is modeled (#3225): all three rows are handledElsewhere (asserted above).
  it('the #1760 unmodeled-target abilities are recorded never offered, each with its missing capability (#3043)', () => {
    const missing = {
      'Hunt Prey': /Prince of Wolves/, // #3352: three texts remain left out (the others are entries); Hunt Will and Mark for Death are entries now
      Lawbringer: /`lawbringer-speed` roll option/,
      'Engaging Duel': /Unengaged Target/,
      'Sight Prey': /no on-hit effect application/,
      'Evoke Fault': /no TokenMark/,
      'Pinpoint Weakness': /no TokenMark/,
      'Stalk Prey': /two texts differ/, // #3043: both texts (Hungersome Wolf, Strix Hunter), a LEFT_OUT row of the marked-target table
    };
    for (const [ability, re] of Object.entries(missing)) {
      const own = golden.abilityTickets[ability];
      expect(typeof own?.neverOffered, ability).toBe('string');
      expect(own.neverOffered, ability).toMatch(re);
      expect(SCREEN_ABILITY_TICKETS[ability], ability).toEqual(own);
      for (const g of Object.values(UNMODELED_TARGET_GROUPS)) expect(g.abilities, ability).not.toContain(ability);
      // every row of the ability keeps its place in the golden
      expect(golden.rows.filter((r) => r.ability === ability).length, ability).toBeGreaterThan(0);
    }
    expect(golden.rows.filter((r) => ['Lawbringer', 'Challenge Foe'].includes(r.ability)).map((r) => `${r.creature}:${r.ability}:${r.shape}`).sort()).toEqual([
      'Corrupt Shieldmarshal (Clan Pistol):Lawbringer:unmodeledTarget', 'Einherji:Challenge Foe:handledElsewhere', 'Gunmarshal:Lawbringer:unmodeledTarget',
      'Svaryr Soldier:Challenge Foe:handledElsewhere', 'Yagrekash:Challenge Foe:handledElsewhere']);
    expect(SCREEN_ABILITY_TICKETS['Challenge Foe']).toBeUndefined(); // modeled: no owner in the source map (the golden keeps its old echo, like Icy Protection's)
    expect(UNMODELED_TARGET_GROUPS.C).toBeUndefined(); // #3043: Stalk Prey (new in 8.7.2) is recorded never offered too, so group C is gone
  });

  it('no ability points at the #1590 tracker where a capability ticket owns it (#1766)', () => {
    const flat = (v) => (Array.isArray(v) ? v : [v]);
    const t = golden.abilityTickets;
    const stale = Object.keys(t).filter((a) => flat(t[a]).includes(1590));
    expect(stale).toEqual([]);
    expect(t['Call Dancers']).toBeUndefined(); // #3142: modeled (the ally-area table)
    expect(SCREEN_ABILITY_TICKETS['Call Dancers']).toBeUndefined();
    expect(t['Body Shield']).toEqual({ neverOffered: expect.stringMatching(/Ilnaphrae or Xarbaene/) }); // #3142: reviewed, never offered
    expect(SCREEN_ABILITY_TICKETS['Body Shield']).toEqual(t['Body Shield']);
    expect(t['Cleansing Earth']).toBe(3094); // #1946: left out of the ally-area table; #3094: now handledElsewhere (a reviewed prose entry), the ticket echo stays
    expect(SCREEN_ABILITY_TICKETS['Cleansing Earth']).toBeUndefined(); // #3094: modeled, no owner in the source map (the golden keeps its old echo, like Challenge Foe's)
    expect(t["Artificer's Command"]).toBeUndefined(); // #1949: modeled (single-ally table)
    expect(golden.rows.filter((r) => r.ability === 'I Am the Law!').map((r) => [r.creature, r.shape, r.handlers])).toEqual([['Grand Inquisitor', 'handledElsewhere', ['allyReactionGrant']]]); // #1949: the reviewed reaction-grant table
    expect(t['Words of Encouragement']).toBeUndefined(); // #1759: modeled (single-ally table)
    expect(t["Hunter's Onslaught"]).toEqual({ neverOffered: expect.stringMatching(/favored game/) }); // #3041: reviewed and correctly never offered
  });

  // #3225: the abilities new in pf2e 8.7.2 that are not offered. The golden's owners come from SCREEN_ABILITY_TICKETS (and the groups) when it is
  // regenerated, so the two must agree here, or a later regeneration would drop an owner without a test failing.
  it('the abilities new in pf2e 8.7.2 are owned in the source map exactly as in the golden (#3225)', () => {
    const owned = {
      'Lasting Debilitating Strike': 1701, 'Decreed Strikes': 1700, // #4549: Flight Commander of Dis (1758) and Witty Repartee (1761) are modeled, and Change Shape is recorded never offered (below)
    };
    for (const [ability, owner] of Object.entries(owned)) {
      expect(golden.abilityTickets[ability], ability).toBe(owner);
      expect(SCREEN_ABILITY_TICKETS[ability], ability).toBe(owner);
    }
    const neverOffered = ['Change Shape', 'Triumphant Roar', '(Nymph Queen) Inspiration', 'Wear Skin', 'Knowledge from the Stars', 'Feast on Fear', 'Festive Rampage', 'Steadfast Formation', 'Repair Ley Pylon', 'Impenetrable Scales']; // #3234: Feed on Sickness is modeled (nearby-creature family), Obvious Flattery is modeled by the single-ally table (#3356)
    for (const ability of neverOffered) {
      expect(typeof golden.abilityTickets[ability]?.neverOffered, ability).toBe('string');
      expect(SCREEN_ABILITY_TICKETS[ability], ability).toEqual(golden.abilityTickets[ability]);
    }
    // #3046: the five #1761 abilities (group D minus Witty Repartee) are reviewed and recorded never offered, each with its reason
    const never1761 = { 'Hunted Fear': /maze|once/, 'Cite Precedent': /legal/, 'Fickle Prophecy': /rebuk/, "Kharnas's Blessing": /serves-kharnas/, 'Hypnotic Stare': /turn short|one opponent/ };
    for (const [ability, re] of Object.entries(never1761)) {
      expect(golden.abilityTickets[ability], ability).toEqual({ neverOffered: expect.stringMatching(re) });
      expect(SCREEN_ABILITY_TICKETS[ability], ability).toEqual(golden.abilityTickets[ability]);
      expect(UNMODELED_TARGET_GROUPS.D, ability).toBeUndefined(); // #4549: group D is gone
      const rows1761 = golden.rows.filter((r) => r.ability === ability);
      expect(rows1761.length, ability).toBeGreaterThan(0);
      for (const r of rows1761) expect(r.family, `${r.creature}: ${ability}`).toBeNull();
    }
    const rows = golden.rows.filter((r) => ['Challenge Foe'].includes(r.ability));
    for (const r of rows) expect(r.shape, `${r.creature}: ${r.ability}`).toBe('handledElsewhere'); // the marked-target table matches all three 8.7.2 texts
  });

  it('the offered Bark Orders, Battle Cry and No Quarter! rows are unchanged (#1590)', () => {
    for (const name of ['Bark Orders', 'Battle Cry', 'No Quarter!']) {
      const offered = golden.rows.filter((r) => r.ability === name && r.family);
      expect(offered.length).toBeGreaterThan(0);
      for (const r of offered) expect(r.summary).toBeTruthy();
    }
  });

  it('the characterLinkedEffect abilities map to #1758 / #1586 (#1584; #1668 and #1669 modeled the rest)', () => {
    const owners = {};
    for (const g of golden.remainder.ranked.filter((x) => x.shape === 'characterLinkedEffect')) (owners[g.ticket] ??= []).push(g.ability);
    expect(Object.keys(owners).sort()).toEqual([]); // #2833: Fanatical Frenzy and Bully's Rage are modeled; #2834: Drunken Rage is modeled; #2835: Stoke the Fervent is modeled (the shape is empty)
    expect(owners[1668]).toBeUndefined();
    expect(owners[1669]).toBeUndefined(); // #1669: Blood Frenzy and Poison Frenzy are handledElsewhere now
    expect(owners[2835]).toBeUndefined(); // #2835: Stoke the Fervent is modeled (two ally-area rows)
    expect(owners[2834]).toBeUndefined(); // #2834: the Drunkard's Drunken Rage is modeled (#2260: Scent of Blood; #2833: Fanatical Frenzy and Bully's Rage)
    expect(golden.shapeTickets.characterLinkedEffect).toBeUndefined(); // #2835: no row of the shape is left, so the golden carries no ticket for it
  });

  it('the rage and frenzy family: 29 rows are offered as the rage family and no row stays left out (#1668, #2833, #2834)', () => {
    const rage = liveRows.filter((r) => r.family === 'rage');
    expect(rage).toHaveLength(29); // #3225: -1 (Amiri's Rage: a character sheet in pf2e 8.7.2, so no NPC row); #2833: + the four Fanatical Frenzy rows; #2834: + the Drunkard's Drunken Rage
    for (const r of rage) expect(r.summary, `${r.creature}: ${r.ability}`).toMatch(/^(starts a rage|gains)/);
    const unmodeled = golden.rows.filter((r) => !r.family && ['Rage', 'Tainted Rage', 'Celestial Rage', "Armag's Rage", 'Badger Rage', 'Ruinous Rage', 'Tempest Rage', 'Divine Frenzy', 'Renewed Vigor', 'Drunken Rage', 'Fanatical Frenzy', 'Scent of Blood'].includes(r.ability));
    expect(unmodeled.map((r) => `${r.creature}: ${r.ability}`).sort()).toEqual(LEFT_OUT_RAGE.map((x) => `${x.actor}: ${x.name}`).sort());
    for (const r of unmodeled) expect(golden.abilityTickets[r.ability], r.ability).toBe(2834);
    for (const x of LEFT_OUT_RAGE) expect(x.reason).toBeTruthy();
  });

  it('the three Abandon Body rows are offered as selfHeal gated on inhabitingBody (#1674)', () => {
    const rows = liveRows.filter((r) => r.ability === 'Abandon Body');
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.family).toBe('selfHeal');
    expect(golden.shapeCounts.statefulResource).toBe(1); // #1671: -4 (Forced Regeneration is modeled); #1673: -3 (the three Interpose rows are modeled)
  });

  it('every Undying Myth row in the slice is handledElsewhere by the undyingMyth handler (#1675)', () => {
    const rows = liveRows.filter((r) => /Undying Myth/.test(r.ability));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.shape).toBe('handledElsewhere');
      expect(r.handlers).toContain('undyingMyth');
    }
  });

  it('the nine built event-history abilities are handledElsewhere by the eventHistory handler (#1688)', () => {
    const built = ["Paracountess's Parry", 'Rime Shield', 'Soulfire Inhalation', 'Feed on Blood', 'Feast on Illness', 'Keep Up With Me!', 'Rampant Growth', 'Consume Thoughts', 'Drain Dreams'];
    for (const name of built) {
      const rows = liveRows.filter((r) => r.ability === name);
      expect(rows.length, name).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.shape, `${r.creature} ${name}`).toBe('handledElsewhere');
        expect(r.handlers).toContain('eventHistory');
      }
      expect(golden.abilityTickets[name], name).toBeUndefined();
    }
  });

  it('the six built trigger abilities are handledElsewhere by the triggerAbility handler (#1699)', () => {
    const built = ['Never Fall', 'Lifedrinker', 'Thus Always to Tyrants', 'Numbing Strike', 'Warded Casting', 'Pallid Curse'];
    for (const name of built) {
      const rows = liveRows.filter((r) => r.ability === name);
      expect(rows.length, name).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.shape, `${r.creature} ${name}`).toBe('handledElsewhere');
        expect(r.handlers).toContain('triggerAbility');
      }
      expect(golden.abilityTickets[name], name).toBeUndefined();
    }
  });

  it('every Blood Frenzy and Poison Frenzy row is handledElsewhere by the triggeredFrenzy handler and owns no ticket (#1669)', () => {
    for (const name of ['Blood Frenzy', 'Poison Frenzy']) {
      const rows = liveRows.filter((r) => r.ability === name);
      expect(rows.length, name).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.shape, `${r.creature} ${name}`).toBe('handledElsewhere');
        expect(r.handlers).toContain('triggeredFrenzy');
      }
      expect(golden.abilityTickets[name], name).toBeUndefined();
    }
  });

  it('the six built own-state abilities are offered by the ownState family (#1686)', () => {
    const built = ['Dueling Dance', 'Aldori Parry', 'Twin Parry', 'Chug', 'No Retreat', 'Overtake Soul'];
    for (const name of built) {
      const rows = liveRows.filter((r) => r.ability === name && r.family === 'ownState');
      expect(rows.length, name).toBeGreaterThan(0);
      expect(golden.abilityTickets[name], name).toBeUndefined();
    }
    expect(liveRows.filter((r) => r.family === 'ownState')).toHaveLength(13); // #3271: +1 (Chant of Dominance); #3047: +1 (Close Ranks); #1935: +3 (Dunk in Wax, Absorb the Bloom, Consume Berries)
  });

  it('the seven left-out own-state abilities keep an owner or a never-offered reason (#1686)', () => {
    expect(OWN_STATE_LEFT_OUT.map((x) => x.name).sort()).toEqual(['Black Cat Curse', 'Commanding Draw', 'Consume Stone', 'Devour Soul', 'One for All', 'Restore My Masterpiece']);
    const t = golden.abilityTickets;
    expect(t['One for All']).toEqual({ neverOffered: expect.stringMatching(/stack/) }); // #3041: reviewed and correctly never offered
    expect(t['Restore My Masterpiece']).toEqual({ neverOffered: expect.stringMatching(/fleshwarping/) }); // #3041
    for (const name of ['Commanding Draw', 'Black Cat Curse', 'Devour Soul', 'Consume Stone']) { // #3271: Chant of Dominance is built (was never offered, #3047)
      expect(typeof t[name]?.neverOffered, name).toBe('string');
      expect(liveRows.filter((r) => r.ability === name).every((r) => r.family === null), name).toBe(true);
    }
  });

  it('the six left-out trigger abilities stay never-offered with the table reasons and the re-pointed ones name their owners (#1699)', () => {
    expect(TRIGGER_LEFT_OUT.map((x) => x.name).sort()).toEqual(['Absorb Sin', 'Ancestral Response', 'Chemical Fertilizer', 'Primal Sink', 'Recovery', "Shelyn's Thanks"]);
    for (const { name, reason } of TRIGGER_LEFT_OUT) expect(golden.abilityTickets[name], name).toEqual({ neverOffered: reason });
    const t = golden.abilityTickets;
    expect(t['Warning Hoot']).toBeUndefined(); // #2051
    expect(t['Read the Cards']).toBeUndefined(); // #2051: handled by the initiative-actions table
    expect(t['Blood Soak']).toBe(2088); // #2088: modeled; the Redcap Brigade's text stays with the tracker
    expect(t.Bloodletting).toBe(2088); // #2088
    expect(t['Unleash Psyche']).toBe(2845); // #2845: Tisbah's two texts are modeled (trigger table, unleashPsyche)
    expect(t['Debilitating Strike']).toBeUndefined(); // #1701: handled by the choose-one table
    expect(t['Precise Debilitations']).toBeUndefined();
  });

  it('Wicked Bite, Debilitating Strike and Precise Debilitations are handledElsewhere (13 rows); the left-out ones keep their owners (#1701)', () => {
    const built = liveRows.filter((r) => ['Wicked Bite', 'Debilitating Strike', 'Precise Debilitations'].includes(r.ability));
    expect(built).toHaveLength(13);
    for (const r of built) expect(r, `${r.creature}: ${r.ability}`).toMatchObject({ family: null, shape: 'handledElsewhere', handlers: ['chooseOne'] });
    expect(CHOOSE_ONE_LEFT_OUT.map((x) => [x.name, x.ticket])).toEqual([['Unleash Psyche', undefined]]); // #2051: Read the Cards and Warning Hoot are built
    const psyche = liveRows.filter((r) => r.ability === 'Unleash Psyche'); // #2845: both Tisbah texts are handledElsewhere through the trigger table
    expect(psyche).toHaveLength(2);
    for (const r of psyche) expect(r, r.creature).toMatchObject({ family: null, shape: 'handledElsewhere', handlers: ['triggerAbility'], blockedBy: null });
  });

  it('Read the Cards and Warning Hoot (one slice row each: the slice dedupes identical texts, 17 and 2 creatures) are handledElsewhere through the initiative-actions table and nothing else moved (#2051)', () => {
    const rtc = liveRows.filter((r) => r.ability === 'Read the Cards');
    const hoot = liveRows.filter((r) => r.ability === 'Warning Hoot');
    expect(rtc).toHaveLength(1);
    expect(hoot).toHaveLength(1);
    for (const r of [...rtc, ...hoot]) expect(r, `${r.creature}: ${r.ability}`).toMatchObject({ family: null, shape: 'handledElsewhere', handlers: ['initiativeAction'], blockedBy: null });
    expect(liveRows.filter((r) => r.handlers?.includes('initiativeAction'))).toHaveLength(2);
    expect(golden.abilityTickets['Read the Cards']).toBeUndefined();
    expect(golden.abilityTickets['Warning Hoot']).toBeUndefined();
  });

  it('the seven left-out event-history abilities stay never-offered with the table reasons (#1688)', () => {
    expect(EVENT_LEFT_OUT).toHaveLength(7);
    for (const { name, reason } of EVENT_LEFT_OUT) {
      expect(golden.abilityTickets[name], name).toEqual({ neverOffered: reason });
      expect(liveRows.filter((r) => r.ability === name).every((r) => r.family === null), name).toBe(true);
    }
  });

  it('the spell weapon riders and Volcanic Purge are handledElsewhere; the left-out ones keep reasons (#1700)', () => {
    const built = ['Breach the Pit', 'Breach the Outer Rifts', 'Breach the Abyss', 'Brimstone Blessing', 'Demon-Touched Weapon', 'Divine Weapon', 'Volcanic Purge'];
    const rows = liveRows.filter((r) => built.includes(r.ability));
    expect(rows).toHaveLength(12);
    for (const r of rows) expect(r, `${r.creature}: ${r.ability}`).toMatchObject({ family: null, shape: 'handledElsewhere', handlers: ['spellWeaponRider'] });
    for (const name of built) expect(golden.abilityTickets[name], name).toBeUndefined();
    expect(RIDER_LEFT_OUT.map((x) => x.name).sort()).toEqual(['Divine Weapon', 'Necrotic Infusion', 'Shackling Cold']);
    for (const { name, reason } of RIDER_LEFT_OUT.filter((x) => x.name !== 'Divine Weapon')) {
      expect(golden.abilityTickets[name], name).toEqual({ neverOffered: reason });
      expect(liveRows.filter((r) => r.ability === name).every((r) => r.family === null), name).toBe(true);
    }
  });

  it('the statefulResource abilities map to #1671/#1673-#1675, Chromatic Aegis is never offered (#1585)', () => {
    const ranked = golden.remainder.ranked.filter((x) => x.shape === 'statefulResource');
    const by = (a) => ranked.find((g) => g.ability === a);
    expect(by('Forced Regeneration')).toBeUndefined(); // #1671: modeled (selfHeal + regenerationActive)
    expect(by('Stitch Skin')).toBeUndefined(); // #1672: modeled (selfHeal + abilityUsedSince)
    expect(by('Interpose')).toBeUndefined(); // #1673: modeled (ally-single table, bond-target)
    expect(by('Abandon Body')).toBeUndefined(); // #1674: modeled (selfHeal + inhabitingBody; run by the inhabit family)
    expect(by('Undying Myth')).toBeUndefined(); // #1675: handled by the death-cancel reaction (handledElsewhere)
    expect(by('Chromatic Aegis')).not.toHaveProperty('ticket');
    expect(by('Chromatic Aegis').neverOffered).toBe('a unique, GM-narrated adventure-ending scene (destroys a hazard, becomes immune, vanishes)');
    expect(ranked).toHaveLength(1) // #1673: Interpose is modeled; only Chromatic Aegis remains;
    expect(golden.shapeTickets.statefulResource).toBe(1585);
  });

  it('the requirementPredicate abilities all have a recorded outcome: 39 are never offered, none is left with an owning ticket (#1586, #1684, #1686, #1687, #1688, #3041)', () => {
    const ranked = golden.remainder.ranked.filter((x) => x.shape === 'requirementPredicate');
    const owners = {};
    const never = [];
    for (const g of ranked) {
      if (typeof g.neverOffered === 'string') { expect(g).not.toHaveProperty('ticket'); never.push(g.ability); } else (owners[g.ticket] ??= []).push(g.ability);
    }
    expect(Object.keys(owners).sort()).toEqual([]); // #3041: Drain Thoughts, Drain Qi, Absorb Memories, Consume Flesh (Canker Cultist), One for All, Restore My Masterpiece and Hunter's Onslaught are recorded never offered; There, There is modeled (grab-save table, heldHeal)
    expect(owners[1684]).toBeUndefined(); // #3041: see above (the earlier grab-save, drain and corpse notes still hold)
    expect(owners[1685]).toBeUndefined(); // #3041: Consume Flesh and Absorb Memories (the left-out variants) are never offered
    expect(owners[1686]).toBeUndefined(); // #1686: six built (own-state family), two re-pointed, four never offered
    expect(owners[1758]).toBeUndefined(); // #3041: One for All is never offered
    expect(owners[1759]).toBeUndefined(); // #3041: Restore My Masterpiece is never offered
    expect(owners[1687]).toBeUndefined(); // #1687: five built (nearbyCreature), the rest never offered
    expect(owners[1688]).toBeUndefined(); // #1688 built two and left five out as never offered
    expect(owners[1760]).toBeUndefined(); // #3041: Hunter's Onslaught is never offered
    expect(never).toHaveLength(38); // #3356: Obvious Flattery is modeled (39 -> 38)
    // // #3234: Feed on Sickness is modeled (nearbyCreature), so 40 -> 39; #3233: Mark for Death is no longer a requirementPredicate row (three texts are marked-target entries, the two Hryngar rows are unmodeledTarget); #3225: +9 requirementPredicate abilities new in pf2e 8.7.2, recorded never offered (Mark for Death, Wear Skin, Knowledge from the Stars, Feast on Fear, Festive Rampage, Obvious Flattery, Steadfast Formation, Repair Ley Pylon, Impenetrable Scales, Feed on Sickness: ten names, one of which, Knowledge from the Stars, is a requirementPredicate row only for the Asterid); #3041: +7 (Drain Thoughts, Drain Qi, Absorb Memories, Consume Flesh, One for All, Restore My Masterpiece, Hunter's Onslaught)
    expect(ranked).toHaveLength(38); // #3356: Obvious Flattery is modeled (39 -> 38)
    // // #3234: Feed on Sickness is modeled (nearbyCreature), so 40 -> 39; #3233: Mark for Death leaves the requirementPredicate remainder; #3225: see above; #3041: There, There is modeled (-1); // #2372: Mortal Reflection is modeled (grab-save table); #2371: Smothering Grasp is modeled (grab-save table); #2367: the Bloodsiphon's Blood Drain is modeled; #2023: Take Root, Crush Chitin and Suck Innards are modeled (grab-save table)
    const by = (a) => ranked.find((g) => g.ability === a);
    expect(by('Drink Blood')).toBeUndefined(); // #1684: modeled (drain family); the left-out texts surface under conditionalRider
    expect(by('Drain Qi').neverOffered).toMatch(/ki spells/); // #3041
    for (const a of ['Take Root', 'Crush Chitin', 'Suck Innards', 'Smothering Grasp', 'Mortal Reflection']) expect(by(a), a).toBeUndefined(); // #2023, #2371, #2372: modeled (grabSave family)
    expect(by('Consume Flesh').neverOffered).toMatch(/lump of decaying flesh/); // #3041: only Canker Cultist's text is left
    expect(by('Twin Parry')).toBeUndefined(); // #1686: modeled (ownState family)
    expect(by('Consume Stone').neverOffered).toMatch(/Cling/);
    expect(by('Feed on Despair')).toBeUndefined(); // #1687: modeled (nearbyCreature)
    expect(by('Feed on Magic').neverOffered).toMatch(/spell-cast/);
    expect(by('Consume Confusion').neverOffered).toMatch(/Confused duration/);
    expect(by('My Turn!').neverOffered).toMatch(/similarity/);
    expect(by('Raise Bone Wall').neverOffered).toMatch(/Droskar/);
    expect(golden.shapeTickets.requirementPredicate).toBe(1586);
    expect(golden.remainder.ranked.find((g) => g.ability === 'Rage')).toBeUndefined(); // #1668: modeled
    expect(golden.remainder.ranked.find((g) => g.ability === 'Fanatical Frenzy')).toBeUndefined(); // #2833: modeled
    expect(golden.remainder.ranked.find((g) => g.ability === 'Interpose')).toBeUndefined(); // #1673: modeled
  });
});

describe('npc corpse-family exceptions (#1685)', () => {
  const rowOf = (creature, ability) => golden.rows.find((r) => r.creature === creature && r.ability === ability);

  it('the accepted rows are modeled: the table rows as their families, Soul Feeding as dyingFeed', () => {
    const expected = {
      'Valmar|Consume Organ': 'corpseTempHp',
      'Ore Louse|Consume Living Metal': 'selfHeal',
      'Augrael|Consume Flesh': 'selfHeal',
      'Zeal-damned Ghoul|Consume Flesh': 'selfHeal',
      'Dread Leshy Ghoul|Consume Flesh': 'selfHeal',
      'Ghoul Stalker (BB)|Consume Flesh': 'selfHeal',
      'Klacktel|Extract Bones': 'corpseExtractBones',
      'Skaveling|Consume Flesh': 'selfHeal', // #3041
      'Kanker|Consume Flesh': 'selfHeal',
      'Ghast Cultist|Consume Flesh': 'selfHeal',
      'Yurgak|Consume Flesh': 'corpseHealEffect',
      'Shroudwing|Soul Feeding': 'dyingFeed',
    };
    for (const [key, family] of Object.entries(expected)) {
      const [creature, ability] = key.split('|');
      expect(rowOf(creature, ability)?.family, key).toBe(family);
    }
  });

  it('the two left-out corpse abilities (Leng Ghoul, Canker Cultist) stay not offered, are listed with reasons and are recorded never offered (#1685, #3041)', () => {
    expect(LEFT_OUT_CORPSE_ABILITIES).toHaveLength(10); // #3041: Yurgak, Kanker and Ghast Cultist are modeled; #3045: + Feast x4, Soak Cap, Subsume, Soul Gorge, Soul Lock
    for (const x of LEFT_OUT_CORPSE_ABILITIES) {
      const row = rowOf(x.actor, x.name);
      expect(row, x.actor).toBeDefined();
      expect(row.family, x.actor).toBeNull();
      expect(x.reason.length).toBeGreaterThan(10);
    }
    const ranked = golden.remainder.ranked.filter((g) => g.shape === 'requirementPredicate' && ['Absorb Memories', 'Consume Flesh'].includes(g.ability));
    expect(ranked.map((g) => g.ability).sort()).toEqual(['Absorb Memories', 'Consume Flesh']);
    for (const g of ranked) expect(typeof g.neverOffered).toBe('string');
  });
});

describe('the #1702 abilities in the golden audit', () => {
  const rowsOf = (ability) => golden.rows.filter((r) => r.ability === ability);
  it("the slice's Busoborn Akata Grasping Tendrils row is handled by the prose table (Shrewd Busoborn Akata has the same text; Mu Spore's differing text is not in the slice)", () => {
    const rows = rowsOf('Grasping Tendrils');
    expect(rows.map((r) => [r.creature, r.shape, r.handlers])).toEqual([['Busoborn Akata', 'handledElsewhere', ['prose']]]);
  });
  it('the Cythnophorian\'s Fungal Possession is handled by its own table', () => {
    const rows = rowsOf('Fungal Possession');
    expect(rows.map((r) => [r.creature, r.shape, r.handlers])).toEqual([['Cythnophorian', 'handledElsewhere', ['fungalPossession']]]);
  });
  it('Restorative Familiar (Suhko, both texts) stays listed with its reason and no ticket', () => {
    const rows = rowsOf('Restorative Familiar');
    expect(rows).toHaveLength(2);
    const g = golden.remainder.ranked.find((x) => x.ability === 'Restorative Familiar');
    expect(g).toMatchObject({ creatureCount: 2, shape: 'conditionalRider' });
    expect(g.neverOffered).toMatch(/familiar/);
    expect(g).not.toHaveProperty('ticket');
  });
});

// #2381: the 18 reviewed ongoing-effect texts are handledElsewhere (handler "ongoing", and only that: the generic save reader skips them), never a
// gap and never offered a second time. The offered count only counts rows with a `family`, so these rows leave MIN_OFFERED_COUNT as it is.
describe('the reviewed ongoing-effect rows (#2381)', () => {
  it('the golden slice rows are handledElsewhere with the ongoing handler only', () => {
    const rows = golden.rows.filter((r) => ['Fiddle', 'Hurtful Critique', 'Wrath of Fate'].includes(r.ability));
    expect(rows.map((r) => r.creature).sort()).toEqual(['Aphorite Sharpshooter', 'Elite Grig (PFS Q18)', 'Grig', 'Theletos']);
    for (const r of rows) expect([r.ability, r.family, r.shape, r.handlers]).toEqual([r.ability, null, 'handledElsewhere', ['ongoing']]);
  });
  const args = [proseEntries, undyingTable, eventTable, triggerTable, nearbyTable, riderTable, drainTable, chooseOneTable, markedTable, checkTable, possessionTable, gatedTable, castTable, grabSaveTable, initiativeActionTable, wordTable, areaDegreeTable, soulTable, ongoingTable, endedByTable];
  it('every shipped row, read from its real pack text, audits as handledElsewhere by ongoing alone (offered once, no generic offer)', () => {
    for (const key of Object.keys(SOURCES)) {
      const row = auditRow({ actor: key, name: SOURCES[key][1], item: packItem(key) }, ...args);
      expect([key, row.family, row.shape, row.handlers]).toEqual([key, null, 'handledElsewhere', ['ongoing']]);
    }
    expect(Object.keys(SOURCES)).toHaveLength(ongoingTable.length);
  });
  it('the held-out Cinder dragon All Becomes Flame texts are not ongoing rows', () => {
    for (const key of Object.keys(HELD)) expect(auditRow({ actor: key, name: HELD[key][1], item: heldItem(key) }, ...args).handlers).not.toContain('ongoing');
  });
  it('without the table the same texts are not handled by ongoing (the pin is the table)', () => {
    const none = [...args.slice(0, -2), [], endedByTable];
    expect(auditRow({ actor: 'x', name: 'Fiddle', item: packItem('fiddle') }, ...none).handlers).not.toContain('ongoing');
  });
});

// #2382: the reviewed ended-by rows (10, plus #1350 Extract Memory) are handledElsewhere (handler "endedBy" alone: the generic save reader skips them), never a gap and never
// offered twice. The offered count only counts rows with a `family`, so these rows leave MIN_OFFERED_COUNT as it is. The Omox's Smother is a grab-save row.
describe('the reviewed ended-by rows (#2382)', () => {
  const args = [proseEntries, undyingTable, eventTable, triggerTable, nearbyTable, riderTable, drainTable, chooseOneTable, markedTable, checkTable, possessionTable, gatedTable, castTable, grabSaveTable, initiativeActionTable, wordTable, areaDegreeTable, soulTable, ongoingTable, endedByTable];
  const ROWS = ['hair', 'ravenous', 'amber', 'chalk', 'choke', 'cookware', 'silverware', 'web', 'hydraulic', 'rootbound', 'extract'];
  it('every shipped row, read from its real pack text, audits as handledElsewhere by endedBy alone', () => {
    for (const key of ROWS) {
      const row = auditRow({ actor: key, name: ENDED_SOURCES[key][1], item: endedPackItem(key) }, ...args);
      expect([key, row.family, row.shape, row.handlers]).toEqual([key, null, 'handledElsewhere', ['endedBy']]);
    }
    expect(ROWS).toHaveLength(endedByTable.length);
  });
  it('the Korred and the two swarm golden rows are handledElsewhere by endedBy', () => {
    const rows = golden.rows.filter((r) => ['Hair Snare', 'Stick a Fork in It'].includes(r.ability));
    expect(rows).toHaveLength(3);
    for (const r of rows) expect([r.ability, r.family, r.shape, r.handlers]).toEqual([r.ability, null, 'handledElsewhere', ['endedBy']]);
  });
  it('without the table the same texts are not handled by endedBy (the pin is the table)', () => {
    const none = [...args.slice(0, -1), []];
    expect(auditRow({ actor: 'x', name: 'Hair Snare', item: endedPackItem('hair') }, ...none).handlers ?? []).not.toContain('endedBy');
  });
});
