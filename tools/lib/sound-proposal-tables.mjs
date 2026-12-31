// #4403: per-pack folder-keyword tables for the sound proposer: { <moduleId>: { <slotKey>: [<folder keyword>, ...] } }.
// Keywords are matched case-insensitively against the decoded folder path with `_ - .` and spaces folded to one space.
// Data only: each pack's run adds its own entry (see docs/sound-override-runbook.md).

// psfx (Task 7 step 1): the folders `SHORTLIST` (scripts/sound-slots.mjs) already offers per slot, each checked against the installed pack's folder list (names only).
// A slot with no psfx folder is left out; the proposer's name patterns still decide per file.
const psfx = {
  strikeHitSlashing: ["impacts/slashing","weapon-attacks/sword"],
  strikeHitPiercing: ["weapon-attacks/spear"],
  strikeHitThrown: ["weapon-attacks/spear"],
  strikeHitBludgeoning: ["impacts/bludgeoning"],
  strikeHitBow: ["ranged-weapons/longbow"],
  doorOpen: ["doors/clean"],
  doorLock: ["doors/clean"],
  doorUnlock: ["doors/clean"],
  heal: ["1st-level-spells/cure-wounds"],
  reactionUsed: ["weapon-swooshes/light"],
  strikeSneakAttack: ["weapon-attacks/sword","impacts/slashing"],
  reactionShieldBlock: ["impacts/bludgeoning"],
  reactionReactiveStrike: ["weapon-attacks/sword"],
  spellHitFire: ["cantrips/fire-bolt","1st-level-spells/burning-hands","3rd-level-spells/fireball","casting/fire"],
  spellMissFire: ["cantrips/fire-bolt","1st-level-spells/burning-hands","3rd-level-spells/fireball","casting/fire"],
  spellHitCold: ["cantrips/ray-of-frost","cantrips/chill-touch","5th-level-spells/cone-of-cold"],
  spellMissCold: ["cantrips/ray-of-frost","cantrips/chill-touch","5th-level-spells/cone-of-cold"],
  spellHitElectricity: ["cantrips/shocking-grasp","3rd-level-spells/call-lightning"],
  spellMissElectricity: ["cantrips/shocking-grasp","3rd-level-spells/call-lightning","weapon-swooshes/lightning"],
  spellHitAcid: ["cantrips/acid-splash"],
  spellMissAcid: ["cantrips/acid-splash"],
  spellHitForce: ["1st-level-spells/magic-missile","cantrips/eldritch-blast"],
  spellMissForce: ["1st-level-spells/magic-missile","cantrips/eldritch-blast"],
  spellHitSonic: ["cantrips/thunderclap"],
  spellMissSonic: ["cantrips/thunderclap"],
  spellHitMental: ["cantrips/mind-sliver","1st-level-spells/dissonant-whispers"],
  spellMissMental: ["cantrips/mind-sliver","1st-level-spells/dissonant-whispers"],
  spellHitPoison: ["cantrips/poison-spray"],
  spellMissPoison: ["cantrips/poison-spray"],
  spellHitVoid: ["cantrips/toll-the-dead","1st-level-spells/arms-of-hadar"],
  spellMissVoid: ["cantrips/toll-the-dead","1st-level-spells/arms-of-hadar","weapon-swooshes/necrotic"],
  spellHitVitality: ["cantrips/sacred-flame","class-features/divine-smite"],
  spellMissVitality: ["cantrips/sacred-flame","class-features/divine-smite"],
  "condition.quickened": ["conditions/boon"],
  "condition.invisible": ["conditions/boon"],
  "condition.helpful": ["conditions/boon"],
  "condition.friendly": ["conditions/boon"],
  "condition.concealed": ["conditions/boon"],
  "condition.blinded": ["conditions/generic-layers"],
  "condition.deafened": ["conditions/generic-layers"],
  "condition.dazzled": ["conditions/generic-layers"],
  "condition.confused": ["conditions/generic-layers"],
  "condition.slowed": ["conditions/generic-layers"],
  "condition.stunned": ["conditions/generic-layers"],
  "condition.stupefied": ["conditions/generic-layers"],
  "condition.sickened": ["conditions/generic-layers"],
  "condition.fatigued": ["conditions/generic-layers"],
  "condition.enfeebled": ["conditions/generic-layers"],
  "condition.clumsy": ["conditions/generic-layers"],
  "condition.drained": ["conditions/generic-layers"],
  "condition.frightened": ["conditions/generic-layers"],
  strikeHitCrossbow: ["ranged-weapons/longbow"],
};

