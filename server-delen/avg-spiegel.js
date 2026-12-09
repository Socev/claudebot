'use strict';
// server-delen/avg-spiegel.js — uit server.js geknipt (regels 25482–25547 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { fs, ovisAms, ovisBoxRij, path, spawn } = S;
// ── AVG-spiegel (wv2526; bouwplan vault "01_Ontwikkeling/AVG-stukken per praktijk in GitHub (bouwplan 5-11-2026).md") ──
// Nachtketen-stap: spiegelt 10_Zakelijk/<Praktijk>/Privacy naar de privé-repo Socev/avg-<praktijk> (eenrichting; logica, BSN-elfproef en
// grenzen in mk-scripts/avg-spiegel/spiegel.py). Kaal kindproces (geen socev-run: die meldt zelf met een bericht; hier meldt alleen de keten
// via zijn box-rij, meldtZelf false). De harde grens zit in het kind zelf (review wv2526 MOET 2): coreutils timeout is leider van een eigen
// procesgroep en stuurt bij verloop TERM (na 15 s KILL) aan de hele groep, ook git-kinderen, en ook als de pod intussen herstartte (de keten
// wacht dan op die wees, dus begrensd). Uitvoer naar een bestand, niet naar een pipe: een wees na een herstart krijgt anders EPIPE (MOET 1).
// Een Node-timer met ruimte erboven is alleen nog een vangnet. Script weg = al_gedaan (niet in deze pod).
// wv3399 (B13): "N niet mee" was een stille ok (het verwerkingsregister ontbrak zo 12 dagen in beide repo's). Nu één box-rij zodra de lijst
// van wat niet meegaat verandert (vingerafdruk in niet-mee.json naast de uitvoer; dezelfde lijst elke nacht = geen nieuwe rij, grondwet 10);
// de vingerafdruk wordt pas bewaard als de rij in de box staat. Lege lijst: vingerafdruk leeg, geen rij.
const AVG_SPIEGEL_SCRIPT = '/opt/data/mk-scripts/avg-spiegel/spiegel.py';
const AVG_SPIEGEL_UIT = '/opt/data/scripts-staat/avg-spiegel/laatste.jsonl';
const AVG_SPIEGEL_MAX_S = 240;
function avgSpiegelRonde(ctx) {
  return new Promise(function (resolve) {
    if (!fs.existsSync(AVG_SPIEGEL_SCRIPT)) return resolve({ ok: true, al_gedaan: true, detail: { niet_aanwezig: true } });
    const t0 = Date.now();
    let klaar = false, k, fd = null, vangnet = null;
    const groep = function (sig) { try { process.kill(-k.pid, sig); } catch (e) { try { k.kill(sig); } catch (e2) {} } };
    try {
      fs.mkdirSync(path.dirname(AVG_SPIEGEL_UIT), { recursive: true, mode: 0o700 });
      try { fs.unlinkSync(AVG_SPIEGEL_UIT); } catch (e) {}
      fd = fs.openSync(AVG_SPIEGEL_UIT, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
      k = spawn('timeout', ['-k', '15', String(AVG_SPIEGEL_MAX_S), 'python3', '-I', AVG_SPIEGEL_SCRIPT], { cwd: '/tmp', env: process.env, stdio: ['ignore', fd, 'ignore'], detached: true });
    } catch (e) { return resolve({ ok: false, reden: 'start: ' + String(e && e.message || e).slice(0, 80) }); }
    finally { if (fd !== null) { try { fs.closeSync(fd); } catch (e) {} } }
    if (k.pid && ctx && typeof ctx.opSpawn === 'function') { try { ctx.opSpawn(k.pid); } catch (e) {} }
    vangnet = setTimeout(function () { groep('SIGKILL'); }, (AVG_SPIEGEL_MAX_S + 45) * 1000);
    const af = function (code, fout) {
      if (klaar) return; klaar = true; clearTimeout(vangnet);
      let uit = ''; try { uit = fs.readFileSync(AVG_SPIEGEL_UIT, 'utf8').slice(0, 20000); } catch (e) {}
      const per = {}, nietMee = [];
      uit.split('\n').forEach(function (r) {
        let j = null; try { j = JSON.parse(r); } catch (e) { return; }
        if (!j || typeof j !== 'object') return;
        if (j.overgeslagen === 'onderhoudsstand') { per._ = 'onderhoudsstand'; return; }
        if (typeof j.praktijk !== 'string') return;
        if (j.ok && Array.isArray(j.overgeslagen)) j.overgeslagen.forEach(function (o) { if (o && typeof o === 'object') nietMee.push(j.praktijk.slice(0, 20) + ': ' + String(o.bestand || '?').slice(0, 120) + ' (' + String(o.reden || '?').slice(0, 80) + ')'); });
        per[j.praktijk.slice(0, 20)] = j.ok ? (j.commit ? 'gepusht ' + String(j.commit).slice(0, 12) : 'gelijk') + (Array.isArray(j.overgeslagen) && j.overgeslagen.length ? ', ' + j.overgeslagen.length + ' niet mee' : '')
          : 'fout: ' + String(j.fout || '?').slice(0, 80);
      });
      const d = { ms: Date.now() - t0, praktijken: per };
      if (code === 0 && !per._) d.niet_mee_gemeld = avgSpiegelNietMee(nietMee.sort());   // hele lijst vergelijken; alleen de boxtekst is begrensd (Codex ZOU 1)
      if (code === 0) return resolve({ ok: true, detail: d });
      resolve({ ok: false, reden: fout ? 'start: ' + fout : (code === 124 || code === 137) ? 'tijdslimiet ' + AVG_SPIEGEL_MAX_S + ' s' : 'exit ' + code, detail: d });
    };
    k.on('error', function (e) { af(127, String(e && e.message || e).slice(0, 80)); });
    k.on('close', function (code, sig) { af(code === null ? 128 + (sig === 'SIGKILL' ? 9 : 15) : code); });
  });
}
// → true als er een nieuwe box-rij staat, false als de lijst gelijk bleef of leeg is, null als de rij niet in de box kwam (morgen opnieuw)
function avgSpiegelNietMee(lijst) {
  const vp = path.join(path.dirname(AVG_SPIEGEL_UIT), 'niet-mee.json');
  let oud = null; try { oud = JSON.parse(fs.readFileSync(vp, 'utf8')).lijst; } catch (e) {}
  const bewaar = function () { try { const tmp = vp + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ lijst: lijst }), { mode: 0o600 }); fs.renameSync(tmp, vp); } catch (e) {} };
  if (JSON.stringify(oud || []) === JSON.stringify(lijst)) { if (oud === null) bewaar(); return false; }
  if (!lijst.length) { bewaar(); return false; }
  const t = ovisAms();
  const ok = ovisBoxRij('\n## [log] ' + t.klok + ' — AVG-spiegel: ' + lijst.length + ' bestand(en) niet naar GitHub (automatisch, wv3399) #avg-spiegel\n- status: open\n- van: pod (nachtketen, avg-spiegel)\n' +
    '- gemeten: ' + lijst.join('; ').slice(0, 1500) + '.\n' +
    '- gevolg als er niets gebeurt: deze stukken ontbreken in de privé-repo van de praktijk, dus ook in Davids kopie. Dezelfde lijst geeft geen nieuwe rij.\n' +
    '- voorstel: per bestand kijken of de weigering terecht is (mogelijk BSN, scan zonder tekst, extensie); zo nodig de bron of de regel in mk-scripts/avg-spiegel/spiegel.py aanpassen.\n');
  if (!ok) return null;
  bewaar();
  return true;
}
  return { avgSpiegelRonde };
};
