// wv5171, meeloopweek: David en Socev hebben hun antwoord al. Dezelfde vraag gaat nu ook naar Google; mee gaan alleen id's, aantallen en de tijd.
if (!$('Stand').isExecuted) return [];
const v = $('Stand').first().json; if (v.mcp_stand !== 'mee') return [];
const F = { mail_zoeken: 'Formatteer mails', mail_lezen: 'Formatteer mail', mail_gesprek: 'Formatteer gesprek' }[v.actie], a = $(F).first().json || {};
if (a.druk || a.fout) return [];   // de gewone weg had zelf geen antwoord: niets om mee te vergelijken
const l = a.mails || a.berichten || [];
return [{ json: { mcp: { stand: 'mee', actie: v.actie, herkomst: v.herkomst, query: v.query, max: v.max, id: v.mail_id, draad: v.ml_draad, max_ms: 60000,
  gewoon: { ms: Date.now() - v.t0, lengte: String(a.tekst || '').trim().length, ids: l.map(m => m.id), concepten: l.filter(m => (m.labels || []).includes('DRAFT')).map(m => m.id) } } } }];
