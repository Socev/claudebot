'use strict';
// server-delen/kanaalwachtrij-wees.js — uit server.js geknipt (regels 4305–4394 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_VERLOREN_GRENS_MS, DEFAULT_WS, KILL_GRACE_MS, SERVER_ECHT, WEES_POLL_MS, account2MeetRonde, appLopendLeeft, appVerlorenRonde, enqueue, fs, groepSignaal, jobs, logError, loperPing, rolPrimair, schrijfLog, sessionKey, weesRonde, weesStop } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): ACCOUNT2_MEET_MS, APP_BEURT_LOPEND, APP_JOB_RE, APP_KANALEN, KOPPEL_TIK_MS, agentsReg, appLopendLees, koppelTik
// ── wv722 (laag 2 van Fable wv703 C1): de kanaalwachtrij vasthouden zolang een wees-CLI van dat kanaal leeft ─────────────
// Na een herstart hervat de eerstvolgende beurt in een kanaal (heartbeat, Telegram, app, nachtreset) binnen seconden dezelfde
// sessie; zonder dit schrijven er twee CLI's in één transcript en wordt de wees-beurt "verloren". Per rij in beurt-lopend.json met
// een levende CLI (appLopendLeeft: pid + pid_start) één vasthouder vóóraan in de keten van sessionKey(DEFAULT_WS, chat_id): één
// keer aangeroepen vlak vóór server.listen, synchroon (geen await vóór de enqueue), ook voor rijen boven de grens. Met pid_start
// vrij pas bij de dood (de opvangronde stopt hem boven de grens, als primair); op het plafond max(gestart + grens, opstart) +
// genade + 3 rondes + 15 s zelf SIGKILL als pid en starttijd nog kloppen en deze kant primair is. Zonder pid_start of passief:
// vrij op het plafond. Telt mee in /health lopend.beurten (uitrol.sh wacht erop) en apart als lopend.wees. Een tweede herstart
// houdt opnieuw vast (het register staat op schijf). Alternatief "nieuwe sessie zolang de wees leeft" afgewezen (mk-scripts/wv716/
// laag2-ontwerp.md): de beurt mist dan het gesprek. DEKT NIET: Telegram-/heartbeat-wezen (niet in het register); /run met een
// expliciete session_id van een ander kanaal en /reset lopen buiten deze keten. Toets: test/app-verloren-beurt.sh deel r.
const APP_WEES_TIK_MS = 2000;
const appWeesVast = {};   // job -> sessiesleutel, zolang de vasthouder wacht
function appWeesLog(id, x, uitkomst) {
  schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'app-wees-vast', job_id: id, kanaal: x.kanaal || null, pid: x.pid, uitkomst: uitkomst }));
}
function appWeesVasthouden() {
  const reg = fs.existsSync(S.APP_BEURT_LOPEND) ? S.appLopendLees() : {};
  const opstart = Date.now();
  Object.keys(reg).forEach(function (id) {
    const x = reg[id];
    // zelfde rijfilter als de ronde (Fable-diffreview wv722 #3); gestart nooit na de opstart, anders een eindeloos plafond bij een
    // klok die terugsprong (#1)
    if (!S.APP_JOB_RE.test(id) || !x || typeof x !== 'object' || !S.APP_KANALEN[x.kanaal] || S.APP_KANALEN[x.kanaal] !== String(x.chat_id) || !x.pid || !appLopendLeeft(x)) return;
    const key = sessionKey(DEFAULT_WS, String(x.chat_id));
    const gestart = Math.min(Number(x.gestart) || opstart, opstart);
    const plafond = Math.max(gestart + APP_VERLOREN_GRENS_MS, opstart) + KILL_GRACE_MS + 3 * WEES_POLL_MS + 15000;
    appWeesVast[id] = key;
    appWeesLog(id, x, 'vast: ' + key);
    enqueue(key, function () {
      return new Promise(function (klaar) {
        let gekild = false;
        const t = setInterval(function () {
          const leeft = appLopendLeeft(x);
          if (leeft && Date.now() < plafond) return;
          if (leeft && !gekild && x.pid_start && rolPrimair()) {
            gekild = true;
            groepSignaal(x.pid, 'SIGKILL', x.loper_id);
            return appWeesLog(id, x, 'plafond: SIGKILL naar procesgroep ' + x.pid);
          }
          clearInterval(t); delete appWeesVast[id];
          appWeesLog(id, x, leeft ? 'vrij: plafond, cli leeft nog' : 'vrij: cli gestopt');
          // het wees-antwoord meteen opvangen, niet pas bij de volgende ronde (tot 30 s, Fable-diffreview wv722 #4); niet erop wachten
          if (!leeft) { try { appVerlorenRonde(); } catch (e) { logError('app-verloren', e); } }
          klaar();
        }, APP_WEES_TIK_MS);
        t.unref();
      });
    });
  });
}

