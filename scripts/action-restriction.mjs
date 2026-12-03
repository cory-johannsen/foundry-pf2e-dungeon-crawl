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

export function classifyRoll(message) {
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
