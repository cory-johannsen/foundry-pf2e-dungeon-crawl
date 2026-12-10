# NPC drain family: Drink Blood, Drink Essence, Slurp Blood (#1684)

Refs #1684, stays open as the tracker. Capability ticket split from #1586 (`docs/superpowers/specs/2026-12-04-requirement-predicate-screen-design.md`); overlaps #1587 (Drink Blood).

**Depends on:** #1858's requirement predicates (`npcSelfRequirementHolds`), the self-heal path, the existing reach helpers, `scripts/condition-uuid.mjs` (`drained`, `stupefied`).

## Scope

About 39 audit rows. The "drink" shape: Drink Blood (28 creature texts), Drink Essence (9), Slurp Blood (2). Each needs "a Grabbed, Paralyzed, Restrained, Unconscious or willing creature within reach"; the attack is an Athletics check against Fortitude DC if the victim is grabbed and automatic otherwise; the victim gets Drained (Drink Essence also Stupefied) at a stated value; the user regains HP with the excess as temporary HP; a victim already drained gives no healing and the value rises by 1, killing the victim at Drained 5.

Out of scope: Drain Thoughts (the user also views and may alter a memory, which cannot be modeled, so it fails the completeness rule); Drain Qi (see 7); the save-and-damage rows (see 8).

## Approaches

1. **The drink shape as a reviewed table with one executor; other rows classified separately (chosen).**
2. The drink shape only, every other row ticketed up front. Smaller, but leaves rows the save machinery may already cover. Rejected.

## Design

1. **Target and requirement.** An opponent within reach (footprint-aware) that is Grabbed, Paralyzed, Restrained or Unconscious; a willing creature is not targeted. A new `drainTargetInReach` predicate in the #1858 set gates the offer.
2. **The check.** A Grabbed victim: the user rolls Athletics against the victim's Fortitude DC; failure or critical failure applies nothing and the action is spent. The other conditions are automatic.
3. **The drain.**
   - First time: the victim gets the text's condition at its starting value (Drained 1 or 2; Drink Essence Drained 1 and Stupefied 1). The user regains the text's amount (a fixed number, or 10% of maximum HP for Ezio Gaeta) through the self-heal path; the excess becomes temporary HP, never lowering existing temporary HP.
   - Repeat: a victim already holding the condition gives no healing and the value rises by 1. Drink Essence raises whichever of Drained and Stupefied is lower, Drained on a tie.
   - Kill: a victim reaching Drained 5 is killed (a character through the module's death path, an NPC defeated).
   - Slurp Blood: instead of a condition it deals the text's piercing damage, then heals the user the same way (3 or 4 HP).
4. **Table.** `data/npc-drain-abilities.json`, one reviewed entry per creature and ability, pinned by `descriptionHash` and `verifiedText`. Fields: kind (`condition` or `damage`), condition and starting value, heal shape (`fixed` or `percentMax`), and the damage formula. Amounts are cross-checked against the item's `@Damage[N[healing]]`. The victim-side recovery paragraphs (drained drops 1 per week, the Blood Transfusion check) are not benefits to the user and do not block an entry; a text with any other user benefit is left out and listed.
5. **Calls for review.** The Blood Hag's temporary HP lasts 1 hour in the text; the module has no temporary HP expiry, so it lasts until used or the encounter ends. Drink Essence's tie goes to Drained (the text lets the user choose). A failed Athletics check spends the action with no effect.
6. **Code.** A new `scripts/npc-drain.mjs` holds the executor; the `drainTargetInReach` predicate and the table with its audit are the rest. The condition write and death path are existing machinery.
7. **Drain Qi (3 rows).** A victim with qi spells may spend 1 Focus Point to avoid becoming drained. The plan checks whether spell data can identify "qi spells". If it can, Drain Qi is accepted with a prompt to the victim's player; if not, its rows stay unmodeled and listed.
8. **Save-and-damage rows.** Suck Innards, Drain Blood, Blood Drain (21 creature texts), Take Root, Crush Chitin, Smothering Grasp, There There and Mortal Reflection need a Grabbed or Restrained creature and have different effects (a basic Fortitude save with a conditional heal, Drained until healed, death on Drained, an AC penalty, suffocation, a copied mental effect). They go to one follow-up ticket for classification against the save-outcome machinery and stay listed in the audit meanwhile.
9. **Audit.** The drink-shape rows move to modeled; Drain Thoughts, Drain Qi (unless 7 resolves) and the save-and-damage rows stay listed against their follow-up.

## Testing

The predicate holds for each valid condition and fails for a free creature, one out of reach, and a friendly one; a Grabbed victim gets an Athletics check and failure applies nothing, other conditions skip the check; first use gives the right starting values, heal amounts (fixed and 10% of max) and excess as temporary HP without lowering existing temporary HP; repeat gives no healing, +1, and Drink Essence's lesser-value rule; Drained 5 kills a character and defeats an NPC; Slurp Blood damages then heals; the hash pins and audit fixture pass and a new variant fails the audit.

## Architecture impact

A new `scripts/` file; the plan refreshes `docs/architecture.md`.

## Deployment impact

None.
