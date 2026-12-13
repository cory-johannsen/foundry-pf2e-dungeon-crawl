/**
 * #2143: the offered-options log. For every decision made through `resolveReactions` (reactions, own-event options such as Wicked Bite,
 * the Cover Fire duck) one GM-only `agentLog` record says which options were offered, which (if any) was chosen and where the choice came
 * from; and an own-event trigger a creature has a free row for but no option passed its gates for logs "not offered". A live check can then
 * tell "offered and declined" from "never offered". The writers (`append`, `render`) are injected, so this file imports nothing from the
 * combat code. Never throws: a failing write is a warning and the reaction goes on.
 */

const MODULE_ID = "pf2e-dungeon-crawl";

const humanize = (key) => String(key).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim();

/** One option's display name: an explicit `optionLabel`, a choose-one option as `<entry> (<option label>)`, a keyed option, a short summary, the def label. */
export function optionName(option) {
  const ctx = option?.ctx ?? {};
  const def = option?.def ?? {};
  if (ctx.optionLabel) return String(ctx.optionLabel);
  const base = def.label ?? ctx.item?.name ?? def.id ?? "option";
  if (ctx.entry?.name && ctx.option?.label) return `${ctx.entry.name} (${ctx.option.label})`;
  if (option?.optionKey) return `${base} (${humanize(option.optionKey)})`;
  if (def.label) return def.label;
  if (typeof ctx.summary === "string" && ctx.summary) return ctx.summary.split(":")[0].trim();
  return String(def.id ?? "option");
}

const unique = (names) => [...new Set(names)];

/** The ability the group belongs to: its first option's item name, else its def label. */
function abilityName(group) {
  const first = group?.[0]?.option ?? group?.[0] ?? {};
  return first.ctx?.item?.name ?? first.def?.label ?? first.def?.id ?? "Reaction";
}

const unwrap = (entry) => entry?.option ?? entry;

/** `<ability>: offered A, B; chose B (model)` and its variants (see the plan's line formats). */
export function offeredLine(group, decision) {
  const options = (group ?? []).map(unwrap);
  const names = unique(options.map(optionName));
  const head = `${abilityName(group)}: offered ${names.join(", ")}`;
  const chosen = decision?.choice ? optionName(unwrap(decision.choice)) : null;
  const source = decision?.source ?? "unknown";
  if (chosen) return source === "policy" && options.length === 1 ? `${head}; ran ${chosen}` : `${head}; chose ${chosen} (${source})`;
  if (source === "declined") return `${head}; declined (model)`;
  if (source === "policy") return `${head}; not used (policy)`;
  return `${head}; none chosen (${source})`;
}

/** The GM-only `agentLog` record for one decided group. */
export function buildOfferedRecord({ combat, reactor, group, decision }) {
  const options = (group ?? []).map(unwrap);
  return {
    combatantId: reactor?.id ?? null,
    tokenId: reactor?.token?.id ?? reactor?.tokenId ?? null,
    round: combat?.round ?? 0,
    turn: combat?.turn ?? 0,
    candidateId: null,
    type: "offeredOptions",
    kind: null,
    cost: null,
    summary: offeredLine(group, decision),
    target: null,
    result: { text: "", tone: "neutral" },
    gmNote: null,
    rationale: decision?.rationale ?? null,
    source: decision?.source ?? null,
    visibility: "gm",
    offered: unique(options.map(optionName)),
    chosen: decision?.choice ? optionName(unwrap(decision.choice)) : null,
  };
}

/** Whether this combatant's turn card for `round` already exists (a GM-only first record must never create, and so whisper, the card). */
function hasTurnCard(combat, combatantId, round) {
  try {
    return Boolean((combat?.getFlag?.(MODULE_ID, "agentTurnCards") ?? {})[`${combatantId}:${round}`]);
  } catch {
    return false;
  }
}

async function write(combat, reactor, record, { append, render }) {
  const stored = await append(combat, record);
  if (stored && hasTurnCard(combat, reactor.id, record.round)) await render(combat, reactor.id, record.round);
}

/** Logs one decided group. Never throws. */
export async function logOfferedOptions(args, writers = {}) {
  try {
    const { combat, reactor, group, decision } = args ?? {};
    if (!combat || !reactor?.id || !group?.length) return;
    await write(combat, reactor, buildOfferedRecord({ combat, reactor, group, decision }), writers);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2143: logging the offered options failed:`, err?.message ?? err);
  }
}

/** Logs `<row label>: not offered (no option passed its gates)` once per label. Never throws. */
export async function logNotOffered(args, writers = {}) {
  try {
    const { combat, reactor, trigger, labels } = args ?? {};
    if (!combat || !reactor?.id) return;
    for (const label of unique(labels ?? [])) {
      await write(combat, reactor, {
        combatantId: reactor.id,
        tokenId: reactor.token?.id ?? reactor.tokenId ?? null,
        round: combat.round ?? 0,
        turn: combat.turn ?? 0,
        candidateId: null,
        type: "offeredOptions",
        kind: null,
        cost: null,
        summary: `${label}: not offered (no option passed its gates)`,
        target: null,
        result: { text: "", tone: "neutral" },
        gmNote: null,
        rationale: null,
        source: "policy",
        visibility: "gm",
        trigger: trigger ?? null,
        offered: [],
        chosen: null,
      }, writers);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #2143: logging a not-offered own event failed:`, err?.message ?? err);
  }
}
