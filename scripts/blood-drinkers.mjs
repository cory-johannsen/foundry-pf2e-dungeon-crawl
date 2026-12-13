/**
 * #1965: who "benefits from consuming blood" (Sanguine Rain: "such as
 * bloodseekers or vampires"), the audience of its fast healing 10. The text's
 * list is open-ended; this reads the vampire trait and the blood-drinking
 * actions of #1684's reviewed drain family (Drink Blood, Blood Drain, Suck
 * Blood). A GM adds the effect by hand for any other creature.
 *
 * Live shapes read both ways: `actor.traits` is a Set and
 * `actor.system.traits.value` an Array (a Set is accepted too); `actor.items`
 * is an EmbeddedCollection (`.contents`) or a plain Array.
 */
const BLOOD_ACTIONS = new Set(["drink blood", "blood drain", "suck blood"]);

const toArray = (v) => (v == null ? [] : Array.isArray(v) ? v : Array.from(v?.contents ?? v));

export function benefitsFromBlood(actor) {
  try {
    const traits = new Set([...toArray(actor?.traits), ...toArray(actor?.system?.traits?.value)]);
    if (traits.has("vampire")) return true;
    return toArray(actor?.items).some((i) => i?.type === "action" && BLOOD_ACTIONS.has(String(i.name ?? "").trim().toLowerCase()));
  } catch {
    return false;
  }
}
