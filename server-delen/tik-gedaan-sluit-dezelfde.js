'use strict';
// server-delen/tik-gedaan-sluit-dezelfde.js — uit server.js geknipt (regels 12649–12714 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { APP_PORTIE_TABEL, DL_LIJSTJE, SERVER_ECHT, VV, appN8nRijen, appN8nZend, appYmd, dlDroog, dlRegister, logError, path, rolPrimair, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): appTodoistTaak, nu
// ── Eén tik Gedaan sluit dezelfde klus overal (wv4038, nr 363 = 3C63; waarom en werking in koppel-klus.js) ──
// De pod sluit na een Gedaan op een gekoppelde klus (koppel_json in voorwerk_portie, gevuld door Kies portie uit gezette sleutels) de andere
// plekken: actiepunt (actie_state) → afgerond, deadline → ## Afgehandeld, Todoist-taak → voltooid. Pas na de ↩️-tijd; na de tik en elke 10 min.
const KK_MOD = (function () { try { return require(path.join(__dirname, 'koppel-klus.js')); } catch (e) { logError('koppel-klus', e); return null; } })();
const KK_ACTIE_TABEL = process.env.KK_ACTIE_TABEL || 'vNAY2dVRpSx1l3Ri';   // n8n Data Table actie_state
const KK_DAVID_TODOIST = '58247764';   // zoals Kies portie (DAVID_TODOIST)
function kkDm(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? (+m[3]) + '-' + (+m[2]) : '?'; }
async function kkSluitActie(id, vandaag) {
  const f = function (extra) { return { type: 'and', filters: [{ columnName: 'actie_id', condition: 'eq', value: id }].concat(extra || []) }; };
  const rijen = await appN8nRijen(KK_ACTIE_TABEL, f(), 5);
  const r = rijen.find(function (x) { return x && x.actie_id === id; });
  if (!r) return { uitkomst: 'bestaat_niet' };
  if (r.status !== 'open' && r.status !== 'gemeld') return { uitkomst: 'al_dicht', reden: r.status };
  // Zoals Plan state (AI - Voorwerk-knoppen): status, volgende_check, laatst_gecheckt en één regel achter de bevinding; filter op gelezen status
  const data = { status: 'afgerond', volgende_check: '', laatst_gecheckt: vandaag,
    bevinding: String(r.bevinding || '') + ' ‖ AFGEROND ' + kkDm(vandaag) + ' via de gekoppelde klus in het actielijstje (David)' };
  // Codex wv4038 MOET 3: ook de gelezen bevinding in het filter (en laatst_gecheckt): veranderde de rij intussen, dan niets en volgende ronde opnieuw lezen
  // (gemeten 25-11: in actie_state zijn beide altijd een niet-lege tekst.) Codex r2 MOET 1: leeg of null is niet veilig te vergelijken
  // (eq '' treft geen null) = niet schrijven; David ziet het actiepunt dan nog en tikt het zelf af.
  if (typeof r.bevinding !== 'string' || r.bevinding === '' || typeof r.laatst_gecheckt !== 'string' || r.laatst_gecheckt === '') return { uitkomst: 'overgeslagen', reden: 'lege bevinding of laatst_gecheckt' };
  const extra = [{ columnName: 'status', condition: 'eq', value: r.status }, { columnName: 'bevinding', condition: 'eq', value: r.bevinding }, { columnName: 'laatst_gecheckt', condition: 'eq', value: r.laatst_gecheckt }];
  const j = await appN8nZend('PATCH', '/data-tables/' + KK_ACTIE_TABEL + '/rows/update', { filter: f(extra), data: data, returnData: true });
  const n = Array.isArray(j) ? j.length : (Array.isArray(j && j.data) ? j.data.length : 0);
  return n ? { uitkomst: 'gesloten' } : { uitkomst: 'tijdelijk', reden: 'niets bijgewerkt (status veranderde?)' };
}
async function kkSluitTodoist(id) {
  const tok = process.env.TODOIST_MCP_TOKEN;
  if (!tok) throw new Error('todoist niet ingericht');
  const t = await S.appTodoistTaak(id);
  if (!t) return { uitkomst: 'bestaat_niet' };
  if (t.checked || t.is_deleted) return { uitkomst: 'al_dicht' };
  if (t.due && t.due.is_recurring) return { uitkomst: 'overgeslagen', reden: 'herhaaltaak' };
  if (t.responsible_uid != null && String(t.responsible_uid) !== KK_DAVID_TODOIST) return { uitkomst: 'overgeslagen', reden: 'taak van een ander' };
  const pr = await fetch('https://api.todoist.com/api/v1/projects/' + encodeURIComponent(t.project_id), { headers: { Authorization: 'Bearer ' + tok, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!pr.ok) throw new Error('todoist project http ' + pr.status);
  const p = await pr.json();
  if (!p || p.is_shared !== false) return { uitkomst: 'overgeslagen', reden: 'gedeeld project' };
  const r = await fetch('https://api.todoist.com/api/v1/tasks/' + encodeURIComponent(id) + '/close', { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('todoist close http ' + r.status);
  return { uitkomst: 'gesloten' };
}
async function kkSluitDeadline(sleutel, vandaag) {
  if (!DL_LIJSTJE) throw new Error('deadline-lijstje.js ontbreekt');
  const items = (await dlDroog()).items;
  const it = items.find(function (i) { return i && i.sleutel === sleutel; });
  if (!it) return { uitkomst: 'bestaat_niet', reden: 'niet in ## Actueel' };
  const o = { mag: function () { return rolPrimair(); }, droog: dlDroog, lees: function () { return VV().lees(dlRegister(), 'utf8'); }, wijzig: function (f) { return VV().wijzig(dlRegister(), f); } };
  const { u, ok } = await DL_LIJSTJE.schrijf(o, { sleutel: sleutel, datum: it.datum, titel: String(it.titel || ''), keuze: 'gedaan', vandaag: vandaag, gekoppeld: true });
  if (u && u.tekst && ok) return { uitkomst: 'gesloten', reden: 'regel ' + u.regel };
  if (u && u.niets === 'al afgehandeld') return { uitkomst: 'al_dicht' };
  if (u && (u.niets === 'pagina veranderde' || !ok && u.tekst)) return { uitkomst: 'tijdelijk', reden: u.niets || 'niet geschreven' };
  return { uitkomst: 'bestaat_niet', reden: u ? u.niets : 'geen uitkomst' };
}
const kkKlus = KK_MOD && KK_MOD.maak({
  mag: function () { return rolPrimair(); },
  // Codex wv4038 MOET 2: alleen de Gedaan-tikken (filter in n8n), alle pagina's tot 500 rijen (niet de laatste 100 van alles)
  rijen: function () { return appN8nRijen(APP_PORTIE_TABEL, { type: 'and', filters: [{ columnName: 'keuze', condition: 'eq', value: 'gedaan' }, { columnName: 'status', condition: 'eq', value: 'afgehandeld' }] }, 500); },
  sluit: { actie_state: kkSluitActie, todoist: kkSluitTodoist, deadline: kkSluitDeadline },
  markeer: function (nonce, tekst) {
    return appN8nZend('PATCH', '/data-tables/' + APP_PORTIE_TABEL + '/rows/update', { filter: { type: 'and', filters: [{ columnName: 'nonce', condition: 'eq', value: nonce }] }, data: { koppel_klaar: tekst } });
  },
  vandaag: function () { return appYmd(Date.now()); },
  log: function (s) { schrijfLog(S.nu() + ' ' + s); },
});
function kkVerwerkStil(waar) { if (!kkKlus || !rolPrimair()) return Promise.resolve(null); return kkKlus.verwerk().catch(function (e) { logError('koppel-klus ' + waar, e); return null; }); }
if (typeof SERVER_ECHT !== 'undefined' && SERVER_ECHT) { setInterval(function () { if (rolPrimair()) kkVerwerkStil('ronde'); }, 10 * 60000).unref(); }
  return { KK_MOD, kkVerwerkStil };
};
