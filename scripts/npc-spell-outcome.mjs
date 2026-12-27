/**
 * #1105: "the target takes the effects of the <spell> spell" outcomes (Draxie
 * Dust). Resolves the real spell from the PF2e spells-srd compendium, reads
 * its FAILURE-degree paragraph (the ability's own save already failed, so the
 * spell's save is never re-rolled), and turns it into an applicable outcome
 * block: the module's closed outcome grammar over the spell text when it
 * consumes every sentence, else the reviewed equivalent from
 * data/npc-spell-equivalents.json -- which applies only while the spell's
 * text still hashes to what was reviewed (the #984/#1047 rule).
 *
 * Pure: the compendium read (`getDocument`), the grammar (`parse`) and the
 * equivalents table are injected, so this file imports no module code that
 * would form a cycle with npc-ability-parse / save-outcome-effects. The
 * sync offering gate (npc-random-table's `resolvable`) reads the
 * resolution cache warmed once at `ready` (warmSpellOutcomes).
 */
import { hashText } from "./text-hash.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { hasDamageSignal, damageTakenIn } from "./damage-delta.mjs"; // #2020
import { SPELL_UUID_RE, loadSpellUuidMap } from "./spell-uuid.mjs"; // #2268

const MODULE_ID = "pf2e-dungeon-crawl";
export const SPELL_PACK = "pf2e.spells-srd";
export const SPELL_EQUIVALENT_EFFECT_KINDS = Object.freeze(["hostileActionBlock", "noteMarker", "linkedEffect", "control"]); // #3290: "control" is Dominate's controlled-creature record
/** #1903: the degree blocks an equivalent may carry (`failure` is required). */
export const SPELL_EQUIVALENT_DEGREES = Object.freeze(["success", "failure", "criticalFailure"]);
const LINKED_UUID_RE = /^Compendium\.pf2e\.[a-z0-9-]+\.Item\.[A-Za-z0-9]{16}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const CONDITION_SLUG_RE = /^[a-z][a-z-]*$/;
const HASH_RE = /^[0-9a-f]{14}$/;

export function spellSlugOf(name) {
  return String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

/** Enriched spell HTML as plain text: links collapse to their label (or name). */
function plain(html) {
  return String(html ?? "")
    .replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/@UUID\[[^\]]*?([^.\]]+)\]/g, "$1")
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const descriptionOf = (spell) => String(spell?.system?.description?.value ?? "");

/** One degree paragraph of a spell's description ("Success", "Failure", "Critical Failure"), as plain text ("" when it has none). */
function degreeText(spell, label) {
  const html = descriptionOf(spell);
  const m = new RegExp(`<strong>\\s*${label}\\s*</strong>([\\s\\S]*?)(?=<strong>\\s*(?:Critical\\s+(?:Success|Failure)|Success|Failure|Heightened)|<hr|$)`, "i").exec(html);
  return m ? plain(m[1]) : "";
}

/** The failure-degree paragraph of a spell's description, as plain text ("" when it has none). */
export function failureDegreeText(spell) {
  const html = descriptionOf(spell);
  const m = /<strong>\s*Failure\s*<\/strong>([\s\S]*?)(?=<strong>\s*(?:Critical\s+(?:Success|Failure)|Success|Heightened)|<hr|$)/i.exec(html);
  return m ? plain(m[1]) : "";
}

/** #1903: the hash a multi-degree equivalent's success and critical-failure blocks were reviewed against. */
export function spellDegreesHash(spell) {
  return hashText([`success: ${degreeText(spell, "Success")}`, `critical failure: ${degreeText(spell, "Critical\\s+Failure")}`].join("\n").toLowerCase());
}

/** `[{ rank, text }]` for each fixed "Heightened (4th)" block. */
export function heightenedBlocks(spell) {
  const html = descriptionOf(spell);
  return [...html.matchAll(/<strong>\s*Heightened\s*\((\d+)(?:st|nd|rd|th)\)\s*<\/strong>([\s\S]*?)(?=<strong>\s*Heightened|$)/gi)].map((m) => ({
    rank: Number(m[1]),
    text: plain(m[2]),
  }));
}

/** The hash an equivalent was reviewed against: the failure text plus every heightened block. */
export function spellReviewHash(spell) {
  const parts = [failureDegreeText(spell), ...heightenedBlocks(spell).map((b) => `${b.rank}: ${b.text}`)];
  return hashText(parts.join("\n").toLowerCase());
}

const spellLevel = (spell) => {
  const level = typeof spell === "number" ? spell : (spell?.level?.value ?? spell?.level ?? spell?.system?.level?.value);
  return Number.isFinite(level) ? level : 1;
};

