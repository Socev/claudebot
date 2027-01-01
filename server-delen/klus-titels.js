'use strict';
// server-delen/klus-titels.js — elke klus een zinvolle titel (wv5480, 1-1-2027): de haken van klus-titels.js in de pod (waarom en grenzen staan daar).
// Elke twee minuten: klussen zonder titel (rij in de werkvoorraad, losse agent, opdracht van David met meer klussen) krijgen er één van een
// klein model. Alleen de echte pod, primaire kant. Optioneel deel: ontbreekt het, dan toont de app de samenvatting zonder aanhef.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;
  const { AGENTS_AF, SERVER_ECHT, appAgentUitkomst, appAgentsReg, appBesluitVraag, appBestandenIndex, appSbRpc, appWerkvoorraad, fs, harvesterClaude, logError, path, rolPrimair, schrijfLog, serverPad, serverProefDeel } = S;
  const klusTitels = (function () {
    const p = path.join(__dirname, 'klus-titels.js');
    if (!AGENTS_AF || !fs.existsSync(p)) return null;
    try {
      return require(p).maak({ pad: serverPad('klus_titels', process.env.KLUS_TITELS_PAD, '/opt/data/klus-titels.json', serverProefDeel('klus-titels.json')),
        claude: harvesterClaude, toon: function (id) { return appSbRpc('mk_werkvoorraad_toon', { p_id: id }, 15000); },
        fout: logError, log: function (r) { schrijfLog(new Date().toISOString() + ' ' + r); } });
    } catch (e) { logError('klus-titels', e); return null; }
  })();
  async function klusTitelsTik() {
    if (!klusTitels || SERVER_ECHT !== true || !rolPrimair()) return;
    try {
      const wv = await appWerkvoorraad(), items = (wv && Array.isArray(wv.items)) ? wv.items : [], bewaard = {};
      appBestandenIndex().forEach(function (m) { bewaard[m.job_id] = m; });
      await klusTitels.tik({ items: items, reg: appAgentsReg(), uitkomst: function (j) { const u = appAgentUitkomst(j, bewaard[j]); return u ? u.zin : null; },
        vragen: function () {
          return AGENTS_AF.gevraagd(items, { max: 200, besluitVraag: appBesluitVraag }).map(function (g) {
            const levend = g.klussen.filter(function (k) { return k.stand !== 'vervallen'; });
            return { ids: levend.length > 1 ? g.klussen.map(function (k) { return k.wv; }) : [], woorden: g.vraag, klussen: levend.map(function (k) { return k.titel; }) };
          });
        } });
    } catch (e) { logError('klus-titels', e); }
  }
  if (klusTitels && SERVER_ECHT === true) { setTimeout(klusTitelsTik, 60000).unref(); setInterval(klusTitelsTik, 2 * 60000).unref(); }
  return { klusTitels };
};
