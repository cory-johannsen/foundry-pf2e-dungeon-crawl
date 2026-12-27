/**
 * #3352: a driver for the toggleable `first-attack` roll option (Mark for Death, Hunt Will, the Hunt Prey family: "the first time
 * ... hits [the prey] in a round, ... an additional 1d8 precision damage") and for the `hunted-prey` toggles beside it (+2 Seek/Track,
 * ignored range penalty). The creature's own ability item carries them as item-sourced `RollOption` rules; nothing in pf2e flips
 * them for an NPC, so the precision damage and the Seek/Track bonus never applied.
 *
 * The reviewed table (data/npc-first-attack-toggles.json) pins each carrier text by `descriptionHash` (whole-or-nothing: a changed
 * text drops only its own row) and names the options to flip, their domain, their scope and where the mark comes from.
 * `withFirstAttackToggle` flips them around ONE roll when the roll's target is a marked target of the actor, then clears them in
 * `finally`. The `firstPerRound` options are spent only when the roll HITS (the texts say "the first time ... hits"; the toggle is
 * set before the attack roll and the damage rider rolls only on a hit, so a miss must not consume it; the older `withMarkedToggle`
 * writes its used flag whenever the roll resolves, which is why this driver takes the outcome back).
 *
 * Pure but for the actor/item calls it is handed; `fetch` only in the loader.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The roll options the table may flip (the audit's universe): every toggle the pf2e 8.7.2 texts hang their first-hit and prey benefits on. */
export const TOGGLE_OPTIONS = Object.freeze(["first-attack", "precision-edge", "hunted-prey", "target:mark:hunted-prey", "target:mark:hunt-will"]);
/** The options that carry a first-hit precision rider: spent on the first hit of a round (the rest hold for the whole roll). */
export const FIRST_HIT_OPTIONS = Object.freeze(["first-attack", "precision-edge"]);
const SCOPES = ["firstPerRound", "perAction"];
const ACTIONS = ["strike", "seek", "track"];
/** The `source` of a row whose marks are the Hunt Prey family's designation (the `designatedPrey` actor flag). */
export const DESIGNATED_PREY = "designated-prey";
/** The abilities whose designation is the Hunt Prey family's prey: the marked-target family's `markedBy` for the Hunt Prey / On the Hunt entries (Effect: Hunt Prey is the mark). */
export const DESIGNATING_ABILITIES = Object.freeze(["hunt-prey", "on-the-hunt"]);
export const DESIGNATED_FLAG = "designatedPrey";
/** The per-carrier flag recording the round (and combat) its first hit was spent in. */
export const USED_FLAG = "firstAttackUsed";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

function optionProblems(o, where) {
  const p = [];
  if (!isObj(o)) return [`${where}: must be an object`];
  for (const k of Object.keys(o)) if (!["option", "domain", "scope", "actions"].includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
  if (!TOGGLE_OPTIONS.includes(o.option)) p.push(`${where}: option must be one of ${TOGGLE_OPTIONS.join("/")}`);
  if (!/^[a-z][a-z0-9-]*$/.test(String(o.domain))) p.push(`${where}: domain must be a lowercase slug`);
  if (!SCOPES.includes(o.scope)) p.push(`${where}: scope must be one of ${SCOPES.join("/")}`);
  if (!Array.isArray(o.actions) || !o.actions.length || !o.actions.every((a) => ACTIONS.includes(a))) p.push(`${where}: actions must be a non-empty list drawn from ${ACTIONS.join("/")}`);
  if (o.scope === "firstPerRound" && !(Array.isArray(o.actions) && o.actions.length === 1 && o.actions[0] === "strike")) p.push(`${where}: a firstPerRound option is a Strike option`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!["key", "name", "descriptionHash", "carrier", "source", "options", "reviewer", "fixture"].includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^first-attack\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be first-attack|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!["item", "effect"].includes(e.carrier)) p.push("carrier must be item or effect");
  if (!(e.source === DESIGNATED_PREY || SLUG_RE.test(String(e.source)))) p.push(`source must be ${DESIGNATED_PREY} or the slug of the mark-creating ability (markedBy)`);
  if (!Array.isArray(e.options) || !e.options.length) p.push("options must be a non-empty list");
  else e.options.forEach((o, i) => p.push(...optionProblems(o, `options[${i}]`)));
  if (Array.isArray(e.options)) {
    const seen = new Set(e.options.map((o) => `${o?.domain}|${o?.option}`));
    if (seen.size !== e.options.length) p.push("options must be unique per domain and option");
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || Object.keys(f).length !== 2) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateFirstAttackTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no rows (nothing is driven); failures are not cached. */
export async function loadFirstAttackTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-first-attack-toggles.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateFirstAttackTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #3352: skipping first-attack table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #3352: first-attack table unavailable:`, err?.message ?? err);
    return [];
  }
}

export const getFirstAttackTable = () => TABLE_CACHE ?? [];
/** Test seam: replaces (or clears, with null) the cached table. */
export function setFirstAttackTable(entries) {
  TABLE_CACHE = entries;
}