/** The rank the spell effect applies at: the entry's reviewed rank when given,
 * else ceil(creature level / 2) clamped to [the spell's own rank, 10]. */
export function spellRankFor({ entryRank = null, creatureLevel = 1, spell = null } = {}) {
  if (Number.isInteger(entryRank) && entryRank > 0) return entryRank;
  const derived = Math.ceil((Number(creatureLevel) || 1) / 2);
  return Math.min(10, Math.max(spellLevel(spell), derived));
}

// --- the reviewed table ------------------------------------------------------

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const isPosNum = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;

/** #3290: a `control` effect carries `control: { kind: "unlimited", resave?: { save: "will", traits? }, resaveOnCritFail: false }`. The re-save DC is the
 * ability's own (read at apply time); a block without `resave` has no automatic re-save (Dominate's critical failure). */
function controlEffectProblems(e, where, name) {
  const c = e.control;
  const at = `${where}: ${name}.effects control`;
  if (!isObj(c) || c.kind !== "unlimited") return [`${at} needs control { kind: "unlimited" }`];
  const problems = [];
  if (c.resave !== undefined && !(isObj(c.resave) && c.resave.save === "will" && (c.resave.traits === undefined || (Array.isArray(c.resave.traits) && c.resave.traits.every((t) => CONDITION_SLUG_RE.test(String(t))))))) problems.push(`${at} resave must be { save: "will", traits? }`);
  if (c.resaveOnCritFail !== false) problems.push(`${at} needs resaveOnCritFail: false`);
  return problems;
}

/** Problems with one degree block of an equivalent (`failure` today; #1903 adds `success` and `criticalFailure`). */
function validateDegreeBlock(f, where, name) {
  const problems = [];
  if (!isPosNum(f.durationSeconds)) problems.push(`${where}: ${name}.durationSeconds must be positive`);
  if (!Array.isArray(f.conditions) || !f.conditions.every((c) => isObj(c) && CONDITION_SLUG_RE.test(String(c.slug)) && (c.value === undefined || (Number.isInteger(c.value) && c.value >= 1)))) {
    problems.push(`${where}: ${name}.conditions must be a list of { slug, value? }`);
  }
  if (!Array.isArray(f.effects) || !f.effects.every((e) => isObj(e) && SPELL_EQUIVALENT_EFFECT_KINDS.includes(e.kind))) {
    problems.push(`${where}: ${name}.effects kinds must be one of ${SPELL_EQUIVALENT_EFFECT_KINDS.join("/")}`);
  } else {
    for (const e of f.effects) {
      if (e.kind === "linkedEffect" && !LINKED_UUID_RE.test(String(e.uuid))) problems.push(`${where}: ${name}.effects linkedEffect needs a Compendium uuid (Compendium.<pack>.Item.<id>)`);
      if (e.kind === "control") problems.push(...controlEffectProblems(e, where, name));
    }
  }
  if (f.wakesOnDamage !== undefined && typeof f.wakesOnDamage !== "boolean") problems.push(`${where}: ${name}.wakesOnDamage must be boolean`);
  return problems;
}

/** Problems with one equivalent entry (empty when valid). */
export function validateSpellEquivalentEntry(entry) {
  const where = `entry ${isStr(entry?.slug) ? entry.slug : "?"}`;
  if (!isObj(entry)) return [`${where}: must be an object`];
  const problems = [];
  if (!SLUG_RE.test(String(entry.slug))) problems.push(`${where}: slug must be kebab-case`);
  if (!isStr(entry.name)) problems.push(`${where}: name required`);
  if (!SPELL_UUID_RE.test(String(entry.spellUuid))) problems.push(`${where}: spellUuid must be a Compendium.pf2e.spells-srd spell link by id`); // #2268
  if (!isStr(entry.book)) problems.push(`${where}: book required`);
  if (!HASH_RE.test(String(entry.textHash))) problems.push(`${where}: textHash must be 14 hex digits`);
  if (!isStr(entry.reviewedText)) problems.push(`${where}: reviewedText required`);
  if (!isObj(entry.failure)) problems.push(`${where}: failure block required`);
  for (const degree of SPELL_EQUIVALENT_DEGREES) {
    if (isObj(entry[degree])) problems.push(...validateDegreeBlock(entry[degree], where, degree));
    else if (degree !== "failure" && entry[degree] !== undefined) problems.push(`${where}: ${degree} must be an object`);
  }
  // #1903: a multi-degree entry also pins the success and critical-failure paragraphs.
  if ((entry.success !== undefined || entry.criticalFailure !== undefined) && !HASH_RE.test(String(entry.degreesHash))) {
    problems.push(`${where}: degreesHash must be 14 hex digits when success or criticalFailure is given`);
  }
  if (!Array.isArray(entry.heightened)) {
    problems.push(`${where}: heightened list required`);
  } else {
    for (const h of entry.heightened) {
      if (!isObj(h) || !Number.isInteger(h.fromRank) || h.fromRank < 2 || h.fromRank > 10 || typeof h.understood !== "boolean") {
        problems.push(`${where}: heightened entries need fromRank 2-10 and understood`);
      } else if (h.understood && !isPosNum(h.durationSeconds)) {
        problems.push(`${where}: an understood heightening needs a durationSeconds`);
      } else if (!h.understood && !isStr(h.note)) {
        problems.push(`${where}: a heightening the table does not model needs a note`);
      }
    }
  }
  return problems;
}