// gAudioBundle-1 (#4404 Step 1 of 5): a general sound-effects collection (ambiences, vehicles, foley, UI), so only the five libraries `SHORTLIST` already
// offers for a slot are mapped, each present in the verifier's names-only listing of the installed pack (#4404). Nothing is stretched to other libraries.
const gAudioBundle1 = {
  strikeHitSlashing: ["src/Bloodbath"],
  strikeHitPiercing: ["src/Bloodbath"],
  strikeCriticalHit: ["src/Bloodbath"],
  creatureDeath: ["src/6monsters"],
  strikeMiss: ["src/Airy Whooshes"],
  spellMiss: ["src/Airy Whooshes"],
  reactionUsed: ["src/Airy Whooshes"],
  spellHitVoid: ["src/Breathing In Hell"],
  spellMissVoid: ["src/Breathing In Hell"],
  trapTrigger: ["src/Alarms"],
};

// gAudioBundle-2 (#4405 Step 1 of 5): a general sound-effects collection (308 libraries: vehicles, ambiences, guns, foley, UI), so only libraries whose NAME matches the slot are mapped, each a
// folder `SHORTLIST` already offers for that slot and each present in the verifier's names-only listing of the installed pack (#4405). Left out on purpose, as too generic to be clearly right for a
// slot: "Impacts" (thrown, bludgeoning, force, sonic), "Elemental" and "Energy" (acid, force, generic spell hit), "Dark Materials" for piercing, "Ethereal Breaths" for mental. The proposer's name
// patterns still decide per file and the owner reviews every mark.
const gAudioBundle2 = {
  strikeHitBludgeoning: ["src/Hand To Hand Combat Body Hits and Vocal Excursions"],
  strikeCriticalHit: ["src/Gore"],
  strikeBlocked: ["src/Heavy Metal Impact Sound Effects"],
  doorOpen: ["src/Doors", "src/Creepy Door"],
  doorLock: ["src/Doors"],
  doorUnlock: ["src/Doors"],
  creatureDeath: ["src/Creatures Zone"],
  trapTrigger: ["src/Electro Mechanics Toolkit", "src/Elements Gears"],
  spellHitFire: ["src/Fire", "src/Explosion Sound Pack"],
  spellMissFire: ["src/Fire", "src/Explosion Sound Pack"],
  spellHitCold: ["src/Ice", "src/Elements Ice", "src/Elements Glacier Ice", "src/Elements Ice And Snow"],
  spellMissCold: ["src/Ice", "src/Elements Ice", "src/Elements Glacier Ice", "src/Elements Ice And Snow"],
  spellHitElectricity: ["src/Electricity High Voltage", "src/Electric Magnetic"],
  spellMissElectricity: ["src/Electricity High Voltage", "src/Electric Magnetic"],
  spellHitAcid: ["src/Hydrology Bubbles And Splashes"],
  spellMissAcid: ["src/Hydrology Bubbles And Splashes"],
  spellHitVoid: ["src/Ghosts", "src/Dark Materials"],
  spellMissVoid: ["src/Ghosts", "src/Dark Materials"],
};

// #4406: gAudioBundle-3. Only folders the verifier's names-only listing shows whose name plainly fits the slot, each already offered by `SHORTLIST` for it. Left out on purpose, as too generic or not clearly
// right: "Magic Spells, Buffs And Attacks" (one library for every element, buffs included), "Power Accents", "Organic Lifeform Textures", "Melee" (any weapon), "Nocked" (not clearly a crossbow). The proposer's
// name patterns still decide per file and the owner reviews every mark.
const gAudioBundle3 = {
  strikeHitBludgeoning: ["src/Punch Sound Pack"],
  strikeCriticalHit: ["src/Punch Sound Pack"],
  strikeBlocked: ["src/Medieval Armor And Impacts"],
  doorLock: ["src/Locks And Keys", "src/Latchlocker"],
  doorUnlock: ["src/Locks And Keys", "src/Latchlocker"],
  creatureDeath: ["src/Monsters"],
  trapTrigger: ["src/Mechanism"],
  spellHitMental: ["src/Mental Strain"],
  spellMissMental: ["src/Mental Strain"],
};

// #4407 (Step 1 of 5): gAudioBundle-4, 243 libraries (vehicles, sci-fi, trailers, ambiences, foley, UI). Only folders the verifier's names-only listing shows whose name plainly fits the slot, each already offered by
// `SHORTLIST` for it: "Scream" (creature death) and "Whooshes" (a strike miss). Left out on purpose, as too generic or not clearly right: "Sorcery" (offered for electricity, acid, void and any spell hit, one library
// for all), "Trailer Hits And Impacts" (any impact: critical hit, sonic), "Ui Mechanical" (interface clicks, not a trap), "Squeaks And Creaks" (any squeak, not only a door) and "Tools And Wood" (not a lock). The
// proposer's name patterns still decide per file and the owner reviews every mark.
const gAudioBundle4 = {
  creatureDeath: ["src/Scream"],
  strikeMiss: ["src/Whooshes"],
};

export const PACK_TABLES = { psfx, "gAudioBundle-1": gAudioBundle1, "gAudioBundle-2": gAudioBundle2, "gAudioBundle-3": gAudioBundle3, "gAudioBundle-4": gAudioBundle4 };