/** The row whose name and description hash both match `item`, or null. */
export function firstAttackRowFor(item, table = getFirstAttackTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  if (!table.some((e) => e.name === item.name)) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * The actor's mark sources, `[{ tokenUuid, source, kind }]`: the effects the marked-target family created (flags `markTargetTokenUuid` and
 * `markedBy`, the ability's slug: Mark for Death, Hunt Will) and the Hunt Prey family's designation (the `designatedPrey` actor flag,
 * `{ tokenUuid, source }`, `source` the designating ability's slug). `kind` is "effect" or "designated". Never throws.
 */
export function markedTargetsOf(actor) {
  const out = [];
  try {
    for (const e of actor?.itemTypes?.effect ?? []) {
      const f = e?.flags?.[MODULE_ID];
      if (f?.agentSelfEffect === true && isStr(f.markTargetTokenUuid) && isStr(f.markedBy)) out.push({ tokenUuid: f.markTargetTokenUuid, source: f.markedBy, kind: "effect" });
    }
    const d = actor?.flags?.[MODULE_ID]?.[DESIGNATED_FLAG];
    if (isStr(d?.tokenUuid)) out.push({ tokenUuid: d.tokenUuid, source: isStr(d.source) ? d.source : DESIGNATED_PREY, kind: "designated" });
  } catch {
    /* an unreadable actor has no marks */
  }
  return out;
}

const rowSourceMatches = (row, mark) =>
  row.source === DESIGNATED_PREY ? mark.kind === "designated" || (mark.kind === "effect" && DESIGNATING_ABILITIES.includes(mark.source)) : mark.kind === "effect" && mark.source === row.source;

const HIT = new Set(["success", "criticalSuccess"]);
const hitOf = (result) => HIT.has(typeof result === "string" ? result : result?.outcome);
const usedThisRound = (carrier, combat) => {
  const u = carrier?.flags?.[MODULE_ID]?.[USED_FLAG];
  return isObj(u) && u.round === combat?.round && u.combatId === combat?.id;
};

/**
 * Flips the table's options for the actor's matching rows around `run()` (one roll of `action`: "strike", "seek" or "track") when
 * `target` is one of the actor's marked targets for the row's source, and always clears them in `finally`. A `firstPerRound` option
 * is set only when this carrier has not spent its first hit this round, and is spent only when `run()` returns a hit (`"success"` /
 * `"criticalSuccess"`, or an object with that `outcome`): a miss, a throw or a reaction that turned the hit into a miss spends nothing.
 * A missing or failing `toggleRollOption` skips that option (`deps.gmNote`, default console.warn): the roll still runs. Returns the
 * result of `run()` unchanged; with no matching row it is just `run()`. `deps.table` replaces the loaded table (tests).
 */
export async function withFirstAttackToggle(combat, combatant, target, action, run, deps = {}) {
  const actor = combatant?.actor;
  const targetUuid = target?.token?.uuid;
  let applied = [];
  try {
    // Marks first: an actor with no mark on this target (almost every Strike) never loads the table.
    const marks = actor && targetUuid ? markedTargetsOf(actor).filter((m) => m.tokenUuid === targetUuid) : [];
    const table = marks.length ? (deps.table ?? (await loadFirstAttackTable())) : [];
    if (marks.length && table.length) {
      for (const item of Array.from(actor.items ?? [])) {
        const row = firstAttackRowFor(item, table);
        if (!row || row.carrier !== "item" || !marks.some((m) => rowSourceMatches(row, m))) continue;
        applied.push({ row, carrier: item });
      }
      for (const effect of Array.from(actor.itemTypes?.effect ?? [])) {
        const row = firstAttackRowFor(effect, table);
        if (!row || row.carrier !== "effect" || !marks.some((m) => rowSourceMatches(row, m))) continue;
        applied.push({ row, carrier: effect });
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3352: reading the first-attack rows failed:`, err?.message ?? err);
    applied = [];
  }
  const flipped = [];
  const gmNote = deps.gmNote ?? ((msg) => console.warn(`${MODULE_ID} | #3352: ${msg}`));
  for (const { row, carrier } of applied) {
    for (const o of row.options) {
      if (!o.actions.includes(action)) continue;
      if (o.scope === "firstPerRound" && usedThisRound(carrier, combat)) continue;
      try {
        if (typeof actor.toggleRollOption !== "function") throw new Error("actor.toggleRollOption is unavailable");
        await actor.toggleRollOption(o.domain, o.option, carrier.id, true);
        flipped.push({ row, carrier, o });
      } catch (err) {
        await gmNote(`${row.name}: could not set toggle "${o.option}" (${err?.message}); the roll proceeds without it.`);
      }
    }
  }
  if (!flipped.length) return run();
  try {
    const result = await run();
    if (hitOf(result)) {
      const spent = new Set(flipped.filter(({ o }) => o.scope === "firstPerRound").map(({ carrier }) => carrier));
      for (const carrier of spent) {
        try {
          await carrier.setFlag(MODULE_ID, USED_FLAG, { combatId: combat?.id ?? null, round: combat?.round ?? null });
        } catch (err) {
          console.warn(`${MODULE_ID} | #3352: could not record the spent first hit:`, err?.message);
        }
      }
    }
    return result;
  } finally {
    for (const { carrier, o } of flipped) {
      try {
        await actor.toggleRollOption(o.domain, o.option, carrier.id, false);
      } catch (err) {
        console.warn(`${MODULE_ID} | #3352: could not clear toggle "${o.option}":`, err?.message);
      }
    }
  }
}
