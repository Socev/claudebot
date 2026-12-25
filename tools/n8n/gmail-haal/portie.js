// Volgende portie: hooguit 1.000 eenheden, zodat een grote vraag (dagcontrole) niet alles in één keer pakt.
const s = $input.first().json;
// Alleen tellen gaat in porties van 2.500 (alles wat er in één minuut past): de vrager haalt daarna zelf op en houdt zijn eigen vraag onder die 2.500.
const portie = []; let kost = 0; const max = s.verzoeken[0].pad ? 1000 : 2500;
for (const i of s.open) { const k = s.verzoeken[i].kost; if (portie.length && kost + k > max) break; portie.push(i); kost += k; }
const rest = Math.max(0, s.max_ms - (Date.now() - s.start));
return [{ json: { ...s, portie, kost, rest_ms: rest } }];
