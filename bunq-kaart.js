'use strict';
/*
 * bunq-kaart.js — de betaalkaart van Socev bij bunq (wv4877, 22-12-2026; Davids Ja met vingerafdruk 22-12 06:56, registerrij
 * socev-betaalkaart). Ontwerp: vault 01_Ontwikkeling/Socev betaalt met eigen bunq-kaart - ontwerp (16-12-2026).md.
 *
 * WAAROM. De kaart staat in rust op limiet 0; de pod zet hem voor één betaling op het bedrag van die betaling en daarna terug.
 * Dan is de bank zelf de grens en zijn uitgelekte kaartgegevens niets waard.
 *
 * LET OP: ENIG SCHRIJFPAD NAAR BUNQ. De bunq-sleutel kan alles, ook overboeken. Dit bestand kent één schrijfverzoek:
 *   PUT /v1/user/{eigen id}/card/{kaart} met precies {card_limit: {value: "0.00".."100.00", currency: "EUR"}}
 * en alleen op de kaart die op dat moment (vers gelezen) (a) eindigt op de vier cijfers uit de kluis, (b) als enige rekening de
 * rekening "Socev betalen" heeft, (c) geen reserverekening heeft en (d) bruikbaar is (zie bruikbaar()). Al het andere weigert. Lezen gaat via bunq-lezer.js.
 * De CI-build bewaakt dat (test/bunq-kaart-poort.sh).
 *
 * GEBRUIK (kindproces van server-delen/betaalkaart.js): node bunq-kaart.js <stand|limiet|posten>, invoer als JSON op stdin:
 *   {bunq_sleutel, bunq_sessie?, laatste4, bedrag?, sinds?}. Uitvoer: één regel JSON; nooit een sleutel, kaartnummer of CVC.
 */
const path = require('path');
const crypto = require('crypto');
const L = require(path.join(__dirname, 'bunq-lezer.js'));

const REKENING = 'Socev betalen';
const MAX_EUR = 100;
class KaartFout extends Error { constructor(reden, tekst) { super(tekst); this.reden = reden; } }

