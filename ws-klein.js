'use strict';
/*
 * ws-klein.js — de serverkant van één websocket (RFC 6455) zonder bibliotheek, en geluid in een kwart van de ruimte (wv5216, het gesprek in de auto).
 * Alleen wat Onderweg gebruikt: tekst- en binaire berichten, ping/pong, sluiten; geen extensies. Een bericht groter dan MAX of een onjuist frame sluit de lijn.
 */
const crypto = require('crypto');
const MAX = 64 * 1024, GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function handdruk(req) {
  const k = String(req.headers['sec-websocket-key'] || '');
  if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || String(req.headers['sec-websocket-version']) !== '13' || !/^[A-Za-z0-9+/]{22}==$/.test(k)) return null;
  return 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(k + GUID).digest('base64') + '\r\n\r\n';
}
function frame(op, data) {
  const n = data.length, k = n < 126 ? Buffer.alloc(2) : n < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
  k[0] = 0x80 | op;
  if (n < 126) k[1] = n; else if (n < 65536) { k[1] = 126; k.writeUInt16BE(n, 2); } else { k[1] = 127; k.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([k, data]);
}
// h: { tekst(s), data(buf), dicht(code) } → { tekst(s), data(buf), sluit(code), get wacht() }
function open(sock, head, h) {
  let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0), af = false, deel = [], deelOp = 0, deelN = 0, leeft = Date.now();
  sock.setNoDelay(true); sock.setTimeout(0);
  const schrijf = function (b) { if (!af && sock.writable) { try { sock.write(b); } catch (e) { eind(1006); } } };
  function eind(code) { if (af) return; af = true; clearInterval(tik); try { sock.end(); } catch (e) { } const t = setTimeout(function () { try { sock.destroy(); } catch (e) { } }, 1000); if (t.unref) t.unref(); h.dicht(code); }
  function sluit(code) { if (af) return; const c = Buffer.alloc(2); c.writeUInt16BE(code || 1000, 0); schrijf(frame(8, c)); eind(code || 1000); }
  function lees() {
    while (!af && buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 15, xor = buf[1] & 0x80; let n = buf[1] & 127, i = 2;
      if (buf[0] & 0x70 || !xor) return sluit(1002);   // geen extensies; de telefoonkant verhaspelt altijd (RFC 6455 5.3)
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); i = 4; } else if (n === 127) { if (buf.length < 10) return; const g = buf.readBigUInt64BE(2); if (g > BigInt(MAX)) return sluit(1009); n = Number(g); i = 10; }
      if (n > MAX || (op > 7 && (n > 125 || !fin))) return sluit(op > 7 ? 1002 : 1009);
      if (buf.length < i + 4 + n) return;
      const m = buf.subarray(i, i + 4), d = Buffer.from(buf.subarray(i + 4, i + 4 + n)); for (let k = 0; k < n; k++) d[k] ^= m[k & 3];
      buf = buf.subarray(i + 4 + n); leeft = Date.now();
      if (op === 8) return sluit(n >= 2 ? d.readUInt16BE(0) : 1000);
      if (op === 9) { schrijf(frame(10, d)); continue; }
      if (op === 10) continue;
      if (op === 0) { if (!deel.length) return sluit(1002); } else if (op === 1 || op === 2) { if (deel.length) return sluit(1002); deelOp = op; deelN = 0; } else return sluit(1002);
      deel.push(d); deelN += n; if (deelN > MAX || deel.length > 64) return sluit(1009);
      if (fin) { const heel = Buffer.concat(deel), wat = deelOp; deel = []; if (wat === 1) h.tekst(heel.toString('utf8')); else h.data(heel); }
    }
  }
  sock.on('data', function (d) { if (af) return; buf = buf.length ? Buffer.concat([buf, d]) : d; lees(); });
  sock.on('error', function () { eind(1006); }); sock.on('close', function () { eind(1006); }); sock.on('end', function () { eind(1006); });
  const tik = setInterval(function () { if (Date.now() - leeft > 25000) return eind(1006); schrijf(frame(9, Buffer.alloc(0))); }, 8000); if (tik.unref) tik.unref();
  if (buf.length) setImmediate(lees);
  return { tekst: function (s) { schrijf(frame(1, Buffer.from(String(s), 'utf8'))); }, data: function (b) { schrijf(frame(2, b)); }, sluit: sluit, get wacht() { return sock.writableLength || 0; }, get dicht() { return af; } };
}

// ── IMA ADPCM: 16 bit → 4 bit per monster (24 kHz mono = 96 kbit/s in plaats van 384), zelfde regels als Adpcm.kt in Onderweg ──
// Elk blok staat op zichzelf: 2 bytes beginwaarde (little endian), 1 byte stap, 1 byte reserve, dan twee monsters per byte (laagste helft eerst). Een kwijtgeraakt blok breekt het volgende dus niet.
const STAP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const SCHUIF = [-1, -1, -1, -1, 2, 4, 6, 8];
function maakInpak() {
  let v = 0, i = 0;
  return function (pcm) {   // Buffer pcm16le → Buffer; een oneven laatste monster gaat dubbel mee
    const n = pcm.length >> 1, uit = Buffer.alloc(4 + ((n + 1) >> 1)); uit.writeInt16LE(v, 0); uit[2] = i;
    for (let k = 0; k < n + (n & 1); k++) {
      const x = pcm.readInt16LE(Math.min(k, n - 1) * 2); let d = x - v, c = 0, st = STAP[i], e = st >> 3;
      if (d < 0) { c = 8; d = -d; }
      if (d >= st) { c |= 4; d -= st; e += st; } if (d >= st >> 1) { c |= 2; d -= st >> 1; e += st >> 1; } if (d >= st >> 2) { c |= 1; e += st >> 2; }
      v = Math.max(-32768, Math.min(32767, c & 8 ? v - e : v + e)); i = Math.max(0, Math.min(88, i + SCHUIF[c & 7]));
      uit[4 + (k >> 1)] |= k & 1 ? c << 4 : c;
    }
    return uit;
  };
}
function uitpak(b) {
  if (b.length < 5 || b[2] > 88) return null;
  let v = b.readInt16LE(0), i = b[2]; const uit = Buffer.alloc((b.length - 4) * 4);
  for (let k = 0; k < (b.length - 4) * 2; k++) {
    const c = k & 1 ? b[4 + (k >> 1)] >> 4 : b[4 + (k >> 1)] & 15, st = STAP[i]; let e = st >> 3; if (c & 4) e += st; if (c & 2) e += st >> 1; if (c & 1) e += st >> 2;
    v = Math.max(-32768, Math.min(32767, c & 8 ? v - e : v + e)); i = Math.max(0, Math.min(88, i + SCHUIF[c & 7])); uit.writeInt16LE(v, k * 2);
  }
  return uit;
}
module.exports = { handdruk, frame, open, maakInpak, uitpak, MAX };
