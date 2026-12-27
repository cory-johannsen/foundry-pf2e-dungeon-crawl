// #3289: lines in scripts/ that read `.disposition` or call `forceIdOf(` without being a "which side is this creature on" question
// about a combatant that might be controlled (#2965). A matched line is exempt when it is in `file` and contains `includes`.
// Anything else must go through sameSideAs / combatantOpponents / areHostile / sideCombatant (a controlled creature fights for its
// controller). Each entry carries its reason.
export const SIDE_ALLOWLIST = [
  // Writes of a token's own disposition, not reads of a side.
  { file: "foundry-api.mjs", includes: "disposition", reason: "sets a token's disposition when a token or prototype is created" },
  { file: "force-allied.mjs", includes: "disposition", reason: "edits the allied-force flag and the tokens' own stored dispositions" },
  { file: "force-allied.mjs", includes: "forceIdOf", reason: "prose naming the force-id reader" },
  { file: "force-hostility.mjs", includes: "forceIdOf", reason: "the force model's own bodies: sameSide (the body of sameSideAs), areHostile and the grudge helpers route through sideCombatant before reading it" },
  { file: "force-hostility.mjs", includes: "disposition", reason: "forceIdOf's own body (a force of the party reads token disposition) and its prose" },
  { file: "force-loot.mjs", includes: "forceIdOf(c) === id", reason: "groups corpses and loot by the force the creature belongs to, not by side in a fight" },
  // The helper bodies themselves, already on sideCombatant.
  { file: "combat-primitives.mjs", includes: "forceIdOf(sideCombatant(combat, c)) === forceIdOf(side)", reason: "combatantAllies body, already on sideCombatant" },
  { file: "combat-primitives.mjs", includes: "const mySide = side.token?.disposition", reason: "combatantAllies body, `side` is sideCombatant(combat, combatant)" },
  { file: "combat-primitives.mjs", includes: "sideCombatant(combat, c).token?.disposition === mySide", reason: "combatantAllies body, already on sideCombatant" },
  { file: "combat-primitives.mjs", includes: "forceIdOf(a) === forceIdOf(b)", reason: "sameSideAs body: a and b are already sideCombatant results" },
  { file: "combat-primitives.mjs", includes: "a.token?.disposition === b.token?.disposition", reason: "sameSideAs body: a and b are already sideCombatant results" },
  { file: "combat-leaves.mjs", includes: "sideCombatant(combat, combatant).token?.disposition", reason: "combatantOpponents body, already on sideCombatant" },
  { file: "combat-leaves.mjs", includes: "sideCombatant(combat, c).token?.disposition !== mySide", reason: "combatantOpponents body, already on sideCombatant" },
  // Not side questions about a possibly controlled creature.
  { file: "combat-leaves.mjs", includes: "c.token?.disposition === -1 ? groups.hostile", reason: "combatSideStatus decides when the fight is over from each creature's OWN token: a party member held by an enemy still keeps the fight open, so routing it through the controller would end the fight on a creature that is still standing" },
  { file: "combat-base-reactions.mjs", includes: "c.token?.disposition === -1,", reason: "which defeated creatures are monsters that leave XP and a corpse (what the creature is, not whose side it fights on): a dominated monster the party slays is still a defeated hostile" },
  { file: "combat-leaves-2.mjs", includes: "struck.token.disposition !== user.token.disposition", reason: "the fallback when the caller passes no combat: with no combat there is no controlled record to read" },
  // Lines that read the side through sideCombatant / the side helper (one reading of a side, not a direct comparison).
  { file: "controlled-creature.mjs", includes: "sideCombatant(combat, found)", reason: "sideTokenDisposition body: reads the disposition of the resolved side combatant" },
  { file: "module.mjs", includes: "sideTokenDisposition(game.combat", reason: "the prose-zone dispositionOf: the scene token's own value is only the fallback for a token with no combatant" },
  { file: "technology-control.mjs", includes: "sideCombatant(combat, c)", reason: "fallback opponents read the side combatant's disposition" },
  { file: "aura-linked-save.mjs", includes: "side?.token?.disposition", reason: "dispositionOf reads the disposition of the side combatant it just resolved" },
  { file: "combat-leaves-2.mjs", includes: "const theirs = token.disposition", reason: "checkHealPool: a hazard token is not a combatant and is never controlled" },
  { file: "combat-leaves-2.mjs", includes: "sideCombatant(combat, combatant)", reason: "checkHealPool's hazard-token side reads the side combatant" },
  { file: "combat-leaves-2.mjs", includes: "sideCombatant(combat, c).token.disposition !== 0", reason: "trampleParties reads whether the side is neutral through sideCombatant" },
  { file: "combat-leaves-4.mjs", includes: "sideCombatant(combat, c).token?.disposition", reason: "applyDetection reads the side through sideCombatant" },
  { file: "combat-leaves.mjs", includes: "sideCombatant(combat, c).token.disposition", reason: "reportMoveOverlap diagnostic payload carries the side's disposition" },
  { file: "combat-leaves.mjs", includes: "sideCombatant(combat, combatant).token.disposition", reason: "reportMoveOverlap diagnostic payload carries the side's disposition" },
  { file: "combat-base-reactions.mjs", includes: "sideCombatant(combat, combatant).token?.disposition", reason: "a summoned creature is spawned on its summoner's side" },
  { file: "united-companions.mjs", includes: "t.disposition === lord.disposition", reason: "auto-pair reads SCENE tokens before any combat side exists (the companion need not be a combatant); the GM control is the way to pair across sides" },
  { file: "hazard-part-placement.mjs", includes: "disposition: anchorToken.disposition ?? obj.disposition", reason: "a new hazard part token copies its anchor token's own disposition into the token data it creates; nothing compares sides" },
];