/** `{ entries, problems }`: bad entries (and duplicates) are dropped, never used. */
export function validateSpellEquivalents(table) {
  const list = Array.isArray(table) ? table : table?.entries;
  if (!Array.isArray(list)) return { entries: [], problems: ["table must have an entries list"] };
  const entries = [];
  const problems = [];
  const seen = new Set();
  for (const entry of list) {
    const own = validateSpellEquivalentEntry(entry);
    if (own.length) {
      problems.push(...own);
    } else if (seen.has(entry.slug)) {
      problems.push(`entry ${entry.slug}: duplicate slug`);
    } else {
      seen.add(entry.slug);
      entries.push(entry);
    }
  }
  return { entries, problems };
}

/** The valid reviewed equivalents of a parsed table (problems are logged). */
export function loadSpellEquivalents(raw) {
  const { entries, problems } = validateSpellEquivalents(raw);
  for (const problem of problems) console.error(`${MODULE_ID} | #1105: skipping spell equivalent ${problem}`);
  return entries;
}

// --- resolving ---------------------------------------------------------------

const none = (reason, spell = null) => ({ via: "none", reason, ...(spell ? { spell } : {}) });

/** A grammar block this module can apply: an effect (not "none"), no penalties
 * (those need the degree executor), and nothing in a shape the spell path cannot create. */
function usableGrammarBlock(block) {
  if (!block || block.none) return null;
  if ((block.penalties ?? []).length) return null;
  const conditions = block.conditions ?? [];
  const effects = block.effects ?? [];
  if (!conditions.length && !effects.length) return null;
  if (conditions.some((c) => typeof c.durationSeconds === "string")) return null;
  return { conditions: conditions.map((c) => ({ ...c })), effects: effects.map((e) => ({ ...e })), durationSeconds: null };
}

/** The equivalent's failure block scaled to `rank`: the highest applicable
 * understood heightening sets the duration; one the table does not model, or
 * an understood one carrying a gmNote, is reported as a GM note. */
function equivalentBlock(equivalent, rank, degree = "failure") {
  const f = equivalent[degree];
  if (!f) return null;
  const block = {
    durationSeconds: f.durationSeconds,
    conditions: f.conditions.map((c) => ({ ...c })),
    effects: f.effects.map((e) => ({ ...e })),
    ...(f.wakesOnDamage !== undefined ? { wakesOnDamage: f.wakesOnDamage } : {}),
  };
  const notes = [];
  // The heightenings are the failure degree's (their durations rescale it); #1903's other degrees are not heightened.
  for (const h of degree === "failure" ? [...equivalent.heightened].sort((a, b) => a.fromRank - b.fromRank) : []) {
    if (!(rank >= h.fromRank)) continue;
    if (h.understood) {
      block.durationSeconds = h.durationSeconds;
      if (h.gmNote) notes.push(`Heightened (${h.fromRank}th): ${h.gmNote}`);
    } else {
      notes.push(`Heightened (${h.fromRank}th) not modelled, base effect applied: ${h.note}`);
    }
  }
  return { block, notes };
}

/**
 * Resolves what the spell's `degree` (default failure) does, WITHOUT applying it.
 * #1903: a reviewed equivalent with `success` / `criticalFailure` blocks (Calm) is
 * authoritative for every degree, the grammar is not consulted, and it is disabled
 * as a whole when either its failure text hash or its degreesHash no longer matches.
 * `{ via: "spell" | "reviewed" | "none", block?, spell?, notes?, reason? }`.
 * `block` is `{ durationSeconds, conditions: [{ slug, value?, durationSeconds? }],
 * effects, wakesOnDamage? }`. `getDocument(spellUuid, slug)` returns the spell
 * item or null; `parse(failureText)` the grammar's degree block or null.
 */
