'use strict';
// server-delen/ovis-mail-fase-1b.js — uit server.js geknipt (regels 23951–24018 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appAgendaUrl, luikDruk, luikWacht, appRolOk, appStaat, appStuur, appTeller, appWeiger, crypto, fs, logError, mailApp, mailman, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): mailSluitMod
// ── wv3090: OVIS Mail fase 1b — Gmail-handeling op Davids tik (archiveren, terugzetten, gelezen/ongelezen, ster, label uit MailMans vaste
// lijst). Toestemming = registerrij mail-app-prive-op-tik met status aan in het toestemmingenregister (alleen die bron telt; onleesbaar = uit).
// Elke luik-aanroep mail_wijzig draagt een eenmalige pas (16 willekeurige bytes, 60 s, alleen in het geheugen van deze pod) die n8n vóór de
// Gmail-handeling terugtoetst via POST /mailman/mail-wijzig-pas met het pod-geheim (n8n-credential "Claudebot pod API (body-secret)"). Het
// luikgeheim kennen ook Socevs skills; zonder pas van een tik in de App doet het luik niets in Gmail. Pas en handeling moeten precies gelijk zijn.
const MAIL_APP_REGISTER = process.env.MAIL_APP_REGISTER || '/opt/data/mk-scripts/toestemmingen.json';
const MAIL_APP_RIJ = 'mail-app-prive-op-tik';
function mailAppToestemming() {
  try { const r = JSON.parse(fs.readFileSync(MAIL_APP_REGISTER, 'utf8')); return !!(r && Array.isArray(r.rijen) && r.rijen.some(function (x) { return x && x.id === MAIL_APP_RIJ && x.status === 'aan'; })); }
  catch (e) { return false; }
}
const mailAppPassenReg = (function () {
  try { return mailApp ? require(path.join(__dirname, 'mail-app.js')).passen({ nu: Date.now, toeval: function () { return crypto.randomBytes(16).toString('hex'); } }) : null; }
  catch (e) { logError('mail-app-passen', e); return null; }
})();
function mailAppPasMaak(x) { if (!mailAppPassenReg) throw new Error('geen passen'); return mailAppPassenReg.maak(x); }
function mailAppPasToets(d) { return mailAppPassenReg ? mailAppPassenReg.toets(d) : { status: 200, j: { ok: false } }; }
async function mailAppLuikBytes(vraag) {
  const body = Object.assign({ voorrang: true }, vraag);   // wv5161: David wacht erop
  const geheim = process.env.N8N_WEBHOOK_AGENDA_API;
  if (!geheim) throw new Error('lees-luik niet ingericht');
  for (let poging = 0; poging < 2; poging++) {
    const url = await appAgendaUrl(poging > 0);
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ secret: geheim, herkomst: 'pod:mail-app', wacht_max_s: luikWacht(body) }, body)), signal: AbortSignal.timeout(60000 + luikWacht(body) * 1000) });
    if (r.status === 404 && poging === 0) continue;
    if (r.status === 429) throw await luikDruk(r);
    if (!r.ok) throw new Error('lees-luik http ' + r.status);
    const type = String(r.headers.get('content-type') || '');
    if (/json/i.test(type)) return { json: await r.json() };
    if (Number(r.headers.get('content-length') || 0) > 16 * 1024 * 1024) throw new Error('bijlage te groot');
    return { bytes: Buffer.from(await r.arrayBuffer()), type: type.split(';')[0].trim().slice(0, 100) };
  }
  throw new Error('lees-luik niet gevonden');
}
async function mailAppTodoist(body) {
  const tok = process.env.TODOIST_MCP_TOKEN;
  if (!tok) throw new Error('todoist niet ingericht');
  const r = await fetch('https://api.todoist.com/api/v1/tasks', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  return { status: r.status, j: j && typeof j === 'object' ? { id: j.id } : null };
}
const MAIL_APP_UUR = { lijst: 900, gesprek: 600, bijlage: 120, 'todo/voorstel': 60, todo: 30, naar: 60, wijzig: 300, buiten: 300, 'buiten/klaar': 120 };
async function appMailApp(req, res, a, d, route) {
  if (!mailApp) return appWeiger(res, 404, 'De Mail-App zit niet in deze versie van de pod', 'mail-app ontbreekt');
  const soort = route.slice('POST /app/mail/'.length);
  const tel = 'mail-app-' + soort;
  appStaat.tellers[tel] = appStaat.tellers[tel] || [];
  if (!appTeller(tel, MAIL_APP_UUR[soort] || 30, 3600000)) return appWeiger(res, 429, 'te vaak dit uur', 'grens mail-app ' + soort);
  if ((soort === 'todo' || soort === 'naar' || soort === 'wijzig' || soort === 'buiten/klaar') && !(await appRolOk())) return appWeiger(res, 409, 'Socev draait nu op de reservekant; probeer het later', 'rol passief');
  d = d && typeof d === 'object' ? d : {};
  let r;
  try {
    if (soort === 'lijst') r = await mailApp.lijst(d);
    else if (soort === 'gesprek') r = await mailApp.gesprek(d);
    else if (soort === 'bijlage') r = await mailApp.bijlage(d);
    else if (soort === 'todo/voorstel') r = await mailApp.todoVoorstel(d);
    else if (soort === 'todo') r = await mailApp.todo(d);
    else if (soort === 'wijzig') r = await mailApp.wijzig(d);
    else if (soort === 'buiten') r = S.mailSluitMod() ? S.mailSluitMod().lijst() : { status: 200, j: { ok: true, uit: true, items: [], gisteren: null, laatste: null } };   // wv3091 fase 2
    else if (soort === 'buiten/klaar') r = S.mailSluitMod() ? S.mailSluitMod().klaar(d) : { status: 404, j: { ok: false, fout: 'De sluitcontrole zit niet in deze versie van de pod' } };
    else r = mailman.mailNaar(d);
  } catch (e) { logError('mail-app', e); return appWeiger(res, 500, 'fout op de pod', 'mail-app uitzondering'); }
  // alleen de route, de map en de uitkomst; nooit de zoekvraag, een onderwerp of tekst (grondwet 2/3)
  res._app.reden = 'mail ' + soort + (soort === 'lijst' ? ' ' + String(d.map || 'inbox').replace(/[^a-z]/g, '').slice(0, 12) + (d.q ? ' zoek' : '') : '') + (soort === 'naar' ? ' ' + String(d.naar || '').replace(/[^a-z]/g, '').slice(0, 10) : '')
    + (soort === 'buiten/klaar' ? ' ' + String(d.hoe || '').replace(/[^a-z]/g, '').slice(0, 8) : '') + (soort === 'wijzig' ? ' ' + String(d.wat || '').replace(/[^a-z_]/g, '').slice(0, 12) + ' ' + (r.j && Array.isArray(r.j.gedaan) ? r.j.gedaan.length : 0) : '') + (r.status >= 300 ? ' ' + r.status : '');
  if (soort !== 'lijst' || d.eerste !== true || d.q || d.pagina) res._app.stil = true;   // alleen het openen van de inbox is een auditregel
  return appStuur(res, r.status, r.j);
}
  return { appMailApp, mailAppLuikBytes, mailAppPasMaak, mailAppPasToets, mailAppTodoist, mailAppToestemming };
};
