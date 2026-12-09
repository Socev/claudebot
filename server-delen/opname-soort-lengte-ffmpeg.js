'use strict';
// server-delen/opname-soort-lengte-ffmpeg.js — uit server.js geknipt (regels 20077–20118 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
// ── opname: soort en lengte, zonder ffmpeg (Whisper slikt MPEG4/AAC, 3GPP/AMR en WAV rechtstreeks; gemeten 9-10) ──
function telMp4Seconden(b) {
  if (b.length < 16 || b.toString('ascii', 4, 8) !== 'ftyp') return null;
  const doos = function (van, tot, soort) {
    let i = van;
    while (i + 8 <= tot) {
      let n = b.readUInt32BE(i), kop = 8;
      const t = b.toString('ascii', i + 4, i + 8);
      if (n === 1) { if (i + 16 > tot) return null; n = Number(b.readBigUInt64BE(i + 8)); kop = 16; }
      else if (n === 0) n = tot - i;
      if (n < kop || i + n > tot) return null;
      if (t === soort) return { van: i + kop, tot: i + n };
      i += n;
    }
    return null;
  };
  const moov = doos(0, b.length, 'moov');
  const mvhd = moov && doos(moov.van, moov.tot, 'mvhd');
  if (!mvhd || mvhd.tot - mvhd.van < 32) return null;
  const v = b[mvhd.van];
  const schaal = v === 1 ? b.readUInt32BE(mvhd.van + 20) : b.readUInt32BE(mvhd.van + 12);
  const duur = v === 1 ? Number(b.readBigUInt64BE(mvhd.van + 24)) : b.readUInt32BE(mvhd.van + 16);
  return schaal > 0 ? duur / schaal : null;
}
function telWavSeconden(b) {
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return null;
  let i = 12, rate = 0;
  while (i + 8 <= b.length) {
    const t = b.toString('ascii', i, i + 4), n = b.readUInt32LE(i + 4);
    if (t === 'fmt ' && n >= 16 && i + 24 <= b.length) rate = b.readUInt32LE(i + 16);   // byterate
    if (t === 'data') return rate > 0 ? Math.min(n, b.length - i - 8) / rate : null;
    i += 8 + n + (n % 2);
  }
  return null;
}
function telOpname(b) {
  const mp4 = telMp4Seconden(b);
  if (mp4 !== null) return { soort: 'mp4', s: mp4 };
  const wav = telWavSeconden(b);
  if (wav !== null) return { soort: 'wav', s: wav };
  return null;
}
  return { telOpname };
};
