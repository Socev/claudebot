'use strict';
// server-delen/inlogverloop-wachter.js — uit server.js geknipt (regels 4411–4472 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, logError, ovisBoxRij, rolPrimair, schrijfLog, spawn } = S;
// ── wv2748 (idee 38, inlogverloop-wachter, 8-11-2026) ─────────────────────────────────────
// WAAROM. Beide Claude-inlogs zijn langlevende `claude setup-token`-tokens (± 1 jaar; account 1 sinds 19-8-2026, account 2 sinds
// 22-10-2026). De einddatum is niet uit te lezen (gemeten 8-11 met CLI 2.1.318: `claude auth status` geeft loginExpiresAt null en
// noemt ook een nep-token 'ingelogd'). Zonder dit wachtertje viel een verlopen of ingetrokken token stil weg: meetTank schreef geen
// rij, de tikker wachtte op 'geen verse quotummeting' en niemand zei waarom. De tankmeting gebruikt het token toch al (account 1 ± elk
// half uur, account 2 elke 10 min); een 401 daar is het echte, specifieke signaal (gemeten: authentication_error, 'OAuth access token
// is invalid'). Bij een 401: stand in /health (accounts.inlog), één box-rij per dag, en na TOKEN_DAVID_NA_MS aanhoudend één bericht aan
// David (niet tussen 23 en 7 uur; dan het eerste na 7 uur). Een geslaagde meting zet de stand terug. Alleen op de primaire, echte kant.
const TOKEN_DAVID_NA_MS = (!SERVER_ECHT && Number(process.env.TOKEN_DAVID_NA_PROEF_MS) >= 0 && process.env.TOKEN_DAVID_NA_PROEF_MS) ? Number(process.env.TOKEN_DAVID_NA_PROEF_MS) : 30 * 60 * 1000;
const tokenStaat = { 1: null, 2: null };
function tokenMeldMag() { return (SERVER_ECHT || !!process.env.TOKEN_WACHT_PROEF) && rolPrimair(); }
// Actieplan 2B07 (wv3551, Fable-review sleutelbos): claude_code_oauth_token staat op APP_SLEUTEL_PORTAAL_KLUIS, dus in Sleutelbos niet te
// vervangen (403); de melding wijst naar het sleutelportaal zelf, met de link. Het tweede abonnement kan wél in Sleutelbos.
const SLEUTELPORTAAL_URL = 'https://claudebot.primumnonnocere.olares.com/sleutels';
function tokenDavidTekst(account, hm) {
  return account === 1
    ? 'Claude weigert sinds ' + hm + ' de inlog van Socev (je eigen abonnement): Socev, de app en de nachtrondes staan stil. Maak op je laptop een nieuw token met "claude setup-token" (ingelogd met je eigen Claude-account), zet het in het sleutelportaal bij claude_code_oauth_token (in Sleutelbos kan dit token niet) en herstart daarna de pod in Olares. Sleutelportaal: ' + SLEUTELPORTAAL_URL
    : 'Claude weigert sinds ' + hm + ' de inlog van het tweede abonnement (drsocev@gmail.com); de achtergrondagents draaien nu op je eigen abonnement. Is dat abonnement nog actief, maak dan een nieuw token met "claude setup-token" (ingelogd als drsocev@gmail.com) en zet het in Sleutelbos bij claude_oauth_token_2; herstarten hoeft niet.';
}
function tokenGeweigerd(account, http, soort) {
  const nu = Date.now();
  const s = tokenStaat[account] || (tokenStaat[account] = { sinds: nu, box_dag: null, david_gemeld: false });
  s.laatst = nu; s.http = http; s.soort = String(soort || '').slice(0, 60);
  if (!tokenMeldMag()) return;
  const dag = new Date(nu).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const sinds = new Date(s.sinds).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16);
  if (s.box_dag !== dag) {
    s.box_dag = dag;
    ovisBoxRij('\n## [direct] ' + new Date(nu).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16) + ' — Claude-inlog account ' + account +
      ' geweigerd (http ' + http + ', automatisch)\n- status: open\n- van: pod server.js (wv2748, inlogverloop-wachter in meetTank; hooguit 1×/dag)\n' +
      '- gemeten: de tankmeting met het token van account ' + account + ' krijgt sinds ' + sinds + ' http ' + http + ' (' + s.soort + '); /health accounts.inlog toont de stand.\n' +
      '- gevolg als er niets gebeurt: ' + (account === 1 ? 'Socev, de app, de machinekamer en de nachtrondes denken niet meer (allemaal account 1).' :
        'agents vallen terug op account 1 en eten Davids reserve op.') + ' David krijgt na ' + Math.round(TOKEN_DAVID_NA_MS / 60000) + ' min één bericht.\n' +
      '- voorstel: nieuw token met `claude setup-token` (' + (account === 1 ? 'Davids eigen Claude-account' : 'drsocev@gmail.com') + ') → kluis ' +
      (account === 1 ? '`claude_code_oauth_token` via het sleutelportaal + podherstart' : '`claude_oauth_token_2` (geen herstart)') + '; Sleutelregister vervangen_op bijwerken.\n');
  }
  const uur = Number(new Date(nu).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hour12: false }));
  // Review wv2748 MOET 1: 'gemeld' pas na een geslaagde bericht.py (exit 0); mislukt het, dan opnieuw bij een volgende 401, hooguit eens per TOKEN_DAVID_NA_MS.
  if (!s.david_gemeld && !s.bericht_bezig && nu - s.sinds >= TOKEN_DAVID_NA_MS && nu - (s.poging_t || 0) >= TOKEN_DAVID_NA_MS && uur >= 7 && uur < 23) {
    s.bericht_bezig = true; s.poging_t = nu;
    const hm = new Date(s.sinds).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
    const tekst = tokenDavidTekst(account, hm);
    try {
      const k = spawn('python3', [(!SERVER_ECHT && process.env.TOKEN_WACHT_PROEF) || '/opt/data/mk-scripts/bericht.py', '--klasse', 'normaal', '--sleutel', 'inlog-account-' + account, tekst],
        { detached: true, stdio: 'ignore', env: process.env });
      k.on('error', function (e) { s.bericht_bezig = false; logError('inlog-david', e); });
      k.on('exit', function (code) { s.bericht_bezig = false; if (code === 0) s.david_gemeld = true; else logError('inlog-david', new Error('bericht.py exit ' + code)); });
      k.unref();
    } catch (e) { s.bericht_bezig = false; logError('inlog-david', e); }
  }
}
function tokenHersteld(account) {
  const s = tokenStaat[account];
  if (!s) return;
  tokenStaat[account] = null;
  schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'inlog-hersteld', account: account, sinds: new Date(s.sinds).toISOString(), david_gemeld: s.david_gemeld }));
}
function tokenInfo() {
  const uit = {};
  [1, 2].forEach(function (a) { const s = tokenStaat[a]; uit[a] = s ? { geweigerd_sinds: new Date(s.sinds).toISOString(), laatst: new Date(s.laatst).toISOString(), http: s.http, soort: s.soort, david_gemeld: s.david_gemeld } : null; });
  return uit;
}
  return { tokenGeweigerd, tokenHersteld, tokenInfo, tokenMeldMag };
};
