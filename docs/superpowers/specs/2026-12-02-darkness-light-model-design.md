# General Darkness and Light Handling

**Issue:** #1424 — recognize magical darkness and light areas and their vision effects.

**Builds on:** #1422 (`docs/superpowers/specs/2026-12-02-npc-slink-crumble-light-wiring-design.md`: `findMagicalDarknessAt`, `executeOverwhelmingLight`), #616 (stealth detection matrix, `DETECTION` states in `scripts/dungeon-combat.mjs`), `scripts/agent-candidates.mjs` (candidate summaries and `hasLineOfSight`), `scripts/dungeon-combat.mjs` (attack executors). Related: #903 and #1459 (time of day and its lighting follow-up: `docs/superpowers/specs/2026-12-02-time-of-day-design.md`).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

The module has no model of how bright or dark a square is. This spec adds one: a **light model** that answers "how bright is this point, and is the darkness or light magical?", a per-observer **visibility** calculation built on PF2e's light and darkness rules, and its use in the module's **own actions** only: the stealth and detection matrix, the AI's targeting, the module's attack executors (concealed and hidden flat checks), and **information in AI movement candidates**. The GM places areas with Foundry's **native ambient lights**.

## Investigation findings

- **No light model exists.** #1422's spec adds only `findMagicalDarknessAt` for Overwhelming Light and defers vision, light level and GM-placed areas to this ticket.
- **Detection exists, light does not feed it.** #616's detection matrix and the `DETECTION` states drive stealth and hidden/undetected handling; nothing reads light.
- **The module does not roll concealed flat checks.** PF2e's own roll flow handles a concealed target the GM marks; the module's attack executors do not.
- **PF2e spell areas are Regions** with a Template behavior and `flags.pf2e.origin`; #1422's plan includes a live check of exactly which flags carry rank and caster.
- **Rules (Archives of Nethys summaries of Player Core; the plan verifies the wording):** dim light makes creatures there *concealed* unless the observer has darkvision, low-light vision or a precise non-visual sense. Darkness makes them *hidden* unless the observer has darkvision or a precise non-visual sense, and an observer without such a sense is effectively blinded in darkness. Some magical darkness (for example a 4th-rank darkness spell) blocks normal darkvision; greater darkvision sees through it. Non-magical light never shines in magical darkness; magical light shines there only if its rank is higher.
- Everything is **per observer**: a condition on the target would apply to every observer, so visibility cannot be modeled as a token condition.
- A DC 5 flat check applies to a concealed target and a DC 11 flat check to a hidden one.

## Resolved decisions

1. **Effects wanted (owner):** tokens in magical darkness treated as concealed or unseen for targeting and Stealth; AI actors informed about dark and lit squares when moving; GM-placed areas recognized.
2. **GM placement (owner):** Foundry's **native ambient lights**: positive luminosity is light, negative is darkness. The module adds only flags for "magical" and rank. Spell Regions are normalized into the same shape.
3. **Where effects apply (owner):** the **module's own actions only**. Players' own rolls are untouched.
4. **AI movement (owner):** **information, not a rule.** Candidates carry light facts; no scoring rules or overrides.
5. **Per-observer visibility, not a token condition** (proposed, approved).
6. **Blinded-in-darkness observer sees targets as hidden** (proposed, approved; the plan verifies against Player Core).
7. **World setting `lightAffectsVisibility`, default on** (proposed, approved).

## Approaches considered

- **Native ambient lights plus normalized spell Regions (chosen).** The canvas renders native lights; PF2e's vision automation already knows them; the GM uses a tool they know.
- **A module-owned Region type.** Self-contained fields, but the canvas does not render it and PF2e's vision cannot see it. Rejected by the owner.
- **Apply a Concealed condition to targets.** Wrong for observers with low-light vision or darkvision. Rejected.
- **Intercept players' rolls too.** Overlaps #1375's roll-interception territory and risks conflicts. Rejected by the owner.
- **Hard AI scoring rules for dark squares.** Predictable but authored-rule-heavy and can fight the model's other choices. Rejected by the owner in favor of information.

## Design

### Light model (`scripts/light-model.mjs`, pure rules + a thin Foundry adapter)

```js
lightAt(sources, point) → { level: "bright" | "dim" | "dark", magical: boolean, rank: number | null }
// sources: [{ kind: "baseline" | "light" | "darkness", shape/radius, bright, dim, magical, rank }]
```

- Sources: the scene's baseline darkness; native ambient lights (negative luminosity is a darkness source); spell Regions normalized into the same shape (Darkness and Light spells, found through the origin flags #1422 confirms live).
- Combination rules: the brightest applicable source wins, subject to the magical rules: non-magical light never shines in magical darkness, magical light shines in magical darkness only when its rank is higher than the darkness's, and non-magical darkness is overcome by any light.
- The adapter reads `scene.lights` and the Regions and builds `sources`; the rules never touch Foundry globals.
- #1422's `findMagicalDarknessAt` becomes a thin wrapper that calls the model and returns `{ name, rank, dc, remove }` as before; **Overwhelming Light behaves exactly as #1422 specified**.

