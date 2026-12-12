# Stoke the Fervent (#1584), with Claim Corpse reported (#1589)

Refs #1584, stays open as the tracker. The `characterLinkedEffect` screen (`docs/superpowers/specs/2026-12-04-character-linked-effect-screen-design.md`) assigned Stoke the Fervent to #1590, whose screen moved it to #1758; #1758 closed without ever naming it, so it is orphaned. Claim Corpse (`selfEffectOutsideGrammar`, #1589) is likewise mapped to #1674 and #1685, whose specs and code never name it. #1585 has nothing left over: its one not-offered ability, Chromatic Aegis, is recorded as never offered (a GM-narrated adventure-ending scene).

**Builds on:** #1758's ally-area buffs (`docs/superpowers/specs/2026-12-10-ally-area-buffs-and-heals-design.md`), #1700's riders and the turn-start hooks the rage family uses. Texts are from pf2e 8.7.2.

## The abilities

- **Stoke the Fervent** (Urdefhan High Tormentor, 2 actions, once per day): "The urdefhan lets out a battle cry, sending itself and its allies into a fanatical frenzy. Each ally that hears the call gains a +4 status bonus to attack rolls and damage rolls, a +2 status bonus to saving throws, and takes a -2 status penalty to AC. Affected allies must use at least one of their actions to Strike each round, if they are able (even if it means attacking an ally, object, or thin air). This lasts for 2d4 rounds." It links "Effect: Stoke the Fervent (High Tormentor)".
- **Stoke the Fervent** (Urdefhan Tormentor, 2 actions, once per day): the same shape, "The tormentor and each ally that hears the call gains a +1 status bonus to attack rolls, damage rolls, and saving throws, and takes a -1 status penalty to AC", for 2d4 rounds.
- **Claim Corpse** (Corpselight, 1 action): "Prerequisites The corpselight is in wisp form and is adjacent to a Medium or Small corpse that hasn't been claimed by a corpselight in the past 24 hours. Effect The corpselight merges with the corpse, causes the corpse to Stand, and regains 3d6 Hit Points." It links "Effect: Claim Corpse - Fleshy" and "Effect: Claim Corpse - Skeletal".

## Approaches

1. **Model Stoke the Fervent, offered only when every hearing ally is AI-controlled; ticket Claim Corpse (chosen).**
2. Ticket both. Safest, but Stoke the Fervent's buff and duration reuse merged machinery. Rejected.

## Design

1. **Two reviewed entries**, pinned by `descriptionHash`, one per text. High Tormentor: +4 status to attack and damage rolls, +2 status to saves, -2 status to AC for the hearing allies. Tormentor: +1 status to attack, damage and saves and -1 status to AC for the tormentor and the hearing allies. Each lasts 2d4 rounds and links its bestiary effect.
2. **Who hears it.** Allies of the urdefhan within earshot, using the "hears" filter #1758 settled for its battle cries. The duration is rolled once and a copy of the effect is placed on each hearing ally with that duration.
3. **The forced Strike.** For an AI-controlled affected creature the turn must include a Strike when one is possible; if no target is in reach it Strikes the nearest creature or space. The AI's turn plan carries this as a requirement while the effect lasts and drops it when the effect ends.
4. **Player characters.** The module cannot force a player to Strike, so the entry is offered only when every ally who would hear the call is AI-controlled; the AI never promises a rule it cannot enforce (**owner-review point**). Buffing player characters without the compulsion would be a partial model and is not offered.
5. **Left out, filed by the reporter.** Claim Corpse: it needs a wisp-form state, a corpse that Stands as a creature and a once-per-24-hours claim on each corpse, which the corpse family and the form tickets do not cover. The audit annotation re-points it from #1674 and #1685 to the new ticket.

## Testing

The High Tormentor's call gives hearing allies +4 to attack and damage, +2 to saves and -2 AC for 2d4 rounds; the Tormentor's gives +1 and -1 to itself and its allies; a changed text disables an entry. An ally out of earshot and a defeated ally are not affected. An affected AI creature's turn includes a Strike when it can, including at an ally when that is the only target, and the requirement ends with the effect. The entry is not offered when any hearing ally is a player character. The audit rows move to offered, `MIN_OFFERED_COUNT` rises, and Claim Corpse stays not offered with its new owner. The ticket stays open as the tracker; a live check has an Urdefhan High Tormentor use Stoke the Fervent with AI allies.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
