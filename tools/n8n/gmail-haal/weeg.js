// De teller (databank, mk_gmail_budget) zegt wanneer deze portie mag. Teller onbereikbaar: niet wachten (lezen gaat voor), Google zelf blijft de grens.
const s = $('Portie').first(0, $runIndex).json;
const r = $input.first().json || {};
const weg = typeof r.ok !== 'boolean' || !Number.isFinite(Number(r.wacht_ms));
if (weg) console.log('Gmail-haal: teller onbereikbaar');
const wacht_ms = weg ? s.pauze_ms : Number(r.wacht_ms);
const druk = !weg && r.ok === false, alleen_tellen = !s.verzoeken[0].pad;
if (alleen_tellen && !druk) s.open = s.open.filter(i => !s.portie.includes(i));   // geboekt = klaar
return [{ json: { ...s, teller_weg: weg, druk, wacht_s: Math.ceil(wacht_ms / 100) / 10, druk_s: Math.ceil(wacht_ms / 1000), alleen_tellen } }];
