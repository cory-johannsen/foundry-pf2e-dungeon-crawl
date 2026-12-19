# Last-Strike follow-ups: Blood Draw, Drain Dreams, Devour, Taste Blood (#2792, #2793, #2794, #2795)

Refs #2792, #2793, #2794, #2795, #2368, #2023, #1574. Builds on #2368's `requires: "lastStrike"` entry field and per-entry `lastStrike.limb`, the creature event log (`scripts/creature-events.mjs`), the #1817 immunity flag and the timed effects of #2381. The four tickets share one shape ("the last action was a successful Strike, then a follow-up") and are specified together. Each is a reviewed entry pinned by `descriptionHash` and action cost; a changed text disables it. Texts are from pf2e 8.7.2.

## Design

1. **Giant Tsetse Fly, Blood Draw** (#2792, 1 action). Requires that the fly's last action was a successful proboscis Strike. The target takes 1d4 bleed damage, or 1d6 if it is an animal (the `animal` trait); no save. The damage goes through the normal path, so bleed immunity applies.
2. **Natbakh, Drain Dreams** (#2793, 1 action, once per round). Requires that the previous action was a successful jaws Strike that damaged a creature. The creature rolls Will DC 34: a failure gives Stupefied 1 and a critical failure Stupefied 2 for 1 week of world time (a timed effect). If it becomes stupefied the natbakh regains 32 HP. A creature already stupefied (from any source) gives no HP, but a failed save raises its stupefied value by 1, to a maximum of Stupefied 5.
3. **Gau Cho Rong, Devour** (#2794, 1 action). Requires that the last action was a successful jaws Strike. The target takes 1d6 persistent bleed damage, no save. For 1 minute the gau cho rong learns to understand and speak all languages the target knows (a card note; languages are not tracked) and gains a +2 circumstance bonus to Intimidation checks to Demoralize that creature, a flagged effect keyed to that target and read by the AI's Demoralize path.
4. **Nyctessa, Taste Blood** (#2795, 1 action). Requires that the last action was a fangs Strike that damaged the target and that the target is a living humanoid. The target rolls Fortitude DC 21 or becomes Drained 1; Nyctessa gains 5 temporary HP for 10 minutes. Regardless of outcome the target is immune to Taste Blood for 1 day (#1817).
5. **"Successful" and "damaged".** A successful Strike is a hit or critical hit read from the creature event log; "damaged the target" additionally needs HP actually lost, read from the event's recorded damage. Each entry says which applies.
6. **The AI.** Each entry is offered straight after the matching Strike, preferably against that target, and never with no recorded Strike.
7. **Display.** The cards name the damage, the save, the condition or healing, and the immunity or bonus.
8. **Left out.** Other creatures whose follow-ups read differently (reporter ticket if wanted).

## Owner-review points

Natbakh's "already stupefied" is read as stupefied from any source. The languages learned are a card note. The Intimidation bonus is applied through an effect keyed to the target.

## Testing

Each entry is offered only after its matching Strike. Blood Draw: 1d4 bleed, 1d6 to an animal, none to a bleed-immune creature. Drain Dreams: the save degrees apply Stupefied 1 or 2 for a week, 32 HP only when newly stupefied, an already-stupefied target gives no HP but a failure raises the value by 1 to 5, once per round. Devour: 1d6 persistent bleed and the +2 Intimidation bonus against that creature for 1 minute only. Taste Blood: living humanoid only, 5 temporary HP for 10 minutes, Drained 1 on a failure, the 1-day immunity whatever the outcome. A changed text disables its entry. Fixtures carry the live shape of the event log, effect items and targets as well as the compendium shape.

## Architecture impact

None expected.

## Deployment impact

`scripts/` and `data/` change: a world reload after the update.
