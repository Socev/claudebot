'use strict';
// tools/contacten/werk.js (wv5409): kopie, droge stand, samenvoegen en terugzetten. Alles wat buiten komt (Google, map, klok, keuzes) krijgt hij mee.
// Volgorde per groep: hele kaarten in het logboek → blijvende kaart bijwerken met de versie die net gelezen is → teruglezen → pas dan de andere weg.
// Elke stap staat eerst als voornemen op schijf. Breekt een run af, dan leest de volgende run in Google wat er al gebeurd is en gaat daar verder.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const D = require(path.join(__dirname, '..', '..', 'contacten-dubbel.js')), M = require('./model.js');
const DAG = 86400000;

module.exports = function maak(o) {   // o: { g (google.js), map, keuzes() → {id: {keuze, kaarten, vinger}}, gekoppeld() → [id], nu(), wacht(ms) }
  const g = o.g, nu = o.nu || Date.now, wacht = o.wacht || function (ms) { return new Promise(function (k) { setTimeout(k, ms); }); };
  const LOG = path.join(o.map, 'logboek.jsonl'), FOTOS = path.join(o.map, 'fotos');
  fs.mkdirSync(FOTOS, { recursive: true, mode: 0o700 });
  const zet = function (p, inhoud) { const t = p + '.tmp'; const f = fs.openSync(t, 'w', 0o600); try { fs.writeFileSync(f, inhoud); fs.fsyncSync(f); } finally { fs.closeSync(f); } fs.renameSync(t, p); };
  const bewaarFoto = function (b) { const s = M.sha(b), p = path.join(FOTOS, s); if (!fs.existsSync(p) || M.sha(fs.readFileSync(p)) !== s) zet(p, b); return s; };
  const leesFoto = function (s) { const b = fs.readFileSync(path.join(FOTOS, s)); if (M.sha(b) !== s) throw new Error('foto in de kopie is beschadigd'); return b; };

  // ── logboek: één regel per stap, meteen op schijf ──
  function logboek() {
    let t = ''; try { t = fs.readFileSync(LOG, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const l = t.split('\n'); const staart = l.pop();   // een halve laatste regel (stroom weg tijdens het schrijven) telt niet: die stap is niet begonnen
    if (staart) { fs.copyFileSync(LOG, LOG + '.halve-regel-' + nu()); zet(LOG, l.length ? l.join('\n') + '\n' : ''); }
    return l.map(function (r) { return JSON.parse(r); });
  }
  function schrijf(groep, stap, meer) { const f = fs.openSync(LOG, 'a', 0o600); try { fs.writeSync(f, JSON.stringify(Object.assign({ op: new Date(nu()).toISOString(), groep: groep, stap: stap }, meer || {})) + '\n'); fs.fsyncSync(f); } finally { fs.closeSync(f); } }
  function stand(groep) {
    const r = logboek().filter(function (x) { return x.groep === groep; }), van = function (s) { return r.filter(function (x) { return x.stap === s; }); };
    return { voor: van('voor').pop(), bezig: r.some(function (x) { return ['bij', 'foto', 'weg'].includes(x.stap); }), klaar: van('klaar').length > 0, terug: van('terug-klaar').length > 0, terugBegonnen: van('terug').length > 0, begonnen: function (s, k) { return van(s).some(function (x) { return !k || x.kaart === k; }); }, foto: (van('gelezen').pop() || {}).foto || '', maak: van('maak'), gemaakt: van('gemaakt') };
  }

  // ── volledige kopie ──
  async function kopie() {
    const kaarten = await g.alles(), groepen = await g.groepen(), fotos = {}; let n = 0;
    for (const k of kaarten) { M.inhoud(k); const b = await g.foto(k); if (b) { fotos[k.resourceName] = bewaarFoto(b); n++; } }   // inhoud() gooit bij een veld dat niet terug te zetten is
    const naam = 'kopie-' + new Date(nu()).toISOString().replace(/[:.]/g, '-') + '.json', tekst = JSON.stringify({ gemaakt: new Date(nu()).toISOString(), aantal: kaarten.length, groepen: groepen, fotos: fotos, kaarten: kaarten });
    zet(path.join(o.map, naam), tekst); zet(path.join(o.map, naam + '.sha256'), M.sha(tekst) + '\n');
    leesKopie(naam);
    return { bestand: naam, kaarten: kaarten.length, groepen: groepen.length, fotos: n };
  }
  function leesKopie(naam) {
    if (!naam) naam = fs.readdirSync(o.map).filter(function (x) { return /^kopie-.*\.json$/.test(x) && fs.existsSync(path.join(o.map, x + '.sha256')); }).sort().pop();
    if (!naam) throw new Error('er is nog geen kopie');
    const t = fs.readFileSync(path.join(o.map, naam), 'utf8'); if (M.sha(t) !== fs.readFileSync(path.join(o.map, naam + '.sha256'), 'utf8').trim()) throw new Error('kopie is beschadigd: ' + naam);
    const k = JSON.parse(t); if (k.kaarten.length !== k.aantal) throw new Error('kopie is niet heel'); Object.keys(k.fotos).forEach(function (x) { leesFoto(k.fotos[x]); }); return k;
  }

  // ── wat er met één groep zou gebeuren, op verse kaarten ──
  async function plan(id, ids, vinger, groepnamen, vers, op) {
    const kaarten = vers || await g.haal(ids), nee = function (r) { return { ok: false, reden: r }; };
    if (ids.some(function (x) { return !kaarten.get(x); })) return nee('een van de kaarten bestaat niet meer');
    const l = ids.map(function (x) { return kaarten.get(x); });
    // keuzes van vóór de vingerafdruk (30-12-2026, eerste uren): goed als elke kaart een dag vóór de keuze al zo was, want dan zag hij haar zo in de nachtelijke kopie
    const vanEerder = !vinger && op && l.every(function (k) { return Date.parse(k.metadata.sources[0].updateTime) < Date.parse(op) - DAG; });
    if (!vanEerder) if (!vinger || D.keuzeVinger(l.map(function (k) { return M.spiegel(k, groepnamen); })) !== vinger) return nee('een kaart is veranderd sinds de keuze; opnieuw voorleggen');
    const kop = await o.gekoppeld(), mijn = ids.filter(function (x) { return kop.includes(x); });
    if (mijn.length > 1) return nee('meer dan één kaart hangt aan een persoon in de Second Brain');
    const foto = {}; for (const k of l) { const b = await g.foto(k); foto[k.resourceName] = b ? bewaarFoto(b) : ''; }
    const r = M.voegSamen(l, kop, foto, id); if (!r.ok) return r;
    if (mijn.length && r.blijft !== mijn[0]) return nee('de gekoppelde kaart zou verdwijnen');
    return Object.assign(r, { kaarten: l, fotos: foto });
  }
  const gekozen = function () { const k = o.keuzes(); return Object.keys(k).filter(function (i) { return k[i].keuze === 'samen'; }).sort().map(function (i) { return { id: i, kaarten: k[i].kaarten, vinger: k[i].vinger, op: k[i].op }; }); };
  const namen = async function () { const u = {}; (await g.groepen()).forEach(function (x) { u[x.resourceName] = x.formattedName || x.name; }); return u; };
  async function droog(groepen) {
    const l = groepen || gekozen(), n = await namen(), vers = await g.haal(Array.from(new Set([].concat.apply([], l.map(function (x) { return x.kaarten; }))))), uit = [];
    for (const x of l) { const p = await plan(x.id, x.kaarten, x.vinger, n, vers, x.op); uit.push(Object.assign({ groep: x.id }, p)); } return uit;
  }

  // ── samenvoegen ──
  const stop = function (reden) { const e = new Error(reden); e.stop = true; return e; };
  async function teruglezen(id, klopt) { let k; for (let i = 0; i < 6; i++) { if (i) await wacht(3000 * i); k = await g.een(id); if (klopt(k)) return k; } throw stop('teruggelezen kaart klopt niet met wat er moest staan; er is niets weggehaald na deze stap'); }
  const fotoSha = async function (k) { const b = await g.foto(k); return b ? M.sha(b) : ''; };
  async function voer(x, n) {
    // vlak vóór elke wijziging: staat Davids keuze er nog precies zo? Hij kan hem tijdens een lange run intrekken
    const mag = function () { const k = o.keuzes()[x.id]; if (!k || k.keuze !== 'samen' || k.vinger !== x.vinger) throw stop('David trok zijn keuze in'); };
    let st = stand(x.id);
    if (st.terugBegonnen) return { groep: x.id, uitkomst: 'teruggezet, blijft staan' };
    if (st.klaar) return { groep: x.id, uitkomst: 'was al klaar' };
    if (!st.voor || !st.bezig) {   // nog niets gewijzigd: altijd opnieuw uitrekenen op verse kaarten
      const p = await plan(x.id, x.kaarten, x.vinger, n, null, x.op); if (!p.ok) return { groep: x.id, uitkomst: 'overgeslagen', reden: p.reden };
      schrijf(x.id, 'voor', { kaarten: p.kaarten, fotos: p.fotos, blijft: p.blijft, weg: p.weg, inhoud: p.inhoud, foto: p.foto }); st = stand(x.id);
    }
    const v = st.voor, per = new Map(v.kaarten.map(function (k) { return [k.resourceName, k]; })), oud = M.inhoud(per.get(v.blijft));
    // 1. de blijvende kaart
    let vers = await g.een(v.blijft); if (!vers) throw stop('de blijvende kaart bestaat niet meer');
    let is = M.inhoud(vers);
    if (!M.zelfde(is, v.inhoud)) {
      if (!M.zelfde(is, oud)) throw stop('de blijvende kaart is intussen veranderd');
      mag(); schrijf(x.id, 'bij', { kaart: v.blijft }); await g.bij(vers, v.inhoud, M.verschil(is, v.inhoud)); vers = await teruglezen(v.blijft, function (k) { return k && M.zelfde(M.inhoud(k), v.inhoud); });
    }
    if (v.foto && !M.fotoVan(vers)) { mag(); schrijf(x.id, 'foto', { kaart: v.blijft }); await g.fotoZet(v.blijft, leesFoto(v.fotos[v.foto])); }
    else if (v.foto && !st.begonnen('foto')) throw stop('de blijvende kaart kreeg intussen een foto');
    // 2. teruglezen: alles van elke kaart moet er aantoonbaar op staan
    const eind = await teruglezen(v.blijft, function (k) { return k && M.zelfde(M.inhoud(k), v.inhoud) && !M.dekking(v.kaarten, M.inhoud(k)).length && (!Object.values(v.fotos).some(Boolean) || !!M.fotoVan(k)); });
    schrijf(x.id, 'gelezen', { kaart: v.blijft, etag: eind.etag, foto: await fotoSha(eind) });
    // 3. de andere kaarten, één voor één, alleen als ze nog precies zijn zoals ze waren
    for (const id of v.weg) for (let poging = 0; ; poging++) {   // elke poging kijkt opnieuw: weghalen kent geen versiecontrole
      const k = await g.een(id);
      if (!k) { schrijf(x.id, 'weg-klaar', { kaart: id, al: true }); break; }
      if (!M.zelfde(M.inhoud(k), M.inhoud(per.get(id))) || await fotoSha(k) !== (v.fotos[id] || '')) throw stop('een kaart die weg zou gaan is intussen veranderd');
      if ((await o.gekoppeld()).includes(id)) throw stop('een kaart die weg zou gaan is intussen aan de Second Brain gekoppeld');
      mag(); schrijf(x.id, 'weg', { kaart: id });
      try { await g.weg(id); } catch (e) { if (e.status !== 429 || poging > 5) throw e; await wacht(65000); continue; }
      await teruglezen(id, function (z) { return z === null; }); schrijf(x.id, 'weg-klaar', { kaart: id }); break;
    }
    schrijf(x.id, 'klaar'); return { groep: x.id, uitkomst: 'samengevoegd', blijft: v.blijft, weg: v.weg };
  }

  // ── terug: eerst de weggehaalde kaarten opnieuw maken, dan pas de blijvende kaart terug naar hoe hij was ──
  async function zetTerug(id) {
    const st = stand(id); if (!st.voor) throw stop('geen gegevens van deze groep in het logboek'); if (st.terug) return { groep: id, uitkomst: 'was al teruggezet' };
    const v = st.voor, per = new Map(v.kaarten.map(function (k) { return [k.resourceName, k]; })), nieuw = {}, oud = M.inhoud(per.get(v.blijft));
    const vers = await g.een(v.blijft); if (!vers) throw stop('de blijvende kaart bestaat niet meer; zet hem terug uit de prullenbak van Google');
    const is = M.inhoud(vers), alOud = M.zelfde(is, oud); if (!alOud && !M.zelfde(is, v.inhoud)) throw stop('de samengevoegde kaart is daarna nog gewijzigd; niet overschreven');
    const fotoNu = await fotoSha(vers), onzeFoto = !!v.foto && st.begonnen('foto') && !!fotoNu;
    if (onzeFoto && fotoNu !== st.foto && fotoNu !== v.fotos[v.foto]) throw stop('de foto op de samengevoegde kaart is niet meer de onze; niet weggehaald');
    schrijf(id, 'terug');
    const heel = async function (kid, w) { const k = await g.een(kid); return !!k && M.zelfde(M.inhoud(k), M.inhoud(per.get(w))) && (!v.fotos[w] || !!M.fotoVan(k)); };
    for (const w of v.weg) {
      if (await g.een(w)) { nieuw[w] = w; continue; }   // nooit weggehaald, of door David zelf uit de prullenbak gehaald
      const inh = M.inhoud(per.get(w)); let k = null;
      const eerder = st.gemaakt.filter(function (r) { return r.kaart === w; }).pop(), begon = st.maak.filter(function (r) { return r.kaart === w; })[0];
      if (eerder) { k = await g.een(eerder.nieuw); if (!k) throw stop('een teruggezette kaart is weer verdwenen'); }
      else if (begon) {   // het maken begon, maar het antwoord kwam nooit binnen: staat hij er al, dan geen tweede; bij twijfel stoppen
        const bekend = logboek().filter(function (r) { return r.stap === 'gemaakt'; }).map(function (r) { return r.nieuw; }), erbij = (await g.alles()).filter(function (q) { return !begon.er_waren.includes(q.resourceName) && !bekend.includes(q.resourceName); });
        const zelf = erbij.filter(function (q) { return M.zelfde(M.inhoud(q), inh); });
        if (zelf.length > 1 || (!zelf.length && erbij.length)) throw stop('niet zeker of een teruggezette kaart er al staat; eerst zelf kijken'); k = zelf[0] || null;
      }
      if (!k) {
        schrijf(id, 'maak', { kaart: w, er_waren: (await g.alles()).map(function (q) { return q.resourceName; }) }); const r = await g.maak(inh);
        k = await teruglezen(r.resourceName, function (z) { return z && M.zelfde(M.inhoud(z), inh); });
      }
      if (!eerder) schrijf(id, 'gemaakt', { kaart: w, nieuw: k.resourceName });
      if (v.fotos[w] && !M.fotoVan(k)) { await g.fotoZet(k.resourceName, leesFoto(v.fotos[w])); await teruglezen(k.resourceName, function (z) { return z && !!M.fotoVan(z); }); }
      nieuw[w] = k.resourceName;
    }
    // pas als elke andere kaart er aantoonbaar heel staat, gaat er iets van de blijvende kaart af
    for (const w of v.weg) if (!(await heel(nieuw[w], w))) throw stop('een van de andere kaarten is intussen gewijzigd; de samengevoegde kaart blijft zoals hij is');
    if (!alOud) { const k = await g.een(v.blijft); if (!k || !M.zelfde(M.inhoud(k), v.inhoud)) throw stop('de samengevoegde kaart is net gewijzigd; niet overschreven'); await g.bij(k, oud, M.verschil(M.inhoud(k), oud)); await teruglezen(v.blijft, function (z) { return z && M.zelfde(M.inhoud(z), oud); }); }
    if (onzeFoto) { if (await fotoSha(await g.een(v.blijft)) !== fotoNu) throw stop('de foto op de samengevoegde kaart is net veranderd; niet weggehaald'); await g.fotoWeg(v.blijft); await teruglezen(v.blijft, function (k) { return k && !M.fotoVan(k); }); }
    schrijf(id, 'terug-klaar', { nieuw: nieuw }); return { groep: id, uitkomst: 'teruggezet', nieuw: nieuw };
  }

  // ── één run tegelijk; een fout stopt de hele run ──
  async function alleen(fn) {   // flock: atomair, en vrij zodra dit proces weg is (de invoer van het kind sluit dan)
    const kind = cp.spawn('flock', ['-n', '-E', '9', path.join(o.map, 'slot'), 'sh', '-c', 'echo ok; exec cat >/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const vast = await new Promise(function (k, mis) { kind.stdout.once('data', function () { k(true); }); kind.once('exit', function () { k(false); }); kind.once('error', mis); });
    if (!vast) throw stop('er loopt al een run');
    const weg = new Promise(function (k) { kind.once('exit', k); }); try { return await fn(); } finally { kind.stdin.end(); await weg; }
  }
  // samenvoegen: elke fout stopt de run. Terugzetten: een groep die niet kan (zelf gewijzigd) houdt de andere niet tegen; een fout van Google wel.
  async function reeks(groepen, fn, door) { const uit = []; for (const x of groepen) { try { uit.push(await fn(x)); } catch (e) { uit.push({ groep: x.id || x, uitkomst: 'gestopt', reden: e.message }); if (!(door && e.stop)) break; } } return uit; }
  const samenvoegen = function (max) { return alleen(async function () {
    const k = leesKopie(); if (nu() - Date.parse(k.gemaakt) > DAG) throw stop('de kopie is ouder dan een dag; maak eerst een nieuwe');
    const n = await namen(), klaar = new Set(logboek().filter(function (r) { return r.stap === 'klaar' || r.stap === 'terug'; }).map(function (r) { return r.groep; }));
    return reeks(gekozen().filter(function (x) { return !klaar.has(x.id); }).slice(0, max), function (x) { return voer(x, n); }); }); };
  const terug = function (ids) { return alleen(function () { const l = Array.from(new Set(logboek().filter(function (r) { return r.stap === 'voor'; }).map(function (r) { return r.groep; }))).reverse(); return reeks(ids && ids.length ? ids : l, zetTerug, true); }); };
  return { kopie, leesKopie, droog, plan, samenvoegen, terug, gekozen, logboek, namen };
};
