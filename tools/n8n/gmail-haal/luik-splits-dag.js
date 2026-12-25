// wv3091 / wv5161: filters, labelnamen en van elk bericht uit messages.list de koppen, samen in één opdracht voor AI - Gmail-haal
const v = $('Valideer verzoek').first().json;
const j = $input.first().json || {};
const m = !j.error && Array.isArray(j.messages) ? j.messages : [];
const K = '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Delivered-To&metadataHeaders=Subject';
return [{ json: { gm: { ...v.gm, max_ms: Math.max(0, v.gm_tot - Date.now()), verzoeken: [{ pad: 'settings/filters', kost: 1 }, { pad: 'labels', kost: 1 }]
  .concat(m.map(x => ({ pad: 'messages/' + String((x || {}).id || '') + K, kost: 20 }))) } } }];