function limietPad(userId, kaartId) {
  if (!/^\d{1,15}$/.test(String(userId)) || !/^\d{1,15}$/.test(String(kaartId))) throw new KaartFout('weigering', 'ongeldig kaart- of gebruikers-id');
  return '/v1/user/' + userId + '/card/' + kaartId;
}
function limietBody(bedrag) {
  const c = Math.round(Number(bedrag) * 100);
  if (typeof bedrag !== 'number' || !isFinite(bedrag) || Math.abs(c - bedrag * 100) > 1e-6 || c < 0 || c > MAX_EUR * 100) throw new KaartFout('weigering', 'limiet moet tussen 0 en ' + MAX_EUR + ' euro liggen');
  return JSON.stringify({ card_limit: { value: (c / 100).toFixed(2), currency: 'EUR' } });
}
async function zetLimiet(ctx, kaart, bedrag) {
  const url = L.BASIS + limietPad(ctx.staat.user_id, kaart.id), data = limietBody(bedrag);
  const h = L.kop(ctx.sessie.token);
  h['Content-Type'] = 'application/json';
  h['X-Bunq-Client-Signature'] = crypto.sign('RSA-SHA256', Buffer.from(data), { key: ctx.privSleutel, padding: crypto.constants.RSA_PKCS1_PADDING }).toString('base64');
  let r;
  try { r = await fetch(url, { method: 'PUT', headers: h, body: data, redirect: 'manual', signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new KaartFout('storing', 'bunq onbereikbaar bij het zetten van de limiet'); }
  const ruw = Buffer.from(await r.arrayBuffer());
  if (!r.ok) {
    let desc = '';
    try { desc = (JSON.parse(ruw.toString('utf8')).Error || []).map(function (x) { return x.error_description; }).join('; '); } catch (e) {}
    throw new KaartFout(r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 429 ? 'limiet_geweigerd' : 'storing', 'bunq weigert de limiet (HTTP ' + r.status + '): ' + String(desc).replace(/\d{6,}/g, '#').slice(0, 160));
  }
  if (!L.handtekeningOk(ctx, r.headers, ruw)) throw new KaartFout('handtekening', 'antwoord zonder geldige bunq-handtekening');
}

// Een digitale kaart (order_status VIRTUAL_DELIVERY) staat bij bunq altijd op DEACTIVATED: "ACTIVE" hoort bij het activeren van een
// plastic kaart. Gemeten 22-12-2026 (wv4959): alle 9 lopende digitale kaarten DEACTIVATED, ook de net gemaakte (sinds het maken
// ongewijzigd) en een die op 19-12 nog betaalde. Tijdelijk geblokkeerd in de app is zo niet te zien; dan weigert de bank de betaling.
function bruikbaar(k) { return k.status === 'ACTIVE' || (k.status === 'DEACTIVATED' && k.order_status === 'VIRTUAL_DELIVERY'); }

// De ene kaart en de ene rekening, vers uit bunq. problemen = in gewone taal wat er nog niet klopt (leeg = klaar voor gebruik).
async function stand(ctx, laatste4) {
  if (!/^\d{4}$/.test(String(laatste4))) throw new KaartFout('weigering', 'laatste vier cijfers ontbreken');
  const rek = (await L.rekeningen(ctx)).rekeningen.filter(function (r) { return r.status === 'ACTIVE' && String(r.naam || '').trim().toLowerCase() === REKENING.toLowerCase(); });
  const kn = (await L.kaarten(ctx)).filter(function (k) { return k.laatste4.indexOf(String(laatste4)) >= 0 && ['CANCELLED', 'LOST', 'STOLEN', 'EXPIRED'].indexOf(k.status) < 0; });
  const problemen = [], r = rek.length === 1 ? rek[0] : null;
  if (!rek.length) problemen.push('er is geen actieve rekening met de naam "' + REKENING + '"');
  if (rek.length > 1) problemen.push('er zijn meer rekeningen met de naam "' + REKENING + '"');
  if (r && (r.soort !== 'lopend' || r.valuta !== 'EUR')) problemen.push('de rekening "' + REKENING + '" is geen gewone eurorekening');
  if (!kn.length) problemen.push('geen kaart gevonden die eindigt op de cijfers uit de Sleutelbos');
  const passend = r ? kn.filter(function (k) { return k.rekeningen.length > 0 && k.rekeningen.every(function (i) { return i === r.id; }); }) : [];
  const k = passend.length === 1 ? passend[0] : null;
  if (r && kn.length && !passend.length) problemen.push('de kaart hangt niet (alleen) aan de rekening "' + REKENING + '"');
  if (passend.length > 1) problemen.push('meer dan één kaart met deze cijfers op de rekening');
  if (k && k.reserve_rekening) problemen.push('de kaart heeft een reserverekening; die moet eraf, anders is het saldo geen grens');
  if (k && !bruikbaar(k)) problemen.push('de kaart is niet actief');
  return { rekening: r, kaart: k, problemen: problemen };
}
function toon(s) {
  return { problemen: s.problemen, kaart: s.kaart ? { status: s.kaart.status, limiet: s.kaart.limiet, soort: s.kaart.soort, naam: s.kaart.naam } : null,
    rekening: s.rekening ? { saldo: s.rekening.saldo, valuta: s.rekening.valuta } : null };
}
async function main(opdracht, inv) {
  const ctx = L.context(process.env.BANK_DIR || '/opt/data/bank', inv);
  if (!ctx) throw new KaartFout('staat', 'bunq is niet ingericht');
  let uit;
  try {
    const s = await stand(ctx, inv.laatste4);
    if (opdracht === 'stand') uit = Object.assign({ ok: true }, toon(s));
    else if (opdracht === 'limiet') {
      limietBody(inv.bedrag);   // eerst de vorm, dan pas de bank
      if (s.problemen.length || !s.kaart) throw new KaartFout('kaart', 'kaart niet in orde: ' + s.problemen.join('; '));
      if (s.kaart.limiet !== inv.bedrag) await zetLimiet(ctx, s.kaart, inv.bedrag);
      const na = await stand(ctx, inv.laatste4);   // teruglezen telt, niet het antwoord op het verzoek
      if (!na.kaart || na.kaart.limiet !== inv.bedrag) throw new KaartFout('niet_bevestigd', 'de limiet staat na het zetten niet op het gevraagde bedrag');
      uit = Object.assign({ ok: true }, toon(na));
    } else if (opdracht === 'posten') {
      if (!s.rekening) throw new KaartFout('kaart', s.problemen.join('; '));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(inv.sinds))) throw new KaartFout('weigering', 'sinds: JJJJ-MM-DD');
      const t = await L.transacties(ctx, s.rekening.id, inv.sinds);
      if (t.fout || t.afgekapt) throw new KaartFout('storing', 'transactielijst niet volledig');
      uit = Object.assign({ ok: true }, toon(s), { posten: t.posten.map(function (p) {
        return { id: String(p.id), tijd: String(p.created || '').replace(' ', 'T').slice(0, 19) + 'Z', bedrag: Number(p.amount && p.amount.value), valuta: p.amount && p.amount.currency,
          soort: String(p.type || '').slice(0, 30), bij: String((p.counterparty_alias && p.counterparty_alias.display_name) || p.description || '').replace(/[\r\n]+/g, ' ').slice(0, 80) };
      }) });
    } else throw new KaartFout('weigering', 'onbekende opdracht');
  } catch (e) {
    const bekend = e instanceof KaartFout || e instanceof L.BunqFout || e instanceof L.BunqWeigering;
    uit = { ok: false, reden: (bekend && e.reden) || (e instanceof L.BunqWeigering ? 'weigering' : 'fout'), fout: bekend ? String(e.tekst || e.message).slice(0, 220) : 'interne fout (' + String(e && e.name || 'Error') + ')' };
  }
  if (ctx.nieuweSessie) uit._bunq_sessie = ctx.nieuweSessie;
  return uit;
}
if (require.main === module) {
  let buf = '';
  process.stdin.on('data', function (d) { buf += d; });
  process.stdin.on('end', function () {
    let inv = null;
    try { inv = JSON.parse(buf); } catch (e) { inv = null; }
    if (!inv || typeof inv !== 'object') { process.stdout.write(JSON.stringify({ ok: false, reden: 'invoer', fout: 'geen invoer' }) + '\n'); process.exitCode = 1; return; }
    main(String(process.argv[2] || ''), inv).then(function (u) { process.stdout.write(JSON.stringify(u) + '\n'); process.exitCode = u.ok ? 0 : 1; },
      function (e) { process.stdout.write(JSON.stringify({ ok: false, reden: 'staat', fout: String(e && e.message || e).slice(0, 200) }) + '\n'); process.exitCode = 1; });
  });
}
module.exports = { main, stand, limietPad, limietBody, REKENING, MAX_EUR, KaartFout };