export async function resolveSpellOutcome({ spellUuid, slug, getDocument, equivalents = [], parse = null, rank = null, degree = "failure" }) {
  let doc;
  try {
    doc = await getDocument(spellUuid, slug);
  } catch (err) {
    return none(`loading the spell failed: ${err?.message ?? err}`);
  }
  if (!doc) return none(`spell ${slug} not found in the compendium`);
  const failure = failureDegreeText(doc);
  if (!failure) return none(`spell ${slug} has no failure-degree text`);
  const spell = { slug, name: doc.name ?? slug, level: spellLevel(doc), uuid: spellUuid ?? null };
  const effectiveRank = Number.isInteger(rank) ? rank : spell.level;
  const heightened = heightenedBlocks(doc).filter((b) => b.rank <= effectiveRank);

  const equivalent = equivalents.find((e) => e.slug === slug);
  const multiDegree = Boolean(equivalent && (equivalent.success || equivalent.criticalFailure));
  let grammar = null;
  try {
    grammar = degree === "failure" && !multiDegree ? usableGrammarBlock(parse ? parse(failure) : null) : null;
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: grammar over ${slug} threw:`, err?.message);
  }
  if (grammar) {
    const notes = heightened.map((b) => `Heightened (${b.rank}th) not modelled, base effect applied: ${b.text}`);
    return { via: "spell", block: grammar, spell, notes };
  }

  if (!equivalent) return none(`the grammar cannot read ${slug}'s failure text and there is no reviewed equivalent`, spell);
  if (equivalent.textHash !== spellReviewHash(doc) || (multiDegree && equivalent.degreesHash !== spellDegreesHash(doc))) {
    return none(`the text of ${slug} changed since it was reviewed (stale equivalent disabled)`, spell);
  }
  const built = equivalentBlock(equivalent, effectiveRank, degree);
  if (!built) return none(`${slug} has no reviewed ${degree}-degree outcome`, spell);
  return { via: "reviewed", block: built.block, spell, notes: built.notes };
}

// --- the compendium read, the grammar and the offering cache ------------------

let config = { parse: null, equivalents: [], getDocument: null };

/** Wires the grammar entry point, the equivalents and the compendium reader
 * (module `ready`; tests inject their own). */
export function configureSpellOutcome(partial) {
  config = { ...config, ...partial };
}

export const spellOutcomeConfig = () => config;

/** The real compendium read: the entry's uuid, else the pack index by slug/name. */
export async function getSpellDocument(spellUuid, slug) {
  try {
    const doc = await globalThis.fromUuid?.(spellUuid);
    if (doc) return doc;
  } catch {
    /* fall through to the index */
  }
  const pack = globalThis.game?.packs?.get?.(SPELL_PACK);
  if (!pack) return null;
  const index = Array.from((await pack.getIndex?.({ fields: ["system.slug"] })) ?? []);
  const found = index.find((e) => e.system?.slug === slug || spellSlugOf(e.name) === slug);
  return found ? pack.getDocument(found._id) : null;
}

/** The resolution for `slug` using the configured seams, never rejecting. */
export function resolveConfigured({ spellUuid, slug, rank = null, degree = "failure" }, deps = {}) {
  return resolveSpellOutcome({
    spellUuid,
    slug,
    rank,
    degree,
    getDocument: deps.getDocument ?? config.getDocument ?? getSpellDocument,
    equivalents: deps.equivalents ?? config.equivalents,
    parse: deps.parse ?? config.parse,
  });
}

/** slug -> "spell" | "reviewed" | "none": the synchronous offering gate's view. */
const resolutions = new Map();
export const isSpellOutcomeResolved = (slug) => ["spell", "reviewed"].includes(resolutions.get(slug));
export const setSpellOutcomeResolution = (slug, via) => (via ? resolutions.set(slug, via) : resolutions.delete(slug));
export const clearSpellOutcomeResolutions = () => resolutions.clear();

/** Resolves each `{ spellUuid, slug }` (without applying) and records the
 * result for the sync gate. Returns slug -> resolution. */
export async function warmSpellOutcomes(entries, deps = {}) {
  const out = {};
  for (const { spellUuid, slug } of entries) {
    const r = await resolveConfigured({ spellUuid, slug }, deps);
    resolutions.set(slug, r.via);
    out[slug] = r;
  }
  return out;
}

// --- applying ----------------------------------------------------------------

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);
// #1105: compendium UUIDs are keyed by document id (see condition-uuid.mjs).
const conditionUuid = conditionItemUuid;
const conditionLabel = (c) => `${String(c.slug).split("-").map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ")}${c.value != null ? ` ${c.value}` : ""}`;

