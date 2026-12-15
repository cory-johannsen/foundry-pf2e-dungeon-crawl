# Conditions ended by Escape or Interact (#2382)

Refs #2382, #1613, stays open as the tracker. Left out of #1613 (`docs/superpowers/specs/2026-12-12-save-remainder-umbrella-design.md`, appendix class F). Texts are from pf2e 8.7.2.

**Builds on:** the web model in `scripts/flash-web.mjs` (`escapeWebCandidates`, `executeEscapeWeb`, `onEscapeMessage`, with `scripts/mist-escape.mjs`), #915's save and degree engine, #2371's Smothering Grasp machinery, #2368's `lastStrike` requirement and the breath machinery in `scripts/save-outcome-effects.mjs`.

## Problem

Class F of #1613 is 10 abilities that hold a condition on the victim until it Escapes or takes Interact actions. The module models Escape for one ability (the Ether Spider's web) and has no way to count Interact actions, which the module cannot observe a player taking.

## Approaches

A small "ended by" record on the effect, with AI candidates and a GM button for a player's Interacts (chosen). AI-only with the GM counting by hand, and skipping the Interact-based abilities for now, were rejected.

## Design

1. **Scope.** The 10 abilities, as reviewed entries pinned by `descriptionHash` per distinct text. A changed text disables its entry.
2. **An "ended by" record.** The effect an ability applies carries how it ends: an Escape DC, and/or a number of Interact actions with who may take them (the victim, or the victim and adjacent creatures) and what follows (the condition ends, or a new save at a bonus), and/or a timer (a number of rounds, or until the start of a named creature's next turn).
3. **Escape at a DC.** Hair Snare (Korred, Reflex DC 21, recharge 1d4 rounds): a failure is a -10-foot circumstance penalty to all Speeds until it Escapes or the Korred uses Hair Snare again (the old snare drops); a critical failure is Immobilized on the same terms. Ravenous Earthunholy (Urglid, Reflex DC 30): Restrained with an Escape at DC 30; a creature restrained for 3 rounds is buried 6 feet deep and begins suffocating within 1 minute, which is a GM note because burial and digging out have no model. Amber Strikes (Sorvuth-Ka; requires its previous action to have been a successful Strike against the target, and is free if that was a critical hit): Crystallize is Reflex DC 48 or Immobilized and Off-Guard until it Escapes, and falling if flying. Inject (Fortitude DC 48, Sickened 2, 3 on a critical failure) and Splash (Dazzled until the end of the target's next turn) are chosen by the AI and applied as the text says; the blood's healing counteract and the blood pool are GM notes.
4. **Interact actions.** Cone of Chalk (Living Graffiti, Reflex DC 20, 15-foot cone, recharge 1d4 rounds): Blinded for 1 round or until the victim takes 1 Interact. Viscous Choke (Fuath, once per day, 30 feet, an air-breathing creature, Reflex DC 17): the target must hold its breath to avoid drowning for 1 minute, and 3 Interact actions in total by the victim or adjacent creatures wipe the film away, followed by a new Reflex save at +2. Stick a Fork in It (Animated Cookware and Silverware Swarms, Reflex DC 17): a success gives a -10-foot circumstance penalty to Speeds while it stays in the swarm's space, a failure also prevents Stepping until it leaves, and a critical failure is Immobilized until it Escapes at DC 17 or takes 2 Interact actions.
5. **Timers and one-off conditions.** Web Burst (Ether Spider, 30-foot cone, once per day): Immobilized unless a Reflex DC 22 save, as the ethereal web trap, ended by Escape. Hydraulic Asphyxiation (Merfolk Wavecaller; requires a submerged creature holding its breath within 30 feet): Fortitude DC 18 or Immobilized for 1 round and the loss of 1d4 rounds of air (twice on a critical failure), through the breath machinery. Rootbound (Gathlain Wanderer; requires that it is not flying): Fortitude DC 17 or Grabbed until the start of the gathlain's next turn.
6. **Smother.** The Omox's Smother (Fortitude DC 32) is another entry on #2371's Smothering Grasp machinery: Blinded and holding its breath or suffocating while the creature is grabbed or restrained.
7. **Who acts.** An AI creature carrying the effect gets Escape and Interact candidates on its turn, and an adjacent AI ally can take an Interact toward a count. A player's Escape roll posts to chat, which the module reads as the web does. A player's Interact cannot be seen, so the GM gets a whispered card with a button, "Interact done (n of N)", that counts it, rolls any follow-up save and ends the effect on the last one.
8. **Display.** The card names the save, the condition and how it ends, with the Interact count while it runs.
9. **Left out.** Burial and digging out (Ravenous Earthunholy), the healing counteract and the blood pool (Amber Strikes), and the plural grabbers of the Omox.

## Dependencies

#2371 (the Smother entry) and #2368's `lastStrike` requirement (Amber Strikes).

## Owner-review points

The GM button for a player's Interacts is this spec's design, because the module cannot observe one. Treating the Amber Strikes Inject and Splash riders as GM notes is this spec's call.

## Testing

Each entry is offered only when its requirement is met and a changed text disables it. Save outcomes by degree produce the listed conditions and penalties. An Escape roll ends an Escape-ended effect, an AI creature takes Escape and Interact candidates, a count of Interact actions ends Viscous Choke after 3 (with the +2 save), Cone of Chalk after 1 and the Stick a Fork in It critical failure after 2. The GM button counts a player's Interacts and ends the effect on the last. Timers end Rootbound at the gathlain's next turn start and Hydraulic Asphyxiation after 1 round. Hair Snare's earlier snare drops on reuse. The audit rows move to offered. Fixtures carry the live shape of the effect items (flags, duration) and conditions as well as the compendium shape.

## Architecture impact

A new data table and an "ended by" module: the plan updates the architecture docs.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
