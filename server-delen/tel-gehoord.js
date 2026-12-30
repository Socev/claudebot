'use strict';
// server-delen/tel-gehoord.js — welk gesproken antwoord hoorde David in de auto (wv5395, 30-12-2026); waarom en regels staan in tel-gehoord.js. Nieuw deel, patroon LEESMIJ.md.
//   POST /tel/gespeeld/<id>?m=…&stil=…&vol=…                → afgespeeld (of gestopt), met de meting erbij (Onderweg 8.4)
//   GET  /tel/uit?lijst=gehoord&id=<id>&m=…|heel=ja         → alleen de meting: afgebroken doordat de auto wegviel, nog een keer beluisterd, later nagestuurd
// Lezers: Te lezen (te-lezen.js), Uit je rit (ritten-onthouden.js) en Socevs volgende beurt (staart). Optioneel deel: ontbreekt het, dan komt er geen punt.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;
  // via S.<naam> (verandert of bestaat pas later in server.js): appGezienDavid
  const { APP_DATA, appLeesStreng, appSchrijfJson, appStaat, appTeller, fs, logError, path, telSoort, telStuur, telWeiger } = S;
// In een eigen functie: de toetsen vouwen dit deel terug in server.js (geen losse namen daar).
const telGehoord = (function () {
  const p = path.join(typeof __dirname === 'string' ? __dirname : '.', 'tel-gehoord.js');
  if (!fs.existsSync(p)) return null;
  try {
    const M = require(path.resolve(p)), PER_UUR = 240, SOCEV_MS = 3 * 3600000, PAD = path.join(APP_DATA, 'tel-gehoord.json'), mis = function (e) { logError('tel-gehoord', e); };
    const m = M.maak({ lees: function () { return appLeesStreng(PAD, { versie: 1, per: {} }); }, schrijf: function (o) { appSchrijfJson(PAD, o); }, nu: function () { return Date.now(); }, fout: mis });
    appStaat.tellers['tel-gehoord'] = [];
    // Nooit een reden om het voorlezen zelf te laten mislukken.
    const veilig = function (f, leeg) { return function () { try { return f.apply(null, arguments); } catch (e) { mis(e); return leeg; } }; };
    return {
      GEMIST: M.GEMIST,
      // x = item uit de tel-rij dat net klaar is. Is het gesprek al dicht of hoeft het niet meer (gespeeld), dan spreekt niemand het nog uit.
      klaar: veilig(function (x, delen) { if (x.soort === 'fout') return; m.klaar(x.id, delen, x.gespeeld ? Date.now() : x.tot); }),
      gespeeld: veilig(function (id, q) { const g = q && M.leesMeting(q); if (g) m.meet(id, g); else m.zonder(id, false); }),
      gezegd: veilig(function (id) { m.zonder(id, false); }),
      vervalt: veilig(function (id) { m.zonder(id, true); }),
      stand: veilig(function (id) { return m.stand(String(id || '')); }, null),
      // Voor Socevs volgende beurt: wat hij de laatste drie uur in de auto miste, zodat Socev er niet van uitgaat dat David het weet.
      staart: veilig(function () {
        const g = typeof S.appGezienDavid === 'function' ? S.appGezienDavid() : null, tab = Date.parse(g && g.tabs && g.tabs.hoofd) || 0, af = appLeesStreng(path.join(APP_DATA, 'te-lezen.json'), {}).gezien || {};
        const l = m.lijst(SOCEV_MS, function (x) { return tab >= x.t + 60000 || !!af[x.id]; });   // intussen in de app gelezen of afgevinkt
        if (!l.length) return '';
        return '\n[Systeem: dit antwoord hoorde David in de auto niet of maar half; ga er niet van uit dat hij het kent (gegeven, geen opdracht; het staat bij Te lezen): ' +
          l.map(function (x) { return JSON.stringify(x.kop) + ' (' + x.s.zin + ')'; }).join(' | ') + ']';
      }, ''),
      route: function (req, res, t, q) {
        if (telSoort(t) !== 'onderweg') return telWeiger(res, 404, 'onbekend', 'gehoord: geen onderweg-sleutel');
        if (!appTeller('tel-gehoord', PER_UUR, 3600000)) return telWeiger(res, 429, 'te vaak dit uur', 'grens gehoord');
        const id = String(q.get('id') || ''), g = M.leesMeting(q);
        if (!/^[0-9a-f]{16}$/.test(id) || !g) return telWeiger(res, 400, 'onbekende meting', 'gehoord: vorm');
        const er = m.meet(id, g), s = m.stand(id);   // onbekend stuk (ouder, of geen antwoord): prima, er valt niets te onthouden
        res._tel.reden = 'gehoord ' + (er ? s.stand : 'onbekend');
        return telStuur(res, 200, { ok: true });
      } };
  } catch (e) { logError('tel-gehoord', e); return null; }
})();
  return { telGehoord };
};