/**
 * Applies the spell's failure-degree outcome to `ctx.target` (the ability's
 * save already failed: nothing is rolled). The NPC ability is the origin and
 * every effect is agent-tagged. Marker flags (`saveOutcome`): `kind` ("spellEffect"
 * for a timed condition effect, "hostileActionBlock" for the Charm marker),
 * `spell`, `via`, `rank`, `counteractDC`, `counteractRank`, and
 * `counteractLevel` (2 x rank - 1, so curse.mjs's counteractRank() -- the
 * level halved, rounded up -- gives the spell's rank back).
 *
 * ctx: { combatant, item, target, dc, whisper?(html) } (the applyOne ctx).
 * deps (required by the caller): `applyOutcomeEffects`, `createTimedEffectFromRules`
 * (save-outcome-effects.mjs, injected so this file stays import-cycle free);
 * optional `getDocument`/`equivalents`/`parse` overriding the configured seams.
 * -> { applied, via: "spell" | "reviewed" | "none", items, reason?, notes? }
 */
export async function applySpellEffects({ ctx, spellSlug, spellUuid, abilityDC = null, rank = null, degree = "failure" }, deps = {}) {
  if (!SPELL_EQUIVALENT_DEGREES.includes(degree)) return { applied: false, via: "none", items: [], reason: `the ${degree} degree has no spell outcome to apply` };
  let resolved = await resolveConfigured({ spellUuid, slug: spellSlug, rank, degree }, deps);
  if (resolved.via === "none") return { applied: false, via: "none", items: [], reason: resolved.reason };
  let effectiveRank = rank;
  if (!Number.isInteger(effectiveRank)) {
    effectiveRank = spellRankFor({ creatureLevel: ctx.combatant?.actor?.level ?? 1, spell: resolved.spell.level });
    if (effectiveRank > resolved.spell.level) {
      const again = await resolveConfigured({ spellUuid, slug: spellSlug, rank: effectiveRank, degree }, deps);
      if (again.via !== "none") resolved = again;
    }
  }
  const { block, spell, via, notes = [] } = resolved;
  const dc = abilityDC ?? ctx.dc ?? null;
  const meta = { spell: spellSlug, via, rank: effectiveRank, counteractDC: dc, counteractRank: effectiveRank, counteractLevel: 2 * effectiveRank - 1 };
  const items = [];
  const origin = ctx.item?.name ?? "an NPC ability";
  try {
    for (const condition of block.conditions) {
      const seconds = condition.durationSeconds ?? block.durationSeconds ?? null;
      const uuid = conditionUuid(condition.slug);
      if (!uuid) {
        notes.push(`${condition.slug} is not a pf2e condition, so it was not applied`);
        continue;
      }
      const rule = {
        key: "GrantItem",
        uuid,
        ...(condition.value != null ? { alterations: [{ mode: "override", property: "badge-value", value: condition.value }] } : {}),
      };
      const created = await deps.createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [rule], seconds, {
        name: `${spell.name}: ${conditionLabel(condition)}`,
        description: `<p>${esc(conditionLabel(condition))} from the ${esc(spell.name)} spell (${esc(origin)}).</p>`,
        flags: {
          [MODULE_ID]: {
            agentSelfEffect: true,
            saveOutcome: { kind: "spellEffect", ...meta, ...(block.wakesOnDamage !== undefined ? { wakesOnDamage: block.wakesOnDamage } : {}) },
          },
        },
      });
      if (created) items.push(created);
    }
    if (block.effects.length) {
      const sub = { ...ctx, effectCreated: (item) => items.push(item) };
      const stamped = block.effects.map((e) => ({ ...e, spell: { name: spell.name, ...meta } }));
      const lines = await deps.applyOutcomeEffects(sub, stamped);
      const failed = lines.find((l) => /FAILED/.test(l));
      if (failed) return { applied: false, via, items, reason: failed, notes };
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: applying the ${spellSlug} spell effects failed:`, err?.message);
    return { applied: false, via, items, reason: err?.message ?? String(err), notes };
  }
  for (const note of notes) await ctx.whisper?.(`<p>${esc(spell.name)} (${esc(origin)}): ${esc(note)}</p>`);
  return { applied: true, via, items, notes };
}

// --- loading at `ready` --------------------------------------------------------

/**
 * Loads data/npc-spell-equivalents.json, wires the outcome grammar
 * (`parse(failureText)`, injected by module.mjs because npc-ability-parse
 * imports the offering code) and the compendium reader, then resolves every
 * reviewed spell once so the synchronous offering gate (npc-random-table's
 * `resolvable`) can read the result. Only spells with a reviewed equivalent
 * are warmed here; any other spell resolves (and is cached) through
 * npc-random-table's isOfferable. Never rejects.
 */
export async function loadSpellOutcomeSupport({ parse = null, getDocument = null } = {}) {
  configureSpellOutcome({ parse, ...(getDocument ? { getDocument } : {}) });
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-spell-equivalents.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const equivalents = loadSpellEquivalents(await res.json());
    configureSpellOutcome({ equivalents });
    const spellPack = globalThis.game?.packs?.get?.(SPELL_PACK);
    await loadSpellUuidMap({ getIndex: typeof spellPack?.getIndex === "function" ? (o) => spellPack.getIndex(o) : undefined }); // #2268: name -> id for the random table's links
    await warmSpellOutcomes(equivalents.map((e) => ({ slug: e.slug, spellUuid: e.spellUuid })));
  } catch (err) {
    console.warn(`${MODULE_ID} | #1105: spell-outcome support unavailable:`, err?.message ?? err);
  }
}

