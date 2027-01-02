'use strict';
// server-delen/kaarten-overzicht-haak-davids.js — uit server.js geknipt (regels 26645–26719 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { OVIS_MOD, appSbRpc, appStaat, appVastJaDicht, appVjFnv, berichtIntern, crypto, logError, ovis, ovisAms, ovisBoxRij, ovisStaatLees, ovisStaatZet, potVzEerste, schrijfLog, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wv1253: kaarten in Overzicht en de haak op Davids knop (ontwerp + Fable-review vooraf: mk-scripts/wv1253/ontwerp.md) ──
// De lijst op een kaart wordt door de databank bevroren (public.ovis_kaart_zet → secondbrain.ovis_kaart + machinekamer.voor_jou); Davids
// Ja/Nee/Anders gaat via public.ovis_handvat_activeer, de enige plek waar ovis.activeer = ja. Schakelaar: OVIS_KAARTEN=uit (env) of
// kaarten_uit: true in staat.json. Terugrol naar een pod zonder dit blok: een Ja op een open intake-kaart doet dan niets; de nieuwe pod
// sluit zo'n kaart na een uur als weg en de punten komen op een volgende kaart terug.
function ovisKaartenAan() { return !!(ovis && OVIS_MOD && typeof OVIS_MOD.plan === 'function' && process.env.OVIS_KAARTEN !== 'uit' && ovisStaatLees().kaarten_uit !== true); }
function ovisKaartHerkomst(p) {
  const h = p && p.herkomst && typeof p.herkomst === 'object' ? p.herkomst : null;
  return !!(OVIS_MOD && OVIS_MOD.KAART_SLEUTEL_RE && h && h.module === 'intake' && h.ovis && typeof h.ovis === 'object' && h.ovis.kaart === p.sleutel && OVIS_MOD.KAART_SLEUTEL_RE.test(String(p.sleutel || '')));
}
async function ovisKaartenZet(soorten) {
  if (!ovisKaartenAan()) return null;
  const r = await ovis.kaarten({ soorten: soorten, vraagId: function (sl) { return appVjFnv('voorjou:' + sl + ':kaart'); },   // = appVjKaartSleutel zonder registerrij
    potEerste: typeof potVzEerste === 'function' ? potVzEerste() : null });   // wv1763: vastzetkaart voor het eerste factuuradres van een POT-praktijk
  if (r.gezet.length || r.weg || r.fouten.length) {
    appStaat.vjCache = null;
    ovisStaatZet({ kaarten: { t: new Date().toISOString(), gezet: r.gezet, weg: r.weg, fouten: r.fouten.length, eerste_fout: r.fouten.length ? String(r.fouten[0].fout).slice(0, 120) : null } });
  }
  if (r.fouten.length) logError('ovis-kaarten', new Error(r.fouten.map(function (x) { return x.sleutel + ': ' + x.fout; }).join('; ').slice(0, 300)));
  // Fable diffreview #4: een druk die nooit in de databank kwam (herstart, drie mislukte pogingen) → David en de box horen het
  (r.verloren || []).forEach(function (sl) {
    const feit = !!(OVIS_MOD.FEIT_SLEUTEL_RE && OVIS_MOD.FEIT_SLEUTEL_RE.test(sl));   // wv1789
    ovisBericht(/^intake-biblio-/.test(sl) ? 'biblio' : 'bundel', sl, 'Een keuze die je op een kaart over ' + (feit ? 'feiten uit je aantekeningen' : 'herkenningskenmerken') + ' gaf, is niet vastgelegd. Er is niets vastgezet; de punten komen op een volgende kaart terug.', 'normaal');
    const t = ovisAms();
    ovisBoxRij('\n## [ovis] ' + t.klok + ' — Davids druk op ' + sl + ' niet verwerkt (automatisch, wv1253)\n- status: open\n- van: pod (OVIS-kaarten)\n' +
      '- gemeten: de kaart staat dicht (David drukte), maar secondbrain.ovis_kaart bleef open; na 1 uur gesloten als weg.\n' +
      '- gevolg als er niets gebeurt: de punten komen op een volgende kaart terug; David hoorde het in de app.\n- voorstel: logregels ovis-knop en ovis_handvat_activeer nalopen.\n');
  });
  return r;
}
// Eén RPC met herkansing bij een netwerk- of serverfout (niet bij een weigering: die is definitief). Klaar(r): r van de databank, of
// { fout_pod: true } na de laatste poging.
function ovisActiveerPoging(body, poging, klaar) {
  appSbRpc('ovis_handvat_activeer', body).then(klaar, function (e) {
    const m = String(e && e.message || e);
    if (/http 4\d\d/.test(m) || poging >= 3) { logError('ovis-knop', new Error(m.slice(0, 160))); return klaar({ fout_pod: true, fout: m.slice(0, 160) }); }
    setTimeout(function () { ovisActiveerPoging(body, poging + 1, klaar); }, [30000, 120000, 300000][poging]).unref();
  });
}
function ovisBericht(soort, sleutel, tekst, klasse) {
  berichtIntern({ kanaal: soort === 'biblio' ? 'machinekamer' : 'hoofd', bron: 'ovis', klasse: klasse || 'normaal', sleutel: 'ovis-' + crypto.createHash('sha256').update(sleutel + '|' + tekst).digest('hex').slice(0, 16), tekst: tekst })
    .then(function (x) { if (!x || x.status !== 200) logError('ovis-bericht', new Error('bericht niet bezorgd (' + (x && x.status) + ')')); })
    .catch(function (e) { logError('ovis-bericht', e); });
}
function ovisKnopHaak(p, toelichting) {
  const o = p.herkomst.ovis, feit = OVIS_MOD.FEIT_SLEUTEL_RE && OVIS_MOD.FEIT_SLEUTEL_RE.test(String(p.sleutel || ''));   // wv1789: feitkaart = bundel met eigen woorden
  const weg = feit && Array.isArray(o.regels) && o.regels.length > 0 && o.regels.every(function (x) { return x && x.actie === 'vervallen'; });   // wv5493: kaart "weghalen?"
  const soort = weg ? 'feitweg' : feit ? 'feit' : String(o.soort || '');
  const n = (Array.isArray(o.regels) ? o.regels : []).reduce(function (m, x) { return Math.max(m, Number(x && x.nr) || 0); }, 0);
  let los, uitslag = null, staartZonderUitslag = false;
  const belofte = new Promise(function (r) { los = r; });
  return {
    context: ' (OVIS-kaart: de pod legt Davids keuze zelf vast in het entiteitenregister; jij zet niets in de databank en kunt dat ook niet. Wat er werkelijk gebeurde staat onderaan deze opdracht.)',
    naStart: function (kz, gevoeligJa, ap, bevestiging, vraagId) {
      const eruit = kz === 'anders' ? OVIS_MOD.eruitUit(toelichting, n) : null;
      const body = { p: { sleutel: p.sleutel, keuze: kz, eruit: eruit, vraag_id: vraagId, bevestiging: bevestiging, apparaat: ap && ap.id ? String(ap.id).slice(0, 80) : null } };
      ovisActiveerPoging(body, 0, function (r) {
        uitslag = r; los(r);
        schrijfLog(S.nu() + ' ovis-knop ' + velden({ kaart: p.sleutel, keuze: kz, status: r && r.status, actief: r && r.actief, overgeslagen: r && r.overgeslagen ? r.overgeslagen.length : 0, al: r && r.al, fout: r && (r.fout || r.fout_pod) ? 1 : 0 }));
        ovisStaatZet({ knop: { t: new Date().toISOString(), kaart: p.sleutel, keuze: kz, status: (r && r.status) || (r && r.al ? 'al ' + r.al : 'fout') } });
        // Fable wv1253 #1 en diffreview #7: kreeg Socev de uitkomst niet mee, dan hoort David hem rechtstreeks (geen taalmodel; één regel)
        if (staartZonderUitslag && r) {
          const mis = r.fout_pod || (r.ok === false && !r.al);
          const tekst = mis ? 'Je keuze op de kaart "' + String(p.titel || '').slice(0, 90) + '" kon ik niet vastleggen. Er is niets vastgezet; de punten komen op een volgende kaart terug.'
            : r.ok && (r.actief || r.vervallen || r.gezet) ? 'Vastgelegd na je keuze op "' + String(p.titel || '').slice(0, 90) + '": ' + [r.actief ? r.actief + ' vastgezet' : '', r.vervallen ? r.vervallen + ' vervallen' : '', r.gezet ? r.gezet + ' gewijzigd' : ''].filter(Boolean).join(', ') + '.' : null;
          if (tekst) ovisBericht(soort, p.sleutel, tekst, mis ? 'normaal' : 'stil');
        }
      });
    },
    staart: function (ap) {
      return Promise.race([belofte, new Promise(function (r) { setTimeout(function () { r(null); }, 15000).unref(); })]).then(function (r) {
        if (!r) staartZonderUitslag = true;
        return OVIS_MOD.uitkomstZin(soort, null, r || uitslag, appVastJaDicht(ap));   // wv2356
      });
    }
  };
}
  return { ovisKaartHerkomst, ovisKaartenAan, ovisKaartenZet, ovisKnopHaak };
};
