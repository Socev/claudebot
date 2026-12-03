'use strict';
// test/nep-sb-sql.js (wv3896) — nep-/app/sb-sql voor toetsen die tot wv3896 de Supabase-Management-API nabootsten met een fetch-nep.
// Sinds wv3896 gaat beheer-SQL alleen nog via sb-sql (SB_SQL_LOKAAL=1, SB_SQL_BIN). Dit hulpje start een klein HTTP-loket in het
// toetsproces en schrijft een uitvoerbaar nep-sb-sql dat de query (stdin) daarheen stuurt; het loket roept de bestaande nep aan
// als antwoord(query) → { ok, status, json(), text() } (zelfde vorm als de oude fetch-nep). Uitkomst zoals het echte sb-sql:
// ok = rijen-JSON op stdout + exit 0; anders {"message": …} op stderr + exit 1.
// Gebruik: const nep = await require('./test/nep-sb-sql.js').maak(dir, async (q) => ...); env.SB_SQL_LOKAAL = '1'; env.SB_SQL_BIN = nep.bin; … nep.sluit();
const http = require('http'), fs = require('fs'), path = require('path');

async function maak(dir, antwoord) {
  const srv = http.createServer(function (req, res) {
    let b = '';
    req.on('data', function (d) { b += d; });
    req.on('end', async function () {
      try {
        const r = await antwoord(b);
        if (r && r.ok) { res.writeHead(200); res.end(JSON.stringify(await r.json())); return; }
        let t = ''; try { t = await r.text(); } catch (e) { t = ''; }
        res.writeHead(400); res.end(t || ('status ' + (r && r.status)));
      } catch (e) { res.writeHead(400); res.end(String(e && e.message)); }
    });
  });
  await new Promise(function (ok) { srv.listen(0, '127.0.0.1', ok); });
  srv.unref();
  const bin = path.join(dir, 'nep-sb-sql-' + srv.address().port);
  fs.writeFileSync(bin, '#!' + process.execPath + '\n' +
    "const http = require('http'); let q = ''; process.stdin.on('data', (d) => { q += d; }); process.stdin.on('end', () => {\n" +
    "  const r = http.request({ host: '127.0.0.1', port: " + srv.address().port + ", method: 'POST', path: '/' }, (res) => { let t = '';\n" +
    "    res.on('data', (d) => { t += d; }); res.on('end', () => { if (res.statusCode === 200) { process.stdout.write(t); process.exit(0); }\n" +
    "      process.stderr.write(JSON.stringify({ message: t }) + '\\n'); process.exit(1); }); });\n" +
    "  r.on('error', (e) => { process.stderr.write(JSON.stringify({ message: 'loket: ' + e.message }) + '\\n'); process.exit(1); }); r.end(q); });\n",
    { mode: 0o755 });
  return { bin: bin, sluit: function () { srv.close(); } };
}
module.exports = { maak: maak };
