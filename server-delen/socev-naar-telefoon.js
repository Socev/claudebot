'use strict';
// server-delen/socev-naar-telefoon.js — uit server.js geknipt (regels 21362–21579 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { LOPER_UID, TEL_AUDIT, appAuditRegel, appUitvoer, fs, jobs, logError, loperSync, saveAgents, telAudio, telGeldig, telLuistert, telRegister, telRij, telRijBewaar, telSessieOk, telSoort, telSpreektekst, telStaat, telUit, telWek } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): telGehoord, agentsReg
// ── fase 3 (wv275, 9-10-2026): Socev uit zichzelf naar de telefoon ──
// Start Socev in een [AUTO]-beurt een achtergrondagent, dan merkt de pod die job (telMerkAgent: het verzoekende proces draagt
// SOCEV_TEL_BEURT in zijn omgeving). Komt het rapport terug, dan weegt Socev het in 40687 (/run met agent_job uit AI -
// Agent-rapport); zit David dan nog in de auto (telAanwezig), dan krijgt die beurt één regel vooraf en wordt zijn antwoord
// een item 'zelf' op de telefoon: belletje + vaste zin, tik = voorlezen; één herhaling na 4 min; daarna alleen Telegram.
// Telegram verandert niet. Opdrachten uit het kastje blijven bij het kastje (autoNaAfloop), dus nooit twee apparaten.
// Bouwplan "Spraak via de telefoon (Tasker)" § 13; Fable-review ontwerp verwerkt (10 punten).
const TEL_ZELF_HERHAAL_MS = 4 * 60 * 1000;
const TEL_ZELF_AANKONDIG_MS = 20 * 1000;     // lease van belletje + zin: niets anders tegelijk (Fable diff #4)
const TEL_ZELF_TTL_MS = 10 * 60 * 1000;      // daarna alleen het schriftelijke spoor (de app)
const TEL_ZELF_MAX_OPEN = 3;
const TEL_PLEK_MAX_MS = 3 * 60 * 1000;       // de lus vraagt ± elke minuut; ouder = onbekend
// Vaste, neutrale zin: een onderwerp uit het label kan in een auto vol passagiers te veel zeggen (Fable #5).
const TEL_ZELF_AANKONDIGING = 'Ik heb een antwoord op je opdracht van daarnet. Tik op de knop om te luisteren.';
const TEL_ZELF_HINT = '[AUTO-RAPPORT] David gaf deze opdracht uit de auto en zit daar nog: je antwoord wordt op zijn telefoon ' +
  'voorgelezen (en staat ook in de app). Schrijf de kern hardop-geschikt, als tegen een passagier: kort, geen ' +
  'lijstjes of tabellen, geen getallen om te onthouden, geen markdown. Wat niet hardop hoeft (links, lijstjes, bedragen) zet je ' +
  'onder een eigen regel "Verder in de app:". Antwoord NIETS als dit niets voor David verandert.\n\n';

