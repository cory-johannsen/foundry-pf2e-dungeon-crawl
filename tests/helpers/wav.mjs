// #4403: a tiny PCM WAV of a given length (44.1 kHz mono 16-bit, silence), lifted from tests/sound-duration-audit.test.mjs. Made-up audio only.
export const wav = (seconds) => {
  const dataBytes = Math.round(88200 * seconds);
  const b = Buffer.alloc(44 + dataBytes);
  b.write("RIFF", 0, "latin1"); b.writeUInt32LE(36 + dataBytes, 4); b.write("WAVE", 8, "latin1"); b.write("fmt ", 12, "latin1");
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36, "latin1"); b.writeUInt32LE(dataBytes, 40);
  return b;
};
