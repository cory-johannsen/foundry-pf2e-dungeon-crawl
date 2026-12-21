# Marshal stances as reviewed check entries (#3215)

Refs #3215, stays open as the tracker. Found by worker-1's #3147 audit (PR #3204). On the #1574 list.

## Intent

Devrin's Cunning Stance and Strategist Stance (archetype/marshal, 1 action, level 4,
stance trait) have no `system.selfEffect`, so the AI vocabulary (`combat-leaves-4.mjs`
reads `selfEffect.uuid`) never sees them.

## Can a link be derived?

By name, yes: each description holds
`@UUID[Compendium.pf2e.feat-effects.Item.Stance: <name>]`. It should not be, because a
`selfEffect` link means "use the action and the effect applies". Both actions are
check-then-effect (pf2e 8.7.2 text):

- Devrin's Cunning Stance: attempt a Deception check; "The DC is usually a
  standard-difficulty DC of your level".
- Strategist Stance: attempt a Society or Warfare Lore check, same DC rule.
- Critical success: the marshal's aura increases to a 20-foot emanation and the stance
  effect applies. Success: as critical success, but the aura's size does not increase.
  Failure: you fail to enter the stance. Critical failure: you fail to enter it and cannot
  take this action again for 1 minute.

A plain link would grant the stance with no check, and the effect's ChoiceSet (aura
radius: critical success 20, success 15) would have no way to be set. That is a rules
deviation, so no link is derived.

## Approaches

1. Derive the `selfEffect` link by name. Rejected: no check, no degrees, no lockout.
2. Leave both out with a reason. Rejected: the shape is expressible with a small extension.
3. Two reviewed entries in the check family (`data/npc-check-abilities.json`, #1761),
   extended for a self check. **Chosen.**

## Design

- The family already expresses a skill check, per-degree outcomes, a granted compendium
  effect with a preset ChoiceSet (`grantEffect`, "preset sets its ChoiceSet") and a timed
  lockout (`recordNpcAbilityExpiry`). It lacks two things:
  1. `targets.mode: "self"` (today: one foe, the best two, an area; all compared with foes'
     defences). A self entry has no target defence; the DC comes from the check itself.
  2. A DC kind `levelStandard`: the standard-difficulty DC of the creature's level (GM Core
     DCs by level). The pack's inline `dc:@self.level` would give a DC equal to the level
     number, contradicting the prose; the prose is the rule. The plan reads the GM Core table
     and compares it with `SIMPLE_DC_BY_LEVEL` in `skill-challenge-mechanics.mjs`; if that
     is a different table, a separate one is added.
- Two hash-pinned entries (`descriptionHash` of the feat text, whole-or-nothing):
  - Devrin's Cunning Stance: skill Deception.
  - Strategist Stance: the better modifier of Society and Warfare Lore (the player chooses
    which, so the better one is exactly the rule, not an approximation).
  - Outcomes for each: critical success grants the stance effect with preset 20; success
    with preset 15; failure none; critical failure the one-minute lockout.
- `validateCheckTable` accepts the new mode and DC kind; any other combination is rejected.
- The existing stance guard swaps this stance with another.
- Riders not modelled, listed in each entry's note, and ticketed through the reporter after
  this merges (a single ticket): Devrin's Cunning, an enemy struck off-guard cannot use
  reactions until its next turn; Strategist, a successful Recall Knowledge about an enemy
  makes it off-guard to the next attack by you or an ally in the aura (once per turn).
  The +1 status bonuses come from the linked effects.

## Live data shape

Feats are `feat` items with `system.selfEffect` null; the stance effects are
`feat-effects` items with one ChoiceSet whose values are numbers (20, 15), flag
`auraRadius`, and an Aura rule. Fixtures give a live NPC actor holding the feat and the
real effect uuids, alongside the compendium shape, with number-valued presets.

## Left to the builder

Entry `reviewer` text; the exact lockout record key; the DC table location.

## Architecture impact

None (a mode and a DC kind in an existing module and table; no new imports).

## Deployment impact

World reload; no containers or hosts.
