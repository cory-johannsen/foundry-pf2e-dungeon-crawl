# Gunslinger misfire feats: Risky Reload, Final Shot, Scatter Blast (#1876)

Refs #1876, stays open as the tracker. Cut from #1390's first slice (`docs/superpowers/plans/2026-12-09-gunslinger-firearm-state.md`); parent #997.

**Builds on:** #1390's firearm state (`scripts/firearm-state.mjs`: the reviewed `GUNSLINGER_FEATS` table, `reloadCost`, `findReloadAmmo`, the Reload candidates), the durability helpers (`scripts/equipment-damage.mjs`, #979) and the burst and save appliers the Strike and area code already use. Texts are from pf2e 8.7.2.

## The feats

- **Risky Reload** (level 2, flourish, 1 action): "Interact to reload a firearm, then make a Strike with that firearm. If the Strike fails, the firearm misfires."
- **Final Shot** (level 18, 3 actions; requires an unloaded firearm): "Interact to reload, expending three doses of black powder in addition to your normal black powder or ammunition, then Strike with your firearm against a creature within the weapon's first range increment. If you roll a success, the attack is instead a critical success, but if you roll a failure, the weapon misfires. Regardless of your roll, after the attack you're Off-Guard until the start of your next turn and Stunned 1."
- **Scatter Blast** (level 6, 2 actions; requires a loaded firearm with the scatter trait): the range increment and the scatter radius each increase by 20 feet. A failure misfires without the other critical failure effects; a critical failure misfires and the firearm explodes: it becomes broken and deals its normal weapon damage (including fundamental and property runes) to all creatures in a 20-foot burst centred on the firearm, with a basic Reflex save against the Gunslinger's class DC.
- **Trick Shot** (level 10, 2 actions): a Strike at an object near the target against an easy DC for the level, with GM-judged effects. Left out (below).

## Finding

The module has no misfire handling. The base misfire rule text is not in the 8.7.2 data (only Cobbled's "DC 5 flat check" and the Big Boom Gun's critical failure are), and the system does not automate it. The base rule is the Misfires section of Classic Firearms, Guns & Gears (Remastered) pg. 150 (https://2e.aonprd.com/Rules.aspx?ID=1649), read on 2026-12-12 (the source site limits quotation, so the owner confirms the exact wording before it is pinned): a misfire **jams** the firearm; the attack is an automatic critical failure; the Gunslinger must use an Interact action to clear the jam before reloading and firing again; when a misfire comes from an attack it retroactively makes the attack a critical failure; a firearm last fired the previous day or earlier and not cleaned since needs a DC 5 flat check before the attack, and a cleaning hour removes that check until the next day. The page says nothing about a misfire breaking or destroying the firearm. Scatter Blast's explosion breaks the firearm by the feat's own text, not by the misfire rule. `scripts/equipment-damage.mjs` models a broken item through hit points, which Scatter Blast's explosion uses. Trick Shot needs objects on the battlefield, a different gap.

## Approaches

1. **Three feats on one shared misfire rule; Trick Shot left out (chosen).**
2. Risky Reload and Final Shot only, Scatter Blast waiting for the explosion machinery. Smaller, but Scatter Blast is the feat that exercises the explosion half. Rejected.

## Design

1. **The shared misfire rule.** One pure function, `misfireOutcome`, decides what a misfire does to the firearm. The rule's wording is an **owner-review point**: it is not in the 8.7.2 data, the source is the Misfires section cited above, and until the owner confirms the exact wording and the plan pins it none of the three entries is offered. A misfire **jams** the firearm and makes the attack an automatic critical failure (when it comes from an attack, retroactively). The jam is a flag on the weapon; a jammed firearm cannot be reloaded or fired, and a one-action Interact candidate clears it (the AI would otherwise never use the weapon again). The base rule's DC 5 flat check for a firearm not cleaned since the day before, and cleaning, are not modelled (the module has no firearm-maintenance state); that is left to a ticket the reporter files. The feats' misfires are direct and need no flat check.
2. **Risky Reload.** A reviewed entry pinned by `descriptionHash`. Requires a wielded firearm and a target in range. The reload runs first, spending ammunition as Reload does, then the Strike. A failure or critical failure applies the misfire rule.
3. **Final Shot.** Requires an unloaded firearm, black powder and a target in the first range increment. It spends three extra doses of black powder on top of the normal reload. A success becomes a critical success; a failure applies the misfire rule; Off-Guard until the start of the next turn and Stunned 1 are applied whatever the roll. Not offered unless the three extra doses exist.
4. **Scatter Blast.** Range increment and scatter radius each grow by 20 feet for the Strike. A failure applies the misfire rule alone. A critical failure applies it and the explosion: the firearm becomes broken and every creature in a 20-foot burst centred on it, the Gunslinger and allies included, takes the weapon's normal damage with a basic Reflex save against the class DC. The explosion uses the existing burst and save appliers; the plan confirms how the module finds creatures in a burst centred on a token.
5. **Candidates.** All three go through the ordinary Gunslinger candidate path. The AI is told that each misfires on a failure; the plan keeps the explosion out of any scoring.
6. **Left out, filed by the reporter.** Trick Shot, with the reason in the audit fixture.

## Testing

With the rule text unpinned no entry is offered; once pinned, a misfire jams the firearm and makes the attack an automatic critical failure, a jammed firearm cannot be reloaded or fired, and an Interact clears the jam. Risky Reload: reload then Strike, a failure or critical failure misfires, a success does not. Final Shot: three extra doses are spent, a success becomes a critical success, a failure misfires, Off-Guard and Stunned 1 apply whatever the roll, missing doses means no entry. Scatter Blast: range and radius grow by 20 feet, a failure misfires, a critical failure also explodes with a basic Reflex save for each creature in the burst including the Gunslinger and allies. A changed text disables an entry; the audit fixture lists Trick Shot with its reason; existing Gunslinger and reload tests still pass. After merge the ticket goes to `verification`: a live AI gunslinger using each feat, and a forced failed roll to see the misfire.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` changes, so a world reload after the update; no restart.
