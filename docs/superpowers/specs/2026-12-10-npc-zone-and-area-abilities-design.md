# NPC zone, area, hazard, construct and swarm abilities (#1762)

Refs #1762, stays open as the tracker. Capability ticket from the #1590 screen (unmodeledTarget gap, group F).

**Builds on:** #984 (`scripts/prose-zones.mjs`, `createZone` entries in `data/npc-prose-abilities.json`), #1758 (`docs/superpowers/specs/2026-12-10-ally-area-buffs-and-heals-design.md`, its reviewed table and shared area application), `scripts/terrain-modes.mjs` (`difficultExtra`).

## Scope

The ticket's six abilities: Sanguine Rain, Conductive Downpour, Scraping Clamor, Catchy Slogan, Technology Control, Chaotic Spawning.

- **Built here:** Conductive Downpour (zone) and Scraping Clamor (area buff).
- **Left out by the completeness rule, listed in the audit:** Sanguine Rain. Its concealment between creatures in the area and its lock on ending persistent bleed cannot be expressed; building only the fast healing would give foes a partial ability.
- **Ticketed separately:** Sanguine Rain's relational zone effects, Catchy Slogan and Technology Control (hazards and constructs), Chaotic Spawning (swarm size change and a one-action Quickened restriction).

## Approaches

1. **Zone creature effect synced on enter and exit, plus a terrain extension (chosen).**
2. Apply the effect once to whoever is inside at creation. Wrong when creatures walk in or out. Rejected.
3. Leave Conductive Downpour's terrain partial. Fails the completeness rule. Rejected.
4. Build Sanguine Rain's fast healing and whisper the rest to the GM. The missing parts change who wins a fight. Rejected.
5. One spec for all six. Buries three design problems under two that fit. Rejected.

## Design

1. **Zone creature effect.** A `createZone` entry may carry `effect`: a compendium effect plus an optional `who` predicate. Creatures inside get it at creation; a creature that enters gets it and one that leaves loses it; expiry, source defeat and combat end remove it from everyone through the existing zone cleanup path. A third zone behavior subscribes to Foundry's token enter and exit region events (the plan confirms the exact Foundry 14 event names). The effect carries its own flag, not `agentSelfEffect`, which is swept at combat end (the #1249 lesson).
2. **Zone terrain extension.** Two optional fields: `levels` (a difficulty level per movement mode, passed to `difficultExtra`; greater difficult terrain costs 2 extra) and `exemptIfSpeed` (a creature with that real Speed pays nothing). Existing zones carry neither and behave as before.
3. **Conductive Downpour.** A 60-ft emanation for 1 minute, following the source. The system's weakness 10 to electricity effect, and terrain `levels: {fly: 2, land: 1, climb: 1}` with `exemptIfSpeed: "swim"`.
4. **Scraping Clamor.** An entry in #1758's table: audience all creatures within 30 ft (foes included), applying the system's effect (+1 circumstance to saves against auditory effects) until the start of the NPC's next turn. Owner-approved call: the NPC itself is included, since the text says "all creatures within 30 feet".
5. **Safeguards.** Both entries are pinned by `descriptionHash`; the audit fixture fails on a new unreviewed variant; Sanguine Rain, Catchy Slogan, Technology Control and Chaotic Spawning are listed in the audit with what is missing.

## Testing

Effect applied on creation, on enter and on exit; removal on expiry, source defeat and combat end; the `who` predicate; each new terrain field and unchanged old zones; Clamor's audience includes foes and the caster and expires at the right turn; the hash pin; the audit fixture.

## Architecture impact

Changes to `scripts/prose-zones.mjs` and its hooks; the plan refreshes `docs/architecture.md` if the import graph changes.

## Deployment impact

None.