// --- #1105 Task 4: Charm enforcement -------------------------------------------

const effectsOf = (actor) => actor?.itemTypes?.effect ?? [];
const outcomeOf = (effect) => effect?.flags?.[MODULE_ID]?.saveOutcome ?? {};
const lastSegment = (uuid) => String(uuid ?? "").split(".").pop();

/** The Charm markers on `actor` (a spell-created hostileActionBlock; the
 * aura-linked block shares the kind but has no `spell`, and is not enforced). */
export function charmMarkersOf(actor) {
  return effectsOf(actor).filter((e) => outcomeOf(e).kind === "hostileActionBlock" && outcomeOf(e).spell === "charm");
}

/** #1903: the Calm markers on `actor` (a spell-created hostileActionBlock with `spell === "calm"`). */
export function calmMarkersOf(actor) {
  return effectsOf(actor).filter((e) => outcomeOf(e).kind === "hostileActionBlock" && outcomeOf(e).spell === "calm");
}

/** #1903: every effect Calm left on `actor`: the markers plus the linked -1 attack effects (`linkedEffect`, `spell === "calm"`). */
export function calmEffectsOf(actor) {
  return effectsOf(actor).filter((e) => outcomeOf(e).spell === "calm" && ["hostileActionBlock", "linkedEffect"].includes(outcomeOf(e).kind));
}

/** Candidate types that cannot be a hostile action against a creature: moving,
 * seeking, ending the turn, helping allies, self-only abilities. */
const NON_HOSTILE_TYPES = new Set(["stride", "seek", "endTurn", "castHeal", "castBuff", "castDualHeal", "npcSelf"]);

const targetsOf = (c) => [c.targetId, ...(c.targetIds ?? []), ...(c.affectedIds ?? []), ...(c.harmIds ?? []), ...(c.chainedIds ?? [])].filter(Boolean);

/**
 * Charm: "It can't use hostile actions against you". Removes every hostile
 * candidate that would target (or catch, as an area) the charmer; non-hostile
 * actions, other targets and `endTurn` stay. The list is returned unchanged
 * when `actor` has no Charm marker or the charmer is not in `combat`.
 */
export function charmCandidates(candidates, actor, combat) {
  try {
    const markers = charmMarkersOf(actor);
    if (!markers.length) return candidates;
    const charmers = new Set();
    for (const marker of markers) {
      const s = outcomeOf(marker);
      for (const cb of Array.from(combat?.combatants ?? [])) {
        if ((s.sourceTokenId && (cb.tokenId === s.sourceTokenId || cb.token?.id === s.sourceTokenId)) || (s.sourceActorUuid && cb.actor?.uuid === s.sourceActorUuid)) charmers.add(cb.id);
      }
    }
    if (!charmers.size) return candidates;
    return candidates.filter((c) => NON_HOSTILE_TYPES.has(c.type) || !targetsOf(c).some((id) => charmers.has(id)));
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: filtering Charm candidates failed:`, err?.message);
    return candidates;
  }
}

/**
 * #1903: Calm's failure text is "the creature can't use hostile actions" (all of
 * them, not only against the caster as Charm's is). Removes every hostile
 * candidate from an actor carrying a Calm marker; moving, seeking, helping
 * allies, self-only abilities and `endTurn` stay. The list is returned
 * unchanged when `actor` has no Calm marker (the -1 attack effect of a success
 * blocks nothing).
 */
export function calmCandidates(candidates, actor) {
  try {
    if (!calmMarkersOf(actor).length) return candidates;
    return candidates.filter((c) => NON_HOSTILE_TYPES.has(c.type));
  } catch (err) {
    console.error(`${MODULE_ID} | #1903: filtering Calm candidates failed:`, err?.message);
    return candidates;
  }
}

