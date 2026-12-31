// #3857: the length of a sound sample for the Sound Preview window.
// A leaf: no imports. The length comes from file metadata only (an HTMLAudioElement with
// preload "metadata": nothing is decoded or played); a failure or a stream (Infinity/NaN) is
// "unknown" (null), cached so a re-render never retries it; every read is bounded by a timeout
// and the window never has more than a few loads in flight.

/** #4195: no sound a slot's pool offers is longer than this (strictly greater is "long"); the one source for the window, the CI check and the audit tool. */
export const MAX_POOL_SOUND_SECONDS = 4;

const TIMEOUT_MS = 5000;
const LIMIT = 6;

/** decoded path -> Promise<number | null>, for the window's lifetime (the window clears it on close). */
const cache = new Map();

export function clearDurationCache() {
  cache.clear();
}

const decode = (p) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};

/** `m:ss`, rounded to the nearest second; only a length under one second shows a decimal (`0:00.4`), so it never reads as `0:00`. "" for anything not a finite non-negative number. */
export function formatDuration(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 1) {
    const tenths = Math.round(seconds * 10);
    if (tenths < 10) return `0:00.${tenths}`;
    return "0:01";
  }
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** #4195: the long marker: a CSS class and a title naming the limit (the element may be a bare stub; this never throws). */
function markLong(el) {
  try {
    el.classList?.add("pf2edc-sound-preview__long");
    const label = globalThis.game?.i18n?.localize?.("PF2EDC.SoundPreview.Long");
    if (label && label !== "PF2EDC.SoundPreview.Long") el.title = label;
  } catch {
    /* a marker failure changes nothing */
  }
}

/** The length of one sample in seconds, or null when unknown. Never throws. */
export function soundDuration(path, deps = {}) {
  const key = typeof path === "string" ? decode(path) : "";
  if (!key) return Promise.resolve(null);
  if (cache.has(key)) return cache.get(key);
  const AudioCtor = "Audio" in deps ? deps.Audio : globalThis.Audio;
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const p = new Promise((resolve) => {
    try {
      if (typeof AudioCtor !== "function") return resolve(null);
      const audio = new AudioCtor();
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          audio.removeEventListener?.("loadedmetadata", onMeta);
          audio.removeEventListener?.("error", onError);
          audio.src = "";
        } catch { /* a cleanup failure changes nothing */ }
        resolve(value);
      };
      const onMeta = () => done(Number.isFinite(audio.duration) && audio.duration >= 0 ? audio.duration : null);
      const onError = () => done(null);
      const timer = setTimeout(() => done(null), timeoutMs);
      audio.preload = "metadata";
      audio.addEventListener("loadedmetadata", onMeta);
      audio.addEventListener("error", onError);
      audio.src = key.split("/").map(encodeURIComponent).join("/");
    } catch {
      resolve(null);
    }
  });
  cache.set(key, p);
  return p;
}

/**
 * Fills every `[data-sound-path]` duration element under `root` with its sample's length, at most `limit`
 * loads at a time; a path in two lists loads once and fills both; an unknown length leaves the element empty;
 * an element no longer in the document is skipped.
 */
export async function fillDurations(root, { limit = LIMIT, deps = {}, selector = ".pf2edc-sound-preview__duration[data-sound-path]" } = {}) {
  if (!root?.querySelectorAll) return;
  const byPath = new Map();
  for (const el of root.querySelectorAll(selector)) {
    const key = decode(el?.dataset?.soundPath ?? "");
    if (!key) continue;
    if (!byPath.has(key)) byPath.set(key, []);
    byPath.get(key).push(el);
  }
  const queue = [...byPath.entries()];
  const worker = async () => {
    while (queue.length) {
      const [key, els] = queue.shift();
      const seconds = await soundDuration(key, deps);
      const text = formatDuration(seconds);
      if (!text) continue;
      // #4195: a sound over the pool limit is marked (display only: it is never removed or blocked)
      const long = seconds > MAX_POOL_SOUND_SECONDS;
      for (const el of els) {
        if (el.isConnected === false) continue;
        el.textContent = text;
        if (long) markLong(el);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, queue.length)) }, worker));
}
