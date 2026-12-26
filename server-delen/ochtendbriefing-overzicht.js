'use strict';
// server-delen/ochtendbriefing-overzicht.js — uit server.js geknipt (regels 9792–9940 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appLogLees, appLogPad, appStaat, appStuur, fs, logError, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): APP_JOB_RE, APP_MELD_TABEL, APP_PORTIE_LEES, APP_PORTIE_TABEL, BP, appBewaardVan, appBriefingDichtVersie, appBriefingPuntenLees, appBriefingPuntenVan, appBriefingPuntenVoor, appKort, appMoetBericht, appN8nRijen, appN8nZend, appYmd, appYmdPlus, berichtLogTijd
// ── wv891: de ochtendbriefing op het Overzicht (mission control) ──
// GET /app/briefing: het laatste briefingbericht van n8n in het hoofdkanaal (app-log hoofd.jsonl, bron briefing, niet de stille
// 🔊-regel), als kop + hooguit vier regels platte tekst; de app toont hem alleen op zijn dag en tikt door naar het bericht (job_id).
// Geen nieuwe opslag: alleen lezen, in het geheugen op mtime + grootte van het log (Fable wv891 #4c). Stil (de app leest hem met de
// agenda, elke 15 min). Op een vaste plek alleen de kop, zoals /app/vandaag daar de Gezin-agenda weglaat (Fable wv891 #5).
const APP_BRIEFING_REGELS = 4;
function appBriefingPlat(r) {
  return String(r || '').replace(/\s*\(\s*\[\[[^\]\n]*\]\]\s*\)/g, '').replace(/\s*\(\s*(?:(?:promedico\s+)?gezien\s[^()\n]{3,160}|niet na te kijken[^()\n]{0,80})\)/gi, '')   // wv4514: geen bronstaartjes in de voorvertoning
    .replace(/^#+\s*/, '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]*)\]\((?:[^)]*)\)/g, '$1')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/\s+/g, ' ').trim();
}
// kop: een regel met "Goedemorgen", anders de eerste vetgedrukte regel met een weekdag, anders geen (Fable wv891 #11). Tussenkoppen
// (een hele regel vet, een #-kop of een kort woord zonder punt zoals "Vandaag") tellen niet als inhoud.
function appBriefingVorm(x) {
  const ruw = appBriefingTekst(x).split('\n').map(function (r) { return r.trim(); }).filter(Boolean);
  const start = Math.max(0, ruw.findIndex(function (r) { return /ochtendbericht/i.test(r); }) + 1);
  const l = ruw.slice(start);
  const isKop = function (r) { return /^#/.test(r) || /^\*\*[^*]+\*\*:?$/.test(r); };
  let k = l.findIndex(function (r) { return /^(\*\*)?\s*goedemorgen\b/i.test(r); });
  if (k < 0) k = l.findIndex(function (r) { return isKop(r) && /(maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)/i.test(r); });
  const kop = k >= 0 ? S.appKort(appBriefingPlat(l[k]), 160) : null;
  // wv4151 (3C37/3C115): krantvorm. Staat er een kop "De drie van vandaag", dan is de voorvertoning precies dat stuk (de drie punten en de
  // regel met de vraag die n8n Opmaak eronder zet), tot de volgende kop; anders zoals vroeger de eerste regels na de kop.
  const kopNaam = function (r) { return appBriefingPlat(r).replace(/:$/, '').trim().toLowerCase(); };
  const dr = l.findIndex(function (r, i) { return i > k && isKop(r) && (kopNaam(r) === 'de drie van vandaag' || kopNaam(r) === 'vandaag'); });   // wv4514: kop Vandaag (twee takken)
  let stuk = l.slice(k + 1);
  if (dr >= 0) { const na = l.slice(dr + 1), e = na.findIndex(isKop); stuk = e >= 0 ? na.slice(0, e) : na; }
  const regels = stuk.filter(function (r) {
    if (isKop(r)) return false;
    const p = appBriefingPlat(r);
    const z = p.replace(/^[•\-*]\s*/, '');
    return z && !(z.length <= 30 && !/^[•\-*]/.test(r) && !/[.!?]$/.test(z)) && !(z.length <= 40 && /:$/.test(z));   // tussenkop: 'Vandaag', 'Deze week:'
  }).slice(0, APP_BRIEFING_REGELS).map(function (r) { return S.appKort(appBriefingPlat(r.replace(/^[-*]\s+/, '• ')), 200); });
  return { job_id: x.job_id, t: x.t, dag: S.appYmd(Date.parse(x.t)), kop: kop, regels: regels };
}
// wv4161 (besluitenpagina nr 427 = 3C127, David Ja 25-11-2026): het ochtendbericht zodra David wakker wordt, 07:00 als vangnet. n8n
// Opmaak zet onder de vroege versie letterlijk de slotregel hieronder; die regel is het kenmerk. Puur: geeft de berichten die samen de
// briefing van de dag zijn, oudste eerst — de jongste briefing, en staat er dezelfde dag een vroege versie vóór (en is de jongste zelf
// geen vroege versie), die ervoor. Andere eerdere briefings van die dag (handmatige herhaling) blijven er zoals vroeger buiten.
const BRIEFING_VROEG_RE = /De rest van je ochtendbericht volgt om 07:00\./;
// wv4696 (systeemreview A1): sinds het kleine ochtendbericht staat in de logrij antwoord = wat David in het gesprek ziet en volledig = de tekst
// zoals hij kwam. Overzicht, tikken, Actie-Bewaker, Onderweg en aankomstkaart lezen de volle tekst (zoals vóór wv4696).
function appBriefingTekst(x) { return String((x && (typeof x.volledig === 'string' && x.volledig.trim() ? x.volledig : x.antwoord)) || ''); }
function appBriefingIsBericht(x) {
  return !!(x && x.soort === 'socev' && x.bron === 'briefing' && x.klasse !== 'stil' && x.ok !== false && /^[a-f0-9]{16}$/.test(String(x.job_id || '')) && String(x.antwoord || '').trim());
}
function appBriefingDelen(l) {
  let i = l.length - 1;
  for (; i >= 0; i--) if (appBriefingIsBericht(l[i])) break;
  if (i < 0) return [];
  const laatste = l[i];
  // een vroege versie zelf, of een volledig bericht (eigen kop De drie van vandaag: de rij briefing_vroeg kwam om 07:00 niet aan) staat alleen
  // wv4514: ook de kop Vandaag (twee takken); een aanvulling (kop "Ochtendbericht, aanvulling") staat nooit alleen, ook als het model er toch Vandaag in zet
  const lt = appBriefingTekst(laatste);   // wv4696
  if (BRIEFING_VROEG_RE.test(lt) || (/^\s*\*\*\s*(?:De drie van vandaag|Vandaag)\s*\*\*:?\s*$/im.test(lt) && !/^\s*\*\*[^*\n]*ochtendbericht, aanvulling\s*\*\*/im.test(lt))) return [laatste];
  const dag = S.appYmd(Date.parse(laatste.t));
  for (let j = i - 1; j >= 0; j--) {
    const x = l[j];
    if (!appBriefingIsBericht(x)) continue;
    if (S.appYmd(Date.parse(x.t)) !== dag) break;
    if (BRIEFING_VROEG_RE.test(appBriefingTekst(x))) return [x, laatste];
  }
  return [laatste];
}
// Na het schrijven van een vroege versie in het hoofdkanaal: één rij bron 'briefing_vroeg' (datum vandaag, upsert op bron) in ochtend_buffer.
// Dat is het bewijs voor de run van 07:00 dat David de vroege versie heeft (Codex-ontwerpreview MOET 1): alleen dan schrijft die de
// aanvulling, anders het volledige bericht. Lukt de rij niet, dan komt om 07:00 het volledige bericht (dubbel bovenaan, nooit iets kwijt).
async function appBriefingVroegRij(dag, tekst) {
  const t = new Date(), hm = t.toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
  const filter = { type: 'and', filters: [{ columnName: 'bron', condition: 'eq', value: 'briefing_vroeg' }] };
  const body = { filter: filter, data: { bron: 'briefing_vroeg', datum: dag, tekst: 'om ' + hm + '\n' + String(tekst).slice(0, 12000) }, returnData: true };
  const poging = function () { return S.appN8nZend('POST', '/data-tables/' + S.APP_MELD_TABEL + '/rows/upsert', body); };
  await poging().catch(function () { return new Promise(function (ok) { setTimeout(ok, 2000); }).then(poging); });
  schrijfLog(S.berichtLogTijd() + ' briefing-vroeg rij ' + velden({ dag: dag, tijd: hm }));
}
// wv3770: het laden van de jongste briefing (tekst + stem van dezelfde dag) is gedeeld met /tel/uit?lijst=dagbericht (Onderweg).
// Geeft b (of null als er geen is); gooit bij een leesfout.
async function appBriefingLaad() {
  let st = null;
  try { st = fs.statSync(appLogPad('hoofd')); } catch (e) { if (!(e && e.code === 'ENOENT')) logError('app-briefing', e); }
  if (!st) return null;
  // wv4868: de afrondingstoets van Van gisteren leest actie_state (hooguit 3 s wachten); verandert die, dan het punt-model opnieuw
  let dv = 0;
  try { dv = typeof S.appBriefingDichtVersie === 'function' ? await S.appBriefingDichtVersie(3000) : 0; } catch (e) { logError('briefing-dicht', e); }
  const c = appStaat.briefing;
  if (c && c.mtime === st.mtimeMs && c.size === st.size && c.dv === dv) return c.b;
  let b = null;
  const l = await appLogLees('hoofd');
  // wv4161 (3C127): wordt David vóór 06:50 wakker, dan komt eerst een korte vroege versie en om 07:00 de aanvulling; samen zijn ze de
  // briefing van de dag (kop, voorvertoning en sprong van de vroege versie; tekst en punten van beide). Eén bericht = zoals altijd.
  const delen = appBriefingDelen(l);
  if (delen.length) {
    const x = delen[0];
    b = appBriefingVorm(x);
    b.tekst = delen.length === 1 ? S.appMoetBericht(appBriefingTekst(x)) : S.appMoetBericht(delen.map(function (d) { return appBriefingTekst(d).trim(); }).join('\n\n'));   // wv4696: volle tekst
    if (delen.length > 1) b.delen = delen.length;
    b.laatst = delen[delen.length - 1].t;   // wv5222: een vinkje van vóór de aanvulling telt niet voor de aanvulling
    b.p = S.appBriefingPuntenVan(b.tekst, b.dag);
  }
  // wv594: de gesproken briefing (stille 🔊-regel, bron briefing) van dezelfde dag, jongste eerst; het bestand zoekt de route per verzoek op
  const stem = [];
  if (b) l.forEach(function (x) { if (x && x.soort === 'socev' && x.bron === 'briefing' && x.klasse === 'stil' && S.APP_JOB_RE.test(String(x.job_id || '')) && S.appYmd(Date.parse(x.t)) === b.dag) stem.unshift(x.job_id); });
  if (b) b.stem = stem;
  appStaat.briefing = { mtime: st.mtimeMs, size: st.size, dv: dv, b: b };
  return b;
}
// wv4506: het ochtendbericht van één dag (vroege versie + aanvulling samen, zoals appBriefingLaad), of null als er die dag geen was
async function appBriefingVanDag(dag) {
  const l = (await appLogLees('hoofd')).filter(function (x) { const t = Date.parse(x && x.t); return isFinite(t) && S.appYmd(t) <= dag; });
  const delen = appBriefingDelen(l);
  if (!delen.length || S.appYmd(Date.parse(delen[0].t)) !== dag) return null;
  const tekst = delen.length === 1 ? S.appMoetBericht(appBriefingTekst(delen[0])) : S.appMoetBericht(delen.map(function (x) { return appBriefingTekst(x).trim(); }).join('\n\n'));   // wv4696
  return { dag: dag, tekst: tekst, p: S.appBriefingPuntenVan(tekst, dag) };
}
// wv4506: /smal/briefing-acties (Actie-Bewaker, beurtpas). dag = JJJJ-MM-DD (standaard gisteren, Amsterdam; hooguit 7 dagen terug).
// lijst = de rijen van het actielijstje van die dag plus de weekstapel van die week (APP_PORTIE_LEES nieuwste); niet te lezen = in_lijst
// overal false en blind gevuld (de bewaker ontdubbelt dan alleen tegen actie_state en Deadlines.md).
async function appBriefingActies(dagIn) {
  const vandaag = S.appYmd(Date.now());
  const dag = /^\d{4}-\d{2}-\d{2}$/.test(String(dagIn || '')) && dagIn <= vandaag && dagIn >= S.appYmdPlus(vandaag, -7) ? dagIn : S.appYmdPlus(vandaag, -1);
  const b = await appBriefingVanDag(dag);
  if (!b || !b.p) return { ok: true, dag: dag, acties: [], blind: [], geen_bericht: !b };
  const blind = [];
  let lijst = [];
  try {
    const wd = new Date(dag + 'T12:00:00Z').getUTCDay(), maandag = S.appYmdPlus(dag, -((wd + 6) % 7));
    lijst = (await S.appN8nRijen(S.APP_PORTIE_TABEL, null, S.APP_PORTIE_LEES)).filter(function (r) { return r && (r.datum === dag || (r.week === true && r.datum >= maandag && r.datum <= dag)); });
  } catch (e) { logError('briefing-acties', e); blind.push('lijstje niet te lezen'); }
  let standen = {};
  try { standen = S.BP.standenVan(S.appBriefingPuntenLees(), S.BP.editieSleutel('briefing', dag)); } catch (e) { logError('briefing-acties', e); blind.push('tikken niet te lezen'); }
  return { ok: true, dag: dag, acties: S.BP.actiesVoorWachter(b.p, dag, standen, lijst), blind: blind };
}
async function appBriefingRoute(req, res, a) {
  res._app.stil = true;
  let b = null;
  try { b = await appBriefingLaad(); } catch (e) { logError('app-briefing', e); return appStuur(res, 200, { ok: true, briefing: null, fout: 'de briefing is nu niet te lezen' }); }
  appStuur(res, 200, { ok: true, briefing: appBriefingVoor(b), fout: null });
}
// wv594: tekst (de hele briefing, voor Lees in Voor jou) en audio ({job_id, n, naam} van de gesproken briefing), op elk apparaat (wv1901/wv3446).
function appBriefingVoor(b) {
  if (!b) return null;
  const { stem, tekst, p, laatst, ...kaal } = b;
  return Object.assign({}, kaal, { tekst: tekst || null, audio: appBriefingAudio(stem), gezien: appBriefingGezien(b) }, S.appBriefingPuntenVoor(b));
}
// wv5222 (David 26-12-2026: de briefing "niet afvinken zoals de rest"): het vakje van de briefing gaat langs POST /app/te-lezen (te-lezen.json gezien, sleutel =
// het job_id), zoals elk stuk in Lezen; hier leest de app het terug. null = niet afgevinkt of niet te lezen (dan staat hij er gewoon).
function appBriefingGezien(b) {
  try {
    const g = S.appTeLezenStaat().gezien[b.job_id];
    return g && Date.parse(g) >= Date.parse(b.laatst || b.t) ? g : null;
  } catch (e) { logError('briefing-gezien', e); return null; }
}
function appBriefingAudio(stem) {
  for (const job of stem || []) {
    let m = null;
    try { m = S.appBewaardVan(job); } catch (e) { return null; }
    const i = m && Array.isArray(m.bestanden) ? m.bestanden.findIndex(function (f) { return f && /\.(mp3|ogg|oga|opus|wav|m4a|aac|webm)$/i.test(String(f.naam || '')); }) : -1;
    if (i >= 0) return { job_id: job, n: Number(m.bestanden[i].n) > 0 ? Number(m.bestanden[i].n) : i + 1, naam: m.bestanden[i].naam };   // review #9
  }
  return null;
}
  return { BRIEFING_VROEG_RE, appBriefingActies, appBriefingAudio, appBriefingLaad, appBriefingRoute, appBriefingVroegRij };
};
