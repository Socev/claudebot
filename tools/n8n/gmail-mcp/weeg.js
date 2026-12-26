// Mag het van de teller? Budget op = zeggen tot wanneer, nooit stil langs een andere weg. Teller onbereikbaar: niet gokken, ook dat zeggen.
const s = $('Stap').first(0, $runIndex).json, r = $input.first().json || {};
const vol = (melding, wacht_s, meer) => [{ json: { ...s, mag: false, antwoord: { druk: true, wacht_s, fout: melding + ' (dit is niet "niets gevonden")', melding, weg: 'google', ...meer } } }];
if (s.kan_niet) return [{ json: { ...s, mag: false, antwoord: { fout: s.actie + ' mislukt: ' + s.kan_niet, melding: s.kan_niet, niet_mogelijk: true, weg: 'google' } } }];
if (typeof r.ok !== 'boolean') return vol('De teller voor Googles mailtoegang is even onbereikbaar; probeer het over een minuut opnieuw', 60);
if (r.ok) return [{ json: { ...s, mag: true, rij: r.id, wacht_s: Math.ceil((Number(r.wacht_ms) || 0) / 100) / 10 } }];
if (r.reden === 'uit') return vol('De mailtoegang is net omgezet; probeer het meteen opnieuw', 1);
const wacht = Math.max(1, Math.ceil((Number(r.wacht_ms) || 60000) / 1000));
if (r.reden !== 'dag') return vol('Gmail is even druk; over ' + wacht + ' s opnieuw', wacht);
const op = DateTime.fromISO(String(r.tot), { zone: 'Europe/Amsterdam' }), uur = op.toFormat('HH:mm');
return vol(r.deel === 'gesprek' ? 'Ik mag vandaag van Google niet meer in je mail zoeken; vanaf ' + uur + ' kan het weer'
  : 'Het dagbudget van Googles mailtoegang voor achtergrondwerk is op tot ' + uur + '; de rest is voor gesprekken met David. Stop met mail lezen en ga na ' + uur + ' verder', wacht, { dagbudget_op: true, tot: op.toISO() });