function telZelfLog(o) { try { appAuditRegel(TEL_AUDIT, Object.assign({ route: 'zelf' }, o)); } catch (e) { logError('tel-zelf-log', e); } }
function telActief() {
  try {
    const act = telRegister().apparaten.filter(function (x) { return telGeldig(x); });   // wv4725: verlopen telt niet mee
    if (act.length < 2) return act[0] || null;
    // wv3700 (Fable: twee luisteraars): Tasker en Onderweg naast elkaar. Wie luistert en plek Auto meldt gaat voor (bij gelijkspel
    // Onderweg), dan wie het laatst luisterde; antwoorden op een eigen vraag gaan altijd naar het apparaat dat vroeg.
    const nu = Date.now();
    const auto = function (x) { const p = telStaat.plek[x.id]; return telLuistert(x.id) && p && p.auto && nu - p.t <= TEL_PLEK_MAX_MS ? 1 : 0; };
    return act.slice().sort(function (a, b) {
      return (auto(b) - auto(a)) || ((telLuistert(b.id) ? 1 : 0) - (telLuistert(a.id) ? 1 : 0)) || ((telSoort(b) === 'onderweg' ? 1 : 0) - (telSoort(a) === 'onderweg' ? 1 : 0)) || ((telStaat.hartslag[b.id] || 0) - (telStaat.hartslag[a.id] || 0));
    })[0];
  } catch (e) { return null; }
}
// Zit David nu met de telefoon in de auto? Alle drie: de lus leeft, de telefoon zelf meldt plek Auto (≤ 3 min), app-sessie dit dagdeel (wv3976: niet voor Onderweg).
function telAanwezig() {
  if (telUit()) return { ok: false, reden: 'uit' };
  const t = telActief();
  if (!t) return { ok: false, reden: 'niet gekoppeld' };
  if (!(Date.parse(t.verloopt) > Date.now())) return { ok: false, reden: 'sleutel verlopen' };
  if (!telLuistert(t.id)) return { ok: false, reden: 'luistert niet' };
  const p = telStaat.plek[t.id];
  if (!p || Date.now() - p.t > TEL_PLEK_MAX_MS) return { ok: false, reden: 'plek onbekend' };
  if (!p.auto) return { ok: false, reden: 'niet in de auto' };
  if (!telSessieOk(t)) return { ok: false, reden: 'geen app-sessie' };
  return { ok: true, t: t };
}
// Fable wv886 #2: een rij telt alleen als beide kanten loopback zijn (127.0.0.1, ::ffff:127.0.0.1 of ::1); anders kan een
// uitgaande verbinding naar een andere :8080 met dezelfde lokale poort de rij zijn.
const TEL_LOOPBACK_HEX = ['0100007F', '0000000000000000FFFF00000100007F', '00000000000000000000000001000000'];
function telLoopbackRij(k, zijn, onze) {
  const l = k[1].split(':'), a = k[2].split(':');
  return l.length === 2 && a.length === 2 && ':' + l[1] === zijn && ':' + a[1] === onze &&
    TEL_LOOPBACK_HEX.indexOf(l[0].toUpperCase()) >= 0 && TEL_LOOPBACK_HEX.indexOf(a[0].toUpperCase()) >= 0;
}
// Welk proces zit achter deze lokale verbinding? De client-rij in /proc/net/tcp(6) (lokaal = zijn poort, op afstand = onze
// poort) geeft de socket-inode; het proces met die socket als fd is de aanvrager. Fail-closed: null.
function telVerbindingProces(req) {
  const s = req && req.socket;
  if (!s || !/^(127\.0\.0\.1|::ffff:127\.0\.0\.1|::1)$/.test(String(s.remoteAddress || ''))) return null;
  const hex = function (n) { return ('0000' + Number(n).toString(16).toUpperCase()).slice(-4); };
  const zijn = ':' + hex(s.remotePort), onze = ':' + hex(s.localPort);
  let inode = null;
  ['/proc/net/tcp', '/proc/net/tcp6'].some(function (f) {
    let t = ''; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { return false; }
    return t.split('\n').slice(1).some(function (r) {
      const k = r.trim().split(/\s+/);
      if (k.length > 9 && telLoopbackRij(k, zijn, onze) && k[9] !== '0') { inode = k[9]; return true; }
      return false;
    });
  });
  if (!inode) return null;
  const doel = 'socket:[' + inode + ']';
  let pids = [];
  try { pids = fs.readdirSync('/proc').filter(function (x) { return /^\d+$/.test(x) && Number(x) !== process.pid; }); } catch (e) { return null; }
  for (let i = 0; i < pids.length; i++) {
    let fds = [];
    try { fds = fs.readdirSync('/proc/' + pids[i] + '/fd'); } catch (e) { continue; }
    for (let k = 0; k < fds.length; k++) {
      try { if (fs.readlinkSync('/proc/' + pids[i] + '/fd/' + fds[k]) === doel) return pids[i]; } catch (e) {}
    }
  }
  return null;
}
// wv715: een verbinding van een socev-proces (uid 1002): /proc/<pid>/fd en environ zijn voor 1001 dicht. De uid en de inode van
// de socket staan wel in /proc/net/tcp (client-rij: lokaal = zijn poort, op afstand = onze poort).
function telVerbindingSocket(req) {
  const s = req && req.socket;
  if (!s) return null;
  const hex = function (n) { return ('0000' + Number(n).toString(16).toUpperCase()).slice(-4); };
  const zijn = ':' + hex(s.remotePort), onze = ':' + hex(s.localPort);
  let uit = null;
  ['/proc/net/tcp', '/proc/net/tcp6'].some(function (f) {
    let t = ''; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { return false; }
    return t.split('\n').slice(1).some(function (r) {
      const k = r.trim().split(/\s+/);
      if (k.length > 9 && telLoopbackRij(k, zijn, onze)) { uit = { uid: Number(k[7]), inode: /^[1-9]\d{0,19}$/.test(k[9]) ? k[9] : null }; return true; }
      return false;
    });
  });
  return uit;
}
// wv886 (Fable wv715 #5): welk 1002-proces houdt die socket open, en welke SOCEV_TEL_BEURT draagt het? Dat zoekt de loper (zelf
// 1002) op (op socket-eigenaar, loper wv785-1). Zo koppelt alleen een proces uit de [AUTO]-beurt zelf (curl uit zijn Bash erft
// de marker), niet een andere socev-sessie die toevallig tegelijk loopt (was: "precies één lopende [AUTO]-beurt"). Hint, geen
// bewijs: elk 1002-proces kan de marker zetten (gevolg hooguit een rapport dat in de auto wordt voorgelezen). Fail-closed.
function telBeurtViaLoper(v) {
  if (!v.inode) return { fout: 'geen socket-inode' };
  let r;
  // /agent-pad: hooguit 3 s stil als de loper hangt (Fable wv886 #3)
  try { r = loperSync({ op: 'socket-eigenaar', inode: v.inode }, 3000); } catch (e) { return { fout: 'loper: ' + String((e && e.code) || 'fout').slice(0, 40) }; }
  if (!r || r.ok !== true) return { fout: 'loper: ' + String((r && r.fout) || 'geen antwoord').slice(0, 40) };
  if (!r.pid || !/^[0-9a-f]{16}$/.test(String(r.waarde || ''))) return { fout: 'geen tel-beurt' };
  const j = jobs[r.waarde];
  if (!j || j.gebruiker !== 'socev') return { fout: 'tel-beurt niet via de loper' };
  return { beurt: r.waarde };
}
function telBeurtVanVerzoek(req) {
  const pid = telVerbindingProces(req);
  if (!pid) {
    const v = telVerbindingSocket(req);
    if (v && v.uid === LOPER_UID) return telBeurtViaLoper(v);
    return { fout: 'proces niet gevonden' };
  }
  let env;
  try { env = fs.readFileSync('/proc/' + pid + '/environ').toString('latin1'); } catch (e) { return { fout: 'omgeving onleesbaar' }; }
  const m = /(?:^|\0)SOCEV_TEL_BEURT=([0-9a-f]{16})(?:\0|$)/.exec(env);
  return m ? { beurt: m[1] } : { fout: 'geen tel-beurt' };
}
// Vanuit POST /agent, vóór het antwoord. Alleen route socev (david: en machinekamer: krijgen geen afweging in 40687).
function telMerkAgent(req, jobId, label) {
  if (/^\s*(david|machinekamer)\s*:/i.test(String(label || ''))) return null;
  if (/^\s*socev: auto — /.test(String(label || ''))) return null;   // kastje (via de pod zelf): blijft bij het kastje
  if (!/^(127\.0\.0\.1|::ffff:127\.0\.0\.1|::1)$/.test(String((req && req.socket && req.socket.remoteAddress) || ''))) return null;   // n8n-tikker e.d.: geen ruis (Fable diff #8)
  const a = S.agentsReg[jobId];
  if (!a) return null;
  // goedkoop vooraf: alleen zoeken als er nu een [AUTO]-beurt loopt
  const lopend = Object.keys(jobs).some(function (id) { const j = jobs[id]; return j && j.app && j.app.soort === 'tel' && j.status === 'running'; });
  if (!lopend) return null;
  const b = telBeurtVanVerzoek(req);
  const j = b.beurt ? jobs[b.beurt] : null;
  if (!j || !j.app || j.app.soort !== 'tel' || j.status !== 'running') {
    telStaat.zelf.merk_mis++;
    telZelfLog({ gebeurtenis: 'merk', job: jobId, reden: b.fout || 'beurt loopt niet' });
    return null;
  }
  a.tel = { beurt: b.beurt, t: Date.now() };
  telStaat.zelf.merk++;
  telZelfLog({ gebeurtenis: 'merk', job: jobId, beurt: b.beurt, reden: 'gemerkt' });
  return a.tel;
}
// Vanuit POST /run (AI - Agent-rapport, route socev): '' of de regel vooraf. Eén afweging per job (herkansing van sendReport,
// dubbele n8n-run: Fable #4); niet aanwezig = geen regel en geen item (Fable #9).
function telZelfStart(agentJob, runJobId) {
  if (!/^[0-9a-f]{16}$/.test(String(agentJob || ''))) return '';
  const a = S.agentsReg[agentJob];
  if (!a || !a.tel) return '';
  if (a.tel.gebruikt) { telStaat.zelf.dubbel++; telZelfLog({ gebeurtenis: 'start', job: agentJob, reden: 'al afgewogen' }); return ''; }
  a.tel.gebruikt = runJobId;
  if (typeof saveAgents === 'function') saveAgents();
  const w = telAanwezig();
  if (!w.ok) { telStaat.zelf.niet_aanwezig++; telZelfLog({ gebeurtenis: 'start', job: agentJob, reden: 'niet aanwezig: ' + w.reden }); return ''; }
  if (jobs[runJobId]) jobs[runJobId].tel_zelf = agentJob;
  telStaat.zelf.hint++;
  telZelfLog({ gebeurtenis: 'start', job: agentJob, reden: 'regel vooraf' });
  return TEL_ZELF_HINT;
}
// Na afloop van die /run: Socevs antwoord als aankondiging op de telefoon, als David er nog zit. De app krijgt het hoe dan ook.
function telZelfNaRun(runJobId) {
  const j = jobs[runJobId];
  if (!j || !j.tel_zelf) return null;
  const id = j.tel_zelf;
  const out = appUitvoer(j);
  const klaar = function (reden) { telZelfLog({ gebeurtenis: 'item', job: id, reden: reden }); return null; };
  if (!j.result || j.result.ok === false || !out) return klaar('beurt mislukt of leeg');
  if (/^NIETS\.?$/i.test(out)) { telStaat.zelf.niets++; return klaar('NIETS'); }
  const w = telAanwezig();
  if (!w.ok) { telStaat.zelf.niet_aanwezig++; return klaar('niet aanwezig: ' + w.reden); }
  const rij = telRij(), nu = Date.now();
  if (rij.some(function (x) { return x.id === id; })) { telStaat.zelf.dubbel++; return klaar('al in de rij'); }
  if (rij.filter(function (x) { return x.soort === 'zelf' && x.apparaat === w.t.id && !x.gespeeld && nu < x.tot; }).length >= TEL_ZELF_MAX_OPEN) return klaar('rij vol');
  // k_gelogd: buiten de kostenmeting van /tel-beurten (wv339)
  const x = { id: id, apparaat: w.t.id, soort: 'zelf', spreek: telSpreektekst(out), rest: /^[^\S\n]*[*_]*Verder in (de app|Telegram)\s*:/im.test(out), aankondiging: TEL_ZELF_AANKONDIGING,
    t_start: nu, t_klaar: nu, tot: nu + TEL_ZELF_TTL_MS, k_gelogd: 'nvt' };
  rij.push(x);
  telRijBewaar();
  if (typeof S.telGehoord !== 'undefined' && S.telGehoord) S.telGehoord.klaar(x, [x.spreek]);   // wv5395
  telStaat.zelf.items++;
  klaar('aangeboden');
  telWek(w.t.id);
  if (!telStaat.gestopt) { const p = telAudio(x, 0); if (p) p.catch(function () {}); }   // aankondiging alvast maken
  return x;
}
// Twee korte tonen vóór de aankondiging (zelfde formaat als de spraak: PCM 16 bit). Niet te lezen: de spraak zonder belletje.
function telBelletje(wav) {
  try {
    if (!Buffer.isBuffer(wav) || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') return wav;
    let i = 12, rate = 0, kan = 0, bits = 0, data = -1, n = 0;
    while (i + 8 <= wav.length) {
      const t = wav.toString('ascii', i, i + 4), len = wav.readUInt32LE(i + 4);
      if (t === 'fmt ' && len >= 16 && i + 24 <= wav.length) { kan = wav.readUInt16LE(i + 10); rate = wav.readUInt32LE(i + 12); bits = wav.readUInt16LE(i + 22); }
      if (t === 'data') { data = i + 8; n = Math.min(len, wav.length - data); break; }
      i += 8 + len + (len % 2);
    }
    if (data < 0 || bits !== 16 || !rate || !kan || kan > 2) return wav;
    const stukken = [[880, 0.12], [0, 0.04], [1320, 0.2], [0, 0.3]].map(function (tn) {
      const m = Math.round(rate * tn[1]), b = Buffer.alloc(m * 2 * kan);
      if (tn[0]) for (let k = 0; k < m; k++) {
        const v = Math.round(Math.sin(2 * Math.PI * tn[0] * k / rate) * Math.min(1, k / (rate * 0.01), (m - k) / (rate * 0.04)) * 9000);
        for (let c = 0; c < kan; c++) b.writeInt16LE(v, (k * kan + c) * 2);
      }
      return b;
    });
    const pcm = Buffer.concat(stukken.concat([wav.subarray(data, data + n)])), h = Buffer.alloc(44);
    h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8, 'ascii'); h.writeUInt32LE(16, 16);
    h.writeUInt16LE(1, 20); h.writeUInt16LE(kan, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * kan * 2, 28);
    h.writeUInt16LE(kan * 2, 32); h.writeUInt16LE(16, 34); h.write('data', 36, 'ascii'); h.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([h, pcm]);
  } catch (e) { return wav; }
}
  return { TEL_PLEK_MAX_MS, TEL_ZELF_AANKONDIG_MS, TEL_ZELF_HERHAAL_MS, telAanwezig, telBelletje, telMerkAgent, telZelfNaRun, telZelfStart };
};
