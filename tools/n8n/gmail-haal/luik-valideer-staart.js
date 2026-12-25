// wv5161 (25-12-2026): alles wat Gmail leest loopt via AI - Gmail-haal (één teller per postvak per minuut). gm = de eerste opdracht van deze actie;
// kost = eenheden volgens Googles limietpagina. voorrang: true = David wacht op zijn scherm (pod). wacht_max_s = hoelang de vrager wil wachten (standaard 75: net meer dan een minuut; met voorrang 8).
const gm_dm = ['doktersmaten', 'dm'].includes(ml_acc);
const gm_voorrang = body.voorrang === true;
const gm_wacht = Number.isFinite(Number(body.wacht_max_s)) && body.wacht_max_s !== null && body.wacht_max_s !== '' ? Math.min(110, Math.max(0, Number(body.wacht_max_s))) : (gm_voorrang ? 8 : 75);
const gm_id = encodeURIComponent(String(body.mail_id || body.id || ''));
const gm_eerste = {
  mail_zoeken: { pad: 'messages?maxResults=' + max + (String(body.query || '') ? '&q=' + encodeURIComponent(String(body.query)) : ''), kost: 5 },
  mail_lezen: { pad: '', kost: 60 }, mail_bijlage: { pad: '', kost: 60 },
  mail_lijst: { pad: 'threads?' + ml_qs, kost: 10 }, mail_gesprek: { pad: 'threads/' + ml_draad + '?format=full', kost: 120 },
  mail_wijzig: { pad: '', kost: 10 }, mail_dag: { pad: 'messages?' + md_qs, kost: 5 },
}[actie];
const gm = gm_eerste ? { postvak: gm_dm ? 'doktersmaten' : 'prive', deel: 'luik', voorrang: gm_voorrang || actie === 'mail_wijzig', wie: actie, max_ms: gm_wacht * 1000, verzoeken: [gm_eerste] } : null;
const gm_tot = Date.now() + gm_wacht * 1000;

