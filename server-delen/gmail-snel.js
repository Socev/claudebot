'use strict';
// server-delen/gmail-snel.js — wv5107: het snelle antwoord van het open vak in Gmail. Nieuw deel (geen knipsel); patroon: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { bankSmal, facturenOpen, facturenRoutes, fs, gmailLees, gmailOpdracht, gmailVoorstelIo, harvesterClaude, logError, mailman, path, schrijfLog, voorwerkOnderzoek } = S;
  // via S.<naam>: nu
// ── wv5107: logica en waarom in gmail-snel.js. Hier de koppeling: lezen over dezelfde weg als Zoek en maak concept (server-delen/gmail-concept.js gmailLees, met de bankposten erbij in gmail-snel-luik.js: lees-luik, vault, agenda, contacten, Facturen,
// Nmbrs). Opus met weinig denken: op twaalf vragen sneller dan Sonnet (16 tegen 24 s) en vaker het betere antwoord. Verder het begin van bijlagen (gmailVoorstelIo.stukken) en de run (voorwerkOnderzoek met o.stroom). Schakelaar GMAIL_OPDRACHT_DIR/vak-snel.json {"aan": true}; ontbreekt = uit.
const GMAIL_SNEL_DIR = process.env.GMAIL_OPDRACHT_DIR || '/opt/data/gmail-opdracht', GMAIL_SNEL_MODEL = 'claude-opus-5-6';
const gmailSnelAan = function () { try { return JSON.parse(fs.readFileSync(path.join(GMAIL_SNEL_DIR, 'vak-snel.json'), 'utf8')).aan === true; } catch (e) { return false; } };
// Alleen zoeken in de posten die de pod al heeft (bankluis.js); zonder geheim, dus nooit een opdracht van de machinekamer
const bank = async function (tekst, van) { if (typeof bankSmal !== 'function') return null; const r = await bankSmal({ opdracht: 'zoek', tekst: tekst, van: van, max: 15 }); return r && r.status === 200 && r.j && r.j.ok !== false && Array.isArray(r.j.posten) ? r.j.posten : null; };
const posten = function (tekst) { if (!facturenRoutes || typeof facturenRoutes.lees !== 'function') return null; const r = facturenRoutes.lees(facturenOpen(), { opdracht: 'zoek', tekst: tekst, max: 12 }, { wie: 'socev' }); return r && r.status === 200 && r.j && Array.isArray(r.j.regels) ? r.j.regels : null; };
// Zoeken op het web doet een tweede model dat alleen de zoekvraag kent, nooit de mail (webVraag in gmail-snel-luik.js keurt die vraag eerst)
const web = async function (vraag, systeem, schema) { const r = await harvesterClaude(systeem, vraag, schema, { web: true, effort: 'low', timeoutMs: 45000, maxUsd: 0.3 }); return r && r.ok ? r.data : null; };
// Een scan (de praktijkprinter mailt pdf's zonder tekst) las hij niet: dan de eerste bladzijde met tesseract, zoals bij het klaarleggen (wv5120). Alleen hier; Zoek en maak concept houdt zijn eigen weg
const snelIo = gmailLees && gmailVoorstelIo && gmailVoorstelIo.stukken ? Object.assign({}, gmailLees.io, { bijlageTekst: async function (pv, id, naam) {
  const t = String(await gmailLees.io.bijlageTekst(pv, id, naam) || ''); if (t.replace(/\s/g, '').length >= 60) return t;
  const l = await gmailVoorstelIo.stukken(pv, { id: id, bijlagen: [naam] }, { max: 9000, bladen: 6 }).catch(function () { return []; }); return l[0] && l[0].tekst ? '(scan, alleen de eerste bladzijde, door tekstherkenning gelezen)\n' + l[0].tekst : t;
} }) : gmailLees && gmailLees.io;
function gmailSnelMaak(o) {   // o (alleen de proef): model, effort, slot
  const G = require(path.join(__dirname, 'gmail-snel.js'));
  return G.maak({ fout: logError, log: function (r) { schrijfLog(S.nu() + ' ' + r); }, aan: gmailSnelAan, eigenAdres: gmailLees.eigenAdres,
    gesprek: function (pv, draad) { return gmailLees.gesprek(pv, draad, o.slot || null); }, stukken: function (pv, b) { return gmailVoorstelIo && gmailVoorstelIo.stukken ? gmailVoorstelIo.stukken(pv, b, { max: 5000, bladen: 4 }) : Promise.resolve([]); },
    luik: function () { return require(path.join(__dirname, 'gmail-snel-luik.js')).maakLuik(snelIo, { slot: o.slot || null }, bank, web, posten); },
    link: function (pv, draad) { return 'https://mail.google.com/mail/?authuser=' + (pv === 'doktersmaten' ? 'doktersmaten@hapleusden.nl' : 'd.schaap@gmail.com') + '#all/' + draad; },
    weet: function (pv, draad) {   // wat de pod zelf al weet: waar de mail heen gaat of al staat
      try { const n = !o.slot && mailman && typeof mailman.mailNaarStand === 'function' ? mailman.mailNaarStand({ draad: draad, postvak: pv }) : null, uit = []; for (const k of ['brain', 'facturen']) if (n && n[k]) uit.push((n[k] === 'in' ? 'staat al in ' : 'gaat vanzelf naar ') + (k === 'brain' ? 'Brain' : 'Facturen')); return uit; } catch (e) { return []; }
    },
    draai: function (x, op) {
      let stop = null, weg = false; const r = voorwerkOnderzoek({ door: 'david', script: 'gmail-snel-luik.js', luik: x.luik, systeem: x.systeem, prompt: x.prompt, model: o.model || GMAIL_SNEL_MODEL, effort: o.effort || 'low', ms: x.ms, beurten: 8,
        stroom: { lezer: function () { return G.stroomLezer(op); } }, stopper: function (f) { stop = f; if (weg) f(); } });
      return { klaar: r, stop: function () { weg = true; if (stop) stop(); } };
    } });
}
const gmailSnel = (function () { try { return gmailLees && typeof voorwerkOnderzoek === 'function' && fs.existsSync(path.join(__dirname, 'gmail-snel.js')) && fs.existsSync(path.join(__dirname, 'gmail-snel-luik.js')) ? gmailSnelMaak({}) : null; } catch (e) { logError('gmail-snel', e); return null; } })();
/*
 * POST /smal/gmail-vakproef (alleen API_SECRET): de meting in de pod, ook als de schakelaar uit staat. { postvak, draad, vraag, tot?, model?, effort?, klaargelegd? } → antwoord, bronnen, tijden, kosten.
 * tot = de stand van toen (slot, zoals bij gmail-conceptproef). klaargelegd: true = eerst het gesprek ophalen en dan pas de klok starten, zoals bij een mail die David al even open heeft. Schrijft niets.
 */
