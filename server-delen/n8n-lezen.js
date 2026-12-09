'use strict';
// server-delen/n8n-lezen.js — uit server.js geknipt (regels 11186–11211 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
// ── n8n lezen (eigen hulpje: dit blok draait in de toets los van de rest van server.js) ──
function appN8nBasis() {
  const u = String(process.env.N8N_API_URL || process.env.N8N_MCP_URL || '');
  const i = u.indexOf('/mcp');
  return (i > 0 ? u.slice(0, i) : u).replace(/\/$/, '');
}
async function appN8n(pad) {
  const b = appN8nBasis(), k = process.env.N8N_API_KEY;
  if (!b || !k) throw new Error('n8n-API niet ingesteld');
  const r = await fetch(b + '/api/v1' + pad, { headers: { 'X-N8N-API-KEY': k, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('n8n http ' + r.status);
  return r.json();
}
async function appN8nRijen(tabel, filter, max) {
  const uit = [];
  let cursor = null;
  for (let i = 0; i < 5 && uit.length < max; i++) {
    const q = '?limit=100&sortBy=' + encodeURIComponent('createdAt:desc') + (filter ? '&filter=' + encodeURIComponent(JSON.stringify(filter)) : '') +
      (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    const j = await appN8n('/data-tables/' + tabel + '/rows' + q);
    (Array.isArray(j && j.data) ? j.data : []).forEach(function (r) { uit.push(r); });
    cursor = j && j.nextCursor;
    if (!cursor) break;
  }
  return uit;
}
  return { appN8n, appN8nBasis, appN8nRijen };
};