/** The turn-start reminder for a human-driven charmed creature, or null. */
export function charmReminder(actor) {
  const markers = charmMarkersOf(actor);
  if (!markers.length) return null;
  const lines = markers.map((m) => `<li>${esc(m.name ?? "Charm")}</li>`).join("");
  return `<p>You are charmed and can't use hostile actions against the creature that charmed you:</p><ul>${lines}</ul>`;
}

async function removeMarkers(actor, markers, deps, reason) {
  const ids = markers.map((m) => m.id).filter(Boolean);
  if (!ids.length) return false;
  deps.markDeletion?.(ids);
  await actor.deleteEmbeddedDocuments("Item", ids);
  const who = esc(actor.name ?? "The creature");
  await deps.announce?.(`<p>${who}: ${markers.map((m) => esc(m.name ?? "the spell effect")).join(", ")} ends (${esc(reason)}).</p>`);
  return true;
}

const handledMessages = new Set();
/** Test seam. */
export const resetSpellMessages = () => handledMessages.clear();

/**
 * #1903: "if the dragon takes any hostile action against those affected, it
 * breaks the effect for all creatures". `victim` is the target of the hostile
 * action; when it carries Calm from the acting creature (`fromSource`), every
 * Calm marker and linked effect that creature applied, on any creature
 * `deps.allActors()` returns (else the victim alone), is removed, with one
 * announcement. A hostile action against a creature Calm did not affect ends nothing.
 */
