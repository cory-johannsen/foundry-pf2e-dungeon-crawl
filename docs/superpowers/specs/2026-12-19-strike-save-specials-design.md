# Strikes with a save on a hit: Isolating Lash, Shadow Chain, Hat Toss (#2758)

Refs #2758, #2379, #1613, #1574. Builds on #2379's `postHitSave` (`scripts/npc-move-parse.mjs`, `applyPostHitSave` in `scripts/npc-move-trailing.mjs`, `docs/superpowers/specs/2026-12-13-strike-save-on-hit-design.md`), the #1817 immunity flag, #933 `whileCondition` expiry and the detection matrix (`flags.pf2e-dungeon-crawl.detection`, `scripts/stealth-detection.mjs`).

## Problem

Four texts left out of #2379 each need their own mechanism (pf2e 8.7.2). Each is a reviewed entry pinned by `descriptionHash` and action cost; the module models an ability whole or not at all.

## Design

1. **Isolating Lash** (Soul Skelm, Transformed Bremix (9-10); Will DC 29). A melee Strike; the skelm is Off-Guard until the start of its next turn whether or not the Strike hits; on a hit one extra damage die and the target rolls Will. On a failure the target is Invisible, inaudible and imperceptible to its allies for 4 rounds and cannot perceive them: a flagged Invisible condition for 4 rounds plus unnoticed pairs in both directions in the detection matrix, removed with it. Regardless of outcome the creature is immune to Isolating Lash for 24 hours (#1817).
2. **Shadow Chain** (Shadow Giant, Will DC 33; Gruasha, Will DC 30). A spiked chain Strike with 60 ft reach for that Strike only. On a hit the target rolls Will; on a failure it is teleported to an empty space within the giant's normal reach. The module picks the empty adjacent square giving the giant's side the most flanking, falling back to any free adjacent square; with none free the target stays and a note says so. No incapacitation (the text carries none).
3. **Hat Toss** (Millindemalion; Will DC 33; ranged attack +27, 20 ft range increment). The AI picks one of five hats, scored by the target. On a hit the target rolls Will, with a -4 circumstance penalty to the save on a critical hit; on a failure it takes the effect for 1d4+1 rounds rolled then. Befuddling Bowler: Stupefied 2. Bewitching Beret: Fascinated by the millindemalion. Dazzling Deerstalker: Dazzled. Fettering Fedora: -10 ft circumstance penalty to Speeds. Tiring Tricorne: Slowed 1. A target wears one hat at a time (a new hat replaces the old); it ends on expiry, and the hat falls to pieces on a successful save.
4. **Spectral Corruption** (Specter, Poisoning Room Specter) is left out: a failure makes the creature Controlled by the specter and the module cannot take over a creature's turn, so only part could be modelled. The reporter is asked for a ticket for a controlled-creature model.
5. **Display.** Each card names the Strike, the save, the effect and its end; Hat Toss names the hat.

## Owner-review points

The module chooses the Shadow Chain teleport square and the Hat Toss hat (the rules let the creature choose). Isolating Lash imperceptibility is modelled through the detection matrix, not a new condition.

## Testing

Isolating Lash: the extra die only on a hit, Off-Guard on a miss too, a failed save applies Invisible and the detection pairs for 4 rounds, the 24-hour immunity recorded. Shadow Chain: 60 ft reach for that Strike only, a failed save teleports to a valid empty adjacent square, a full ring leaves the target in place. Hat Toss: each hat applies its effect for the rolled duration, a critical hit applies the -4 to the save, a new hat replaces the old, a successful save applies nothing. A changed text disables its entry. Fixtures carry the live shape of the detection flags, effect items and Strike results as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