async function gmailVakProef(d) {
  if (!gmailLees) return { status: 404, j: { ok: false, fout: 'gmail-snel ontbreekt' } };
  if (!['prive', 'doktersmaten'].includes(d.postvak) || !/^[0-9a-f]{12,24}$/.test(String(d.draad || '')) || !String(d.vraag || '').trim() || (d.tot && !Number.isFinite(Date.parse(d.tot)))) return { status: 400, j: { ok: false, fout: 'postvak, draad en vraag zijn nodig' } };
  try {
    const M = gmailSnelMaak({ slot: d.tot ? { tot: new Date(d.tot).toISOString(), draad: null } : null, model: /^claude-[a-z0-9-]{3,40}$/.test(String(d.model || '')) ? d.model : null, effort: ['low', 'medium', 'high'].includes(d.effort) ? d.effort : null }), x = { pv: d.postvak, draad: String(d.draad), vraag: String(d.vraag) };
    if (d.klaargelegd === true) { const g = await M.leg(x.pv, x.draad, null); await g.rest; }
    const h = M.begin(x), u = await h.klaar; return { status: 200, j: Object.assign({}, u, { tijd: h.tijd, verbruik: h.verbruik }) };
  } catch (e) { logError('gmail-snel-proef', e); return { status: 500, j: { ok: false, fout: 'proef mislukt' } }; }
}
if (gmailSnel && gmailOpdracht && typeof gmailOpdracht.metSnel === 'function') gmailOpdracht.metSnel(gmailSnel);
// ── einde wv5107 ──
  return { gmailSnel, gmailVakProef };
};
