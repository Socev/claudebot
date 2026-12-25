// wv5161: van elke gevonden mail alleen de kop (20 eenheden in plaats van 60 + 20), plus één keer de labelnamen. Geen treffers of een fout: geen gm.
const v = $('Valideer verzoek').first().json;
const j = $input.first().json || {};
const ids = !j.error && Array.isArray(j.messages) ? j.messages.map(m => String((m || {}).id || '')).filter(Boolean).slice(0, v.max) : [];
if (!ids.length) return [{ json: { error: j.error || null } }];
const K = ['From', 'To', 'Cc', 'Bcc', 'Subject', 'Reply-To'].map(k => '&metadataHeaders=' + k).join('');
return [{ json: { gm: { ...v.gm, max_ms: Math.max(0, v.gm_tot - Date.now()), verzoeken: [{ pad: 'labels', kost: 1 }].concat(ids.map(id => ({ pad: 'messages/' + id + '?format=metadata' + K, kost: 20 }))) } } }];
