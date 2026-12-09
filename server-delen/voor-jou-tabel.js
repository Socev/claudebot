'use strict';
// server-delen/voor-jou-tabel.js — uit server.js geknipt (regels 13374–13572 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_DATA, APP_ECHT, APP_VJ_PER_UUR, SECRET, appKort, appLeesJson, appSchrijfJson, appStaat, appStandaard, appStuur, appTeller, appVjDeadline, appVjDichtbij, appVjHerinneringLater, appVjIsSocev, appVjPunten, appVjPuntenVers, appVjSplitsing, appVjZichtbaar, appWeiger, appYmd, logError, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): SOW, appPushAlle, appPushMag, appVjGewoon, berichtStuur, telRitSeintjeOverslaan, telRitTerugvalTik, vjGroep, vjMoment
// ── wv4471 (David 1-12-2026 08:08 "tabelstijl ... een lijst, ingedeeld naar substukken ... uitklapbaar"; Ja op "zo bouwen?", variant B) ──
// Het Overzicht is één ingedeelde lijst. De pod geeft per kaart de groep (vj-groep.js: Davids verplaatsing, kaartveld groep, trefwoorden,
// module, Socev zelf, anders Todo), simpel (☐), bij (waar het vandaan komt), sinds (aangemaakt) en samen (dezelfde zaak uit twee
// bronnen). Davids "Verplaats naar …" staat in vj-groep.json: per kaart, en per bron (module, App, manager) zodat de volgende kaart van die
// bron meteen goed staat. Alleen de pod schrijft dat bestand.
const APP_VJ_GROEP_PAD = path.join(APP_DATA, 'vj-groep.json');
function appVjVerplaatst() {
  const j = appLeesJson(APP_VJ_GROEP_PAD, null);
  const ok = function (o) { return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; };
  return { kaart: ok(j && j.kaart), bron: ok(j && j.bron) };
}
// "Bij": het voorvoegsel van de titel ("GHAWA — …", "PMA — …") als dat kort is, anders de module of de App, anders Socev
const APP_VJ_BIJ_MODULE = { kalender: 'Calendar', agenda: 'Agenda', facturen: 'Facturen', bank: 'Bank', financien: 'Financiën', intake: 'Intake', 'ovis-nza': 'OVIS NZa',
  'wachter-kaarten': 'Nachtwachter', 'personeels-wachter': 'Personeels-wachter', nogbetalen: 'Nog betalen', mail: 'Mail', bandjes: 'Bandjes' };
