'use strict';
// server-delen/klok-precies-n8n-keten.js — uit server.js geknipt (regels 26147–26575 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { denkstand, APP_MELD_AF, APP_MELD_TABEL, APP_STILTE_TABEL, KLOKKEN_DIR, SERVER_ECHT, appN8nZend, appFoutUitleg, appFoutmelderLees, appKlok, appLeesStreng, appMeldMetSeintjes, appMeldRef, appMeldingen, appN8n, appN8nBasis, appN8nRijen, appSbRpc, appSchrijfJson, appSha, appStaat, appStilLees, fs, harvesterClaude, logError, ovisBoxRij, path, podKlok, podKlok2xx, podKlokBericht, podKlokRoute, podKlokSlaap, rolPrimair, sbBeheerQuery, schrijfLog } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu, rol
// ── per klok: precies de n8n-keten (gelezen 5-12-2026 in de live workflows) ──
async function podKlokQuotum(tick) {
  // AI - Quotumalarm: Tank lezen (fout = leeg, continueRegularOutput) → Alarm? (letterlijk) → Naar machinekamer (dringend)
  let t = {};
  try { const r = await podKlokRoute('GET', '/tank', null, 30000); t = (r.j && typeof r.j === 'object') ? r.j : {}; } catch (e) { t = {}; }
  const pad = path.join(KLOKKEN_DIR, 'pod-klok-quotum.json');
  let st = null;
  try { st = JSON.parse(fs.readFileSync(pad, 'utf8')); } catch (e) { st = null; }
  const eerste = !st || typeof st !== 'object';   // eerste live-run: het niveau van nu geldt als al gemeld (n8n meldde het al)
  if (eerste) st = {};
  let tekst = null;
  if (!t.ok || !t.zeven_dagen) {
    st.mislukt = (st.mislukt || 0) + 1;
    if (st.mislukt === 3) tekst = 'Quotumalarm: de gebruiksmeting van de pod faalt al drie keer op rij; ik zie dus niet of de weeklimiet in zicht is.';
  } else {
    st.mislukt = 0;
    const w = t.zeven_dagen, venster = String(w.reset || '');
    if (st.venster !== venster) { st.venster = venster; st.gemeld = []; }
    const pct = Math.round((w.benut || 0) * 100);
    const vol = w.status && w.status !== 'allowed' && w.status !== 'allowed_warning';
    const niveau = vol || pct >= 100 ? 'vol' : pct >= 90 ? '90' : null;
    if (niveau && !(st.gemeld || []).includes(niveau)) {
      st.gemeld = (st.gemeld || []).concat([niveau]);
      if (!eerste) {
        const resetNl = venster ? new Date(venster).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'onbekend';
        tekst = niveau === 'vol' ? 'De weeklimiet van Claude is bereikt (' + pct + '%). Tot dan valt Socev terug op het reservebrein. Gewone reset: ' + resetNl + '.'
          : 'Het weekquotum van Claude staat op ' + pct + '%. Gewone reset: ' + resetNl + '.';
      }
    }
  }
  fs.mkdirSync(KLOKKEN_DIR, { recursive: true });
  const tmp = pad + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 }); fs.renameSync(tmp, pad);
  if (!tekst) return { ok: true, start_ok: true, wat: t.ok ? 'gemeten' : 'meting mislukt (' + (st.mislukt || 0) + ')' };
  const ok = await podKlokBericht({ kanaal: 'machinekamer', bron: 'quotumalarm', klasse: 'dringend', tekst: tekst.slice(0, 60000), sleutel: 'pod-klok:quotumalarm:' + tick }, true);
  return ok ? { ok: true, start_ok: true, wat: 'bericht' } : { ok: false, start_ok: true, fout: 'bericht niet bezorgd' };
}
async function podKlokHealthRapporten() {
  const r = await podKlokRoute('POST', '/health-rapporten', {}, 300000);
  if (r.status === 409) return { ok: true, start_ok: true, wat: 'OVERGESLAGEN (409: ' + String((r.j && r.j.fout) || 'al bezig of passieve kant').slice(0, 80) + ')' };
  const b = (r.j && typeof r.j === 'object') ? r.j : {};
  const m = r.status === 200 && b.ok === true ? /^(GESTART|LOOPT NOG)[^\n]*/.exec(String(b.regel || '')) : null;
  if (!m) return { ok: false, fout: 'Health-rapporten: start niet bevestigd (HTTP ' + r.status + '): ' + String(b.fout || (r.j ? '' : r.tekst)).slice(0, 160) };
  return { ok: true, start_ok: true, wat: m[0].slice(0, 120) };
}
async function podKlokFacturen() {
  const r = await podKlokRoute('POST', '/facturen-ronde', {}, 360000);
  const w = r.j && Array.isArray(r.j.waarschuwingen) && r.j.waarschuwingen.length   // wv4706: losse zoekfout zichtbaar in de klok-log
    ? ' · ' + r.j.waarschuwingen.length + ' waarschuwing(en): ' + r.j.waarschuwingen.map(function (x) { return String(x && x.wat) + ':' + String(x && x.soort); }).join(', ').slice(0, 120) : '';
  if (r.status === 200 || r.status === 409) return { ok: true, start_ok: true, wat: 'HTTP ' + r.status + w };
  const b = r.j || {};
  return { ok: false, fout: 'Facturen-ronde: pod antwoordde ' + r.status + ' ' + JSON.stringify(b.fouten || b.fout || '').slice(0, 160) };
}
async function podKlokBank(tick) {
  const r = await podKlokRoute('POST', '/bank-ronde', {}, 30000);
  if (!podKlok2xx(r)) return { ok: false, fout: 'Bank-ronde: start HTTP ' + r.status };
  await podKlokSlaap(4 * 60000);
  const u = await podKlokRoute('POST', '/bank-ronde/uitkomst', {}, 30000);
  if (!podKlok2xx(u)) return { ok: false, start_ok: true, fout: 'Bank-ronde: uitkomst HTTP ' + u.status };
  const regel = String((u.j && u.j.hoofd_regel) || '').slice(0, 1000);
  if (!regel) return { ok: true, start_ok: true, wat: 'geen hoofdregel' };
  const ok = await podKlokBericht({ kanaal: 'hoofd', bron: 'bank-ronde', klasse: 'normaal', tekst: regel, sleutel: 'bank-ronde:pod:' + tick }, true);
  return ok ? { ok: true, start_ok: true, wat: 'hoofdregel bezorgd' } : { ok: false, start_ok: true, fout: 'hoofdregel niet bezorgd' };
}
// Harvester (3 min, 8×) en Nieuwsbrief (2 min, 14×, daarna zelf 'hangt'): start (elke HTTP-status gaat door) → pollen → regel → machinekamer
async function podKlokRonde(o, tick) {
  const r = await podKlokRoute('POST', o.pad, {}, 30000);
  const startOk = r.status === 200 || r.status === 202 || r.status === 409;
  // Codex MOET 2 (r1): het startbewijs (weekinhaal) meteen vastleggen, niet pas bij de uitkomst: een pollfout of herstart verliest het anders
  if (startOk) { try { podKlok.startBewijs(o.klok, Date.parse(tick)); } catch (e) {} }
  let n = 0, u = {};
  for (;;) {
    await podKlokSlaap(o.wachtMs);
    n++;
    let x;
    try { x = await podKlokRoute('POST', o.pad + '/uitkomst', {}, 30000); }
    catch (e) { return { ok: false, start_ok: startOk, fout: o.naam + ': uitkomst ' + String(e && e.message || e).slice(0, 100) + ' (vraag ' + n + ')' }; }
    if (!podKlok2xx(x)) return { ok: false, start_ok: startOk, fout: o.naam + ': uitkomst HTTP ' + x.status + ' (vraag ' + n + ')' };
    u = (x.j && typeof x.j === 'object') ? x.j : {};
    if (u.bezig !== true || n >= o.max) break;
  }
  let regel = String(u.regel || '');
  if (!regel && u.bezig === true && n >= o.max && o.hangt) regel = o.hangt;
  regel = regel.slice(0, 1500);
  const ok = regel ? await podKlokBericht({ kanaal: 'machinekamer', bron: o.bron, klasse: 'normaal', tekst: regel, sleutel: o.klok + ':pod:' + tick }, true) : true;
  // Codex r2 MOET 1: een onbevestigde start (niet 200/202/409) is een fout, ook als de uitkomst daarna leeg en 200 is
  if (!startOk) return { ok: false, start_ok: false, fout: o.naam + ': start HTTP ' + r.status + (regel ? (ok ? '; regel bezorgd' : '; regel niet bezorgd') : '') };
  if (!regel) return { ok: true, start_ok: true, wat: 'start HTTP ' + r.status + ', klaar na ' + n + ' vragen, geen regel' };
  return ok ? { ok: true, start_ok: true, wat: 'regel bezorgd' } : { ok: false, start_ok: true, fout: 'regel niet bezorgd' };
}
// AI - Werkvoorraad-tikker (CH35hNIhH4aKJA4H). Echt-alarm (wegwerpmap) gaat niet mee: deze klok draait alleen op de echte pod; tikt
// een wegwerp-pod niet, dan verloopt hartslag 'werkvoorraad' (gestempeld door mk_werkvoorraad_tik) en meldt de Stiltewachter het.
// wv5265: denkstand van de rij: zelf opgegeven (werkvoorraad.py zet --denkstand) of afgeleid uit het soort klus. Een leesfout houdt de start nooit tegen.
async function podKlokDenkstand(tik) {
  try { const r = await appSbRpc('mk_werkvoorraad_denkstand', { p_id: tik.id }, 10000); if (r && r.denkstand) return String(r.denkstand); } catch (e) { logError('denkstand-rij', e); }
  return tik.soort === 'bundel' || tik.soort === 'nacontrole' ? denkstand.voor('controle') : undefined;   // verder leidt POST /agent het zelf af
}
async function podKlokTikker() {
  const lees = async function (pad) {   // continueRegularOutput: een fout of niet-2xx = leeg antwoord
    try { const r = await podKlokRoute('GET', pad, null, 15000); return podKlok2xx(r) && r.j && typeof r.j === 'object' ? r.j : {}; } catch (e) { return {}; }
  };
  const h = await lees('/health');
  const pa = await lees('/agents');
  // Te controleren: afgeronde werkvoorraad-jobs van de laatste 3 uur → POST /result per job
  const a = Array.isArray(pa.agents) ? pa.agents : [];
  const grens = Date.now() - 3 * 3600 * 1000;
  const vraag = a.filter(function (x) { return /^(machinekamer|socev):wv\d+ /.test(String(x.label || '')) && x.status === 'done' && x.geeindigd && Date.parse(x.geeindigd) > grens; })
    .map(function (x) { return x.job_id; });
  const results = [];
  for (const id of vraag) {
    let r = {};
    try { const x = await podKlokRoute('POST', '/result', { job_id: id }, 30000); r = podKlok2xx(x) && x.j ? x.j : {}; } catch (e) { r = {}; }
    if (!id || r.found !== true || r.done !== true) continue;
    results.push({ job_id: id, found: true, ok: r.ok === true, error: r.error || null, tussenstand: r.tussenstand === true });
  }
  // Tik-invoer (letterlijk): uitrolmarker, wegwerp-rol, p_agents null bij geen geldig register
  const u = (h.uitrol && typeof h.uitrol === 'object') ? h.uitrol : {};
  const sinds = (u.wacht === true && typeof u.wacht_sinds === 'string' && !isNaN(Date.parse(u.wacht_sinds))) ? new Date(Date.parse(u.wacht_sinds)).toISOString() : null;
  const wegwerp = h.ok === true && [h.server, h.app].some(function (x) { return x && typeof x === 'object' && x.echt === false; });
  const health = (h.ok === true && h.agents) ? { lopend: h.agents.lopend, wachtrij_auto: h.agents.wachtrij_auto || 0, rol: wegwerp ? 'wegwerp' : (h.rol || ''), uitrol_wacht: u.wacht === true, uitrol_sinds: sinds } : null;
  const ag = (!wegwerp && pa.ok === true && Array.isArray(pa.agents)) ? pa.agents.map(function (x) { return { job_id: x.job_id, label: x.label, status: x.status, ok: x.ok, gestart: x.gestart, geeindigd: x.geeindigd || null, rapport: x.rapport || null, eindcontrole: x.eindcontrole || null, error: x.error || null }; }) : null;
  let tik;
  try { tik = await appSbRpc('mk_werkvoorraad_tik', { p_health: health, p_agents: ag, p_results: results }, 30000); }
  catch (e) { return { ok: false, fout: 'Tik: ' + String(e && e.message || e).slice(0, 160) }; }
  tik = (tik && typeof tik === 'object' && !Array.isArray(tik)) ? tik : {};
  const wat = [];
  let startfout = null;
  if (tik.start === true) {
    let s = null, sj = null;
    try { s = await podKlokRoute('POST', '/agent', { prompt: tik.prompt, label: tik.label, chat_id: '40687', max_minuten: tik.max_minuten, model: tik.model || undefined,
      effort: await podKlokDenkstand(tik) }, 60000); sj = s.j; }
    catch (e) { sj = { error: String(e && e.message || e).slice(0, 120) }; }
    if (sj && sj.job_id) {
      try { await appSbRpc('mk_werkvoorraad_gestart', { p_id: tik.id, p_job_id: sj.job_id }, 20000); wat.push('gestart ' + tik.label); }
      catch (e) { return { ok: false, fout: 'Markeer gestart (rij ' + tik.id + ', job ' + sj.job_id + '): ' + String(e && e.message || e).slice(0, 120) }; }
    } else {
      const fout = JSON.stringify(sj != null ? sj : (s ? s.tekst : null)).slice(0, 200);
      let terug = false;
      try { await appSbRpc('mk_werkvoorraad_startfout', { p_id: tik.id, p_fout: fout }, 20000); terug = true; } catch (e) {}   // continueRegularOutput
      // wv5179: alle plekken bezet is geen fout, mits de rij terug op open staat (volgende tik opnieuw); gemeten 17 valse box-rijen op 25 en 26-12
      if (sj && sj.error === 'max-agents' && terug) wat.push('alle plekken bezet (rij ' + tik.id + ' wacht)');
      else startfout = 'startfout rij ' + tik.id + ': ' + fout.slice(0, 120);   // Codex r2 MOET 2: geregistreerd, maar de tik telt als mislukt
    }
  }
  if (tik.box_regel) {
    // n8n liet dit door een /run-beurt (taalmodel) in de box zetten; de pod schrijft de rij zelf, dan pas gemeld
    if (ovisBoxRij('\n' + String(tik.box_regel).trim() + '\n') === true) {
      try { await appSbRpc('mk_werkvoorraad_box_gemeld', {}, 20000); wat.push('box-regel'); }
      catch (e) { return { ok: false, fout: 'Markeer box gemeld: ' + String(e && e.message || e).slice(0, 120) }; }
    } else return { ok: false, fout: 'box-regel niet geschreven' };
  }
  if (startfout) return { ok: false, start_ok: true, fout: startfout + (wat.length ? ' (' + wat.join(', ') + ')' : '') };
  return { ok: true, start_ok: true, wat: wat.join(', ') || String(tik.reden || 'niets').slice(0, 80) };
}
// AI - CISO-bezorger (I33oOyrHzUdK1hSM): claim → bericht (dringend) → pas na een bezorgd bericht gemeld
async function podKlokCiso() {
  let rijen;
  try { rijen = await appSbRpc('mk_ciso_bezorg_claim', {}, 20000); }
  catch (e) { return { ok: false, fout: 'Claim bundel: ' + String(e && e.message || e).slice(0, 160) }; }
  const x = (Array.isArray(rijen) ? rijen : []).find(function (r) { return r && r.id && r.tekst; });
  if (!x) return { ok: true, start_ok: true, wat: 'niets te bezorgen' };
  // de n8n-keten escapet en zet daarna terug: netto de eerste 3.900 tekens. Geen noodbox: de bundel blijft ongemeld en komt terug.
  const ok = await podKlokBericht({ kanaal: 'machinekamer', bron: 'ciso', klasse: 'dringend', tekst: String(x.tekst).slice(0, 3900), sleutel: 'ciso-bezorger:' + x.id }, false);
  if (!ok) return { ok: false, start_ok: true, fout: 'CISO-bundel ' + x.id + ' niet bezorgd' };
  try { await appSbRpc('mk_ciso_bundel_gemeld', { p_id: x.id }, 20000); }
  catch (e) { return { ok: false, start_ok: true, fout: 'Markeer gemeld ' + x.id + ': ' + String(e && e.message || e).slice(0, 120) }; }
  return { ok: true, start_ok: true, wat: 'bundel ' + x.id + ' bezorgd' };
}
const PODKLOK_DOE = {
  quotumalarm: podKlokQuotum,
  'health-rapporten': podKlokHealthRapporten,
  'facturen-ronde': podKlokFacturen,
  'bank-ronde': podKlokBank,
  'harvester-ronde': function (tick) { return podKlokRonde({ klok: 'harvester-ronde', naam: 'Harvester-ronde', pad: '/harvester-ronde', wachtMs: 3 * 60000, max: 8, bron: 'harvester-ronde', hangt: null }, tick); },
  'nieuwsbrief-ronde': function (tick) { return podKlokRonde({ klok: 'nieuwsbrief-ronde', naam: 'Nieuwsbrief-bloemlezing', pad: '/nieuwsbrief-ronde', wachtMs: 2 * 60000, max: 14, bron: 'nachtwerk', hangt: 'Nieuwsbrief-bloemlezing hangt (na 28 min nog bezig).' }, tick); },
  'werkvoorraad-tikker': podKlokTikker,
  'ciso-bezorger': podKlokCiso,
};
/* podKlok:einde */
// wv3484 (21-11-2026): alarm op een verlopen hartslag. De NZa-wachter lag 15-11 t/m 20-11 stil zonder dat iemand het zag: het oordeel
// te_laat stond alleen op de Ringkaart, de Stiltewachter (n8n) bewaakt alleen zijn eigen watchlist. Elk kwartier (echte pod, rol
// primair, noodrem HARTSLAG_ALARM=0): mk_hartslag_stand lezen, de watchlist van de Stiltewachter (Data Table stilte_state) lezen, en
// hartslag-alarm.js (puur) zegt welke component net te laat is (één box-rij), weer op tijd is of dicht ging (één regel). Geen bericht
// aan David; de machinekamer beslist. Staat in klokken/hartslag-alarm.json, zodat een herstart niet opnieuw meldt. Watchlist niet
// leesbaar: de laatst gelezen lijst uit de staat; nooit gelezen: niets overslaan (een dubbele box-rij is goedkoper dan stilte).
// test/hartslag-alarm.sh knipt het blok tussen de markers.
/* hartslagAlarm:begin */
const HARTSLAG_ALARM_PAD = path.join(KLOKKEN_DIR, 'hartslag-alarm.json');
let hartslagAlarmMod = null, hartslagAlarmStaat = null, hartslagAlarmSchijf = null, hartslagAlarmBezig = false;
const hartslagAlarmInfo = { laatste_iso: null, gemeten: null, fout: null, overgeslagen: null, gemeld: null };
async function hartslagAlarmTik() {
  if (SERVER_ECHT !== true || process.env.HARTSLAG_ALARM === '0' || hartslagAlarmBezig) return;
  try { if (!rolPrimair()) return; } catch (e) { return; }
  hartslagAlarmBezig = true;
  try {
    if (!hartslagAlarmMod) hartslagAlarmMod = require(path.join(__dirname, 'hartslag-alarm.js'));
    if (!hartslagAlarmStaat) {
      try { const t = fs.readFileSync(HARTSLAG_ALARM_PAD, 'utf8'); hartslagAlarmStaat = JSON.parse(t); hartslagAlarmSchijf = t; }
      catch (e) { if (e && e.code !== 'ENOENT') throw e; hartslagAlarmStaat = {}; }   // onleesbaar: niet leeg beginnen (zou alles opnieuw melden)
    }
    let rijen = null, fout = null;
    try { rijen = await appSbRpc('mk_hartslag_stand', {}, 15000); } catch (e) { fout = 'hartslag: ' + String(e && e.message || e).slice(0, 120); }
    let stilte = Array.isArray(hartslagAlarmStaat.stilte) ? hartslagAlarmStaat.stilte : null, stilteOp = hartslagAlarmStaat.stilte_op || null;
    try {
      const s = hartslagAlarmMod.stilteComponenten(await appN8nRijen(APP_STILTE_TABEL, null, 100));
      if (s) { stilte = s; stilteOp = new Date().toISOString(); }   // Codex MOET 1: ook een lege lijst overnemen (alles uit = niets overslaan)
    } catch (e) { fout = (fout ? fout + '; ' : '') + 'watchlist: ' + String(e && e.message || e).slice(0, 80); }
    const nuMs = Date.now(), uit = hartslagAlarmMod.stap(hartslagAlarmStaat, rijen, stilte, nuMs);
    if (uit.melden.length) {
      if (ovisBoxRij(hartslagAlarmMod.boxTekst(uit.melden, nuMs)) !== true) { hartslagAlarmInfo.fout = 'box-rij niet geschreven'; return; }   // staat niet bijwerken: volgende ronde opnieuw
      schrijfLog(S.nu() + ' hartslag-alarm box ' + uit.melden.map(function (m) { return m.soort + ':' + m.component; }).join(','));
    }
    hartslagAlarmStaat = Object.assign({}, uit.staat, { stilte: stilte, stilte_op: stilteOp });
    const tekst = JSON.stringify(hartslagAlarmStaat);
    if (tekst !== hartslagAlarmSchijf) {
      fs.mkdirSync(KLOKKEN_DIR, { recursive: true });
      const t = HARTSLAG_ALARM_PAD + '.tmp'; fs.writeFileSync(t, tekst, { mode: 0o600 }); fs.renameSync(t, HARTSLAG_ALARM_PAD); hartslagAlarmSchijf = tekst;
    }
    Object.assign(hartslagAlarmInfo, { laatste_iso: new Date(nuMs).toISOString(), gemeten: uit.gemeten, fout: fout,
      overgeslagen: stilte ? stilte.length : 0, gemeld: Object.keys(uit.staat.gemeld).sort() });
  } catch (e) { hartslagAlarmInfo.fout = String(e && e.message || e).slice(0, 160); logError('hartslag-alarm', e); }
  finally { hartslagAlarmBezig = false; }
}
/* hartslagAlarm:einde */
if (SERVER_ECHT === true) { setTimeout(function () { hartslagAlarmTik(); }, 300000).unref(); setInterval(function () { hartslagAlarmTik(); }, 15 * 60000).unref(); }
// wv3712 (21-11-2026, besluit nr 453 / 3C153 stap 1): storingsdienst. Elke 5 min (echte pod, rol primair, noodrem STORINGSDIENST=0):
// nieuwe alarmen van de Foutmelder/Stiltewachter uit ochtend_buffer → na 15 min een klein onderzoek (Sonnet zonder gereedschap, feiten
// door de pod verzameld, geen vrije fouttekst) → drie regels op de kaart in Meldingen, opgelost alleen met bewijs, Voor jou alleen als
// David iets moet doen. wv4948 (22-12-2026): storingsberichten komen niet meer in het gesprek (opvang, aangeroepen door berichtNieuw);
// de dienst volgt elke storing tot hij hersteld is en stuurt alleen één bericht (bron storing) als het zijn dag raakt en niet vanzelf
// overging. Hartslag 'storingsdienst' na elke geslaagde ronde; de hartslag-wacht hierboven zet een box-rij als die uitblijft.
// Logica in storingsdienst.js; staat in klokken/storingsdienst.json. Noodrem opvang: STORING_OPVANG=0 of het bestand
// klokken/storing-opvang-uit (dan staan de meldingen weer gewoon in het gesprek).
/* heartbeat-moment:begin */
// wv3686 (21-11-2026, besluit nr 355 = 3C55 stap 1): herinneringen op Davids moment. Logica in heartbeat-moment.js (puur, met toets
// test/heartbeat-moment.sh). Elk besluit 'sturen' komt als één metaregel (geen tekst) in klokken/heartbeat-moment.jsonl: daaruit
// komt het meetpunt "tijd tussen thuiskomst en bericht" (twee weken, box). /health.heartbeat_moment: laatste besluit.
const HB_MOMENT_LOG = path.join(KLOKKEN_DIR, 'heartbeat-moment.jsonl');
const hbMomentStand = { laatste: null };   // wv4735 (C1g-2): object i.p.v. let (deel-knip)
async function heartbeatMoment(d) {
  const M = require('./heartbeat-moment.js');
  const doel = d && (d.doel === 'thuis' || d.doel === 'werk') ? d.doel : null;
  let data = null;
  try {
    const r = await sbBeheerQuery(M.SQL, { ua: 'socev-hb-moment/1', ms: 15000 });
    if (r && r.ok) { const j = await r.json(); data = Array.isArray(j) && j[0] ? j[0].m : null; }
    else if (r) await r.text().catch(function () {});
  } catch (e) { logError('heartbeat-moment', e); }
  const u = M.beslis({ doel: doel, sinds: d && d.sinds, nu: data && data.nu ? data.nu : Date.now(), huidig: data && data.huidig, reeks: data && data.reeks });
  if (!data) { u.nu = true; u.reden = 'locatie niet te lezen'; }
  const regel = { t: new Date().toISOString(), doel: doel, sinds: d && typeof d.sinds === 'string' ? d.sinds.slice(0, 40) : null,
    ronde: Number(d && d.ronde) || 0, nu: u.nu, reden: u.reden, plek: u.plek || null, leeftijd_min: u.leeftijd_min === undefined ? null : u.leeftijd_min };
  hbMomentStand.laatste = regel;
  if (u.nu || !regel.ronde) { try { fs.appendFileSync(HB_MOMENT_LOG, JSON.stringify(regel) + '\n', { mode: 0o600 }); } catch (e) { logError('heartbeat-moment', e); } }
  return Object.assign({ ok: true }, u);
}
/* heartbeat-moment:end */
/* storingsdienst:begin */
const STORINGSDIENST_PAD = path.join(KLOKKEN_DIR, 'storingsdienst.json');
const STORINGSDIENST_INHAAL_TABEL = process.env.STORINGSDIENST_INHAAL_TABEL || 'vak9gyhFHvKwXxFr';   // n8n Data Table inhaal_wachtrij (wv3169)
let storingsdienstBezig = false, storingsdienstBuffer = [];
const storingsdienst = (function () {
  const p = path.join(__dirname, 'storingsdienst.js');
  if (!fs.existsSync(p)) return null;
  try {
    return require(p).maak({
      nu: function () { return Date.now(); },
      uit: function () { return process.env.STORINGSDIENST === '0'; },
      opvangUit: function () { return process.env.STORING_OPVANG === '0' || fs.existsSync(path.join(KLOKKEN_DIR, 'storing-opvang-uit')); },
      hartslag: function (n) { return appSbRpc('mk_hartslag_stempel', { p_component: 'storingsdienst', p_gemeten_rijen: n, p_bevindingen: 0 }, 10000); },
      // wv4948: een alarm dat n8n niet in ochtend_buffer zette (stilte overdag, een meelezer) alsnog, zodat de tab Meldingen klopt
      bufferZet: async function (bron, tekst) {
        const r = await appN8nZend('POST', '/data-tables/' + APP_MELD_TABEL + '/rows', { data: [{ bron: bron, datum: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }), tekst: tekst }], returnType: 'count' });
        appStaat.meld = null;
        return r;
      },
      leesStaat: function () {
        try { return JSON.parse(fs.readFileSync(STORINGSDIENST_PAD, 'utf8')); }
        catch (e) { if (e && e.code === 'ENOENT') return {}; throw e; }   // onleesbaar: niet leeg beginnen (watermerk weg = alles opnieuw)
      },
      schrijfStaat: function (s) {
        fs.mkdirSync(KLOKKEN_DIR, { recursive: true });
        const t = STORINGSDIENST_PAD + '.tmp'; fs.writeFileSync(t, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(t, STORINGSDIENST_PAD);
      },
      bufferRijen: async function () {
        const r = await appN8nRijen(APP_MELD_TABEL, { type: 'or', filters: [{ columnName: 'bron', condition: 'eq', value: 'foutmelder' }, { columnName: 'bron', condition: 'eq', value: 'stiltewachter' }] }, 100);
        storingsdienstBuffer = r;
        return r;
      },
      leesFout: appFoutmelderLees,
      foutSoort: function (f) { return appFoutUitleg(f).soort; },
      leesStil: appStilLees,
      kaartStoring: function (sleutel) { return 'k' + appSha(sleutel).slice(0, 12); },
      kaartStil: function (naam, rij) { return 's' + appSha(naam).slice(0, 12) + '-' + rij; },
      hash: function (s) { return appSha('storing:' + s); },
      afloop: async function (a) {
        if (a.soort === 'stil') {
          const st = (await appN8nRijen(APP_STILTE_TABEL, null, 100)).find(function (s) { return s && String(s.naam) === a.naam; });
          return { stilte: st ? { status: String(st.status || ''), laatste_executie: st.laatste_executie || null, pijplijn_id: st.pijplijn_id || null, raakt_david: String(st.raakt_david || '') } : null };   // wv4120: gevolgtabel + raakt dag
        }
        const h = {};
        if (a.workflow_id) {
          const [runs, wf] = await Promise.all([
            appN8n('/executions?workflowId=' + encodeURIComponent(a.workflow_id) + '&limit=10').catch(function () { return null; }),
            appN8n('/workflows/' + encodeURIComponent(a.workflow_id)).catch(function () { return null; })]);
          if (!runs || !Array.isArray(runs.data) || !wf) h.leesfout = true;   // wv4948: niet te lezen is geen "niet gedraaid"
          const comp = (require(p).LEZERS[a.workflow_id] || {}).hartslag;
          if (comp) {
            try { const hs = (await appSbRpc('mk_hartslag_stand', {}, 10000) || []).find(function (x) { return x && x.component === comp; }); h.hartslag = hs && hs.laatste_ronde || null; }
            catch (e) { h.leesfout = true; }
          }
          h.runs = (Array.isArray(runs && runs.data) ? runs.data : []).map(function (x) { return { id: x.id, status: x.status, startedAt: x.startedAt, mode: x.mode, retryOf: x.retryOf || null }; });
          if (wf) {
            h.beschrijving = wf.description || null;
            h.alleen_fouten = !!(wf.settings && wf.settings.saveDataSuccessExecution === 'none');
            const rr = (wf.nodes || []).filter(function (n) { return /scheduleTrigger|cron/i.test(n.type); }).map(function (n) { return JSON.stringify(n.parameters && n.parameters.rule || n.parameters || {}); });
            h.rooster = rr.length ? rr.join(' ; ').slice(0, 200) : 'geen vast rooster (start op aanroep of webhook)';
          }
        }
        if (a.executie) {
          try {
            const r = await appN8nRijen(STORINGSDIENST_INHAAL_TABEL, { type: 'and', filters: [{ columnName: 'execution_id', condition: 'eq', value: String(a.executie) }] }, 5);
            if (r[0]) h.inhaal = { status: String(r[0].status || ''), op: r[0].bijgewerkt || r[0].updatedAt || null };
          } catch (e) {}
        }
        return h;
      },
      rondom: async function (lijst) {
        const t0 = Math.min.apply(null, lijst.map(function (a) { return a.t; })) - 7200000, t1 = Math.max.apply(null, lijst.map(function (a) { return a.t; })) + 7200000;
        const eigen = new Set(lijst.map(function (a) { return a.rij; }));
        return storingsdienstBuffer.filter(function (x) { const t = Date.parse(x.createdAt); return t >= t0 && t <= t1 && !eigen.has(Number(x.id)); })
          .sort(function (a, b) { return Date.parse(a.createdAt) - Date.parse(b.createdAt); }).map(function (x) {
            const k = appKlok(x.createdAt);
            if (x.bron === 'stiltewachter') return k + ' stil: ' + appStilLees(x.tekst).map(function (s) { return s.naam; }).join(', ').slice(0, 120);
            const f = appFoutmelderLees(x.tekst);
            return k + ' ' + String(f.workflow).slice(0, 60) + ' · knoop ' + String(f.knoop).slice(0, 50) + ' · ' + appFoutUitleg(f.fout).soort;
          });
      },
      podFeiten: function () {
        return 'Socev-pod draait sinds ' + new Date(Date.now() - process.uptime() * 1000).toISOString().slice(0, 16) + 'Z (herstart = uitrol of crash); rol ' + S.rol.rol +
          ' sinds ' + new Date(S.rol.sinds_rol).toISOString().slice(0, 16) + 'Z.';
      },
      claude: function (systeem, prompt, schema) { return harvesterClaude(systeem, prompt, schema, { timeoutMs: 240000 }); },
      // wv3760 (stap 2): de mislukte run zelf (mode, retryOf) en de n8n-retry (hervat bij de mislukte knoop; antwoord na afloop, max 8 min).
      // Welke runs mogen, beslist storingsdienst.js (vaste lijst leesknopen). Noodrem: STORINGSDIENST_OPNIEUW=0.
      opnieuwUit: function () { return process.env.STORINGSDIENST_OPNIEUW === '0'; },
      // wv4202: gedeelde claim met de knop Opnieuw proberen (meld-opnieuw.js); onleesbaar = geclaimd
      knopGeclaimd: function (ex) { try { return typeof meldOpnieuw !== 'undefined' && !!meldOpnieuw && meldOpnieuw.geclaimd(ex); } catch (e) { return true; } },
      run: async function (ex) {
        const x = await appN8n('/executions/' + encodeURIComponent(ex));
        return x ? { id: x.id, mode: x.mode, status: x.status, startedAt: x.startedAt, retryOf: x.retryOf || null, retrySuccessId: x.retrySuccessId || null } : null;
      },
      opnieuw: async function (ex) {
        const b = appN8nBasis(), k = process.env.N8N_API_KEY;
        if (!b || !k) throw new Error('n8n-API niet ingesteld');
        const r = await fetch(b + '/api/v1/executions/' + encodeURIComponent(ex) + '/retry', { method: 'POST', headers: { 'X-N8N-API-KEY': k, accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ loadWorkflow: true }), signal: AbortSignal.timeout(480000) });
        if (!r.ok) throw new Error('n8n retry http ' + r.status);
        const j = await r.json();
        return { id: j && j.id != null ? j.id : null, status: j && j.status || null };
      },
      meldAf: async function (kaart, alarmMs) {
        appStaat.meld = null;   // vers lezen
        const m = await appMeldingen();
        const item = appMeldMetSeintjes(m.items).find(function (x) { return appMeldRef(x) === kaart; });
        if (!item || Date.parse(item.wanneer) > alarmMs + 60000) return false;   // nieuwere melding op de kaart: niet dichtzetten
        const j = appLeesStreng(APP_MELD_AF, {});
        const k = j.kaarten && typeof j.kaarten === 'object' ? j.kaarten : {};
        k[kaart] = { laatst: item.wanneer, aantal: Number(item.aantal) || 1, op: new Date().toISOString(), door: 'storingsdienst' };
        appSchrijfJson(APP_MELD_AF, { kaarten: k });
        return true;
      },
      voorJou: async function (kaart) { const r = await appSbRpc('mk_voor_jou_zet', { p: kaart }); appStaat.vjCache = null; if (!r || !r.sleutel) throw new Error('Voor jou-kaart niet gezet'); return r; },
      box: function (t) { return ovisBoxRij(t); },
      // wv4948: het ene bericht dat David over een storing krijgt (kanaal machinekamer, soort dag = seintje); true = staat in de app
      bericht: function (tekst, sleutel) { return podKlokBericht({ kanaal: 'machinekamer', bron: 'storing', klasse: 'normaal', tekst: tekst, sleutel: sleutel }, false); },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); },
    });
  } catch (e) { logError('storingsdienst', e); return null; }
})();
function storingsdienstVoorKaart(kaart, rij) { try { return storingsdienst ? storingsdienst.voorKaart(kaart, rij) : null; } catch (e) { return null; } }
// wv4948: voor berichtNieuw: { id, dubbel } = de storingsdienst heeft dit storingsbericht vastgelegd, null = gewoon in het gesprek zetten
function storingOpvang(d) {
  try { if (!storingsdienst || SERVER_ECHT !== true || !rolPrimair()) return null; return storingsdienst.opvang(d); }
  catch (e) { logError('storing-opvang', e); return null; }
}
function storingsdienstInfo() { if (!storingsdienst) return { module: false }; try { return storingsdienst.health(); } catch (e) { return { fout: true }; } }
async function storingsdienstTik() {
  if (!storingsdienst || SERVER_ECHT !== true || storingsdienstBezig) return;
  try { if (!rolPrimair()) return; } catch (e) { return; }
  storingsdienstBezig = true;
  try { await storingsdienst.tik(); } catch (e) { logError('storingsdienst', e); } finally { storingsdienstBezig = false; }
}
/* storingsdienst:einde */
if (storingsdienst && SERVER_ECHT === true) { setTimeout(function () { storingsdienstTik(); }, 240000).unref(); setInterval(function () { storingsdienstTik(); }, 5 * 60000).unref(); }

