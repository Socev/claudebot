'use strict';
// server-delen/projecten-entiteit-komende-deadlines.js — uit server.js geknipt (regels 16701–16905 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appKort, appStaat, appStuur, appWeiger, appYmd, fs, logError, path } = S;
// ── Projecten (wv373, bouwplan § 4.9d): per entiteit de komende deadlines en de lopende zaken, alleen lezen ──
// Bronnen: 00_Systeem/Deadlines.md (tabel onder "## Actueel") en 00_Systeem/actueel.md (§ Lopende zaken). Deterministisch
// geparsed, geen taalmodel; in het geheugen op de mtime van beide bestanden + de datum van vandaag. Niets op schijf, stil.
// Fable-ontwerpreview wv373: M1 pipes in wikilinks, M2 gesloten lijst statuswoorden, M4 vaste plek zonder medewerkersregels en
// zonder Lopend, M5 rclone één tegelijk met grenzen. M3 (oude datum maskeren, BSN-rij weg) is eruit sinds wv576: David leest dit
// alleen zelf en wil nooit gefilterde tekst (16-10).
const APP_PROJ_ENT = [
  { code: 'TG', naam: 'Tolgaarde' }, { code: 'GH', naam: 'Groenhouten' }, { code: 'POT', naam: 'POT POH-GGZ' },
  { code: 'KM', naam: 'Kostenmaatschap' }, { code: 'HOLD', naam: 'Holding' }, { code: 'PROJ', naam: 'Projecten' },
  { code: 'REGIO', naam: 'Regio & beroep' }, { code: 'PRIVE', naam: 'Privé', prive: true }, { code: 'OVERIG', naam: 'Overig', prive: true },
];
const APP_PROJ_DICHT = /^(AFGEHANDELD|AFGEROND|VERVALLEN|AFGEZIEN|BETAALD|VERLOPEN|INGEDIEND|AFGELOPEN)\b/;
const APP_PROJ_STATUS = /^(?:(?:AFGEHANDELD|AFGEROND|VERVALLEN|AFGEZIEN|BETAALD|VERLOPEN|INGEDIEND|AFGELOPEN|GEMETEN|GESEIND|HEROPEND|VERSCHOVEN|BIJGEWERKT|BIJGESTELD|AANGESCHERPT|AANGEVULD|STAND|PRECIES GEWORDEN|DATUM VERVROEGD|GECORRIGEERD|GEWIJZIGD|AANTEKENING|AFWACHTEN|LET OP|OPGELOST|OPGEHELDERD|BEVESTIGD|UITNODIGING|NIET|TIJD BEKEND|STAGE INTERNE IS ROND)\b|\d{1,2}-\d{1,2}(?:-\d{4})?\s*\(|Eerder:)/;
const APP_PROJ_DAGEN_VOORUIT = 400, APP_PROJ_TERUG = 7, APP_PROJ_MAX = 40;
// Personeelszaken en gezondheid: op een vaste plek niet (Fable diffreview wv373 #1); woorden in titel en actie, niet in de lange tekst.
const APP_PROJ_PERSONEEL = /(loondienst|arbeidsovereenkomst|arbeidscontract|(?<![\w-])contract|addendum|aanzeg|inschaling|verlof|detachering|\bCAO\b|salaris|operatie|\bziek|verzuim|functionering|personeelsgesprek)/i;
const APP_PROJ_SYS = /\b(Tasker|machinekamer|n8n|pod|werkvoorraad|wv\d+)\b/i;   // werk aan Socev: niet in deze tab
function appProjVault() { return process.env.APP_VAULT_DIR || process.env.VAULT_DIR || '/opt/data/AI_SecondBrain'; }
// Entiteit uit één deel van de kolom Entiteit (of een woord in een lopende zaak).
function appProjHerken(s) {
  const t = String(s || '').trim(), u = [];
  if (!t) return u;
  if (/beide praktijken/i.test(t)) u.push('TG', 'GH');
  if (/tolgaarde/i.test(t)) u.push('TG');
  if (/groenhouten/i.test(t)) u.push('GH');
  if (/kostenmaatschap/i.test(t)) u.push('KM');
  else if (/^POT\b|\bPOT\b|POH-(GGZ|Jeugd)/i.test(t)) u.push('POT');
  if (/holding/i.test(t)) u.push('HOLD');
  if (/^projecten\b|\bH&O\b/i.test(t)) u.push('PROJ');
  if (/\b(HAGRO|DBH|LHV)\b|^David \(/i.test(t)) u.push('REGIO');
  if (/^(privé|prive|familie)(?![A-Za-zÀ-ÿ])/i.test(t)) u.push('PRIVE');   // geen \b: é telt in JS niet als woordteken
  return u;
}
function appProjEntiteiten(kolom) {
  if (/^systeem\b/i.test(String(kolom).trim())) return null;   // werk aan Socev: machinekamer
  const u = [];
  String(kolom).split(/\s*(?:\/|\+|↔)\s*/).forEach(function (deel) { appProjHerken(deel).forEach(function (c) { if (u.indexOf(c) < 0) u.push(c); }); });
  if (u.indexOf('KM') >= 0 && u.indexOf('POT') >= 0) u.splice(u.indexOf('POT'), 1);   // "POT / kostenmaatschap": de kostenmaatschap
  return u.length ? u : ['OVERIG'];
}
// Markdown eruit: wikilinks -> alias of laatste padstuk, vet/cursief/doorhaling weg.
function appProjPlat(s) {
  return String(s || '').replace(/\[\[([^\]]+?)\]\]/g, function (m, x) {
    const d = x.split(/\\?\|/); const alias = d[1] ? d[1] : d[0].split('/').pop(); return alias.replace(/#.*$/, '');
  }).replace(/~~[^~]*~~/g, '').replace(/\*\*|__|\*|`/g, '').replace(/\\\|/g, '|').replace(/\s+/g, ' ').trim();
}
function appProjWikiPaden(s) {
  const u = [], re = /\[\[([^\]|\\#]+)/g;
  let m;
  while ((m = re.exec(String(s || '')))) u.push(m[1].trim());
  return u;
}
function appProjTitel(wat, status) {
  // Een vet blok is de titel als het een zin opent: aan het begin, direct na een statusblok of na een zinseinde. Een vet woord
  // midden in een zin ("**90941**", "**vervallen**") of na een dubbele punt is nadruk, geen titel.
  // `status`: eigen statuslijst (de Werkkamer, wv561); zonder = APP_PROJ_STATUS (de app, ongewijzigd).
  const st = status || APP_PROJ_STATUS;
  const re = /\*\*([\s\S]+?)\*\*/g;
  let m, naStatus = 0;
  while ((m = re.exec(wat))) {
    const b = appProjPlat(m[1]), voor = wat.slice(0, m.index);
    if (st.test(b)) { naStatus = m.index + m[0].length; continue; }
    if (b && (/^\s*$/.test(voor) || /^\s*$/.test(wat.slice(naStatus, m.index)) || /[.!?]["')]?\s+$/.test(voor))) return b.replace(/\s*:\s*$/, '');
  }
  // geen bruikbaar vet blok: de eerste zin van wat er overblijft na de statusblokken (een zin eindigt vóór een hoofdletter)
  const rest = appProjPlat(wat.replace(/\*\*([\s\S]+?)\*\*/g, function (x, b) { return st.test(appProjPlat(b)) ? ' ' : b; })).replace(/^[\s:;.—-]+/, '');
  const zin = (/^(.+?[.!?])\s+(?=[A-ZÀ-Ý"'(])/.exec(rest) || [null, rest])[1];
  return zin.charAt(0).toUpperCase() + zin.slice(1);
}
// Eén tabelrij in cellen. Een | binnen [[…]] (alias) is geen kolomscheiding (Fable wv373 M1).
function appProjCellen(regel) {
  const r = regel.replace(/\[\[[^\]]*\]\]/g, function (x) { return x.replace(/\|/g, '\u0001'); });
  const c = r.split(/(?<!\\)\|/).map(function (x) { return x.replace(/\u0001/g, '|').trim(); });
  return c.slice(1, c.length - 1);
}
// wv3706 (besluit nr 413 / 3C113, David Ja 21-11-2026): etiket per deadline vooraan in de kolom Actie: [jij], [Socev] of [ter info].
// Geeft { etiket: 'jij'|'socev'|'info', actie: ruwe cel zonder etiket }. Zonder etiket: Systeem → socev, anders jij (twijfel = jij), zoals
// kalender_deadlines.py (socev-scripts 1.3.0) voor_wie op de tijdlijn zet.
const APP_DL_ETIKET = /^\s*\[(jij|socev|ter info)\]\s*/i;
function appDlEtiket(actie, entiteit) {
  const a = String(actie || ''), m = APP_DL_ETIKET.exec(a);
  if (m) { const e = m[1].toLowerCase(); return { etiket: e === 'ter info' ? 'info' : e, actie: a.slice(m[0].length) }; }
  return { etiket: /^\s*systeem\b/i.test(appProjPlat(entiteit)) ? 'socev' : 'jij', actie: a };
}
function appProjDeadlines(tekst, vandaag, fouten) {
  const sectie = String(tekst).split(/^## Actueel\s*$/m)[1];
  if (sectie === undefined) { fouten.push('het deadline-register heeft geen sectie Actueel'); return []; }
  const regels = sectie.split(/^## /m)[0].split('\n'), uit = [];
  let scheef = 0;
  regels.forEach(function (regel) {
    if (!/^\|\s*\d{4}-\d{2}/.test(regel)) return;
    const c = appProjCellen(regel);
    if (c.length !== 6) { scheef++; return; }
    const datum = c[0], wat = c[2], et = appDlEtiket(c[3], c[1]);
    c[3] = et.actie;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) return;
    const eerste = /^\s*\*\*([\s\S]+?)\*\*/.exec(wat);
    const kop = eerste ? appProjPlat(eerste[1]) : '';
    if (APP_PROJ_DICHT.test(kop) || /niet meer seinen/i.test(kop) || /^\s*(vervallen|geen actie)/i.test(appProjPlat(c[3]))) return;
    const ents = appProjEntiteiten(c[1]);
    if (!ents) return;
    const dagen = Math.round((Date.parse(datum + 'T12:00:00Z') - Date.parse(vandaag + 'T12:00:00Z')) / 86400000);
    const sein = Number(String(c[4]).replace(/\D/g, '')) || 0;
    const bronPad = appProjWikiPaden(c[5])[0] || null;
    uit.push({ datum: datum, dagen: dagen, ents: ents, etiket: et.etiket,
      titel: appKort(appProjTitel(wat), 160) || '(zonder titel)',
      actie: appKort(appProjPlat(c[3]), 120),
      sein: dagen >= 0 && dagen <= sein,
      bron: { naam: bronPad ? appKort(appProjPlat('[[' + (/\[\[([^\]]+)\]\]/.exec(c[5]) || [null, bronPad])[1] + ']]'), 80) : appKort(appProjPlat(c[5]), 80), pad: bronPad },
      hr: /\/(Medewerkers|Gesprekken)\//.test(regel) || /^20_Prive\//.test(bronPad || '') || APP_PROJ_PERSONEEL.test(appProjPlat(appProjTitel(wat)) + ' ' + appProjPlat(c[3])) });
  });
  if (scheef) fouten.push(scheef + (scheef === 1 ? ' regel' : ' regels') + ' in het deadline-register kon ik niet lezen (kolommen kloppen niet)');
  return uit.sort(function (a, b) { return a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : 0; });
}
// Voornamen van medewerkers per praktijk (bestandsnamen in Medewerkers/), alleen als ze bij één praktijk horen.
function appProjNamen() {
  const v = appProjVault(), n = {};
  [['TG', 'Tolgaarde'], ['GH', 'Groenhouten']].forEach(function (p) {
    let l = [];
    try { l = fs.readdirSync(path.join(v, '10_Zakelijk', p[1], 'Medewerkers')); } catch (e) { return; }
    l.forEach(function (f) {
      const m = /^([A-ZÀ-Ý][a-zà-ÿ]{3,})\b/.exec(f);
      if (m && !/^(Gesprekken|Index|David)$/.test(m[1])) n[m[1]] = n[m[1]] && n[m[1]] !== p[0] ? 'meer' : p[0];
    });
  });
  try {
    fs.readdirSync(path.join(v, '20_Prive', 'Familie')).forEach(function (f) {
      const m = /^([A-ZÀ-Ý][a-zà-ÿ]{2,})\b/.exec(f);
      if (m && !/^(Index|David)$/.test(m[1])) n[m[1]] = n[m[1]] && n[m[1]] !== 'PRIVE' ? 'meer' : 'PRIVE';
    });
  } catch (e) {}
  return n;
}
function appProjLopend(tekst, vandaag, fouten) {
  const sectie = String(tekst).split(/^## Lopende zaken\s*$/m)[1];
  if (sectie === undefined) { fouten.push('het werkgeheugen heeft geen sectie Lopende zaken'); return []; }
  const namen = appProjNamen(), uit = [];
  sectie.split(/^## /m)[0].split('\n').forEach(function (regel) {
    if (!/^- /.test(regel)) return;
    const ruw = regel.slice(2);
    if (APP_PROJ_SYS.test(ruw)) return;
    const vet = /^\s*\*\*([\s\S]+?)\*\*/.exec(ruw);
    const titel = vet ? appProjPlat(vet[1]).replace(/[.:]\s*$/, '') : '';
    const rest = appProjPlat(vet ? ruw.slice(vet.index + vet[0].length) : ruw).replace(/^[\s:.—-]+/, '').replace(/\s*→\s*$/, '');
    let ents = [];
    const paden = appProjWikiPaden(ruw);
    paden.forEach(function (p) {
      const s = p.split('/'), c = s[0] === '20_Prive' ? ['PRIVE'] : s[0] === '10_Zakelijk' ? appProjHerken(s[1] === 'POT_POH_GGZ' ? 'POT' : s[1] === 'DBH' ? 'DBH' : s[1] === 'Projecten' ? 'Projecten' : s[1] || '') : [];
      c.forEach(function (x) { if (ents.indexOf(x) < 0) ents.push(x); });
    });
    if (!ents.length) {
      appProjHerken(appProjPlat(ruw).replace(/^/, ' ')).forEach(function (x) { if (ents.indexOf(x) < 0) ents.push(x); });
      // voornamen (medewerkers, familie) alleen als de woorden niets zakelijks opleverden (Fable diffreview wv373 #7)
      if (!ents.length) appProjPlat(ruw).split(/[^A-Za-zÀ-ÿ]+/).forEach(function (w) { const c = namen[w]; if (c && c !== 'meer' && ents.indexOf(c) < 0) ents.push(c); });
    }
    const bronPad = paden[0] || null;
    uit.push({ ents: ents.length ? ents : ['OVERIG'], titel: appKort(titel || rest, 160),
      tekst: titel ? appKort(rest, 280) : '', bron: bronPad ? { naam: appKort(appProjPlat((/\[\[[^\]]+\]\]/.exec(ruw) || [''])[0]) || bronPad.split('/').pop(), 80), pad: bronPad } : null });
  });
  return uit;
}
function appProjMtime(p) { try { return fs.statSync(p).mtimeMs; } catch (e) { return null; } }
function appProjecten() {
  const v = appProjVault(), pd = path.join(v, '00_Systeem', 'Deadlines.md'), pa = path.join(v, '00_Systeem', 'actueel.md');
  const vandaag = appYmd(Date.now()), sleutel = [appProjMtime(pd), appProjMtime(pa), vandaag].join('|');
  const c = appStaat.projecten;
  if (c && c.sleutel === sleutel) return c.data;
  const fouten = [];
  let dl = null, lo = null;
  try { dl = appProjDeadlines(fs.readFileSync(pd, 'utf8'), vandaag, fouten); } catch (e) { logError('app-projecten', e); fouten.push('het deadline-register is nu niet te lezen'); }
  try { lo = appProjLopend(fs.readFileSync(pa, 'utf8'), vandaag, fouten); } catch (e) { logError('app-projecten', e); fouten.push('het werkgeheugen (lopende zaken) is nu niet te lezen'); }
  if (dl === null && lo === null) throw new Error('projecten: geen bron leesbaar');
  const data = { vandaag: vandaag, deadlines: dl || [], lopend: lo || [], fouten: fouten, op: Date.now() };
  appStaat.projecten = { sleutel: sleutel, data: data };
  return data;
}
// Drive-links per bronpagina zijn weg (wv1308, 26-10-2026): de Drive-vaultmap wordt bevroren zodra bisync uit gaat (ontwerp OVIS
// Intake § 11.3 rij 9), een link zou dan naar een oude kopie wijzen. bron.link blijft in het antwoord (altijd null): de app toont
// dan de naam zonder link.
async function appProjectenRoute(req, res, a) {
  res._app.stil = true;   // de app leest bij openen en op Ververs
  let d;
  try { d = appProjecten(); } catch (e) { logError('app-projecten', e); return appWeiger(res, 503, 'de projecten zijn nu niet te lezen', 'projecten fout'); }
  const per = {};
  APP_PROJ_ENT.forEach(function (e) { per[e.code] = { code: e.code, naam: e.naam, prive: !!e.prive, deadlines: [], later: 0, verlopen: 0, lopend: [] }; });
  const zicht = function (e) { return true; };
  d.deadlines.forEach(function (x) {
    x.ents.forEach(function (e) {
      if (!zicht(e)) return;
      const p = per[e];
      if (x.dagen < -APP_PROJ_TERUG) { p.verlopen++; return; }
      if (x.dagen > APP_PROJ_DAGEN_VOORUIT) return;
      if (p.deadlines.length >= APP_PROJ_MAX) { p.later++; return; }
      p.deadlines.push({ datum: x.datum, dagen: x.dagen, titel: x.titel, actie: x.actie, bron: x.bron.pad || x.bron.naam ? { naam: x.bron.naam, pad: x.bron.pad } : null });
    });
  });
  d.lopend.forEach(function (x) { x.ents.forEach(function (e) { per[e].lopend.push({ titel: x.titel, tekst: x.tekst, bron: x.bron }); }); });
  const lijst = APP_PROJ_ENT.map(function (e) { return per[e.code]; }).filter(function (e) { return zicht(e.code) && (e.deadlines.length || e.lopend.length); });
  const metLink = function (b) { return b ? { naam: b.naam, link: null } : null; };
  lijst.forEach(function (e) {
    e.deadlines = e.deadlines.map(function (x) { return Object.assign({}, x, { bron: metLink(x.bron) }); });
    e.lopend = e.lopend.map(function (x) { return Object.assign({}, x, { bron: metLink(x.bron) }); });
  });
  appStuur(res, 200, { ok: true, vandaag: d.vandaag, entiteiten: lijst, fouten: d.fouten, bijgewerkt: new Date(d.op).toISOString() });
}
  return { APP_PROJ_STATUS, appDlEtiket, appProjCellen, appProjPlat, appProjTitel, appProjVault, appProjecten, appProjectenRoute };
};
