// Eén ronde: wat kost het, en hoelang mag het nog duren?
const s = $input.first().json, som = (i) => s.vragen.reduce((n, v) => n + v.kost[i], 0);
return [{ json: { ...s, verzoeken: som(0), eenheden: som(1), rest_ms: Math.max(0, s.tot - Date.now()) } }];
