'use strict';
// server-delen/todoist-rest-pod-token.js — uit server.js geknipt (regels 17085–17146 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { WK_DOC_ENT, WK_MAX_TODOIST, WK_TODOIST_MS, WK_TODOIST_PAGINAS, appProjVault, appVjOpmaakWeg, appYmd, fs, logError, path, wkDeadlines, wkDocumenten, wkTekst } = S;
// ── Todoist: REST met het pod-token (zelfde patroon als appTodoistTaak), alleen GET, cursor hooguit 3 pagina's ──
async function wkTodoistLijst(soort, eind) {
  const tok = process.env.TODOIST_MCP_TOKEN;
  if (!tok) throw new Error('todoist niet ingericht');
  let cursor = null, n = 0, uit = [];
  do {
    const rest = Math.min(WK_TODOIST_MS, eind - Date.now() - 1000);
    if (rest < 500) throw new Error('todoist: tijd op');
    const r = await fetch('https://api.todoist.com/api/v1/' + soort + '?limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
      { headers: { Authorization: 'Bearer ' + tok, accept: 'application/json' }, signal: AbortSignal.timeout(rest) });
    if (!r.ok) throw new Error('todoist http ' + r.status);
    const j = await r.json();
    if (!j || !Array.isArray(j.results)) throw new Error('todoist: onbekend antwoord');
    uit = uit.concat(j.results);
    cursor = j.next_cursor || null;
  } while (cursor && ++n < WK_TODOIST_PAGINAS);
  return { lijst: uit, meer: !!cursor };
}
async function wkTodoist(eind) {
  let t, p;
  try { [t, p] = await Promise.all([wkTodoistLijst('tasks', eind), wkTodoistLijst('projects', eind)]); }
  catch (e) { logError('werkkamer-todoist', e); return { items: [], fout: 'Todoist is nu niet te lezen' }; }
  const proj = {}, open = t.lijst.filter(function (x) { return x && x.id && !x.checked && !x.is_deleted; }), perId = {};
  p.lijst.forEach(function (x) { if (x && x.id) proj[x.id] = x.inbox_project ? 'Inbox' : String(x.name || ''); });
  open.forEach(function (x) { perId[x.id] = x; });
  const kaal = function (s) { return appVjOpmaakWeg(String(s || '')).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim(); };
  const lijst = open.map(function (x) {
    const ouder = x.parent_id && perId[x.parent_id] ? kaal(perId[x.parent_id].content) : '';
    const due = x.due && x.due.date ? String(x.due.date).slice(0, 10) : null;
    const prio = [1, 2, 3, 4].indexOf(Number(x.priority)) >= 0 ? Number(x.priority) : 1;
    return { titel: wkTekst((ouder ? ouder + ' › ' : '') + kaal(x.content), 160) || '(zonder titel)', project: wkTekst(proj[x.project_id] || 'onbekend project', 60),
      datum: /^\d{4}-\d{2}-\d{2}$/.test(due || '') ? due : null, prioriteit: prio,
      labels: (Array.isArray(x.labels) ? x.labels : []).map(function (l) { return wkTekst(l, 40); }), url: 'https://app.todoist.com/app/task/' + encodeURIComponent(x.id),
      _o: Number(x.child_order) || 0, _id: String(x.id) };
  });
  // Volgorde (skill): over tijd en dan op datum oplopend, daarna zonder datum op prioriteit aflopend, dan project.
  lijst.sort(function (a, b) {
    if (a.datum && !b.datum) return -1;
    if (!a.datum && b.datum) return 1;
    if (a.datum !== b.datum) return a.datum < b.datum ? -1 : 1;
    if (a.prioriteit !== b.prioriteit) return b.prioriteit - a.prioriteit;
    if (a.project !== b.project) return a.project < b.project ? -1 : 1;
    return a._o !== b._o ? a._o - b._o : (a._id < b._id ? -1 : a._id > b._id ? 1 : 0);
  });
  const items = lijst.slice(0, WK_MAX_TODOIST).map(function (x) { delete x._o; delete x._id; return x; });
  const uit = { items: items }, m = [];
  if (lijst.length > WK_MAX_TODOIST) { uit.afgekapt = lijst.length - WK_MAX_TODOIST; m.push(uit.afgekapt + ' taken niet getoond (plafond ' + WK_MAX_TODOIST + ')'); }
  if (t.meer || p.meer) m.push('Todoist heeft meer dan ' + WK_TODOIST_PAGINAS + ' pagina\'s; niet alles gelezen');
  if (m.length) uit.melding = m.join('; ');
  return uit;
}
async function werkkamerTegels(eind) {
  const begin = Date.now(), vandaag = appYmd(begin);
  const todo = wkTodoist(eind);
  let deadlines;
  try { deadlines = wkDeadlines(fs.readFileSync(path.join(appProjVault(), '00_Systeem', 'Deadlines.md'), 'utf8'), vandaag); }
  catch (e) { logError('werkkamer-deadlines', e); deadlines = { items: [], fout: 'het deadline-register is nu niet te lezen' }; }
  let documenten;
  try { documenten = await wkDocumenten(); }
  catch (e) { logError('werkkamer-documenten', e); documenten = WK_DOC_ENT.map(function (x) { return { entiteit: x.naam, items: [], fout: 'de documenten zijn nu niet te lezen' }; }); }
  return { ok: true, vandaag: vandaag, todoist: await todo, deadlines: deadlines, documenten: documenten, duur_ms: Date.now() - begin };
}
  return { werkkamerTegels };
};
