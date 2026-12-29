// #4195: audio length from the file header alone (no decoding): Ogg Vorbis (last page granule over the sample rate) and PCM WAV
// (data bytes over the byte rate). Node-only helper for the CI check of the bundled pools and the local audit tool. Never throws:
// anything unreadable is null ("unknown"), which the callers report instead of passing silently.

const ascii = (buf, at, n) => {
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(buf[at + i]);
  return s;
};
const view = (buf) => (buf?.buffer ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength) : null);

/** Seconds of an Ogg Vorbis file, or null. */
export function oggDurationSeconds(buf) {
  try {
    const dv = view(buf);
    if (!dv || buf.length < 58 || ascii(buf, 0, 4) !== "OggS") return null;
    // the identification header is packet 1 of the first page: 27-byte page header + segment table, then \x01vorbis
    const segs = buf[26];
    const body = 27 + segs;
    if (ascii(buf, body + 1, 6) !== "vorbis" || buf[body] !== 1 || buf.length < body + 16) return null;
    const rate = dv.getUint32(body + 12, true);
    if (!(rate > 0)) return null;
    // the last page: scan backwards for the capture pattern whose granule is set
    for (let i = buf.length - 27; i >= 0; i--) {
      if (buf[i] === 0x4f && ascii(buf, i, 4) === "OggS") {
        if (i === 0) return null; // only the identification page: no length
        const granule = Number(dv.getBigInt64(i + 6, true));
        return granule > 0 ? granule / rate : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Seconds of a RIFF/WAVE file, or null. */
export function wavDurationSeconds(buf) {
  try {
    const dv = view(buf);
    if (!dv || buf.length < 44 || ascii(buf, 0, 4) !== "RIFF" || ascii(buf, 8, 4) !== "WAVE") return null;
    let byteRate = 0;
    let at = 12;
    while (at + 8 <= buf.length) {
      const id = ascii(buf, at, 4);
      const size = dv.getUint32(at + 4, true);
      if (id === "fmt " && at + 20 <= buf.length) byteRate = dv.getUint32(at + 16, true);
      if (id === "data") return byteRate > 0 ? Math.min(size, buf.length - at - 8) / byteRate : null;
      at += 8 + size + (size % 2);
    }
    return null;
  } catch {
    return null;
  }
}

/** Seconds of `buf` read by the extension of `fileName` (.ogg / .wav), else null. */
export function audioDurationSeconds(fileName, buf) {
  const ext = String(fileName ?? "").toLowerCase().split(".").pop();
  if (ext === "ogg") return oggDurationSeconds(buf);
  if (ext === "wav") return wavDurationSeconds(buf);
  return null;
}
