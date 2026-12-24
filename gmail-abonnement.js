'use strict';
/*
 * gmail-abonnement.js — gaat deze mail over een doorlopend abonnement dat David zelf kan opzeggen? (wv5076; David 24-12-2026 16:01, bij een betaalbewijs van Suno waar MailMan
 * "kan weg: geen actie nodig" bij zei: "Deze mail zou ik bijvoorbeeld graag voor uit laten zoeken hoe ik het abonnement stop zet".) Ja = het lint biedt "Uitzoeken hoe ik dit opzeg" aan;
 * één druk stelt de vraag, er verandert niets. Een vaste regel zonder taalmodel: er moet blijken dat er betaald of verlengd wordt én dat het terugkeert. Losse aankopen, energie, telefonie,
 * verzekeringen en facturen van mensen vallen af. Meetlat: mk-scripts/gmail-lint-2412/bouw-vak (echte betaalbewijzen van twee keer 90 dagen, cijfers in STAND.md).
 * PUUR: abonnement, magLezen. maak() bewaart alleen ja of nee per bericht (tabel abonnement in opdracht.sqlite), nooit tekst.
 */
const VRAAG = 'Hoe zet ik dit abonnement stop?';
const MND = '(?:jan|feb|mrt|maa|mar|apr|mei|may|jun|jul|aug|sep|okt|oct|nov|dec)[a-z]*\\.?';
const DATUM = '(?:' + MND + ' \\d{1,2},? \\d{4}|\\d{1,2} ' + MND + ' \\d{4}|' + MND + ' \\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4})';
const PERIODE = new RegExp('\\b' + DATUM + ' ?(?:–|—|-|to|t/m|tot) ?' + DATUM + '\\b', 'i');   // "Dec 24, 2026–Jan 24, 2027" op een betaalbewijs van Stripe
const KEERT = /abonnement|\bsubscription\b|lidmaatschap|\bmembership\b|automatisch (?:verleng|vernieuw)|(?:wordt|werd|is) (?:automatisch )?(?:verlengd|vernieuwd)|\brenews?\b|\brenewal\b|\bauto-?renew|(?:€|eur|\$|usd) ?[\d.,]+ ?(?:per|\/) ?(?:maand|jaar|month|year|mo\b|yr\b)|\b(?:maandelijks|jaarlijks|monthly plan|yearly plan)\b/i;
const BETAALD = /receipt|invoice|factuur|betaal|betaling|ontvangstbewijs|kwitantie|payment|\bpaid\b|afgeschreven|incasso|verleng|renew|in rekening|charged|subscription is confirmed/i;
// PayPal zegt niet waar het voor is: dan telt de winkel, alleen diensten die uitsluitend per maand of jaar gaan
const DIENST = /\b(?:netflix|disney|skyshowtime|hbo|videoland|spotify|adobe|squarespace|youtube premium|google ai|google one|audible|storytel|dropbox|patreon|viaplay|canva|openai|anthropic)\b/i;
const NIET_VAN = /\b(?:kpn|simpel|odido|vodafone|ziggo|tibber|nieuwestroom|eneco|vattenfall|essent|greenchoice|renewi|uwzorgonline)\b|verzeker|schade|energie|lease|vastgoed|mobiliteit/i;
const NIET_OND = /cancel|opgezegd|be[eë]indigd|stopgezet|unsuccessful|mislukt|failed|verzekering|polis|\bpremie\b|lease|\bhuur|\bfree\b|gratis|block|geblokkeerd|suspend|bestelling|\border\b|verzonden|onderweg|waarnem|declaratie|^\s*(?:re|fw|fwd|antw|doorst)\s*:/i;
const KANAAL = /(?:^|@|\.)(?:apple\.com|google\.com|paypal\.(?:nl|com)|stripe\.com)$/i;   // winkels die ook losse aankopen doen: daar moet het in de tekst staan
const plat = (t) => String(t || '').replace(/\(?\[?https?:\/\/\S+/g, ' ').replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const adresVan = (van) => { const m = /<([^>]*)>/.exec(String(van || '')); return (m ? m[1] : String(van || '')).trim().toLowerCase(); };
// Is het de moeite de mail te lezen? Onderwerp onbekend (MailMan wist namen na 14 dagen) = lezen.
const MOGELIJK = /receipt|invoice|factuur|betaal|betaling|ontvangstbewijs|kwitantie|payment|subscription|abonnement|lidmaatschap|membership|renew|verleng|registratie|google play|billing|incasso/i;
const magLezen = (onderwerp) => !onderwerp || MOGELIJK.test(onderwerp);
function abonnement(m) {
  const van = String(m && m.van || ''), adres = adresVan(van), ond = plat(m && m.onderwerp), tekst = plat(m && m.tekst).slice(0, 6000), alles = ond + ' ' + tekst;
  if (!MOGELIJK.test(ond) || (/abonnement|subscription|lidmaatschap|membership/i.test(ond) && !/\b(?:je|jouw|uw|your|our)\b|bevestig|confirm/i.test(ond)) || NIET_VAN.test(van) || NIET_OND.test(ond.replace(/google play-bestelling/i, '')) || !BETAALD.test(alles)) return false;
  if (/paypal\./i.test(adres)) return DIENST.test(alles);
  if (KANAAL.test(adres.split('@')[1] || '')) return /abonnement|subscription|wordt verlengd|verlengd/i.test(alles.replace(/(?:krijg )?hulp met abonnementen en aankopen|beheer abonnementen|je abonnementen beheren/gi, '')) || PERIODE.test(tekst);
  return PERIODE.test(tekst) || KEERT.test(alles);
}

/*
 * io = { db() → opdracht.sqlite, kop(pv, draad, bericht) → { gmail_id, onderwerp } (wat MailMan weet), lees(pv, gmail_id) → Promise<{ van, onderwerp, tekst }>, fout(soort, e), nu() }
 * toon → true | false | null (null = wordt nu gelezen)
 */
const POGING_MS = 600000, TEGELIJK = 3, BEWAAR_MS = 120 * 86400000;
function maak(io) {
  const nu = io.nu || Date.now, ID = /^[0-9a-f]{12,24}$/, loopt = new Set(), mis = new Map();
  let klaar = null;
  function db() {
    const d = io.db();
    if (klaar !== d) { d.exec('CREATE TABLE IF NOT EXISTS abonnement (postvak TEXT NOT NULL, gmail_id TEXT NOT NULL, ja INTEGER NOT NULL, tijd TEXT NOT NULL, PRIMARY KEY (postvak, gmail_id))'); d.prepare('DELETE FROM abonnement WHERE tijd < ?').run(new Date(nu() - BEWAAR_MS).toISOString()); klaar = d; }
    return d;
  }
  const zet = (pv, id, ja) => { db().prepare('INSERT OR REPLACE INTO abonnement (postvak, gmail_id, ja, tijd) VALUES (?, ?, ?, ?)').run(pv, id, ja ? 1 : 0, new Date(nu()).toISOString()); };
  function toon(pv, draad, bericht) {
    const k = io.kop(pv, draad) || {}, id = ID.test(String(k.gmail_id || '')) ? String(k.gmail_id) : ID.test(String(bericht || '')) ? String(bericht) : null;
    if (!id) return false;
    const r = db().prepare('SELECT ja FROM abonnement WHERE postvak = ? AND gmail_id = ?').get(pv, id);
    if (r) return !!r.ja;
    if (!magLezen(k.onderwerp)) return false;
    const s = pv + ' ' + id;
    if (loopt.has(s)) return null;
    if (loopt.size >= TEGELIJK || nu() - (mis.get(s) || 0) < POGING_MS) return false;
    loopt.add(s);
    Promise.resolve().then(() => io.lees(pv, id)).then((m) => { if (!m || typeof m !== 'object') throw new Error('mail niet gelezen'); zet(pv, id, abonnement(m)); })
      .catch((e) => { if (mis.size > 200) mis.clear(); mis.set(s, nu()); io.fout('gmail-abonnement', e); }).finally(() => { loopt.delete(s); });
    return null;
  }
  return { toon };
}
module.exports = { maak, abonnement, magLezen, VRAAG };
