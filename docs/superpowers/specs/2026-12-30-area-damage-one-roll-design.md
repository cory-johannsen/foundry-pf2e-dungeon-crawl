# One damage roll per area cast or trigger (#4485)

Refs #4485, #4431, #4393. Stays open as the tracker.

## Intent

Some area abilities roll their damage once PER CREATURE instead of once for the cast. Seen live (verifier, v0.134.794): two segments of one troop took 5 and 9 from the same area roll. The owner decided (2026-12-30) the rule below; this spec applies it.

## The rules question and the owner's decision

Read on Archives of Nethys (Player Core, Remaster; read through the research agent, not checked against the printed book):

- Damage Rolls (p. 406) does not mention areas; it says only that you roll the damage normally and then halve or double it.
- Basic saving throws (p. 400): each creature takes none, half, full or double "the listed damage", whatever caused the save; it does not say whether that damage is one roll or one per creature.
- Area (p. 428) and Ranges, Areas, and Targets (p. 300): an area affects every creature in it; nothing on damage rolls.
- Where designers wanted one roll for several targets they wrote it out: Chain Lightning ("Roll the damage only once, and apply it to each target"), Chain Infusion, Impossible Volley, Heaven Rains an Ending, Swipe. There is no general sentence.

So the text is silent: the ruling is a call, approved by the owner on 2026-12-30: **one damage roll per cast or trigger, with each creature's saving throw, halving or doubling, and resistances and weaknesses applied separately.** It matches the module's own shared routes (`rollSharedDamageAndSaves`, Blood Spray); the per-creature routes are the odd ones out.

## Goals / non-goals

- Goals: every route that deals area damage from ONE cast or trigger rolls once and applies that roll to each creature through its own save and IWR.
- Non-goals: routes where each creature triggers its own occurrence; any change to the shared routes; changing the save, DC, condition or sound behaviour.

## Scope

1. `unleash-psyche.mjs` (~118-126): a new `DamageRoll` is built inside the per-target loop, after each target's save. Roll once before the loop and use that roll for every target that takes full damage.
2. `castAreaSpellAndApplySaves` (`castAreaSpellAndApplySavesMarked`, `combat-npc-abilities.mjs` ~402): per target it calls `spell.rollDamage({ target, outcome, createMessage: true })`. Roll the spell's damage once per cast (one chat message), then apply that roll per target with its outcome (the same `.alter` technique `rollSharedDamageAndSaves` and the tier-scaling area cast already use). The plan names the seam; `shapeDamageRoll` (#2163) and `applyBasicSaveDamage` stay per target.
3. The sweep: the plan greps for every other per-target damage roll inside one cast (the tier-scaling area cast `castDualAreaAndApply` and its siblings, `applyNpcFoeAreaDamage`) and lists each with a decision; a route found per-creature is changed under this ruling.
4. Not changed, recorded here as correct: `npc-aura-save.mjs` (~248) end-of-turn aura saves. Each creature that ends its turn in the aura triggers its own save at its own turn end, so those are separate occurrences and per-creature rolls stay. The ticket lists this route; it is correct as it is.
5. Troops: every segment hit by one cast shares that cast's roll and each segment saves separately (#4393). Segments of a troop share the base actor's id, so a test uses a troop.

## Approaches

1. Chosen: one roll per cast, applied per creature (above).
2. Rejected: keep per-creature rolls for NPC abilities. It contradicts the module's own shared routes and nothing in the text supports a separate monster rule.

## Tests (written first, live-shape fixtures)

- Two creatures with different save degrees from one cast get the same underlying roll, each with its own halving, doubling and resistances.
- Troop segments of one troop share the roll and save separately.
- Unleash Psyche: one roll for the emanation; a creature that saves successfully takes none; no roll when nobody takes full damage is not an error.
- The aura end-of-turn route still rolls per creature (pinned).
- One chat damage message per area cast.

## Calls of mine (for the owner to check)

- A cast with nobody failing still rolls once; the roll's chat message is the spell's own card (no change for the no-target case).
- The sweep in item 3 is the plan's job; the spec's rule decides each route it finds.

## Architecture impact

None.

## Deployment impact

Code module only: the release job bumps the version; a Foundry reload picks it up. No container or host change.
