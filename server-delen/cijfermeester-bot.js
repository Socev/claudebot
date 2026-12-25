'use strict';
// server-delen/cijfermeester-bot.js — wv5147: de beurt van de gedeelde Cijfer-Meester-bot. Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { IO, VAULT, VV, fs, path, schrijfLog, smalZorgdataActie, velden, voorwerkKind, voorwerkLuikOpen } = S;
// ── wv5147: waarom en de grens in cijfermeester-bot-luik.js. Hier de koppeling: klaar() maakt voor één beurt het luik open, zet de MCP-opgave en een kopie van het doorgeefscript in de jobmap (socev kan
// de release niet lezen) en geeft de vaste werkmap (leeg, buiten de vault; vast omdat de CLI een gesprek per werkmap bewaart). Alles wat de bot leest gaat door de pod (claude) en langs het luik.
const CMBOT_SKILL = path.join(VAULT, '.claude', 'skills', 'cijfer-meester'), CMBOT_MAP = '90_Cijfermeester', CMBOT_LEES_MAX = 60 * 1024 * 1024, CMBOT_BEURT_MS = 3 * 3600000;
function cmBotStukken90() {
  const uit = [], rij = [CMBOT_MAP];
  while (rij.length && uit.length < 5000) {
    const m = rij.pop();
    for (const d of fs.readdirSync(path.join(VAULT, m), { withFileTypes: true })) {   // een symlink is geen map en geen bestand: valt weg
      if (d.name[0] === '.' || (m === CMBOT_MAP && d.name === '00_INPUT')) continue;
      if (d.isDirectory()) rij.push(m + '/' + d.name); else if (d.isFile()) uit.push(m + '/' + d.name);
    }
  }
  return uit;
}
function cmBotXlsxTekst(buf) {
  const lees = require('./facturen-bonjacht.js').xlsxRijen, uit = [];
  for (let n = 1; n <= 40; n++) {
    let r; try { r = lees(buf, n); } catch (e) { if (n === 1) throw e; break; }
    uit.push('## Blad ' + n); r.forEach(function (x) { const v = Object.keys(x).filter(function (k) { return x[k] !== ''; }).map(function (k) { return k + ': ' + x[k]; }); if (v.length) uit.push(v.join(' | ')); });
  }
  return uit.join('\n');
}
function cmBotKlaar(jobId, base, outdir) {
  const L = require('./cijfermeester-bot-luik.js');
  const luik = L.maakLuik({
    sql: function (q) { return smalZorgdataActie({ sql: q }, null); },
    stukken90: cmBotStukken90,
    leesBuf: function (p) { return VV().lees(path.join(VAULT, p), null, { max: CMBOT_LEES_MAX }); },
    pdfTekst: function (b) { return voorwerkKind('pdftotext', ['-q', '-layout', '-', '-'], b, 60000); },
    docxTekst: function (b) { return voorwerkKind('pandoc', ['-f', 'docx', '-t', 'plain', '--wrap=none'], b, 30000); },
    xlsxTekst: cmBotXlsxTekst,
    // kale omgeving (voorwerkKind): geen OUTDIR, geen beurt, geen SB_SQL_LOKAAL; contracttarief.py heeft dus geen enkele weg naar de bedragen
    rekenmodel: function (args) { return voorwerkKind('python3', ['-B', path.join(CMBOT_SKILL, 'rekenmodel.py')].concat(args), '', 60000); },
    maakXlsx: function (b) { return require('./xlsx-schrijver.js').schrijf(b); },
    uit: function (naam, buf) { fs.writeFileSync(path.join(outdir, naam), buf, { mode: 0o660, flag: 'wx' }); }
  });
  const systeem = L.systeem(VV().lees(path.join(CMBOT_SKILL, 'SKILL.md'), 'utf8'));
  const cwd = path.join(IO, 'cijfermeester-bot'), map = path.join(base, 'luik');
  fs.mkdirSync(cwd, { recursive: true }); fs.chmodSync(cwd, 0o755);
  fs.mkdirSync(map, { recursive: true });
  ['cijfermeester-bot-luik.js', 'voorwerk-lees.js'].forEach(function (n) { fs.copyFileSync(path.join(__dirname, n), path.join(map, n)); });
  const open = voorwerkLuikOpen(luik, CMBOT_BEURT_MS), cfg = path.join(map, 'mcp.json');
  try {
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { cijfers: { type: 'stdio', command: process.execPath, args: [path.join(map, 'cijfermeester-bot-luik.js')],
      env: { VOORWERK_LUIK_URL: open.url, VOORWERK_LUIK_TOKEN: open.token } } } }), { mode: 0o600 });
  } catch (e) { open.dicht(); throw e; }
  return { cwd: cwd, luik: { cfg: cfg, systeem: systeem }, af: function () {
    open.dicht();
    schrijfLog(new Date().toISOString() + ' cijfermeester-bot ' + velden({ job: jobId, aanroepen: luik.tel.aanroepen, stukken: luik.tel.stukken, bestanden: luik.tel.uit, geweigerd: luik.tel.geweigerd }));
  } };
}
const cijfermeesterBot = { klaar: cmBotKlaar };
  return { cijfermeesterBot };
};
