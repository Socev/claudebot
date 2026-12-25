const s = $input.first().json;
const knoop = s.postvak === 'doktersmaten' ? 'Gmail Doktersmaten' : 'Gmail privé';
const wacht_s = Math.max(1, Math.min(600, Number(s.druk_s) || 60));
return s.verzoeken.map((v, i) => {
  if (s.klaar[i]) return { json: $(knoop).all(0, s.klaar[i][0])[s.klaar[i][1]].json.body };
  if (!v.pad && !(s.druk && s.open.includes(i))) return { json: { ok: true } };
  const m = s.mis[i] || {};
  if (s.open.includes(i) && (s.druk || s.op || m.druk)) return { json: { error: { message: 'Gmail is even druk' + (s.weigering ? ' (' + s.weigering + ')' : ' (eigen teller)') + '; over ' + wacht_s + ' s opnieuw', status: m.status || 0, reden: s.weigering || 'eigen teller', druk: true, wacht_s } } };
  return { json: { error: { message: (m.message || 'niet opgehaald') + (m.reden && m.reden !== 'verbinding' ? ' [' + m.status + ' ' + m.reden + ']' : ''), status: m.status || 0, reden: m.reden || '' } } };
});
