/**
 * #1094: pure gate for a restricted human-driven character (#987
 * `restrictActions`). `classifyRoll` reads a pending ChatMessage (flags.pf2e
 * and the synchronous `message.item`) the way reaction-intercept.mjs does;
 * `decideRoll` says whether to block. No Foundry globals. Anything
 * unclassifiable is `other` and is never blocked.
 */
const SAVES = ["fortitude", "reflex", "will"];

function costKind(item) {
  const v = item?.system?.actionType?.value;
  return v === "action" ? "action" : v === "reaction" ? "reaction" : v === "free" ? "free" : "other";
}

/** Skill actions (the `action:<slug>` roll option) that carry the auditory trait but name no item. */
const AUDITORY_ACTION_SLUGS = ["demoralize"];

/**
 * #1664: whether a pending message is an auditory action. Any of: the item's trait list
 * (a spell or action card), the roll context's `traits` (strings or `{ name }`), the
 * roll options (`auditory` or `item:trait:auditory`), or a skill action known to be
 * auditory (Demoralize). Missing data is `false`, so nothing unclassifiable is blocked.
 */
export function isAuditoryRoll(message) {
  try {
    const ctx = message?.flags?.pf2e?.context;
    const named = (t) => String(t?.name ?? t).toLowerCase() === "auditory";
    if ((message?.item?.system?.traits?.value ?? []).some(named)) return true;
    if (Array.isArray(ctx?.traits) && ctx.traits.some(named)) return true;
    const options = Array.isArray(ctx?.options) ? ctx.options : [];
    if (options.some((o) => o === "auditory" || o === "item:trait:auditory")) return true;
    return options.some((o) => typeof o === "string" && o.startsWith("action:") && AUDITORY_ACTION_SLUGS.includes(o.slice("action:".length)));
  } catch {
    return false;
  }
}

/**
 * #1664: the speech decision. Blocks only an auditory roll by a non-GM while a live
 * Steal Breath marker restricts speech; the reason names the roll.
 */
export function decideSpeech({ speech, markerLive, isGm, label }) {
  if (!speech || !markerLive || isGm) return { block: false };
  return { block: true, reason: `${label ?? "this action"} has the auditory trait and you can't speak (Steal Breath)` };
}

export function classifyRoll(message) {
  const c = classifyRollKind(message);
  return { ...c, speech: isAuditoryRoll(message) };
}

function classifyRollKind(message) {
  try {
    const pf2e = message?.flags?.pf2e;
    const ctx = pf2e?.context && typeof pf2e.context === "object" ? pf2e.context : null;
    const origin = pf2e?.origin;
    const item = message?.item;
    const itemName = item?.name;
    const type = ctx?.type;
    if (type === "saving-throw") {
      const save = [ctx.statistic, ...(Array.isArray(ctx.domains) ? ctx.domains : [])].find((s) => SAVES.includes(s));
      return { kind: "escapeSave", save, label: save ?? "save" };
    }
    if (type === "attack-roll" || type === "spell-attack-roll") {
      return { kind: "action", label: itemName ?? (type === "attack-roll" ? "Strike" : "spell attack") };
    }
    if (type === "skill-check") {
      const options = Array.isArray(ctx.options) ? ctx.options : [];
      const opt = options.find((o) => typeof o === "string" && o.startsWith("action:"));
      const slug = opt ? opt.slice("action:".length) : ctx.action;
      return slug ? { kind: "action", label: String(slug) } : { kind: "other", label: "skill check" };
    }
    if (type === "spell-cast" || (!ctx && origin?.type === "spell")) return { kind: "action", label: itemName ?? "spell" };
    if (!ctx && (origin?.type === "feat" || origin?.type === "action" || origin?.type === "equipment")) {
      return { kind: costKind(item), label: itemName ?? "action" };
    }
    return { kind: "other", label: itemName ?? String(type ?? "message") };
  } catch {
    return { kind: "other", label: "message" };
  }
}

export function decideRoll({ restriction, kind, label, isOwnTurn, allowOnce }) {
  if (kind !== "action" && kind !== "reaction" && kind !== "free") return { block: false };
  const restricts = restriction?.restricts ?? ["action"];
  if (!restricts.includes(kind)) return { block: false };
  if (kind === "action" && !isOwnTurn) return { block: false };
  if (allowOnce?.kind === kind) return { block: false, consumeAllowOnce: true };
  return { block: true, reason: `${label ?? kind} (${kind}) is not allowed while you are restricted to a ${restriction?.save ?? "permitted"} save` };
}
