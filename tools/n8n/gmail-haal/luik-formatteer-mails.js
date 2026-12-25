const TZ = 'Europe/Amsterdam';
// 6-9-2026 (mailtijden-UTC): `datum` blijft ongewijzigd (UTC), zodat bestaande lezers niet breken.
// `datum_lokaal` is hetzelfde tijdstip in Europe/Amsterdam met expliciete offset en `dag_lokaal`
// is de lokale kalenderdag. Luxon volgt de zomertijd vanzelf; geen hardcoded +2 uur.
const naarLokaal = (iso) => {
  if (!iso) return '';
  const d = DateTime.fromISO(String(iso), { zone: 'utc' });
  if (!d.isValid) return '';
  const l = d.setZone(TZ);
  return l.isValid ? l.toISO({ suppressMilliseconds: true }) : '';
};
// wv5161 (25-12-2026): lijst en koppen komen van AI - Gmail-haal, rechtstreeks uit de Gmail-API. wv5110: cc, bcc en antwoord_aan altijd meegeven; leeg = de mail heeft hem niet.
const v = $('Valideer verzoek').first().json;
const lijst = $('Zoeklijst').first().json || {};
const det = $('Koppen halen').isExecuted ? $('Koppen halen').all().map(i => i.json || {}) : [];
const fout = (x) => !x ? '' : x.error ? String((x.error && x.error.message) || x.error) : '';
// Limiet bereikt en het geduld op: dat is geen "niets gevonden". Geen veld mails; de vrager krijgt HTTP 429.
const druk = [lijst, ...det].map(x => x.error).find(e => e && e.druk);
if (druk) return [{ json: { query: v.query, druk: true, wacht_s: druk.wacht_s, fout: druk.message + ' (dit is niet "niets gevonden")', melding: druk.message } }];
const lab = new Map((Array.isArray((det[0] || {}).labels) ? det[0].labels : []).map(l => [String(l.id), String(l.name || l.id)]));
const kop = (m, n) => { const h = ((m.payload || {}).headers || []).find(x => String(x.name || '').toLowerCase() === n); return h ? String(h.value || '') : ''; };
// Gmail geeft het fragment met HTML-tekens (&#39;, &lt;); de oude Gmail-knoop zette die om, dus dat blijft zo
const plat = (s) => String(s || '').replace(/&#(\d{1,6});/g, (x, n) => { try { return String.fromCodePoint(Number(n)); } catch (e) { return x; } }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const labels = (l) => { const s = new Set((l || []).map(String)); return [...lab].filter(([id]) => s.delete(id)).map(([, n]) => n).concat([...s]); };   // volgorde van de labellijst, zoals voorheen
const ids = Array.isArray(lijst.messages) ? lijst.messages : [];
const stukken = det.slice(1);
const mails = stukken.filter(m => m.id && !m.error).map(m => {
  const ms = m.internalDate ? Number(m.internalDate) : NaN;
  const utc = Number.isFinite(ms) ? new Date(ms).toISOString() : '';
  const lok = naarLokaal(utc);
  return {
    id: m.id,
    thread_id: m.threadId || '',
    datum: utc,
    datum_lokaal: lok,
    dag_lokaal: lok.slice(0, 10),
    van: kop(m, 'from'),
    aan: kop(m, 'to'),
    cc: kop(m, 'cc'),
    bcc: kop(m, 'bcc'),
    antwoord_aan: kop(m, 'reply-to'),
    onderwerp: kop(m, 'subject'),
    snippet: plat(m.snippet).slice(0, 250),
    labels: labels(m.labelIds)
  };
});
const resp = { query: v.query, aantal: mails.length, mails: mails };
// BLIND (wv3415, actieplan Fable 19-11 B34): een leesfout staat ook in `fout` (de wachterskills lezen `fout`, niet `melding`).
// `melding` blijft voor de bestaande lezers (pod: facturen-koerier, boekstuk). Een mail die tussen zoeken en halen verdween (404) telt ook als deels.
const zoekFout = fout(lijst) || (ids.length && !stukken.length ? fout(det[0]) || 'koppen niet gelezen' : '');
const mis = stukken.find(m => m.error);
if (zoekFout) { resp.melding = 'fout bij zoeken: ' + zoekFout; resp.fout = 'mail_zoeken mislukt: ' + zoekFout.slice(0, 200); }
else if (mis || stukken.length < ids.length) { const t = mis ? fout(mis) : 'niet alle koppen gelezen'; resp.melding = 'deels mislukt: ' + t; resp.fout = 'mail_zoeken deels mislukt: ' + t.slice(0, 200); }
return [{ json: resp }];