### GM placement

A render hook adds two fields to the ambient light's config sheet: **Magical** (checkbox) and **Rank** (number, shown when Magical is ticked). They are stored as flags `pf2e-dungeon-crawl.magical` and `pf2e-dungeon-crawl.rank` on the light. A light without the flags is non-magical. No other change to how the GM places lights.

### Visibility (`scripts/light-model.mjs` or `scripts/visibility.mjs`, pure)

```js
visibilityOf({ observerSenses, observerLight, targetLight }) → "clear" | "concealed" | "hidden"
```

- `observerSenses` is read from the actor: darkvision, greater darkvision, low-light vision, and precise non-visual senses. A helper `sensesOf(actor)` does the read.
- **Dim light on the target:** `concealed`, unless the observer has darkvision, low-light vision or a precise non-visual sense.
- **Darkness on the target:** `hidden`, unless the observer has a precise non-visual sense, or darkvision that is not defeated. Magical darkness defeats normal darkvision unless its rank is low enough per the rules; greater darkvision is never defeated.
- **Observer in darkness without a way to see:** treated as blinded, so every target reads `hidden`.
- Any other case is `clear`.

### Where it applies (module actions only)

- **Detection matrix (#616):** `hidden` and `concealed` feed the existing detection states as additional inputs; the matrix's own rules for Seek, undetected and so on are unchanged.
- **Module attack executors:** before a module-run attack, a concealed target requires a DC 5 flat check and a hidden target a DC 11 flat check; a failed check misses (no damage), reported in chat in the style of the existing roll notes. Player attacks are not intercepted.
- **AI targeting:** a target that is `hidden` and unseen is dropped from the candidate list, as other hidden states already are.
- **AI movement:** each destination candidate carries `light` (level), `magical`, `myViewOfFoes` and `foesViewOfMe` as plain facts. No new rule, penalty or override.
- **Setting:** `lightAffectsVisibility` (world, default on). When off, `visibilityOf` returns `clear` everywhere and candidates carry no light fields.

## Error handling

- An unreadable scene, token or actor yields `clear` and a log line; no effect is applied.
- A failed flat-check roll is reported to the GM, and the attack proceeds as it would without the check.
- A malformed light flag reads as non-magical; an invalid rank reads as `null` and is treated as lowest.
- A source the adapter cannot interpret is skipped and logged.

## Testing

- **`lightAt`:** each source kind alone; overlapping sources; non-magical light in magical darkness (does not shine); magical light of higher, equal and lower rank in magical darkness; baseline darkness; points outside every source.
- **`visibilityOf`:** dim light with and without low-light vision, darkvision and a precise non-visual sense; darkness the same; magical darkness against normal darkvision and greater darkvision; the blinded observer; clear cases.
- **`sensesOf`:** actors with each sense; none.
- **Executors:** flat-check DCs 5 and 11; a failed check misses; a passed check proceeds; the setting off applies nothing.
- **Detection matrix and AI targeting:** hidden and concealed inputs; no change when `clear`.
- **Candidates:** light fields present on movement candidates; absent when the setting is off.
- **Regression:** Overwhelming Light and `findMagicalDarknessAt` behave exactly as in #1422.
- **Live verification:** place a negative-luminosity light flagged magical and cast a Darkness spell; confirm a darkvision NPC and a human-like NPC see targets differently, the module's attacks roll the flat check, and the candidate summaries carry the light facts.

## Architecture impact

Adds `scripts/light-model.mjs` (and, if split out, `scripts/visibility.mjs`), imported by `scripts/dungeon-combat.mjs`, `scripts/agent-candidates.mjs` and `scripts/module.mjs` (the render hook and setting); `findMagicalDarknessAt` (#1422's `scripts/magical-darkness.mjs`) imports the model. The plan runs the `update-architecture-docs` skill in the same PR.

## Deployment impact

None for the Foundry module (`scripts/`, `lang/`): installed copies pick it up through the `module.json` version bump. **If the new candidate fields need prompt wording in `tools/agent-service/`, that change requires rebuilding and restarting the agent-service container**, and the worker files an `ops` ticket after the PR merges. The plan decides whether the wording change is needed and says so in its gate.

## Out of scope

- Players' own rolls and any interception of the system's roll flow.
- The dazzled condition after sudden bright light.
- Token vision rendering and Foundry vision configuration.
- Counteracting darkness by players, and any AI rule that steers movement by light.
- Time-of-day lighting and darkness sync (#1459 will feed the scene baseline).

## Left to the plan

The adapter's exact reads of `scene.lights`, Regions and the origin flags; whether `visibilityOf` lives in `light-model.mjs` or its own file; how the actor's senses map from `system.perception.senses` (including acuity); the render-hook placement on the ambient light sheet; the localization keys; and verifying the rules wording against Player Core.
