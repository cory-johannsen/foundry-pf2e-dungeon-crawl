# Terrifying Charge: a Stride-and-Strike with a Demoralize rider (#2691)

Refs #2691, #2159, #1574. Builds on `scripts/npc-move-parse.mjs` (#1898 reviewed rider texts), `scripts/reposition-bonus-strides.mjs`, and the AI Demoralize path (`SKILL_ACTIONS.demoralize` in `scripts/agent-candidates.mjs`, `immuneToDemoralize`, `getDemoralizeImmunityUntil`).

## Problem

Terrifying Charge (skeletal giant, skeletal cyclops, lesser skeletal cyclops, bone gladiator, bloody beetle exoskeleton; pf2e 8.7.2): "The giant Strides and makes a horns Strike with a +4 circumstance bonus to damage. If the Strike hits, the giant attempts to Demoralize the target." The move parser reads the first sentence but rejects the second, so the ability stays off. The lesser skeletal cyclops has +2 and a claw. Wording differs slightly between creatures.

## Design

1. **Reviewed texts.** As #1898 does, the texts whose second sentence is read are pinned by `descriptionHash` plus action cost, one entry per distinct text (five across the creatures above). A changed or unlisted text stays unparsed.
2. **Rider `onHitDemoralize`.** The plan carries `strideStrikes.onHit = { demoralize: true }`, valid only with a Strike and only in the reviewed texts.
3. **Execution.** After the Strike, if it hit (hit or critical hit), the creature attempts Demoralize on the target through the existing AI Demoralize path, which holds the real rule: Intimidation against the target's Will DC, target within 30 ft and able to hear or see; success Frightened 1, critical success Frightened 2; the target is then immune for 10 minutes; an already-immune target is skipped. It costs no action. A miss attempts nothing.
4. **Offering.** Through the existing bonus Stride-and-Strike entries (`reposition-bonus-strides.mjs`); no planner change beyond the rider flag.
5. **Display.** The card gains a line for the Demoralize result, "already immune", or "no Demoralize: missed".
6. **Left out.** Any Strides-and-Strikes text whose second sentence is not Demoralize, and any creature whose text differs from the five reviewed (reporter ticket if wanted).

## Owner-review points

A creature with no Intimidation skill uses its Charisma modifier (untrained). The plan checks what the existing path does and records it.

## Testing

Each of the five reviewed texts parses to the rider; a changed text does not. A hit attempts Demoralize and a miss does not; an immune target is skipped; success and critical success apply Frightened 1 and 2 and start the immunity window; a target out of range or unable to see or hear gets no Demoralize; the damage bonus still applies. Fixtures carry the live shape of the plan, the Strike result and the immunity record as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes: a world reload after the update.
