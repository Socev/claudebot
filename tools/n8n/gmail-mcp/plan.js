// Gmail-MCP (wv5171, 26-12-2026): vragen van Socev en agenten aan Davids privé-Gmail via Googles eigen MCP-ingang, alleen lezen.
// Opdracht: { mcp: { stand: 'mee'|'mcp', actie, herkomst, query, max, id, draad, max_ms, gewoon } }. gewoon = wat de gewone weg gaf (alleen id's en aantallen).
// Uit: { antwoord, ... } in dezelfde vorm als het lees-luik. Kosten volgens Googles limietpagina: [verzoeken per dag, eenheden per minuut].
const KOST = { search_threads: [10, 700], list_drafts: [10, 600], list_labels: [1, 1], get_message: [1, 60], get_thread: [1, 110], get_draft: [1, 60] };
const o = ($input.first().json || {}).mcp || {};
if (!['mee', 'mcp'].includes(o.stand) || !['mail_zoeken', 'mail_lezen', 'mail_gesprek'].includes(o.actie)) throw new Error('Gmail-MCP: onbekende opdracht');
const query = String(o.query || ''), max = Math.min(25, Math.max(1, Number(o.max) || 10));
// Zoekt de vraag in concepten of spam? Alleen als dat er echt staat (niet na een min-teken).
const heeft = (w) => new RegExp('(^|[\\s({])(in|is|label):"?' + w + '\\b', 'i').test(query);
let vragen = [], kan_niet = '';
if (o.actie === 'mail_lezen') vragen = [['get_message', { messageId: String(o.id || ''), messageFormat: 'PLAIN_TEXT' }]];
else if (o.actie === 'mail_gesprek') vragen = [['get_thread', { threadId: String(o.draad || ''), messageFormat: 'PLAIN_TEXT' }]];
else if (heeft('spam')) kan_niet = 'de spammap is via Googles eigen toegang niet te doorzoeken';
else if (heeft('drafts?') && !/[(){}]|\bOR\b/.test(query)) vragen = [['list_drafts', { query, pageSize: max, view: 'DRAFT_VIEW_FULL' }]];
else vragen = [['search_threads', { query, pageSize: 50 }], ['list_labels', {}]];   // altijd 50 gesprekken: kost evenveel, en bij minder ontbraken er mails (gemeten)
// 'in:draft OR from:jan': concepten zijn hier geen vaste eis, dus mails én concepten vragen (review Codex MOET 2)
if (vragen.length === 2 && heeft('drafts?')) vragen.push(['list_drafts', { query, pageSize: max, view: 'DRAFT_VIEW_FULL' }]);
return [{ json: { stand: o.stand, actie: o.actie, herkomst: String(o.herkomst || 'agent').slice(0, 60), query, max, id: String(o.id || ''), draad: String(o.draad || ''), gewoon: o.gewoon || null,
  tot: Date.now() + Math.min(62000, Math.max(0, Number(o.max_ms) || 0)), stap: 0, vragen: vragen.map(([naam, args]) => ({ naam, args, kost: KOST[naam] })), kan_niet, antwoord: null, ms: 0 } }];