// Na het opstarten: wezen terug in jobs (zodat /result 'loopt nog' zegt en de stopknop werkt) en de ronde starten.
(function () {
  for (const id in S.agentsReg) {
    const a = S.agentsReg[id];
    if (!a || !a.wees || a.status !== 'running' || jobs[id]) continue;
    jobs[id] = { status: 'running', created: a.started || Date.now(), started: a.started || Date.now(), agent: true, wees: true,
      workspace: a.workspace, chat_id: a.chat_id || '', runtime: a.runtime,
      progress: { stoppen: function () { weesStop(a, 'gestopt'); } } };
    schrijfLog(JSON.stringify({ t: new Date().toISOString(), soort: 'wees-herkend', job_id: id, pid: a.pid }));
  }
  setInterval(function () { try { weesRonde(); } catch (e) { logError('wees-ronde', e); } }, WEES_POLL_MS).unref();
  setTimeout(loperPing, 5000).unref(); setInterval(loperPing, 60 * 1000).unref();   // wv715: /health.loper en storing
  if (SERVER_ECHT || process.env.ACCOUNT2_MEET === '1') {   // wv781; een proefserver meet niet (geen echte API-call)
    // De constanten staan verderop in het bestand: pas na het laden aanraken (CI-rooktest 176: TDZ bij de opstart)
    setTimeout(function () { account2MeetRonde(); setInterval(account2MeetRonde, S.ACCOUNT2_MEET_MS).unref(); }, 1000).unref();
  }
  setTimeout(function () { try { appVerlorenRonde(); } catch (e) { logError('app-verloren', e); } }, 15 * 1000).unref();   // wv716

  if (SERVER_ECHT || process.env.KOPPEL_MEET === '1') {   // wv2786: rclone-Drive en Codex elk kwartier (n8n-Google komt via POST /inlog-meting)
    setTimeout(function () { S.koppelTik(); setInterval(S.koppelTik, S.KOPPEL_TIK_MS).unref(); }, (!SERVER_ECHT && process.env.KOPPEL_MEET === '1') ? 500 : 3 * 60 * 1000).unref();
  }
})();

function readBody(req, cb) {
  let body = '';
  req.on('data', function (c) { body += c; if (body.length > 60e6) req.destroy(); });
  req.on('end', function () { let d; try { d = JSON.parse(body || '{}'); } catch (e) { d = null; } cb(d); });
}

// Het pad ZONDER querystring. Dit is een kale http-server, geen Express, dus
// er is geen req.path; req.url en req.originalUrl bevatten wél de query. Het
// doel van de review-eis blijft hier onverkort staan: er mag nooit een
// querystring in het log komen, want daar zou een secret in kunnen staan.
function reqPath(req) {
  const u = req.url || '';
  const i = u.indexOf('?');
  return i === -1 ? u : u.slice(0, i);
}
  return { appWeesVast, appWeesVasthouden, readBody, reqPath };
};