function appVjBij(p) {
  const h = p && p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  const t = String(p && p.titel || ''), m = /^\s*([^—:?]{2,28}?)\s+[—:]\s+\S/.exec(t);
  if (m && !/\s\S+\s\S+\s\S+\s/.test(m[1])) return appKort(S.appVjGewoon(m[1]), 28);
  if (h.wachter === 'personeel') return 'Personeels-wachter';
  if (typeof h.module === 'string' && APP_VJ_BIJ_MODULE[h.module]) return APP_VJ_BIJ_MODULE[h.module];
  if (h.manager && typeof h.manager === 'string') return appKort(h.manager.charAt(0).toUpperCase() + h.manager.slice(1), 28);
  if (h.register || h.grondwet) return 'Toestemmingenregister';
  if (h.wv) return 'Socev';
  return null;
}
function appVjGroepVelden(p, verplaatst, vandaag) {
  if (!S.vjGroep) return {};
  let g;
  try { g = S.vjGroep.groepVan(p, verplaatst, S.vjMoment && S.vjMoment.isSocev); } catch (e) { logError('vj-groep', e); return {}; }
  const dl = appVjDeadline(p);
  return { groep: g.groep, sub: g.sub || undefined, groep_bron: g.bron || undefined, simpel: S.vjGroep.simpelVan(p) || undefined, bij: appVjBij(p) || undefined,
    sinds: /^\d{4}-\d{2}-\d{2}/.test(String(p.aangemaakt || '')) ? appYmd(Date.parse(p.aangemaakt)) : undefined,
    verlopen: dl && dl.datum < vandaag && !appVjVoorbij(p, vandaag) ? true : undefined, voorbij: appVjVoorbij(p, vandaag) || undefined,
    // wv4566: het weekmoment (vraag van deze week) en de bundelkaart erboven
    week: p.herkomst && typeof p.herkomst === 'object' && typeof p.herkomst.weekmoment === 'string' ? true : undefined,
    weekbundel: p.herkomst && typeof p.herkomst === 'object' && typeof p.herkomst.weekbundel === 'string' ? true : undefined };
}
// Kalender (review MOET 4): alleen een herinnering die uitdrukkelijk een afspraak is (herkomst.herinnering.afspraak, gezet door wie de
// herinnering maakt: POST /herinnering/kaart met afspraak: true) gaat na de datum naar "Afgehandeld en voorbij". Al het andere (een termijn,
// iets uit je deadlines, een vrije herinnering zonder dat merk) blijft open en rood tot hij afgehandeld is: onbekend = open (Codex wv4471
// ronde 2: geen trefwoordheuristiek). Alleen weergave: de kaart blijft open in de databank.
function appVjVoorbij(p, vandaag) {
  const h = p && p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  if (h.module !== 'kalender' || !h.herinnering || h.herinnering.vrij !== true || h.herinnering.afspraak !== true) return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(p.deadline || '')) && p.deadline < vandaag;
}
// wv4471 (review MOET 5): Terug uit Afgehandeld kan 7 dagen, alleen voor een kaart die David zelf afvinkte of wegzette en waar niets achter
// hangt dat al verder ging: geen klus (de rij is na Gedaan vrijgegeven), geen registerregel uit je deadlines (die is al bijgeschreven), geen besluit.
const APP_VJ_HEROPEN_MS = 7 * 24 * 3600 * 1000;
function appVjHeropenKan(p, nu) {
  if (!p || (p.status !== 'gedaan' && p.status !== 'vervallen') || p.gesloten_door !== 'david' || p.soort === 'besluit') return false;
  const g = Date.parse(p.gesloten_op || '');
  if (!Number.isFinite(g) || (nu == null ? Date.now() : nu) - g > APP_VJ_HEROPEN_MS) return false;
  const h = p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : {};
  if (Array.isArray(h.wv) && h.wv.length) return false;
  if (/^herinnering-dl-/.test(String(p.sleutel || '')) || h.register) return false;
  return true;
}
// Dezelfde zaak: de regel krijgt samen = [ids erin], een kaart die erin staat samen_in = id van de regel (de app toont hem binnen de regel)
function appVjSamen(lijst) {
  if (!S.vjGroep) return;
  let m = {}, wk = {};
  // wv4566: de vragen van het weekmoment onder hun bundelkaart; die doen niet mee aan "dezelfde zaak"
  try { wk = typeof S.vjGroep.weekSamen === 'function' ? S.vjGroep.weekSamen(lijst) : {}; } catch (e) { logError('vj-week', e); wk = {}; }
  const inWeek = new Set(Object.keys(wk).map(Number).concat(Object.keys(wk).map(function (k) { return wk[k]; })));
  try {
    const open = lijst.filter(function (x) { return x.groep && (x.status === 'open' || x.status === 'later') && !x.beantwoord && !inWeek.has(x.id) && !x.week && !x.weekbundel; });   // Codex ZOU 1: ook zonder bundel nooit 'dezelfde zaak'
    m = S.vjGroep.samenVoeg(open.map(function (x) { return { id: x.id, titel: x.titel, groep: x.groep, bron: x.groep_bron, deadline: x.deadline }; }));
  } catch (e) { logError('vj-groep', e); m = {}; }
  Object.assign(m, wk);
  Object.keys(m).forEach(function (k) {
    const kind = lijst.find(function (x) { return x.id === Number(k); }), ouder = lijst.find(function (x) { return x.id === m[k]; });
    if (!kind || !ouder) return;
    kind.samen_in = ouder.id;
    (ouder.samen = ouder.samen || []).push(kind.id);
  });
}
// POST /app/voor-jou/groep {id, groep, per_bron}: David zet een kaart in een andere groep. per_bron (standaard aan) = ook de volgende kaarten
// van dezelfde bron (module, App of manager); een kaart zonder vaste bron alleen zelf. Geen databank: alleen vj-groep.json.
function appVjGroepRoute(req, res, d) {
  if (!S.vjGroep) return appWeiger(res, 404, 'groepen zitten niet in deze versie van de pod', 'vj-groep module');
  if (!appTeller('voorjou', APP_VJ_PER_UUR, 3600000)) return appWeiger(res, 429, 'te vaak dit uur (max ' + APP_VJ_PER_UUR + ')', 'grens voor-jou');
  const id = d && Number(d.id), g = d && S.vjGroep.geldigeGroep(d.groep);
  if (!Number.isInteger(id) || id <= 0) return appWeiger(res, 400, 'id ontbreekt', 'vj groep id');
  if (!g || g === 'lezen') return appWeiger(res, 400, 'onbekende groep', 'vj groep naam');
  return appVjPunten().then(function (punten) {
    const p = punten.find(function (x) { return x.id === id; });
    if (!p) return appWeiger(res, 404, 'deze kaart staat niet (meer) open', 'vj groep kaart');
    const bron = d.per_bron === false ? null : S.vjGroep.bronVan(p);
    const j = appLeesJson(APP_VJ_GROEP_PAD, null) || {};
    const kaart = j.kaart && typeof j.kaart === 'object' ? j.kaart : {}, per = j.bron && typeof j.bron === 'object' ? j.bron : {};
    kaart[String(id)] = g;
    if (bron) per[bron] = g;
    // oude kaartregels (≥ 300) weg, de nieuwste blijven
    const ks = Object.keys(kaart);
    if (ks.length > 300) ks.sort(function (a, b) { return Number(a) - Number(b); }).slice(0, ks.length - 300).forEach(function (k) { delete kaart[k]; });
    try { appSchrijfJson(APP_VJ_GROEP_PAD, { kaart: kaart, bron: per, op: new Date().toISOString() }); } catch (e) { logError('vj-groep', e); return appWeiger(res, 500, 'opslaan lukte niet', 'vj-groep.json schrijven'); }
    appStaat.vjCache = null;
    res._app.reden = 'voor jou groep ' + id + ' → ' + g + (bron ? ' (bron ' + bron + ')' : '');
    appStuur(res, 200, { ok: true, id: id, groep: g, bron: bron, naam: S.vjGroep.GROEPEN.find(function (x) { return x.id === g; }).naam });
  }, function (e) { logError('app-voor-jou', e); appWeiger(res, 503, 'de lijst is nu niet te lezen', 'vj groep lijst'); });
}
// Het seintje op een vast moment (07:15, 12:30, 17:15): wat sinds het vorige moment in de lijst kwam, in één zin met alleen groepsnamen en
// aantallen (vj-groep.bundelZin). De kaart zelf stond al meteen in zijn groep; alleen de telefoon wacht op het moment. Niets nieuw = geen
// seintje. Eén keer per moment, ook over een herstart heen (vj-seintje.json); alleen de actieve kant (appPushAlle).
const APP_VJ_SEINT_PAD = path.join(APP_DATA, 'vj-seintje.json');
const APP_VJ_SEINT_VENSTER_MS = 5 * 60 * 1000;
async function appVjSeintTik(nu, terugvalM) {
  if (!S.vjMoment || !S.vjGroep) return null;
  const m = terugvalM || S.vjMoment.laatsteMoment(nu);   // wv4739: terugvalM = het overgeslagen 17:15-moment (alsnog, om 20:00)
  if (m == null || (!terugvalM && nu - m > APP_VJ_SEINT_VENSTER_MS)) return null;
  const st = appLeesJson(APP_VJ_SEINT_PAD, null) || {};
  if ((!terugvalM && st.moment === new Date(m).toISOString()) || appStaat.vjSeintBezig) return null;
  appStaat.vjSeintBezig = true;
  try {
    // wv4739 (K2): het derde moment (17:15) vervalt als de rit naar huis vast te stellen is; Onderweg biedt Voor jou dan in de auto aan
    if (!terugvalM && typeof S.telRitSeintjeOverslaan === 'function' && await S.telRitSeintjeOverslaan(m)) {
      appSchrijfJson(APP_VJ_SEINT_PAD, { moment: new Date(m).toISOString(), zin: null, n: 0, op: new Date(nu).toISOString(), overgeslagen: 'rit' });
      console.log('[voor-jou-seintje] ' + JSON.stringify({ moment: new Date(m).toISOString(), overgeslagen: 'rit' }));
      return { zin: null, overgeslagen: 'rit' };
    }
    const vorig = S.vjMoment.laatsteMoment(m - 1000);
    const punten = await appVjPunten();
    const vandaag = appYmd(nu), verplaatst = appVjVerplaatst();
    const nieuw = punten.filter(function (p) {
      // wv4518: een herinnering die pas later in Voor jou komt (toon_vanaf), telt als nieuw op het moment dat hij verschijnt
      const t = Math.max(Date.parse(p.aangemaakt || ''), appVjHerinneringLater(p) ? Date.parse(p.toon_vanaf) : -Infinity);
      return appVjZichtbaar(p, vandaag, nu) && p.status === 'open' && Number.isFinite(t) && t > vorig && t <= m;
    });
    const zin = S.vjGroep.bundelZin(nieuw.map(function (p) { return S.vjGroep.groepVan(p, verplaatst, S.vjMoment.isSocev).groep; }));
    const klaar = function (extra) { appSchrijfJson(APP_VJ_SEINT_PAD, Object.assign({ moment: new Date(m).toISOString(), zin: zin, n: nieuw.length, op: new Date(nu).toISOString() }, extra || {})); };
    if (!zin || !S.vjGroep.ZIN_RE.test(zin)) { klaar(); return { zin: null }; }
    appStaat.vjSeintZin = { zin: zin, op: nu };
    const r = await S.appPushAlle('antwoord', 'voor jou ' + S.vjMoment.momentTekst(m, nu), function (id) { return S.appPushMag(id); }, { soort: 'voorjou', onderwerp: S.SOW() && zin.length <= 40 ? zin : undefined, later: S.SOW() ? { kanaal: null } : undefined });   // wv4740: Later = over een uur nog eens
    // Codex wv4471 MOET 2: pas als verwerkt noteren als minstens één apparaat het seintje kreeg (of er geen apparaat is); mislukt alles, dan
    // probeert de volgende tik (elke minuut, binnen 5 min na het moment) het opnieuw
    const ok = r.filter(function (x) { return x && x.ok; }).length;
    if (ok > 0 || r.length === 0) klaar({ apparaten: r.length, ok: ok });
    console.log('[voor-jou-seintje] ' + JSON.stringify({ moment: new Date(m).toISOString(), zin: zin, apparaten: r.length, ok: ok }));
    return { zin: zin, apparaten: r.length, ok: ok };
  } catch (e) { logError('voor-jou-seintje', e); return null; } finally { appStaat.vjSeintBezig = false; }
}
if (APP_ECHT) { const t = setInterval(function () { appVjSeintTik(Date.now()).catch(function (e) { logError('voor-jou-seintje', e); }); if (typeof S.telRitTerugvalTik === 'function') S.telRitTerugvalTik(Date.now()).catch(function (e) { logError('rit-ronde', e); }); }, 60 * 1000); if (t && t.unref) t.unref(); }   // wv4739: + de 20:00-terugval
// Telling voor /app/nieuw en Agents: zichtbare punten (en hoeveel met een deadline binnen 48 u) voor dit apparaat
// wv4366: met de splitsing aan alleen Davids werk
async function appVjTelling(a) {
  const vandaag = appYmd(Date.now()), split = appVjSplitsing();
  const z = (await appVjPunten()).filter(function (p) { return appVjZichtbaar(p, vandaag) && !(split && appVjIsSocev(p)); });
  return { open: z.length, dichtbij: z.filter(function (p) { return appVjDichtbij(p, vandaag); }).length };
}
// ↩️ alleen op het apparaat dat koos (Fable wv335 #4): een ander apparaat ziet het punt gewoon als gesloten
function appVjTerugMs(id, nu, apparaat) {
  const t = appStaat.vjTerug[id];
  return t && t.tot > nu && t.apparaat === apparaat ? t.tot - nu : 0;
}
// wv1393: in het poortblok (de toetsen draaien dat blok los in een vm). Modulekaart (ontwerplijnen § 4.1, voor-jou.py modulekaart): herkomst.module zonder wv/register/todoist = de module beheert hem zelf
function appVjModuleKaart(p) {
  const h = (p && p.herkomst) || {}, bron = function (v) { return Array.isArray(v) ? v.length > 0 : !!v; };
  return !!h.module && !bron(h.wv) && !bron(h.register) && !bron(h.todoist);
}
// wv4192 (besluitenpagina nr 391 = 3C91, David Ja 25-11-2026 22:30): knopstap. vj-knoplink.js bewaart de volledige link van een kaart
// buiten de kaarttekst (link versleuteld in /opt/data/vj-knoplink sinds wv4482, markering zonder link in socev-app-data); de app krijgt hem
// alleen in het detail van die open kaart.
// Ontbreekt de module, dan gewoon geen knopstap. De link komt nooit in een log of in het antwoord aan de kaartmaker.
let VJ_KNOPLINK_MOD;
function vjKnoplink() {
  if (VJ_KNOPLINK_MOD === undefined) {
    try {
      // wv4482: links versleuteld onder /opt/data (overleeft een pod-herstart); sleutel uit het pod-geheim; oude /tmp-kopie eenmalig over
      const VJK = require(path.join(__dirname, 'vj-knoplink.js'));
      VJ_KNOPLINK_MOD = VJK.maak({ merkPad: path.join(APP_DATA, 'vj-knoplink.json'), linkDir: process.env.VJ_KNOPLINK_DIR || appStandaard('/opt/data/vj-knoplink', 'vj-knoplink'), oudDir: APP_ECHT ? '/tmp/socev-vj-knoplink' : null, sleutel: VJK.sleutelUit(typeof SECRET === 'string' ? SECRET : '') });
      // elk uur verlopen links van schijf, ook zonder verkeer (pas bij het eerste gebruik: het poortblok draait in de toetsen los in een vm)
      const tm = setInterval(function () { try { VJ_KNOPLINK_MOD.tik(); } catch (e) { logError('vj-knoplink', e); } }, 3600 * 1000);
      if (tm && tm.unref) tm.unref();
      VJ_KNOPLINK_MOD.tik();
    } catch (e) { logError('vj-knoplink', e); VJ_KNOPLINK_MOD = null; }
  }
  return VJ_KNOPLINK_MOD;
}
function vjKnoplinkVoor(p) { try { const K = vjKnoplink(); return K ? K.voor(p) : undefined; } catch (e) { logError('vj-knoplink', e); return undefined; } }
function vjKnoplinkOpruim(punten) {
  try { const K = vjKnoplink(); if (K) K.opruim(punten.filter(function (p) { return p.status === 'open' || p.status === 'later'; }).map(function (p) { return p.id; })); } catch (e) { logError('vj-knoplink', e); }
}
// POST /bericht/voor-jou-knoplink {secret, sleutel, tekst, url} (werkvoorraad.py na een geslaagde kaart): bindt aan de OPEN kaart met die
// sleutel (verse lezing). Antwoord { ok, id, tot } of een fout; nooit de link. Log: alleen de sleutel.
async function berichtVjKnoplink(res, d) {
  const sleutel = String(d.sleutel || '');
  res._log = { voor_jou_knoplink: /^[a-z0-9][a-z0-9-]{1,60}$/.test(sleutel) ? sleutel : 'ongeldig' };
  const K = vjKnoplink();
  if (!K) return S.berichtStuur(res, 503, { ok: false, fout: 'knopstap niet geladen op de pod' });
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(sleutel)) return S.berichtStuur(res, 400, { ok: false, fout: 'ongeldige sleutel' });
  let punten;
  try { punten = await appVjPuntenVers(); } catch (e) { logError('vj-knoplink', e); return S.berichtStuur(res, 503, { ok: false, fout: 'Voor jou nu niet te lezen' }); }
  const p = punten.find(function (x) { return x.sleutel === sleutel && (x.status === 'open' || x.status === 'later'); });
  if (!p) return S.berichtStuur(res, 404, { ok: false, fout: 'geen open kaart met deze sleutel' });
  const r = K.zet(p, d.tekst, d.url);
  res._log.ok = !!r.ok;
  S.berichtStuur(res, r.ok ? 200 : 400, r);
}
  return { appVjGroepRoute, appVjGroepVelden, appVjHeropenKan, appVjModuleKaart, appVjSamen, appVjSeintTik, appVjTelling, appVjTerugMs, appVjVerplaatst, berichtVjKnoplink, vjKnoplinkOpruim, vjKnoplinkVoor };
};
