'use strict';
// server-delen/tabula.js — uit server.js geknipt (regels 35515–35694 van 2fa4da1) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, TABULA_DIR, VAULT, appSbRpc, appStaat, appStuur, appTeller, appVjPunten, appWeiger, fs, logError, ovisAms, path, pdfSdk, pdfSleutel, rolPrimair, sbBeheerKan, sbBeheerQuery, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── Apps › Tabula (wv4238, besluitenpagina nr 956 = L56 deel 1, David Ja 25-11-2026 22:25; ontwerp mk-scripts/wv4238/ontwerp.md, Codex
// ontwerpreview GO-MET-WIJZIGINGEN) ──
// Davids kladblok op de telefoon: bladen (nieuwste boven), een blad lezen, zoeken in alle bladen, één regel "vang iets" in het Inbox-blad.
// tabula-bladen.js leest via tabula.socev.dev met een eigen lezercode (rol lezer in de Worker: alleen /pull, /hello, /vang) en houdt de
// bladen alleen in het geheugen (geen schijf). De lezercode komt uit Davids eigen handeling: koppelcode van de pc (OVIS › Koppel een
// andere pc) in de app → POST /app/tabula/koppel → Worker → kluis tabula_lezer_code (vault.create_secret/update_secret, zoals
// nmbrs_refresh). Nooit in log, env, vault of antwoord; audit en log noemen alleen aantallen.
//   GET  /app/tabula              { gekoppeld, bladen }
//   GET  /app/tabula/blad/<id>    { blad: { …, tekst } }
//   GET  /app/tabula/zoek/<q>     { treffers }   (q URL-gecodeerd in het pad: de app tekent alleen het pad)
//   POST /app/tabula/vang         { tekst } → { ok, blad, nieuw }   (onder het invoerslot)
//   POST /app/tabula/koppel       { code }  → { ok }                 (onder het invoerslot; 409 als er al een werkende koppeling is)
const TABULA_LEZER_NAAM = 'tabula_lezer_code';
let tabulaLezerCache = null;   // { w, tot }; alleen in het geheugen
const tabulaBladen = (function () {
  const p = path.join(__dirname, 'tabula-bladen.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p).maak({ basis: SERVER_ECHT ? null : process.env.TABULA_TOETS_BASIS, fetch: function (u, opt) { return fetch(u, opt); } }); }
  catch (e) { logError('tabula-bladen', e); return null; }
})();
appStaat.tellers.tabula = [];
async function tabulaLezerKluis(query) {
  if (!sbBeheerKan()) throw new Error('kluistoegang ontbreekt op de pod');
  const r = await sbBeheerQuery(query, { ua: 'socev-tabula-lezer/1', ms: 20000 });
  if (!r || !r.ok) { if (r) await r.text().catch(function () {}); throw new Error('kluis gaf HTTP ' + (r ? r.status : 'geen antwoord')); }   // het antwoord kan de query citeren
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('kluis gaf geen rijen');
  return j;
}
async function tabulaLezerCode() {
  if (process.env.TABULA_TOETS_LEZER !== undefined && !SERVER_ECHT) return process.env.TABULA_TOETS_LEZER || null;   // alleen de toets
  if (tabulaLezerCache && Date.now() < tabulaLezerCache.tot) return tabulaLezerCache.w;
  const rijen = await tabulaLezerKluis("select decrypted_secret as w from vault.decrypted_secrets where name = '" + TABULA_LEZER_NAAM + "'");
  const w = rijen[0] && typeof rijen[0].w === 'string' ? rijen[0].w.trim() : '';
  tabulaLezerCache = { w: w || null, tot: Date.now() + (w ? 10 : 1) * 60 * 1000 };
  return tabulaLezerCache.w;
}
// Aanmaken of bijwerken; vorm vooraf getoetst (base64url, geen $ of quote), dus het dollar-citaat is dicht.
async function tabulaLezerBewaar(code) {
  if (process.env.TABULA_TOETS_LEZER !== undefined && !SERVER_ECHT) { process.env.TABULA_TOETS_LEZER = code; return; }
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{30,100}$/.test(code)) throw new Error('lezercode heeft een onverwachte vorm');
  const n = (await tabulaLezerKluis("select count(*)::int as n from vault.secrets where name = '" + TABULA_LEZER_NAAM + "'"))[0];
  if (!n || (n.n !== 0 && n.n !== 1)) throw new Error('kluis: ' + TABULA_LEZER_NAAM + ' niet eenduidig');
  const q = n.n === 1 ? "select count(*)::int as n from (select vault.update_secret(id, $tl$" + code + "$tl$) from vault.secrets where name = '" + TABULA_LEZER_NAAM + "') x"
    : "select count(*)::int as n from (select vault.create_secret($tl$" + code + "$tl$, '" + TABULA_LEZER_NAAM + "', 'OVIS Tabula lezercode van de Socev-app (rol lezer: lezen + vangen in Inbox); gekoppeld door David in Apps › Tabula; intrekken op de pc (wv4238)')) x";
  const z = (await tabulaLezerKluis(q))[0];
  if (!z || z.n !== 1) throw new Error('kluis: niet precies één regel geschreven');
  tabulaLezerCache = null;
}
async function appTabula(req, res, a, route, d) {
  if (!tabulaBladen) return appWeiger(res, 404, 'Tabula zit niet in deze versie van de pod', 'tabula ontbreekt');
  if (!appTeller('tabula', 600, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens tabula');
  let code;
  try { code = await tabulaLezerCode(); } catch (e) { logError('tabula-lezer-kluis', e); return appWeiger(res, 503, 'Tabula is nu niet te lezen; probeer het zo opnieuw', 'tabula kluis fout'); }
  if (route === 'POST /app/tabula/koppel') {
    if (!appTeller('tabula-koppel', 10, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens tabula-koppel');
    try {
      if (code && await tabulaBladen.werkt(code)) return appWeiger(res, 409, 'Tabula is al gekoppeld; trek de telefoon eerst in op je pc (OVIS › Gekoppelde pc\'s) als je opnieuw wilt koppelen', 'tabula al gekoppeld');
      const k = await tabulaBladen.koppel(d && d.code);
      if (!k.ok) return appWeiger(res, k.status, k.fout, 'tabula koppel ' + k.status);
      await tabulaLezerBewaar(k.code);
      tabulaBladen.vergeet();
      res._app.reden = 'tabula gekoppeld';
      schrijfLog(S.nu() + ' tabula: de Socev-app is gekoppeld als lezer');
      return appStuur(res, 200, { ok: true });
    } catch (e) { logError('tabula-koppel', e); return appWeiger(res, 503, 'koppelen lukte nu niet; probeer het zo opnieuw', 'tabula koppel fout'); }
  }
  if (!code) { res._app.reden = 'tabula niet gekoppeld'; return appStuur(res, 200, { ok: true, gekoppeld: false, bladen: [] }); }
  const padDeel = function (voor) { try { return decodeURIComponent(route.slice(voor.length)); } catch (e) { return ''; } };
  try {
    if (route === 'POST /app/tabula/vang') {
      if (!appTeller('tabula-vang', 60, 3600000)) return appWeiger(res, 429, 'te veel vangsten dit uur', 'grens tabula-vang');
      const v = await tabulaBladen.vang(code, d && d.tekst);
      if (!v.ok) return appWeiger(res, v.status, v.fout, 'tabula vang ' + v.status);
      res._app.reden = 'tabula vang' + (v.nieuw ? ' (nieuw Inbox-blad)' : '');
      return appStuur(res, 200, { ok: true, blad: v.blad, nieuw: v.nieuw });
    }
    if (route.indexOf('GET /app/tabula/blad/') === 0) {
      const b = await tabulaBladen.blad(code, padDeel('GET /app/tabula/blad/'));
      if (!b) return appWeiger(res, 404, 'dit blad is er niet (meer)', 'tabula blad onbekend');
      res._app.reden = 'tabula blad ' + b.tekens + ' tekens';
      return appStuur(res, 200, { ok: true, gekoppeld: true, blad: b });
    }
    if (route.indexOf('GET /app/tabula/zoek/') === 0) {
      const z = await tabulaBladen.zoek(code, padDeel('GET /app/tabula/zoek/').slice(0, 200));
      res._app.reden = 'tabula zoek ' + z.treffers.length + ' treffers';
      return appStuur(res, 200, Object.assign({ ok: true, gekoppeld: true }, z));
    }
    if (route === 'GET /app/tabula') {
      const l = await tabulaBladen.lijst(code);
      res._app.reden = 'tabula ' + l.bladen.length + ' bladen';
      return appStuur(res, 200, Object.assign({ ok: true, gekoppeld: true }, l));
    }
  } catch (e) {
    if (e && e.code === 'ingetrokken') { tabulaLezerCache = null; tabulaBladen.vergeet(); res._app.reden = 'tabula ingetrokken'; return appStuur(res, 200, { ok: true, gekoppeld: false, ingetrokken: true, bladen: [] }); }
    logError('tabula-app', e);
    return appWeiger(res, 503, 'Tabula is nu niet te lezen; probeer het zo opnieuw', 'tabula fout');
  }
  return appWeiger(res, 404, 'onbekend', 'tabula onbekend');
}
// ── wv4239 (besluitenpagina nr 956 = L56 deel 2, David Ja 25-11-2026 22:25): Tabula dagoogst ──
// Vanaf 17:00 (eens per dag, tot 22:00; hooguit 3 pogingen bij een fout) leest de pod met de lezercode de bladen waarin David vandaag
// typte (tabula-bladen.js vandaag: alleen de regels die vandaag nieuw of gewijzigd zijn tellen), vraagt het model één keer om voorstellen
// (overleg → Notulen-map, actieregels → Todoist, mail → Gmail-concept) en zet hooguit één Voor jou-kaart tabula-oogst-<dag> (module,
// prive → hoofdkanaal; verschijnt op het vaste moment 17:15). Niets gaat vanzelf: een Ja wordt een [KNOP]-beurt met tabulaOogstContext.
// Geen voorstel = geen kaart. Schakelaar: tabula.json "oogst": false. Staat TABULA_DIR/oogst.json: alleen tellingen en hashes.
// Ontwerp + Codex-ontwerpreview: mk-scripts/wv4239/ontwerp.md. Toets: test/tabula-oogst.test.js.
const tabulaOogstMod = (function () { try { return require(path.join(__dirname, 'tabula-oogst.js')); } catch (e) { logError('tabula-oogst', e); return null; } })();
let tabulaOogstBezig = false;
function tabulaOogstContext(p) { try { return tabulaOogstMod ? tabulaOogstMod.context(p) : ''; } catch (e) { logError('tabula-oogst', e); return ''; } }
function tabulaOogstPad() { return path.join(TABULA_DIR, 'oogst.json'); }
function tabulaOogstLees() { try { return JSON.parse(fs.readFileSync(tabulaOogstPad(), 'utf8')); } catch (e) { return null; } }
function tabulaOogstSchrijf(s) {
  const p = tabulaOogstPad(), t = p + '.' + process.pid + '.tmp';
  fs.writeFileSync(t, JSON.stringify(s, null, 1), { mode: 0o600 }); fs.renameSync(t, p);
}
function tabulaOogstInfo() {
  const s = tabulaOogstLees();
  if (!s || !s.dagen) return { laatste: null };
  const d = Object.keys(s.dagen).sort().pop();
  const x = s.dagen[d] || {};
  return { laatste: d, uitkomst: x.uitkomst, bladen: x.bladen, voorstellen: x.voorstellen };
}
function tabulaOogstConfig() { try { return JSON.parse(fs.readFileSync(path.join(TABULA_DIR, 'tabula.json'), 'utf8')) || {}; } catch (e) { return {}; } }
// Notulen-mappen van de entiteiten (10_Zakelijk/<entiteit>/Notulen), vers gelezen
function tabulaOogstMappen() {
  const basis = path.join(VAULT, '10_Zakelijk');
  try {
    return fs.readdirSync(basis, { withFileTypes: true }).filter(function (d) { return d.isDirectory() && !d.name.startsWith('.') && fs.existsSync(path.join(basis, d.name, 'Notulen')); })
      .map(function (d) { return '10_Zakelijk/' + d.name + '/Notulen'; }).sort();
  } catch (e) { logError('tabula-oogst-mappen', e); return []; }
}
let tabulaOogstClient = null, tabulaOogstClientSleutel = null;
async function tabulaOogstModel(systeem, tekst) {
  let sleutel = null;
  try { sleutel = await pdfSleutel(); } catch (e) { logError('tabula-oogst-kluis', e); }
  if (!sleutel) return { ok: false, reden: 'sleutel' };
  const sdk = pdfSdk();
  if (!sdk || !sdk.klasse) return { ok: false, reden: 'sdk' };
  if (!tabulaOogstClient || tabulaOogstClientSleutel !== sleutel) {
    tabulaOogstClient = new sdk.klasse({ apiKey: sleutel, authToken: null, maxRetries: 1, timeout: 5 * 60 * 1000, logLevel: 'off' });
    tabulaOogstClientSleutel = sleutel;
  }
  const c = tabulaOogstConfig();
  const m = c.modellen && typeof c.modellen.oogst === 'string' && /^claude-[a-z0-9-]{3,60}$/.test(c.modellen.oogst) ? c.modellen.oogst : 'claude-sonnet-5-6';
  let msg;
  try {
    msg = await tabulaOogstClient.messages.stream(Object.assign({ model: m, max_tokens: 8000, system: systeem, messages: [{ role: 'user', content: tekst }],
      output_config: { effort: 'low' } }, /^claude-haiku-/.test(m) ? { thinking: { type: 'disabled' } } : m === 'claude-sonnet-5-5' ? { thinking: { type: 'between_tools' } } : {})).finalMessage();   // wv4940: 5.6 weigert between_tools
  } catch (e) { logError('tabula-oogst-model', { message: 'HTTP ' + ((e && e.status) || '?') }); return { ok: false, reden: 'model' }; }
  const u = msg && msg.usage ? { in: msg.usage.input_tokens || 0, uit: msg.usage.output_tokens || 0 } : undefined;
  if (!msg || msg.stop_reason === 'refusal') return { ok: false, reden: 'weigering', u: u };
  if (msg.stop_reason === 'max_tokens') return { ok: false, reden: 'afgekapt', u: u };
  const t = (Array.isArray(msg.content) ? msg.content : []).filter(function (b) { return b && b.type === 'text'; }).map(function (b) { return b.text; }).join('');
  return { ok: true, tekst: t, u: u };
}
async function tabulaOogstTik(opt) {
  const o = opt || {};
  if (!tabulaOogstMod || !tabulaBladen || tabulaOogstBezig) return null;
  if (!o.proef && (typeof SERVER_ECHT === 'undefined' || !SERVER_ECHT || !rolPrimair())) return null;
  const t = ovisAms();
  const klok = String(t.uur).padStart(2, '0') + ':' + String(t.min).padStart(2, '0');
  tabulaOogstBezig = true;
  try {
    return await tabulaOogstMod.ronde({ klok: klok, dag: o.dag || t.datum, moet: !!o.moet, lees: tabulaOogstLees, schrijf: tabulaOogstSchrijf,
      aan: function () { return tabulaOogstConfig().oogst !== false; }, code: tabulaLezerCode,
      vandaag: function (code, dag) { return tabulaBladen.vandaag(code, dag); }, mappen: tabulaOogstMappen, model: tabulaOogstModel,
      zet: async function (p) { const r = await appSbRpc('mk_voor_jou_zet', { p: p }); appStaat.vjCache = null; return r; },
      punten: appVjPunten,
      vervallen: async function (p, bewijs) {
        await appSbRpc('mk_voor_jou_status', { p_sleutel: p.sleutel, p_van: p.status, p_naar: 'vervallen', p_door: 'agent', p_later_tot: null, p_bewijs: bewijs, p_reden: 'wv4239 dagoogst verlopen' });
        appStaat.vjCache = null;
      },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); } });
  } catch (e) { logError('tabula-oogst', e); return { fout: true }; }
  finally { tabulaOogstBezig = false; }
}
if (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setInterval(function () { tabulaOogstTik().catch(function (e) { logError('tabula-oogst', e); }); }, 5 * 60000).unref(); }
// ── einde wv4239 ──
// ── einde Apps › Tabula ──
  return { appTabula, tabulaOogstContext, tabulaOogstInfo };
};
