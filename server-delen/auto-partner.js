'use strict';
// server-delen/auto-partner.js — wv5248 (27-12-2026): de gesprekspartner in de auto, aan de podkant. Nieuw deel (geen knipsel); patroon: LEESMIJ.md. Instructie en keuring: tel-partner.js; motor: tel-keten.js.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { VAULT, appAgendaApi, appYmd, appYmdPlus, claudeWarm, fs, logError, openaiHulp, path } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): routeZin, appAfspraken, appEenRegel, appGeschiedenisRuw, appVjPunten, appVjZichtbaar, sessieProefMod
// WAAROM. David na zijn eerste autogesprek (27-12-2026): "het valt snel door de mand … voelt als simulatie van slimheid, terwijl we zoeken naar een intelligente
// sparringspartner in de auto." HOE. Eén model houdt het hele gesprek vast en weet vooraf wat Socev nu weet: agenda, open punten, actueel.md, de laatste berichten van het
// hoofdgesprek en wat eerder in deze rit gezegd is. Het antwoord stroomt; tel-keten.js spreekt de eerste zin uit terwijl de rest nog geschreven wordt.
// MODEL. Gemeten 27-12 (mk-scripts/auto-sparring-2712/bank; blinde luisteraars, twaalf gesprekken): Opus 5.6 won 39-9 van GPT-6.2 Sol, Sol 35-13 van GPT-Live. Opus draait als warm proces op het
// abonnement (claude-warm.js). Heeft het na AP_RESERVE_CLAUDE_MS nog geen letter (1 op 10), of is het weg, dan krijgt Sol dezelfde vraag (vooruitbetaald tegoed, snelle rij) en telt wie het eerst iets
// zegt; twee keer niets = dicht, en tel-keten.js gaat de weg van daarvoor. /opt/data/tel-partner.json (zonder herstart, per gesprek gelezen): { aan, model, effort, voorrang, profiel: [vaultpaden] }.
// Geen filter op wat het model ziet (David 21-11-2026); sleutels maskeert de hulp.
// GRENS. Het model heeft geen gereedschap: het kan alleen praten. Opzoeken en klaarzetten loopt via de gewone Socev-beurt, met Davids gewone bevestiging.
const AP_STAND = process.env.TEL_PARTNER_STAND || '/opt/data/tel-partner.json', AP_STANDAARD = { aan: true, model: 'claude-opus-5-6', effort: 'low', voorrang: true, profiel: [] }, AP_RESERVE_NA_MS = 1500, AP_RESERVE_CLAUDE_MS = 2100, AP_SOL_MAX_MS = 1800;
const AP_EERSTE_MS = 4500, AP_VERS_MS = 6 * 60000, AP_DEEL_MS = 3500, AP_ACTUEEL_MAX = 14000, AP_PROFIEL_MAX = 3500;   // samen ± 10.000 tokens; een gesprek begint dan in 1 s en kost weinig
let AP_PT = null; try { AP_PT = require('./tel-partner.js'); } catch (e) { logError('auto-partner', e); }
const apTel = { gesprekken: 0, beurten: 0, reserve: 0, opus: 0, sol: 0, mis: 0, usd: 0, letter: [], achter_ms: null, achter_tekens: 0, ontbrak: [] };
function apStand() { let j = {}; try { j = JSON.parse(fs.readFileSync(AP_STAND, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') { logError('auto-partner-stand', e); return Object.assign({}, AP_STANDAARD, { aan: false }); } } return Object.assign({}, AP_STANDAARD, j && typeof j === 'object' ? j : {}); }
function autoPartnerAan() { const s = apStand(); return !!AP_PT && s.aan !== false && (/^gpt-/.test(s.model) ? !!(openaiHulp && openaiHulp.praat) : /^claude-/.test(s.model) && typeof claudeWarm === 'function'); }

// ── wat hij vooraf weet ──
const apKaal = function (x) { return String(x || '').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/\[\[(?:[^\]|]*\/)?([^\]|]+?)(?:\|([^\]]+))?\]\]/g, function (m, a, b) { return b || a; }).replace(/\*\*|`/g, '').replace(/^#+\s*/gm, '').replace(/\s*\(bron:[^)]*\)/g, '').replace(/\n{2,}/g, '\n').trim(); };
const apMetGrens = function (p, ms) { let t; return Promise.race([Promise.resolve().then(p), new Promise(function (ok, nee) { t = setTimeout(function () { nee(new Error('te traag')); }, ms); })]).finally(function () { clearTimeout(t); }); };
const apLees = function (p, max) { return apKaal(require('./vault-veilig.js').lees(path.join(VAULT, p), 'utf8', { max: 400000 })).slice(0, max); };
const AP_DAG = function (d) { return new Date(d + 'T12:00:00Z').toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }); };
async function apAgenda() { const v = appYmd(Date.now()), j = await appAgendaApi({ actie: 'agenda', start: v, end: appYmdPlus(v, 4) }); if (!j || !Array.isArray(j.events)) throw new Error('agenda zonder events');
  return [0, 1, 2, 3].map(function (n) { const d = appYmdPlus(v, n), l = S.appAfspraken(j.events, d); return (n === 0 ? 'Vandaag, ' : n === 1 ? 'Morgen, ' : '') + AP_DAG(d) + ': ' + (l.map(function (x) { return (x.hele_dag ? 'hele dag' : (x.van || '…') + '–' + (x.tot || '…')) + ' ' + x.titel + (x.locatie ? ' (' + x.locatie + ')' : '') + (x.kalender ? ' [' + x.kalender + ']' : ''); }).join('; ') || 'niets'); }).join('\n'); }
async function apPunten() { const v = appYmd(Date.now()), l = (await S.appVjPunten()).filter(function (p) { return S.appVjZichtbaar(p, v); }).slice(0, 20); return l.map(function (p) { return '- ' + S.appEenRegel(p.titel, 140) + (p.waarom ? ': ' + S.appEenRegel(p.waarom, 200) : '') + (p.deadline ? ' (vóór ' + p.deadline + ')' : ''); }).join('\n') || 'Er staat niets open.'; }
async function apGesprek() { const g = await S.appGeschiedenisRuw('hoofd'); if (g.fout) throw g.fout; const u = S.sessieProefMod().autoBlok(g.items, 0, Date.now(), S.appEenRegel, null); return u.blok.replace(/^\[Systeem: [^:]*: /, '').replace(/\. Wat hij nu vraagt kan daarop slaan\.\]\s*$/, '').replace(/; (?=(?:ma|di|wo|do|vr|za|zo) \d)/g, '\n'); }
const apCache = { tekst: null, op: 0, bezig: null };
function apVervers() {
  if (apCache.bezig) return apCache.bezig; const t0 = Date.now(), s = apStand();
  const D = [['WIE DAVID IS', async function () { return (Array.isArray(s.profiel) ? s.profiel : []).map(function (p) { return apLees(p, AP_PROFIEL_MAX); }).join('\n'); }], ['LOPENDE ZAKEN (werkgeheugen, nieuwste eerst)', async function () { return apLees('00_Systeem/actueel.md', AP_ACTUEEL_MAX); }], ['VOOR JOU: PUNTEN DIE OP DAVID WACHTEN', apPunten], ['AGENDA', apAgenda], ['LAATSTE BERICHTEN IN HET HOOFDGESPREK VAN DE APP', apGesprek]];
  apTel.ontbrak = [];
  apCache.bezig = Promise.all(D.map(function (d) { return apMetGrens(d[1], AP_DEEL_MS).then(function (x) { return x ? '## ' + d[0] + '\n' + x : ''; }, function (e) { logError('auto-partner-achtergrond', new Error(d[0] + ': ' + String(e && e.message).slice(0, 80))); apTel.ontbrak.push(d[0]); return '## ' + d[0] + '\nNu niet te lezen; je weet dit dus niet. Zoek het op als hij ernaar vraagt.'; }); }))
    .then(function (l) { apCache.tekst = l.filter(Boolean).join('\n\n'); apCache.op = Date.now(); apTel.achter_ms = Date.now() - t0; apTel.achter_tekens = apCache.tekst.length; return apCache.tekst; }).finally(function () { apCache.bezig = null; });
  return apCache.bezig;
}
function autoPartnerWarm() { if (autoPartnerAan() && Date.now() - apCache.op > AP_VERS_MS) apVervers().catch(function (e) { logError('auto-partner', e); }); }   // tijdens een rit alvast klaarleggen

// ── één gesprek ──
/* o: { eerder: 'tekst van een vorig gesprek in deze rit' } → partner voor tel-keten.js. Twee lijnen, één antwoord: blijft de eerste te lang stil, dan krijgt de reserve dezelfde vraag;
   wie het eerst een letter heeft wint, de ander stopt. h = het hele gesprek zoals de OpenAI-lijn het krijgt; mist = wat het warme proces niet zelf zei en nog moet horen. */
function autoPartner(o) {
  const s = apStand(), h = [], naam = 'auto-partner', claude = /^claude-/.test(s.model), TWEEDE = claude ? ['gpt-6.2-sol', 'low'] : ['gpt-6.1-terra', 'none'], NA = claude ? AP_RESERVE_CLAUDE_MS : AP_RESERVE_NA_MS;
  const wegen = []; let plekT = 0, plekVorig = ''; let nu = null, dicht = false, mis = 0, achter = '', warm = null, warmDood = !claude, mist = []; apTel.gesprekken++;
  const klaar = (apCache.tekst && Date.now() - apCache.op < AP_VERS_MS ? Promise.resolve(apCache.tekst) : apVervers()).then(function (t) {
    achter = t + (o && o.eerder ? '\n\n## EERDER IN DEZE RIT ZEIDEN JULLIE\n' + o.eerder : '') + '\n\nNU: ' + AP_PT.klokRegel(Date.now()) + '. David zit in de auto.';   // het wisselende achteraan: het begin blijft dan in het geheugen van OpenAI
    h.push({ role: 'user', content: AP_PT.SYS + '\n\n' + AP_PT.START(achter) }, { role: 'assistant', content: 'STIL' });   // de instructie vooraan in het eerste bericht: als losse instructie telt OpenAI hem elke beurt vol mee (gemeten 27-12)
    if (openaiHulp && openaiHulp.praat && (!claude || s.samen !== false)) openaiHulp.praat({ afnemer: 'auto-partner', model: claude ? TWEEDE[0] : s.model, effort: claude ? TWEEDE[1] : s.effort, voorrang: s.voorrang !== false, berichten: [h[0]], max_uit: 16, sleutel_cache: naam, ms: 8000 }).catch(function () {});   // alvast laten lezen
  }).catch(function (e) { logError('auto-partner', e); dicht = true; });
  const warmKlaar = !claude ? null : klaar.then(async function () { if (dicht) return; const w = await claudeWarm(AP_PT.SYS, { model: s.model, effort: s.effort }); if (dicht) return w.stop(); const r = await w.zeg(AP_PT.START(achter)); if (!r.ok) { w.stop(); throw new Error(String(r.fout || 'geen antwoord').slice(0, 80)); } warm = w; if (dicht) w.stop(); }).catch(function (e) { logError('auto-partner-warm', e); warmDood = true; });
  function vraag(b, bericht, op) {
    return new Promise(function (ok) {
      let wint = 0, open = 0, tweedeT = null, tweedeOp = false, laatste = { ok: false, tekst: '', fout: 'traag' }, af = false; const dood = setTimeout(function () { if (!wint) { wint = 9; eind(laatste); } }, AP_EERSTE_MS + NA);
      const eind = function (r, wie) { if (af) return; af = true; clearTimeout(tweedeT); clearTimeout(dood); ok(Object.assign({ wie: wie }, r)); };
      const letter = function (nr, x) { if (!wint) { wint = nr; clearTimeout(tweedeT); clearTimeout(dood); if (nr === 2 && warm) warm.breekAf(); apTel.letter.push(Date.now() - b.t); if (apTel.letter.length > 50) apTel.letter.shift(); } if (wint === nr && !b.weg) { b.x = x; op(x); } };
      const over = function (nr, r) { open--; if (r.usd) apTel.usd += r.usd; if (!r.ok) laatste = r; if (b.weg || wint === nr) return eind(r, nr); if (!wint) { if (!tweedeOp && !b.weg) return tweede(); if (!open) eind(laatste); } };
      const gpt = function (nr, model, effort) { open++; openaiHulp.praat({ afnemer: 'auto-partner', model: model, effort: effort, voorrang: s.voorrang !== false, berichten: h.slice(), max_uit: 700, sleutel_cache: naam, ms: 25000, weg: function () { return b.weg || af || (wint !== 0 && wint !== nr); }, op: function (x) { letter(nr, x); } }).catch(function (e) { logError('auto-partner', e); return { ok: false, tekst: '', fout: 'fout' }; }).then(function (r) { over(nr, r); }); };
      const tweede = function () { clearTimeout(tweedeT); if (b.weg || wint || tweedeOp || !openaiHulp || !openaiHulp.praat) return; tweedeOp = true; apTel.reserve++; gpt(2, TWEEDE[0], TWEEDE[1]); };
      tweedeT = setTimeout(tweede, NA);
      if (!claude) gpt(1, s.model, s.effort);
      else { open++; warmKlaar.then(async function () { if (b.weg || wint || warmDood || !warm) return { ok: false, tekst: '', fout: warmDood ? 'geen warm proces' : 'te laat' }; const m = mist.splice(0); b.aanWarm = true;
        const r = await warm.zeg(m.concat(bericht).join('\n') + '\n[Antwoord nu direct, zonder vooraf na te denken.]', function (x) { letter(1, x); }, 25000); if (warm.dicht) warmDood = true; return r; }).then(function (r) { over(1, r); }, function (e) { logError('auto-partner-warm', e); over(1, { ok: false, tekst: '' }); }); }
    });
  }
  // SAMEN (gemeten 27-12: Opus alleen begint na 2,7 s, Sol na 1,5 s; Opus zegt veel betere dingen). Sol geeft de eerste korte zin; terwijl die klinkt schrijft Opus, met die zin in de hand, de rest.
  // Is Opus er niet als die zin bijna uit is, dan gaat Sol zelf door: het wordt nooit stil. Begint Sol met ZOEK, SOCEV of STIL, dan is dat het hele antwoord.
  function samen(b, bericht, op) {
    return new Promise(function (ok) {
      let sol = '', solR = null, zin = null, opus = '', wie = 0, af = false, grens = null;
      const eind = function (r) { if (af) return; af = true; clearTimeout(grens); clearTimeout(nood); ok(r); }, toon = function () { if (b.weg || af || zin === null) return; b.x = wie === 2 ? sol : zin.trimEnd() + ' ' + opus; op(b.x); };
      const alleenSol = function () { if (wie || af) return; wie = 2; apTel.sol++; if (b.aanWarm && warm) warm.breekAf(); if (zin === null) zin = ''; toon(); if (solR) eind(Object.assign({ wie: 2 }, solR)); };
      const nood = setTimeout(function () { if (zin === null && !af) { af = true; vraag(b, bericht, op).then(ok); } }, AP_SOL_MAX_MS);   // Sol zwijgt: Opus alleen, met de gewone reserve
      const verder = function () {
        if (warmDood || !warm || b.weg) return alleenSol(); b.aanWarm = true; grens = setTimeout(alleenSol, Math.max(1300, zin.length * 62 - 300));
        const m = mist.splice(0); warm.zeg(m.concat(bericht).join('\n') + '\n[Je eerste zin klinkt al: "' + zin.trim() + '" Schrijf alleen wat daarna komt, alsof je gewoon doorpraat: één of twee zinnen met je sterkste punt, hooguit veertig woorden. Herhaal die zin niet. Ben je het er niet mee eens, zeg dat dan meteen. Antwoord direct, zonder vooraf na te denken.]', function (x) { if (af || wie === 2) return; if (!wie) { wie = 1; clearTimeout(grens); apTel.opus++; } opus = x; toon(); }, 25000)
          .then(function (r) { if (warm && warm.dicht) warmDood = true; if (wie === 2 || af) return; if (!r.ok && !b.weg && !opus) return alleenSol(); opus = r.tekst || opus; eind({ ok: true, wie: 1, tekst: zin.trimEnd() + ' ' + opus }); }).catch(function (e) { logError('auto-partner-warm', e); if (wie === 1) eind({ ok: true, wie: 1, tekst: zin.trimEnd() + ' ' + opus }); else alleenSol(); });
      };
      openaiHulp.praat({ afnemer: 'auto-partner', model: TWEEDE[0], effort: TWEEDE[1], voorrang: s.voorrang !== false, berichten: h.slice(), max_uit: 700, sleutel_cache: naam, ms: 25000, weg: function () { return b.weg || af || (wie === 1); },
        op: function (x) { sol = x; if (af || wie === 1) return; if (zin === null) { const z = AP_PT.eersteZin(x, false); if (z === null) return; apTel.letter.push(Date.now() - b.t); if (apTel.letter.length > 50) apTel.letter.shift(); clearTimeout(nood); zin = z; if (z === '') return alleenSol(); toon(); return verder(); } if (wie === 2) toon(); } })
        .catch(function (e) { logError('auto-partner', e); return { ok: false, tekst: '', fout: 'fout' }; }).then(function (r) { if (r.usd) apTel.usd += r.usd; if (b.weg) return eind(Object.assign({ wie: 2 }, r)); if (af || wie === 1) return;
          if (!r.ok) { if (zin === null) { clearTimeout(nood); af = true; return vraag(b, bericht, op).then(ok); } solR = { ok: true, tekst: sol }; if (wie === 2) eind(Object.assign({ wie: 2 }, solR)); return; }
          solR = r; sol = r.tekst; if (zin === null) { clearTimeout(nood); zin = AP_PT.eersteZin(sol, true) || ''; if (!zin) return alleenSol(); toon(); return verder(); } if (wie === 2) { toon(); eind(Object.assign({ wie: 2 }, r)); } });
    });
  }
  return {
    get dicht() { return dicht; }, bron: function () { return [achter].concat(wegen.slice(-6)); },
    breek: function () { if (!nu || nu.weg) return; nu.weg = true; if (warm && nu.aanWarm) warm.breekAf(); if (nu.gevraagd) h.push({ role: 'assistant', content: (nu.x || '') + ' …' }); nu = null; },
    zeg: async function (bericht, op) {
      // wv5318: waar hij is gaat met zijn vraag mee, uit het geheugen (geen wachttijd); de eerste keer met de hele rit, daarna alleen als er iets veranderde
      if (typeof S.routeZin === 'function' && /(?:^|\n)David: /.test(bericht) && Date.now() - plekT > 30000) { const z = S.routeZin(plekT > 0).replace(/[[\]]/g, ' '); if (z && z !== plekVorig) { plekVorig = z; plekT = Date.now(); wegen.push(z); bericht = '[WAAR HIJ NU IS: ' + z + ']\n' + bericht; } }
      const b = nu = { t: Date.now(), x: '', weg: false, aanWarm: false, gevraagd: false }; await klaar; if (dicht) return { ok: false, tekst: '', fout: 'dicht' }; apTel.beurten++;
      if (b.weg) { h.push({ role: 'user', content: bericht }, { role: 'assistant', content: '…' }); if (claude) mist.push('[Even daarvoor, door hem zelf afgebroken: ' + bericht + ']'); return { ok: false, afgebroken: true, tekst: '' }; }
      h.push({ role: 'user', content: bericht }); b.gevraagd = true; const r = await (claude && s.samen !== false && /(?:^|\n)David: /.test(bericht) ? samen : vraag)(b, bericht, op);
      if (claude && !b.aanWarm) mist.push(bericht); if (claude && r.wie === 2 && r.tekst) mist.push('[Op zijn vorige beurt zei jij uiteindelijk: "' + r.tekst.trim() + '"]');
      if (b.weg) return { ok: false, afgebroken: true, tekst: b.x };
      h.push({ role: 'assistant', content: r.tekst || b.x || 'STIL' }); if (nu === b) nu = null; if (r.ok) mis = 0; else { apTel.mis++; if (++mis >= 2) dicht = true; } return r;
    },
    stop: function () { dicht = true; if (nu) nu.weg = true; if (warm) warm.stop(); },
  };
}
function autoPartnerInfo() { const l = apTel.letter.slice().sort(function (a, b) { return a - b; }), s = apStand(); return { aan: autoPartnerAan(), model: s.model, gesprekken: apTel.gesprekken, beurten: apTel.beurten, reserve: apTel.reserve, vervolg_opus: apTel.opus, vervolg_sol: apTel.sol, mis: apTel.mis, usd: Math.round(apTel.usd * 1000) / 1000, letter_ms: { helft: l[Math.floor(l.length / 2)] || null, een_op_tien: l[Math.floor(l.length * 0.9)] || null }, achtergrond: { tekens: apTel.achter_tekens, ms: apTel.achter_ms, ontbrak: apTel.ontbrak } }; }
  return { autoPartner, autoPartnerAan, autoPartnerInfo, autoPartnerWarm };
};
