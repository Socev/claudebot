// Wat kwam er terug? Limiet (429, of 403 met een limietreden): wachten en opnieuw. Storing (5xx, verbinding weg) of 403 zonder bekende reden:
// nog één of twee keer. Al het andere is een antwoord (404 = bestaat niet). Nooit een lege lijst van een weigering maken.
const s = JSON.parse(JSON.stringify($('Weeg').first(0, $runIndex).json));
const ant = $input.all().map(x => x.json || {});
const reden = (b) => { const e = (b && b.error) || {}; const l = Array.isArray(e.errors) ? e.errors[0] || {} : {}; return String(l.reason || e.status || '').slice(0, 60); };
const tekst = (b) => { const e = b && b.error; return String((e && e.message) || (typeof e === 'string' ? e : '') || '').slice(0, 200); };
const LIMIET = /^(rateLimitExceeded|userRateLimitExceeded|quotaExceeded|concurrentLimitExceeded|RESOURCE_EXHAUSTED)$/i;
const LIMIET_TEKST = /rate limit|too many|quota exceeded|quota metric/i;
const over = []; let limiet = false;
s.portie.forEach((i, pos) => {
  const r = ant[pos] || { error: 'geen antwoord' };
  const st = Number(r.statusCode) || 0, b = r.body;
  if (st === 200 && b && typeof b === 'object') { s.klaar[i] = [$runIndex, pos]; delete s.mis[i]; return; }
  const w = st ? reden(b) : 'verbinding', t = st ? tekst(b) : tekst(r);
  s.pog[i] = (s.pog[i] || 0) + 1;
  s.mis[i] = { status: st, reden: w, message: t || (st ? 'HTTP ' + st : 'geen verbinding met Gmail') };
  if (st === 429 || (st === 403 && (LIMIET.test(w) || LIMIET_TEKST.test(t)))) { limiet = true; s.weigering = st + ' ' + (w || t); s.mis[i].druk = true; over.push(i); }
  else if ((st === 0 || st >= 500) && s.pog[i] <= 2) over.push(i);
  else if (st === 403 && s.pog[i] <= 1) { s.weigering = st + ' ' + (w || t); over.push(i); }
});
const gedaan = new Set(s.portie);
s.open = over.concat(s.open.filter(i => !gedaan.has(i)));
if (limiet) s.geweigerd++;
s.pauze_ms = !over.length ? 0 : limiet ? [5000, 15000, 30000, 30000][Math.min(3, s.geweigerd - 1)] + Math.floor(Math.random() * 2000) : 1000;
if (!over.length) s.weigering = '';
const rest = s.max_ms - (Date.now() - s.start);
s.op = limiet && (s.geweigerd > 4 || s.pauze_ms > rest);   // geduld op: de vrager hoort dat Gmail druk is
if (s.op) s.druk_s = Math.ceil(s.pauze_ms / 1000);
return [{ json: s }];
