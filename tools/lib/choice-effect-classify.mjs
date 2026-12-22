// #3147: classify every pf2e effect that carries a ChoiceSet or GrantItem by why the AI vocabulary
// hides it (isUnsafeSelfEffect, scripts/combat-primitives.mjs), what kind of choice it asks for, which
// kind of feat offers it, and whether it is a candidate for CHOICE_EFFECT_ALLOWLIST. Pure: documents
// in, rows out. The audit LISTS candidates; nothing here (or in its tool) allow-lists anything.
//
// Input shapes: compendium JSON (`system.slug` null, `system.rules` an Array) and live documents
// (`slug` on the document, `traits.value` possibly a Set) both classify the same.
import { CHOICE_ENTRIES_PER_FEAT_CAP, isInterpretableChoiceSet, isOffGuardUuid, unreadableAtoms } from "../../scripts/feat-effect-choices.mjs";

export const STATUSES = ["allowed", "candidate: list", "candidate: query", "out of scope"];

/** The system's slug for a name (the compendium JSON carries `system.slug: null`; Foundry derives it). */
export const sluggify = (name) =>
  String(name ?? "").toLowerCase().replace(/['\u2019]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");

const slugOf = (doc) => doc?.slug ?? doc?.system?.slug ?? sluggify(doc?.name);
const rulesOf = (doc) => (Array.isArray(doc?.system?.rules) ? doc.system.rules : []);
/** Every predicate an effect carries: each rule's own, each static choice's, and a resolver or `ownedItems` set's `choices.predicate`. */
const predicatesOf = (rules) =>
  rules.flatMap((r) => [r?.predicate, Array.isArray(r?.choices) ? r.choices.map((c) => c?.predicate) : r?.choices?.predicate].flat()).filter((p) => p !== undefined && p !== null);
export const carriesChoice = (doc) => rulesOf(doc).some((r) => r?.key === "ChoiceSet" || r?.key === "GrantItem");

/** The effect-uuid forms a self-effect or a text link may use: `Compendium.pf2e.<pack>.Item.<name or id>`. */
export const EFFECT_UUID = /^Compendium\.pf2e\.([\w-]+)\.Item\.(.+)$/;
export const EFFECT_UUID_IN_TEXT = /Compendium\.pf2e\.(feat-effects|other-effects|spell-effects|equipment-effects)\.Item\.([^\]\\"|]+)/g;

/** A feat or action document (compendium or live) as the small record a row carries. */
function featInfo(doc) {
  const traits = doc?.system?.traits?.value ?? doc?.traits ?? [];
  const actions = doc?.system?.actions?.value ?? doc?.actions ?? null;
  return {
    name: doc?.name ?? "",
    slug: slugOf(doc),
    via: doc?.via ?? "selfEffect",
    actionType: doc?.system?.actionType?.value ?? doc?.actionType ?? null,
    actions: typeof actions === "number" ? actions : null,
    stance: Array.from(traits).includes("stance"),
  };
}

/** featActionCost (scripts/combat-primitives.mjs): free is 0, an action is 1 to 3; else the vocabulary skips it. */
const costOf = (f) => (f.actionType === "free" ? 0 : f.actionType === "action" && f.actions > 0 ? f.actions : null);
const kindOf = (f) => (costOf(f) !== null ? (f.stance ? "stance" : "action-feat") : f.actionType === "reaction" ? "reaction" : f.actionType === "passive" ? "passive" : "other");
const KIND_ORDER = ["stance", "action-feat", "reaction", "passive", "other"];

const OUT_OF_SCOPE_SOURCE = {
  reaction: "a reaction: the AI vocabulary offers only 1 to 3 action and free feats",
  passive: "a passive feat: the AI vocabulary offers only 1 to 3 action and free feats",
  other: "not a 1 to 3 action or free feat: the AI vocabulary does not offer it",
};

/**
 * One audit row. `feats` are the feat/action documents that link this effect, each tagged `via`
 * ("selfEffect": its `system.selfEffect.uuid`, the only link `computeSelfEffectVocabularyEntries`
 * reads; "text": only its description names the effect). `pack` is the effect's pack name.
 */
export function classifyChoiceEffect(effectDoc, { feats = [], allowedSlugs = new Set(), pack = null } = {}) {
  const rules = rulesOf(effectDoc);
  const choiceSets = rules.filter((r) => r?.key === "ChoiceSet");
  const grants = rules.filter((r) => r?.key === "GrantItem");
  const unit = effectDoc?.system?.duration?.unit ?? null;
  const hide = [];
  if (choiceSets.length) hide.push("ChoiceSet");
  if (grants.length) hide.push("GrantItem");
  if (unit === "hours" || unit === "days") hide.push(`duration-${unit}`);

  const linked = feats.map(featInfo).sort((a, b) => a.slug.localeCompare(b.slug) || a.via.localeCompare(b.via));
  const viaSelf = linked.filter((f) => f.via === "selfEffect");
  const marks = rules.some((r) => r?.key === "TokenMark");
  const shape = !choiceSets.length ? null : marks ? "needs-target" : choiceSets.every((r) => Array.isArray(r.choices)) ? "fixed-list" : "query";
  const interpretable = choiceSets.length ? choiceSets.every(isInterpretableChoiceSet) : null;

  const kinds = (linked.length ? linked : []).map(kindOf);
  let source;
  if (linked.length) source = KIND_ORDER.find((k) => kinds.includes(k)) ?? "other";
  else if (pack === "spell-effects") source = "spell";
  else if (pack === "equipment-effects") source = "equipment";
  else source = /^Stance:/.test(effectDoc?.name ?? "") ? "stance" : "other";

  let status;
  let reason;
  let allowlistOnly = false;
  let needsNarrowing = false;
  const done = (s, r) => { status = s; reason = r; };
  const allowedFeat = viaSelf.find((f) => allowedSlugs.has(f.slug));
  const offered = viaSelf.filter((f) => ["stance", "action-feat"].includes(kindOf(f)));
  const foreignGrant = grants.some((g) => !isOffGuardUuid(g.uuid));

  if (allowedFeat) done("allowed", `${allowedFeat.slug} is on the AI choice-effect allowlist`);
  else if (!viaSelf.length && linked.length) done("out of scope", "a feat's text links it but system.selfEffect does not: the AI vocabulary never reads it");
  else if (!viaSelf.length && (pack === "spell-effects" || pack === "equipment-effects")) done("out of scope", `${pack === "spell-effects" ? "a spell" : "an equipment"} effect: the AI vocabulary does not offer it as a feat action`);
  else if (!viaSelf.length) done("out of scope", "no feat or action links it through system.selfEffect");
  else if (!offered.length) done("out of scope", OUT_OF_SCOPE_SOURCE[source] ?? OUT_OF_SCOPE_SOURCE.other);
  else if (shape === "needs-target") done("out of scope", "marks another creature (TokenMark): a targeted feat action needs its own review (#922)");
  else if (unit === "hours") done("out of scope", "an hours duration is never allowed (isUnsafeChoiceEffect)");
  else if (foreignGrant) done("out of scope", "GrantItem gate: only Off-Guard is reviewed (#991); this grant is not decided here");
  else if (!choiceSets.length) done("out of scope", "Off-Guard GrantItem only (the Come and Get Me shape): no choice to list");
  else {
    const notes = [];
    // #3364: "allow-list-only" means an entry alone admits the row (no module code). Several sets are fine (applyChoice takes an ordered
    // pick list); an atom no reader exists for is not. The entry must use the per-flag object form of allowedChoices when the option
    // product is over the combination cap or a set's count is unknown (not a static Array).
    allowlistOnly = interpretable === true && !predicatesOf(rules).some((p) => unreadableAtoms(p).length);
    const counts = choiceSets.map((r) => (Array.isArray(r.choices) ? r.choices.length : null));
    needsNarrowing = allowlistOnly && choiceSets.length > 1 && (counts.includes(null) || counts.reduce((a, b) => a * b, 1) > CHOICE_ENTRIES_PER_FEAT_CAP);
    if (choiceSets.length > 1) notes.push(`${choiceSets.length} ChoiceSets (applyChoice takes an ordered pick list, one pick per set${allowlistOnly ? `; an entry alone admits it, and ${needsNarrowing ? "its option counts exceed the combination cap, so the entry needs the per-flag object form of allowedChoices" : "its option counts fit the combination cap"}` : ""})`);
    if (!interpretable) notes.push("choices legalChoices cannot resolve (needs module support)");
    if (unit === "days") notes.push("days duration (needs allowDays)");
    if (shape === "fixed-list" && choiceSets.length === 1) notes.push(`${choiceSets[0].choices.length} options`);
    if (shape === "fixed-list" && choiceSets.some((r) => r.choices.some((c) => c?.predicate))) notes.push("options gated by roll-option predicates");
    done(shape === "fixed-list" ? "candidate: list" : "candidate: query", notes.length ? notes.join("; ") : "single interpretable ChoiceSet");
  }

  return {
    name: effectDoc?.name ?? "",
    slug: slugOf(effectDoc),
    pack,
    hide,
    choiceSets: choiceSets.length,
    grantItemUuids: grants.map((g) => g.uuid ?? null),
    shape,
    interpretable,
    duration: unit,
    feats: linked,
    source,
    status,
    reason,
    allowlistOnly,
    needsNarrowing,
  };
}

const sortedCounts = (rows, key) => {
  const out = {};
  for (const k of rows.map(key).sort()) out[k] = (out[k] ?? 0) + 1;
  return out;
};

/** `effects` is `[{ pack, doc }]`; `feats` the feat and action documents. Rows are sorted by name then pack. */
export function buildChoiceEffectAudit({ effects, feats, allowedSlugs, source }) {
  const bySelf = new Map();
  const byText = new Map();
  const push = (map, key, f) => map.set(key, [...(map.get(key) ?? []), f]);
  for (const f of feats ?? []) {
    const m = EFFECT_UUID.exec(f?.system?.selfEffect?.uuid ?? "");
    if (m) push(bySelf, `${m[1]}|${m[2]}`, { ...f, via: "selfEffect" });
    const text = `${f?.system?.description?.value ?? ""}${JSON.stringify(f?.system?.rules ?? [])}`;
    for (const t of new Set([...text.matchAll(EFFECT_UUID_IN_TEXT)].map((x) => `${x[1]}|${x[2]}`))) push(byText, t, { ...f, via: "text" });
  }
  const rows = effects
    .filter(({ doc }) => carriesChoice(doc))
    .map(({ pack, doc }) => {
      const keys = [`${pack}|${doc.name}`, `${pack}|${doc._id}`];
      const self = keys.flatMap((k) => bySelf.get(k) ?? []);
      const text = keys.flatMap((k) => byText.get(k) ?? []).filter((t) => !self.some((s) => s.name === t.name && s.slug === t.slug));
      return classifyChoiceEffect(doc, { feats: [...self, ...text], allowedSlugs, pack });
    })
    .sort((a, b) => a.name.localeCompare(b.name) || String(a.pack).localeCompare(String(b.pack)));
  const hiddenForChoice = rows.filter((r) => r.feats.some((f) => f.via === "selfEffect") && r.choiceSets > 0 && !r.grantItemUuids.length && !["hours", "days"].includes(r.duration));
  const stances = rows.filter((r) => /^Stance:/.test(r.name));
  return {
    source,
    counts: {
      total: rows.length,
      byPack: sortedCounts(rows, (r) => r.pack),
      byStatus: sortedCounts(rows, (r) => r.status),
      bySource: sortedCounts(rows, (r) => r.source),
      hiddenForChoice: hiddenForChoice.length,
      hiddenForChoiceOffered: hiddenForChoice.filter((r) => ["stance", "action-feat"].includes(r.source)).length,
      stances: stances.length,
      stancesChoiceSetOnly: stances.filter((r) => r.choiceSets > 0 && !r.grantItemUuids.length).length,
    },
    rows,
  };
}

/** `"<pack>: <name>"` of every effect carrying a ChoiceSet or GrantItem that the audit has no row for (sorted). */
export function unlistedEffects(audit, effects) {
  const have = new Set(audit.rows.map((r) => `${r.pack}|${r.name}`));
  return effects.filter(({ pack, doc }) => carriesChoice(doc) && !have.has(`${pack}|${doc.name}`)).map(({ pack, doc }) => `${pack}: ${doc.name}`).sort();
}
