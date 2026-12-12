# AI NPC corpse: Consume Flesh once-per-corpse rider wording (#2028)

Refs #2028, stays open as the tracker. Found by the planner while planning #1685.

**Builds on:** #982's once-per-corpse recognizer (`ONCE_PER_CORPSE_RE` in `scripts/npc-self-parse.mjs`) and #1685's corpse family. Texts are from pf2e 8.7.2.

## The problem

The recognizer matches only "It can regain Hit Points from any given corpse only once." (and "It can gain these benefits from any given corpse only once."). The real Consume Flesh items word the same rule in other ways:
- other subjects: "He can…" (Falrok, Pesgahi the Poisoner, Smiler, Augrael), "She can…" (Lyari Zinfeld, both), "They can…" (Skaveling), "The cultist can…" (Canker Cultist), "Nhakazarin can…";
- "HP" for "Hit Points": the Ghoul Crocodile;
- "a given body": the Ghoul Stalker (BB), whose text also has no Requirements block (the "died within the last hour" condition is in the effect prose).

42 items use the exact form and already work (the Ghast Outlaw's missing period does not matter, since the clause still starts at "It can"). The Averill Quint family devours raw fish: no corpse and no once-per-corpse clause.

## Approaches

One sensible way: widen the pattern to the closed set of real wordings and add an audit test that keeps the set honest. Widening to any sentence mentioning "only once" was rejected as too loose.

## Design

1. **The pattern.** `ONCE_PER_CORPSE_RE` and its two strip patterns become one shared pattern: a subject of a few words ending before "can" (It, He, She, They, "The cultist", a name), then "regain Hit Points", "regain HP" or "gain these benefits", then "from any given corpse" (and "from a given body"), then "only once." The meaning (one use per corpse) is unchanged.
2. **Not widened.** The Ghoul Stalker (BB), whose text has no Requirements block, stays unrecognized and is listed in the audit as a different shape. The Averill Quint family has no corpse and stays out.
3. **The audit.** A test walks every real Consume Flesh item in the pf2e 8.7.2 pack data (through the module's pf2e-data helper) and asserts each is either recognized as once-per-corpse or listed by name in an explicit, reasoned LEFT_OUT set (the Ghoul Stalker (BB), the Averill Quint family). The next wording drift then fails the test instead of silently leaving an ability unoffered.
4. **Fixtures.** The new fixtures use the live item shape: description text as the live item holds it (HTML with the same paragraph breaks), as well as the compendium form.
5. **Left out.** A reviewed override for the Ghoul Stalker (BB), whose text has no Requirements block: filed by the reporter on request.

## Testing

Each real wording above is recognized and its rider is stripped from the effect before the heal is read. A similar sentence about something else is not matched. Every real Consume Flesh item is recognized or listed with its reason. The existing corpse-parse tests stay green. After merge the ticket goes to `verification`: a live Ghoul Crocodile offered Consume Flesh next to a fresh corpse, then not offered a second time on the same corpse.

## Architecture impact

None: one file edited.

## Deployment impact

A `scripts/` change, so a world reload after the update; no restart.
