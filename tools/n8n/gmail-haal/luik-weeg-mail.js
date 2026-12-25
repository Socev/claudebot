// wv5161: de Gmail-knoop (volle mail, met bijlagen) geeft bij een weigering alleen "Forbidden", zonder reden. Daarom bij een fout een kleine proefvraag via
// AI - Gmail-haal: die kent de reden, wacht zo nodig, en telt de herhaling mee (20 + 60). Hooguit twee keer.
const v = $('Valideer verzoek').first().json;
const i = $input.first();
const e = (i.json || {}).error;
if (!e) return [i];
if ((e && e.druk) || $runIndex >= 2) return [{ json: { error: e } }];
return [{ json: { error: e, proef: true, gm: { ...v.gm, max_ms: Math.max(0, v.gm_tot - Date.now()), verzoeken: [{ pad: 'messages/' + encodeURIComponent(v.mail_id) + '?format=minimal', kost: 80 }] } } }];