// wv4202 (besluitenpagina nr 474 = 3C174, David Ja 25-11-2026): knop "Opnieuw proberen" op een storingskaart. Logica en vaste lijst in
// meld-opnieuw.js; staat in klokken/meld-opnieuw.json; noodrem MELD_OPNIEUW=0. Claim gedeeld met de storingsdienst (opnieuwGeclaimd).
const MELD_OPNIEUW_PAD = path.join(KLOKKEN_DIR, 'meld-opnieuw.json');
var meldOpnieuw = (function () {
  const p = path.join(__dirname, 'meld-opnieuw.js');
  if (!fs.existsSync(p)) return null;
  try {
    const run = async function (ex) {
      let x;
      try { x = await appN8n('/executions/' + encodeURIComponent(ex)); } catch (e) { if (/http 404/.test(String(e && e.message))) return null; throw e; }
      return x ? { id: x.id, mode: x.mode, status: x.status, startedAt: x.startedAt, stoppedAt: x.stoppedAt || null, retryOf: x.retryOf || null,
        retrySuccessId: x.retrySuccessId || null, workflowId: x.workflowId || null } : null;
    };
    return require(p).maak({
      nu: function () { return Date.now(); },
      uit: function () { return process.env.MELD_OPNIEUW === '0'; },
      leesStaat: function () {
        try { return JSON.parse(fs.readFileSync(MELD_OPNIEUW_PAD, 'utf8')); }
        catch (e) { if (e && e.code === 'ENOENT') return {}; throw e; }   // onleesbaar: geen knop (claims onbekend)
      },
      schrijfStaat: function (s) {
        fs.mkdirSync(KLOKKEN_DIR, { recursive: true });
        const t = MELD_OPNIEUW_PAD + '.tmp'; fs.writeFileSync(t, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(t, MELD_OPNIEUW_PAD);
      },
      run: run,
      runs: async function (wf) {
        const j = await appN8n('/executions?workflowId=' + encodeURIComponent(wf) + '&limit=10');
        return (Array.isArray(j && j.data) ? j.data : []).map(function (x) { return { id: x.id, status: x.status, startedAt: x.startedAt, mode: x.mode, retryOf: x.retryOf || null }; });
      },
      inhaalRij: async function (ex) {
        const r = await appN8nRijen(STORINGSDIENST_INHAAL_TABEL, { type: 'and', filters: [{ columnName: 'execution_id', condition: 'eq', value: String(ex) }] }, 5);
        return r.length ? { status: String(r[0].status || '') } : null;
      },
      sdGeclaimd: function (ex) { return !!(storingsdienst && typeof storingsdienst.opnieuwGeclaimd === 'function' && storingsdienst.opnieuwGeclaimd(ex)); },
      retry: async function (ex) {
        const b = appN8nBasis(), k = process.env.N8N_API_KEY;
        if (!b || !k) throw new Error('n8n-API niet ingesteld');
        const r = await fetch(b + '/api/v1/executions/' + encodeURIComponent(ex) + '/retry', { method: 'POST', headers: { 'X-N8N-API-KEY': k, accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ loadWorkflow: true }), signal: AbortSignal.timeout(480000) });
        if (!r.ok) throw new Error('n8n retry http ' + r.status);
        const j = await r.json();
        return { id: j && j.id != null ? j.id : null, status: j && j.status || null };
      },
      log: function (r) { schrijfLog(S.nu() + ' ' + r); },
    });
  } catch (e) { logError('meld-opnieuw', e); return null; }
})();
let meldOpnieuwBezig = false;
async function meldOpnieuwTik() {
  if (!meldOpnieuw || meldOpnieuwBezig || meldOpnieuw.open() === 0) return;
  meldOpnieuwBezig = true;
  try { const voor = meldOpnieuw.open(); if ((await meldOpnieuw.tik()) !== voor) appStaat.meld = null; } catch (e) { logError('meld-opnieuw', e); } finally { meldOpnieuwBezig = false; }
}
if (meldOpnieuw && SERVER_ECHT === true) setInterval(function () { meldOpnieuwTik(); }, 60000).unref();
function meldOpnieuwInfo() { if (!meldOpnieuw) return { module: false }; try { return meldOpnieuw.health(); } catch (e) { return { fout: true }; } }
  return { PODKLOK_DOE, hartslagAlarmInfo, hbMomentStand, heartbeatMoment, meldOpnieuw, meldOpnieuwInfo, storingOpvang, storingsdienst, storingsdienstInfo, storingsdienstVoorKaart };
};
