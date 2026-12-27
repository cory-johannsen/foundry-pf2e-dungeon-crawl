import { readdirSync, readFileSync } from "node:fs";
import { resolvePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

// #3924: what each reviewed debuff-spell row must say, degree by degree, written HERE from the pf2e 8.7.2 pack text (not copied from
// data/spell-degree-rows.json), so a wrong value in the data fails. `c` = conditions [slug, value, durationSeconds], `p` = penalties
// [value, selector, durationSeconds] (status type), `note` = a pattern the degree's gmNote must match (null: no gmNote), `save` = turnEndSave
// [stat, reduceRounds], `hold` = { condition, subject } (#3988: the Escape the pack text gives). A degree with no `c` and no `p` is a `none` degree (pack: "unaffected", or only a rider the module does not model).
const R = 6;
const M = 60;
const SP = (s) => [-10, "all-speeds", s]; // "a -10-foot status penalty to its Speed(s)": the module's own Speed selector
const D = (c = [], extra = {}) => ({ c, p: [], note: null, save: null, ...extra });
const U = D(); // "The target is unaffected."

export const EXPECTED = {
  "Mind Games": { save: "will", d: { // "Critical Success: You are Stunned 1 and the spell ends" (the CASTER); "Each time you Sustain this Spell, the target attempts another Will save"
    criticalSuccess: D([], { note: /YOU \(the caster\) are Stunned 1/ }),
    success: D([], { note: /Sustain/ }),
    failure: D([["stunned", 1, null]], { note: /Sustain/ }),
    criticalFailure: D([["stunned", 2, null]], { note: /Sustain/ }) } },
  "Magical Fetters": { save: "reflex", d: { // "Clumsy 1 and -10 ft status penalty to its Speed for 1 round" / "clumsy 3 ... for 1 minute" / "As failure, but ... also Slowed 1 for the duration"
    criticalSuccess: U,
    success: D([["clumsy", 1, R]], { p: [SP(R)] }),
    failure: D([["clumsy", 3, M]], { p: [SP(M)] }),
    criticalFailure: D([["clumsy", 3, M], ["slowed", 1, M]], { p: [SP(M)] }) } },
  Confusion: { save: "will", d: { // "Failure: Confused for 1 minute. It can attempt a new save at the end of each of its turns to end the confusion. Critical Failure: ... with no save to end early."
    criticalSuccess: U,
    success: D([["stunned", 1, null]]),
    failure: D([["confused", null, M]], { save: ["will", 10] }),
    criticalFailure: D([["confused", null, M]]) } },
  "You're Mine": { save: "will", d: { // "Failure: ... it's Stunned 1 and you partially control it, causing it to take a single action of your choice" / "Critical Failure: Controlled for 1 round"
    criticalSuccess: U,
    success: D([["stunned", 1, null]]),
    failure: D([["stunned", 1, null]], { note: /single action of YOUR choice/ }),
    criticalFailure: D([["controlled", null, R]]) } },
  "Manifestation of Spirits": { save: "will", d: { // "Stupefied 3 for 1 round" / "As success, but ... 1 minute" / "As failure, and ... Confused for 1 round"
    criticalSuccess: U,
    success: D([["stupefied", 3, R]]),
    failure: D([["stupefied", 3, M]]),
    criticalFailure: D([["stupefied", 3, M], ["confused", null, R]]) } },
  "Heart's Desire": { save: "will", d: {
    criticalSuccess: U,
    success: D([["stupefied", 2, R]], { note: /-2 status penalty to any checks .* reactions/ }),
    failure: D([["stupefied", 2, M]], { note: /can't use reactions/ }),
    criticalFailure: D([["stupefied", 2, M]], { note: /difficult terrain/ }) } },
  Synesthesia: { save: "will", d: { // "affected for 1 round / 1 minute": Clumsy 3 and a -10-foot status penalty to its Speeds; the concentrate DC 5 flat check and Concealed are the riders; "As failure, and ... Stunned 2"
    criticalSuccess: U,
    success: D([["clumsy", 3, R]], { p: [SP(R)], note: /DC 5 flat check.*Concealed/ }),
    failure: D([["clumsy", 3, M]], { p: [SP(M)], note: /DC 5 flat check.*Concealed/ }),
    criticalFailure: D([["clumsy", 3, M], ["stunned", 2, null]], { p: [SP(M)], note: /DC 5 flat check.*Concealed/ }) } },
  "Kiss the Ring": { save: "will", d: {
    criticalSuccess: U,
    success: D([["frightened", 1, null]]),
    failure: D([["frightened", 1, null]], { note: /Stride toward you.*Drop Prone.*hostile action against it the spell ends/ }),
    criticalFailure: D([["frightened", 1, null]], { note: /Stride toward you.*Drop Prone.*does not end it/ }) } },
  "Heinous Future": { save: "will", d: { // "Slowed 1 and Stupefied 1 for 1 round" / "until it next gets eight hours of rest" (28800 s, a named approximation) / "Slowed 2 and Stupefied 2, decreasing ... by 1 for each eight hours"
    criticalSuccess: U,
    success: D([["slowed", 1, R], ["stupefied", 1, R]]),
    failure: D([["slowed", 1, 28800], ["stupefied", 1, 28800]], { note: /named approximation/ }),
    criticalFailure: D([["slowed", 2, 28800], ["stupefied", 2, 28800]], { note: /named approximation/ }) } },
  Dominate: { save: "will", d: { // "Failure: Controlled, but it can attempt a Will save at the end of each of its turns. On a success, the spell ends." (until daily preparations: 86400 s, a named approximation; 14400 rounds = the whole duration so any success ends it)
    criticalSuccess: U,
    success: D([["stunned", 1, null]]),
    failure: D([["controlled", null, 86400]], { save: ["will", 14400], note: /named approximation/ }),
    criticalFailure: D([["controlled", null, 86400]], { note: /new Will save only when you give it a new order against its nature/ }) } },
  "Roaring Applause": { save: "will", d: { // sustained, up to 10 minutes (600 s, named)
    criticalSuccess: U,
    success: D([], { note: /can't use reactions/ }),
    failure: D([["slowed", 1, 600]], { note: /manipulate/ }),
    criticalFailure: D([["slowed", 1, 600], ["fascinated", null, 600]], { note: /manipulate.*fascinated with you/ }) } },
  "Infectious Comedy": { save: "will", d: {
    criticalSuccess: U,
    success: D([], { note: /giggling and can't use reactions/ }),
    failure: D([["slowed", 1, M]], { note: /can't use reactions/ }),
    criticalFailure: D([["prone", null, null], ["slowed", 1, M]], { note: /can't use actions or reactions for 1 round/ }) } },
  "Ghoulish Cravings": { save: "will", d: {
    criticalSuccess: U,
    success: D([["sickened", 1, null]]),
    failure: D([["sickened", 2, null]], { note: /Sickened below 1 until it first consumes raw meat/ }),
    criticalFailure: D([["sickened", 2, null]], { note: /Sickened below 2 until it consumes raw meat/ }) } },
  "Coral Scourge": { save: "reflex", d: {
    criticalSuccess: U,
    success: D([["clumsy", 1, M]], { note: /scrape the coral off/ }),
    failure: D([["clumsy", 2, M]], { note: /Clumsy 4 it becomes Paralyzed/ }),
    criticalFailure: D([["clumsy", 2, M]], { note: /only reduces clumsy by 1/ }) } },
  "Ranage's Circle": { save: "fortitude", d: { // the difficult terrain is a cast-level rider, in every degree's note
    criticalSuccess: D([], { note: /difficult terrain for 1 minute/ }),
    success: D([["clumsy", 1, null]], { note: /until it moves.*difficult terrain for 1 minute/ }),
    failure: D([["clumsy", 2, null], ["immobilized", null, null]], { note: /Escape from Immobilized.*DC \{dc\}.*difficult terrain/, hold: { condition: "immobilized", subject: "the stone" } }), // #3988: "legs are encased in rock ... can Escape from being immobilized with a check against your spell DC"
    criticalFailure: D([["clumsy", 2, null], ["restrained", null, null]], { note: /Escape from Restrained.*DC \{dc\}.*difficult terrain/, hold: { condition: "restrained", subject: "the basalt" } }) } }, // #3988: "covered in basalt ... can Escape from being restrained with a successful check against your spell DC"
  "Unending Tears": { save: "will", d: {
    criticalSuccess: U,
    success: D([["dazzled", null, null]], { note: /Interacts to clear its vision/ }),
    failure: D([["dazzled", null, M], ["stupefied", 1, M]], { note: /emotion effect/ }),
    criticalFailure: D([["dazzled", null, M], ["stupefied", 1, M]], { note: /can't speak/ }) } },
  "Vision of Beauty": { save: "will", d: { // "stupefied 1 for 1 round, moving toward the image ... for 1 round ... then Fascinated for 1 round" / CF: "Stupefied 2 and ... fascinated ... for 1 minute instead of 1 round"
    criticalSuccess: U,
    success: D([["stupefied", 1, R]]),
    failure: D([["stupefied", 1, R], ["fascinated", null, R]], { note: /most direct route/ }),
    criticalFailure: D([["stupefied", 2, R], ["fascinated", null, M]], { note: /most direct route.*1 minute/ }) } },
  "Hollow Heart": { save: "will", d: { // the no-ally rule is a note on success, failure and critical failure; only Frightened 1 (critical failure) is applied
    criticalSuccess: U,
    success: D([], { note: /no other creature as an ally for 1 round/ }),
    failure: D([], { note: /no other creature as an ally for 3 rounds/ }),
    criticalFailure: D([["frightened", 1, null]], { note: /no other creature as an ally for 3 rounds.*Frightened 1 only/ }) } },
};

/** The spell names whose rows have no gmNote at all in any degree ("full"), by the expectations above. */
export const FULL = Object.keys(EXPECTED).filter((n) => Object.values(EXPECTED[n].d).every((x) => !x.note));
export const NOTED = Object.keys(EXPECTED).filter((n) => !FULL.includes(n));

/** The row degree an expectation `x` means: the module's own degree shape (what the data file holds, minus the note text). */
export function degreeShape(x) {
  const conditions = x.c.map(([slug, value, durationSeconds]) => ({ slug, value, durationSeconds }));
  const penalties = x.p.map(([value, selector, durationSeconds]) => ({ type: "status", value, selectors: [selector], durationSeconds }));
  return { none: !conditions.length && !penalties.length, conditions, penalties, immuneSeconds: null, ...(x.save ? { turnEndSave: { stat: x.save[0], reduceRounds: x.save[1] } } : {}), ...(x.hold ? { hold: x.hold } : {}) };
}

let INDEX = null;
/** Every pack spell by name (the pf2e 8.7.2 `spells` pack, read from the resolved packs directory). */
export function packSpellsByName() {
  if (INDEX) return INDEX;
  INDEX = new Map();
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${f.name}`;
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith(".json")) {
        const s = JSON.parse(readFileSync(p, "utf8"));
        if (s.type === "spell") INDEX.set(s.name, s);
      }
    }
  };
  walk(`${resolvePf2eDataDir().packsDir}/spells`);
  return INDEX;
}
