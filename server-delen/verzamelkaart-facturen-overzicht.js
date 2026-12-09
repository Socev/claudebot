'use strict';
// server-delen/verzamelkaart-facturen-overzicht.js — uit server.js geknipt (regels 22791–22858 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { SERVER_ECHT, appSbRpc, appStaat, facturenOpen, facturenRoutes, fs, logError, path, rolPrimair, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): bankNuKort, nu
// ── wv1705 (OVIS M3a): verzamelkaart Facturen in Overzicht ──
// facturen-kaart.js (puur) beslist; hier alleen de I/O. Eén kaart per dag "Facturen — N facturen beoordelen" (sleutel facturen-JJJJ-MM-DD,
// herkomst.module facturen + doel), bijgewerkt na elke Facturen-ronde (n8n, elk uur) en kort na een schrijvende Facturen-route in de app,
// dicht bij 0. Alleen in de echte pod op de primaire kant met de Facturen-database; uitzetten: FACTUREN_KAART=uit. Een fout = logregel, de
// volgende ronde probeert opnieuw. De Voor jou-ronde laat deze kaart met rust (herkomst.module zonder wv/register/todoist).
const facturenKaartMod = (function () {
  const p = path.join(__dirname, 'facturen-kaart.js');
  if (!fs.existsSync(p)) return null;
  try { return require(p); } catch (e) { logError('facturen-kaart', e); return null; }
})();
const facturenKaartStaat = { bezig: false, opnieuw: false, timer: null, vorige: null, laatste: null };
// /health.facturen.kaart; nooit een fout in /health (ook niet als het Facturen-blok los in een toets-vm draait)
function facturenKaartInfo() { try { return facturenKaartAan() ? (facturenKaartStaat.laatste || { aan: true }) : { aan: false }; } catch (e) { return undefined; } }
function facturenKaartAan() { return !!(facturenKaartMod && facturenRoutes && SERVER_ECHT && rolPrimair() && process.env.FACTUREN_KAART !== 'uit'); }
// wv4697 (systeemreview 8-12, punt A2): tellerkaarten (Facturen "N beoordelen", Intake "N wachten") niet meer als Voor jou-kaart; het getal
// staat op de tegel Facturen en het puntje op de tab Intake. Terug naar de dagkaarten: bestand /opt/data/tellerkaarten-aan (geen uitrol nodig).
const TELLERKAART_AAN_PAD = process.env.TELLERKAART_AAN_PAD || '/opt/data/tellerkaarten-aan';
function tellerKaartenAan() { try { return fs.existsSync(TELLERKAART_AAN_PAD); } catch (e) { return false; } }
function facturenKaartPlan(ms) {
  if (!facturenKaartAan() || facturenKaartStaat.timer) return;
  facturenKaartStaat.timer = setTimeout(function () { facturenKaartStaat.timer = null; facturenKaartRonde().catch(function (e) { logError('facturen-kaart', e); }); }, ms || 0);
}
async function facturenKaartRonde() {
  if (!facturenKaartAan()) return null;
  if (facturenKaartStaat.bezig) { facturenKaartStaat.opnieuw = true; return null; }
  const fdb = facturenOpen();
  if (!fdb) return null;
  facturenKaartStaat.bezig = true;
  try {
    const n = facturenKaartMod.teBeoordelen(fdb);
    const j = await appSbRpc('mk_voor_jou_lijst', { p_alles: false });   // open/later + 7 dagen gesloten: de kaart van vandaag valt er altijd onder (review #7)
    const punten = ((j && j.punten) || []).map(function (p) { return { sleutel: p.sleutel, status: p.status, gesloten_door: p.gesloten_door }; });
    const tegel = typeof facturenKaartMod.opruimen === 'function' && !tellerKaartenAan();   // wv4697: getal op de tegel, geen dagkaart
    const uit = await facturenKaartMod[tegel ? 'opruimen' : 'bijwerken']({ datum: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }), n: n, nuKort: S.bankNuKort(),
      punten: punten, vorige: facturenKaartStaat.vorige }, {
      zet: async function (p) { const r = await appSbRpc('mk_voor_jou_zet', { p: p }); if (!r || !r.sleutel) throw new Error('Voor jou-kaart niet gezet'); facturenKaartStaat.vorige = { sleutel: p.sleutel, n: n }; },
      status: function (sleutel, van, naar, x) {
        return appSbRpc('mk_voor_jou_status', { p_sleutel: sleutel, p_van: van, p_naar: naar, p_door: 'agent', p_bewijs: x.bewijs || null,
          p_samengevoegd_in: x.samengevoegd_in || null, p_reden: x.reden || 'facturen-kaart' });
      } });
    if (uit.gezet || uit.heropend || uit.samengevoegd.length || uit.gesloten.length) appStaat.vjCache = null;
    if (n === 0 || uit.gesloten.length) facturenKaartStaat.vorige = null;
    facturenKaartStaat.laatste = { op: new Date().toISOString(), n: n, gezet: uit.gezet, gesloten: uit.gesloten.length, fouten: uit.fouten.length, tegel: tegel || undefined };
    if (uit.fouten.length) logError('facturen-kaart', new Error(uit.fouten.join('; ').slice(0, 200)));
    // wv1917: vangnet niet betaald — één kaart per factuur 7 dagen na de vervaldatum zonder gekoppelde betaling (facturen-kaart.js beslist)
    if (typeof facturenKaartMod.onbetaaldPlan === 'function' && Date.now() - (facturenKaartStaat.onbetaaldOp || 0) > 30 * 60000) {
      facturenKaartStaat.onbetaaldOp = Date.now();   // hooguit eens per half uur (de ronde loopt ook na elke schrijvende Facturen-route)
      try {
        const alle = await appSbRpc('mk_voor_jou_lijst', { p_alles: true });
        const plan = facturenKaartMod.onbetaaldPlan({ rijen: facturenKaartMod.onbetaald(fdb), incasso: typeof facturenKaartMod.incassoIds === 'function' ? facturenKaartMod.incassoIds(fdb) : null, vandaag: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }),
          nuKort: S.bankNuKort(), punten: ((alle && alle.punten) || []).map(function (p) { return { sleutel: p.sleutel, status: p.status }; }) });
        const ob = { gezet: 0, dicht: 0, wacht_op_bank: plan.wacht_op_bank, wacht_op_kaart: plan.wacht_op_kaart || 0, fouten: 0 };
        for (const k of plan.zet) { try { const r = await appSbRpc('mk_voor_jou_zet', { p: k }); if (r && r.sleutel) ob.gezet++; else ob.fouten++; } catch (e) { ob.fouten++; logError('facturen-onbetaald', e); } }
        for (const d of plan.dicht) {
          try { await appSbRpc('mk_voor_jou_status', { p_sleutel: d.sleutel, p_van: d.van, p_naar: 'gedaan', p_door: 'agent', p_bewijs: d.bewijs, p_reden: d.reden || 'facturen-onbetaald: betaling gekoppeld of niet meer open' }); ob.dicht++; }
          catch (e) { ob.fouten++; logError('facturen-onbetaald', e); }
        }
        if (ob.gezet || ob.dicht) appStaat.vjCache = null;
        if (ob.gezet || ob.dicht || ob.fouten) schrijfLog(S.nu() + ' facturen-onbetaald ' + velden(ob));
        facturenKaartStaat.laatste.onbetaald = ob;
      } catch (e) { logError('facturen-onbetaald', e); }
    }
    return uit;
  } finally {
    facturenKaartStaat.bezig = false;
    if (facturenKaartStaat.opnieuw) { facturenKaartStaat.opnieuw = false; facturenKaartPlan(1000); }
  }
}
  return { facturenKaartInfo, facturenKaartPlan, tellerKaartenAan };
};
