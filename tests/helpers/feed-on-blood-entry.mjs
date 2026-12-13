// #2368: SYNTHETIC. Feed on Blood (Void Zombie, hash 0a2e57272b2f16) is already modeled by the event-history table (#1688), so this entry is NOT in
// data/npc-grab-save-abilities.json (a second entry would offer it twice). It is kept here to exercise the capabilities the executor and validator
// gained for it: no damage, `selfHeal`, `untilHealed.when: "always"`. Move it into the table (and delete the event-history entry) to migrate.
export const FEED_ENTRY = {
  "key": "grab-save|feed-on-blood-0a2e57",
  "ability": "bloodDrain",
  "name": "Feed on Blood",
  "descriptionHash": "0a2e57272b2f16",
  "requires": "lastStrike",
  "lastStrike": {
    "limb": "feeding-tendril"
  },
  "selfHeal": {
    "amount": 4
  },
  "untilHealed": {
    "conditionSlug": "drained",
    "value": 1,
    "when": "always"
  },
  "limitations": [
    "The previous-action requirement is read from the turn state's last-action record (a successful Strike with the feeding tendril against this creature); any other previous action, a miss, another limb or another target means it is not offered, and the Blood Drain itself is not a Strike, so it cannot follow itself.",
    "Drained is read as lasting until the target's HP value rises by any amount (a heal of 1 counts); temporary Hit Points are not healing and do not end it.",
    "A second hit from the same creature does not raise it or add a second effect.",
    "No damage is dealt (the text has none); the creature is Drained whether or not the Strike did damage."
  ],
  "reviewer": "Synthetic test copy of the entry #2368 wrote and did NOT ship: Feed on Blood (0a2e57272b2f16) is already modeled by the event-history table (#1688), and a second entry would offer it twice. Exercises the no-damage, selfHeal and 'always' capability of the executor.",
  "fixture": {
    "name": "Feed on Blood",
    "descriptionHash": "0a2e57272b2f16"
  }
};