async function endCalmOnHostileAction(victim, message, fromSource, deps) {
  if (!calmEffectsOf(victim).some((e) => fromSource(outcomeOf(e)))) return false;
  const seen = new Set();
  const actors = [victim, ...(deps.allActors?.() ?? [])].filter((a) => {
    const key = a?.uuid ?? a?.id;
    if (!a || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const quiet = { ...deps, announce: undefined };
  let ended = false;
  for (const actor of actors) {
    const affected = calmEffectsOf(actor).filter((e) => fromSource(outcomeOf(e)));
    if (affected.length) ended = (await removeMarkers(actor, affected, quiet, "Calm")) || ended;
  }
  if (ended) await deps.announce?.(`<p>Calm ends: ${esc(message.speaker?.alias ?? "the caster")} took a hostile action.</p>`);
  return ended;
}

/**
 * createChatMessage body (active GM only): Charm ends when the CHARMER uses a
 * hostile action against the target (real text: "If you use hostile actions
 * against the target, the spell ends"). A hostile action here is an attack or
 * spell-attack roll by the charmer's token at the charmed creature, or the
 * charmed creature's damaging save against an effect the charmer originated.
 * deps: { isActiveGm(), resolveActor(uuid), resolveSpeakerActor(message),
 * announce(html), markDeletion?(ids) }. Resolves true when a marker ended;
 * never throws.
 */
export async function endCharmOnHostileAction(message, deps) {
  try {
    if (!deps.isActiveGm?.()) return false;
    const ctx = message?.flags?.pf2e?.context;
    if (!ctx) return false;
    const attack = ctx.type === "attack-roll" || ctx.type === "spell-attack-roll";
    const damagingSave = ctx.type === "saving-throw" && (ctx.options ?? []).includes("damaging-effect");
    if (!attack && !damagingSave) return false;
    if (message.id) {
      if (handledMessages.has(message.id)) return false;
      handledMessages.add(message.id);
    }
    let victim;
    let fromCharmer;
    if (attack) {
      victim = ctx.target?.actor ? await deps.resolveActor(ctx.target.actor) : null;
      const speaker = message.speaker ?? {};
      fromCharmer = (s) => (speaker.token && s.sourceTokenId === speaker.token) || (speaker.actor && s.sourceActorUuid && lastSegment(s.sourceActorUuid) === speaker.actor);
    } else {
      victim = await deps.resolveSpeakerActor(message);
      const origin = message.flags.pf2e.origin?.actor ?? null;
      fromCharmer = (s) => Boolean(origin && s.sourceActorUuid && (origin === s.sourceActorUuid || lastSegment(origin) === lastSegment(s.sourceActorUuid)));
    }
    if (!victim) return false;
    const ending = charmMarkersOf(victim).filter((m) => fromCharmer(outcomeOf(m)));
    const charmEnded = await removeMarkers(victim, ending, deps, "the charmer used a hostile action against it");
    const calmEnded = await endCalmOnHostileAction(victim, message, fromCharmer, deps);
    return charmEnded || calmEnded;
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: ending Charm on a hostile action failed:`, err?.message);
    return false;
  }
}

/**
 * A counteract check (read by #1096's classifier) aimed at a creature ends the
 * spell markers (Charm, Sleep) it beats; each carries counteractDC and
 * counteractLevel. deps: { isActiveGm(), classify(message), beats({ result,
 * curse: { counteractDC, counteractLevel } }), targetActors(message, result),
 * announce, markDeletion? }. Resolves true when a marker was removed; never throws.
 */
export async function counteractSpellMarkers(message, deps) {
  try {
    if (!deps.isActiveGm?.()) return false;
    const result = deps.classify(message);
    if (!result) return false;
    let removed = false;
    for (const actor of (await deps.targetActors(message, result)) ?? []) {
      const beaten = effectsOf(actor).filter((e) => {
        const s = outcomeOf(e);
        return s.spell && s.counteractDC != null && deps.beats({ result, curse: { counteractDC: s.counteractDC, counteractLevel: s.counteractLevel } });
      });
      if (beaten.length) removed = (await removeMarkers(actor, beaten, deps, "counteracted")) || removed;
    }
    return removed;
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: counteracting a spell marker failed:`, err?.message);
    return false;
  }
}

// --- #1105 Task 5: Sleep wake-on-damage ------------------------------------------

/** The Sleep markers on `actor`. The effects-pack path's marker is also kind
 * "spellEffect" but has no `spell`, so `spell === "sleep"` is required; one
 * that says `wakesOnDamage: false` does not wake from damage. */
export function sleepMarkersOf(actor) {
  return effectsOf(actor).filter((e) => outcomeOf(e).kind === "spellEffect" && outcomeOf(e).spell === "sleep");
}

const activeGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;

/**
 * `actor` took `damage`: ends its Sleep effect (the Unconscious it granted goes
 * with it; an Unconscious from 0 HP is a different condition and is untouched)
 * unless the effect says `wakesOnDamage: false`. Active GM client only; a
 * failure is logged and never blocks the damage. deps: { isActiveGm?(),
 * announce?(html) }. Resolves true when the sleeper woke.
 */
export async function wakeSleeperOnDamage({ actor, damage }, deps = {}) {
  try {
    if (!(Number(damage) > 0)) return false;
    if (!(deps.isActiveGm ?? activeGm)()) return false;
    const waking = sleepMarkersOf(actor).filter((m) => outcomeOf(m).wakesOnDamage !== false);
    if (!waking.length) return false;
    await actor.deleteEmbeddedDocuments("Item", waking.map((m) => m.id));
    await deps.announce?.(`<p><strong>${esc(actor.name ?? "The creature")}</strong> wakes: the damage ends Sleep.</p>`);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: waking a sleeper failed:`, err?.message);
    return false;
  }
}

/** actor key -> its HP before the latest HP-changing update (kept only for sleepers). */
const sleeperHpBefore = new Map();
const hpKey = (actor) => actor?.uuid ?? actor?.id ?? null;
const hpOf = (actor) => actor?.system?.attributes?.hp?.value;
const hpChange = (changes) => changes?.system?.attributes?.hp?.value;

/** `preUpdateActor`: remembers a sleeper's HP so the update can be read as damage. */
export function rememberHpBeforeSleepUpdate(actor, changes) {
  try {
    const key = hpKey(actor);
    if (!key || typeof hpChange(changes) !== "number") return;
    if (sleepMarkersOf(actor).length && Number.isFinite(hpOf(actor))) sleeperHpBefore.set(key, hpOf(actor));
    else sleeperHpBefore.delete(key);
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: remembering a sleeper's HP failed:`, err?.message);
  }
}

/** `updateActor`: an HP drop on a sleeper wakes it. The damage is the HP lost
 * since the preUpdate baseline, else `options.damageTaken`. Resolves true when it woke. */
export async function handleSleepActorUpdate(actor, changes, options = {}, deps = {}) {
  try {
    if (!hasDamageSignal(changes, options)) return false; // #2020: damage absorbed by temp HP counts
    const key = hpKey(actor);
    const before = key ? sleeperHpBefore.get(key) : undefined;
    if (key) sleeperHpBefore.delete(key);
    const damage = damageTakenIn({ changes, options, before, after: hpOf(actor) });
    return await wakeSleeperOnDamage({ actor, damage }, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: Sleep damage seam failed:`, err?.message);
    return false;
  }
}
