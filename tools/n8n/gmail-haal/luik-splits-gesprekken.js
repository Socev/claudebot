// wv3077 / wv5161: de labelnamen, de INBOX-teller en van elk gesprek uit threads.list de koppen, samen in één opdracht voor AI - Gmail-haal
const v = $('Valideer verzoek').first().json;
const j = $input.first().json || {};
const t = !j.error && Array.isArray(j.threads) ? j.threads : [];
const K = '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject';
return [{ json: { gm: { ...v.gm, max_ms: Math.max(0, v.gm_tot - Date.now()), verzoeken: [{ pad: 'labels', kost: 1 }, { pad: 'labels/INBOX', kost: 1 }]
  .concat(t.map(x => ({ pad: 'threads/' + String((x || {}).id || '') + K, kost: 40 }))) } } }];
