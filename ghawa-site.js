'use strict';
// OVIS GHAWA fase 3 (wv2883, 10-11-2026; plan vault "01_Ontwikkeling/OVIS GHAWA - plan naar een 8 (Fable 5.2, 10-11-2026)" § 2.3 punt 3, § 8).
// Website zonder Telegram: de pod houdt een eigen werkkopie van Socev/ghawa-site bij (/opt/data/ghawa/site, niet de kapotte /opt/data/repo) en
// werkt per handeling in een wegwerp-werkboom, zodat er nooit half werk in de kopie blijft staan.
//   stand()          berichten (src/content/nieuws) met waar ze staan (live, alleen proefsite, gewijzigd), pagina's, wat er bij Publiceer
//                    meegaat (origin/main...origin/staging), en of het bewerken aan staat.
//   concept(b)       Davids titel, tekst en foto's → één markdown-bericht in Davids eigen woorden (niets herschreven) + foto's opnieuw
//                    gecodeerd (sharp: gedraaid, ≤ 2000 px, ZONDER exif/gps) → bouwen moet slagen → commit op staging → proefsite.
//   weg(b)           een concept dat alleen op de proefsite staat weer weghalen (nooit iets wat al live is).
//   publiceer(b)     staging → main (merge --no-ff), alleen als staging nog precies is wat David zag (sha) en de bouw slaagt. De server
//                    roept dit aan na Davids knop met een verse bevestiging van dat apparaat (telefoon of pc, wv4664); de machinekamer
//                    via mk-scripts/ghawa-publiceer.js op Davids opdracht in de app (b.door = wie + citaat, in merge-bericht en site-log).
//   vergelijk(...)   de bedragen die de site toont (uit origin/main) naast de app: alleen totalen.
// Grondwet 1: concept en publiceren staan pas aan als het aan-bestand er is (gezet na Davids Ja op de grondwet-aanvulling). Zonder dat
// bestand alleen lezen. Geen donateursnamen of rekeningnummers vanuit de pod naar de site: de pod schrijft alleen wat David typte en zijn
// foto's; staat er toch een naam uit de donateurslijst of een IBAN in, dan zegt de app dat vóór Publiceer (David beslist, niets geschrapt).
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const crypto = require('crypto');

const CATEGORIEEN = ['bouw', 'fondsenwerving', 'bestuur', 'ter-plaatse', 'overig'];
const MAX_FOTOS = 6;
const MAX_FOTO = 12 * 1024 * 1024;
const NIEUWS = 'src/content/nieuws';
const ASSETS = 'src/content/assets/nieuws';
// wv3954 (L04, besluitenpagina nr 904): de ene pagina waarvan de bedragen van main mogen afwijken, alleen als de schakelaar aan staat.
const BEDRAG_PAGINA = 'src/pages/donatiedoelen.astro';
const IBAN = /\b[A-Z]{2}\d{2}\s?(?:[A-Z0-9]{4}\s?){2,7}[A-Z0-9]{1,4}\b/;

function slugVan(titel) {
  const s = String(titel || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, 50).replace(/-+$/, '') || 'bericht';
}
// wv4664: korte vrije tekst over wie publiceerde (één regel, hooguit 300 tekens); leeg = de oude tekst "David met vingerafdruk".
function doorTekst(x) { return String(x == null ? '' : x).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300); }
function yamlTekst(s) { return JSON.stringify(String(s)); }   // JSON-tekst is geldige YAML met dubbele aanhalingstekens
// Frontmatter van een nieuwsbericht: alleen de velden die de lijst toont (geen volledige YAML-lezer nodig).
function kop(md) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(md || ''));
  const uit = {};
  if (!m) return uit;
  for (const r of m[1].split(/\r?\n/)) {
    const x = /^([a-z_]+):\s*(.*)$/.exec(r);
    if (!x || !x[2]) continue;
    let v = x[2].trim();
    if (/^".*"$/.test(v)) { try { v = JSON.parse(v); } catch (e) { v = v.slice(1, -1); } } else if (/^'.*'$/.test(v)) v = v.slice(1, -1).replace(/''/g, "'");
    uit[x[1]] = v;
  }
  uit.fotos = (m[1].match(/^\s+- bron:/gm) || []).length + (uit.hoofdfoto ? 1 : 0);
  return uit;
}
// Samenvatting (20–280 tekens, verplicht in het schema): de eerste zin(nen) van Davids tekst, niets herschreven.
function samenvattingVan(tekst) {
  const plat = String(tekst).replace(/[#*_>`[\]]/g, '').replace(/\s+/g, ' ').trim();
  if (plat.length <= 280) return plat;
  const zinnen = plat.match(/[^.!?]+[.!?]+/g) || [];
  let s = '';
  for (const z of zinnen) { if ((s + z).trim().length > 279) break; s += z; }
  s = s.trim();
  return s.length >= 20 ? s : plat.slice(0, 278).replace(/\s+\S*$/, '') + '…';
}
function markdown(v) {
  const r = ['---', 'titel: ' + yamlTekst(v.titel), 'datum: ' + v.datum, 'samenvatting: ' + yamlTekst(v.samenvatting), 'type: ' + v.type, 'categorie: ' + v.categorie];
  if (v.fotos.length) {
    r.push('hoofdfoto: ' + yamlTekst('../assets/nieuws/' + v.slug + '/' + v.fotos[0].bestand), 'hoofdfoto_alt: ' + yamlTekst(v.fotos[0].alt));
    if (v.fotos.length > 1) {
      r.push('fotos:');
      for (const f of v.fotos.slice(1)) r.push('  - bron: ' + yamlTekst('../assets/nieuws/' + v.slug + '/' + f.bestand), '    alt: ' + yamlTekst(f.alt));
    }
  }
  r.push('---', '', String(v.tekst).replace(/\r\n/g, '\n').trim(), '');
  return r.join('\n');
}
function soortFoto(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf.length > 12 && buf.slice(4, 8).toString('latin1') === 'ftyp' && /^(heic|heix|mif1|msf1|avif)$/.test(buf.slice(8, 12).toString('latin1'))) return 'heic';
  return null;
}
// Tekst van een .astro/.html-bron zonder opmaak, voor het lezen van bedragen.
function platteTekst(s) { return String(s || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' '); }
const getal = (s) => (s == null ? null : Number(String(s).replace(/\./g, '').replace(',', '.')));
// De bedragen die de site toont tegenover de app. Alleen totalen; een getal dat niet te lezen is, wordt 'niet gevonden' (geen verschil).
function vergelijk(paginas, app) {
  const dd = platteTekst(paginas.donatiedoelen), dn = platteTekst(paginas.doneren);
  let m;
  const site = {};
  if ((m = /Totaal bouw\s+GMD\s*([\d.]+)\s+€\s*([\d.]+)/.exec(dd))) { site.bouw_gmd = getal(m[1]); site.bouw_eur = getal(m[2]); }
  if ((m = /GMD\s*(\d+)\s*=\s*€\s*1\b/.exec(dd))) site.koers = getal(m[1]);
  if ((m = /AFAS[^€]{0,250}€\s*([\d.]+)/.exec(dn))) site.afas_eur = getal(m[1]);
  const rijen = [
    { id: 'bouw_gmd', wat: 'Bouw, totaal begroot', eenheid: 'GMD', site: site.bouw_gmd, app: app.bouw_gmd, waar: 'Donatiedoelen' },
    { id: 'koers', wat: 'Koers (dalasi per euro)', eenheid: 'GMD', site: site.koers, app: app.koers, waar: 'Donatiedoelen' },
    { id: 'afas_eur', wat: 'AFAS Foundation, toegezegd', eenheid: '€', site: site.afas_eur, app: app.afas_eur, waar: 'Doneren' },
  ].map((r) => Object.assign(r, { site: r.site == null ? null : r.site, gelijk: r.site == null || r.app == null ? null : Math.round(r.site) === Math.round(r.app) }));
  return { rijen, verschillen: rijen.filter((r) => r.gelijk === false).length, niet_gevonden: rijen.filter((r) => r.site == null).map((r) => r.id) };
}
function namenIn(tekst, namen) {
  const t = ' ' + String(tekst || '').toLowerCase().replace(/\s+/g, ' ') + ' ';
  const hit = [];
  for (const n of namen || []) {
    const s = String(n || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (s.length < 5 || hit.includes(n)) continue;
    const re = new RegExp('(^|[^a-z0-9à-ÿ])' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9à-ÿ])');
    if (re.test(t)) hit.push(n);
  }
  return hit;
}

// ── wv3954 (L04): de begroting op Donatiedoelen gelijk aan de app ──
// bedragenPagina(md, app) vervangt het blok <section class="begroting-sectie"> door de fasen en posten uit de app (zelfde opmaak/klassen),
// rekent de euro's in de tabel Jaarlijkse kosten om met de koers van de app en zet die koers in de noot. De rest van de pagina blijft
// letterlijk staan. alleenBedragen(oud, nieuw) is de poort: buiten dat blok mogen alleen cijfers verschillen, en in het blok staat alleen
// tabelopmaak met tekst (geen script, geen Astro-expressie, geen link).
const BEGROTING_RE = /<section class="begroting-sectie">[\s\S]*?<\/section>/g;
const JAARLIJKS_RE = /<section class="jaarlijks-sectie">[\s\S]*?<\/section>/;
const html = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
const punt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const hoofdletter = (t) => { const x = String(t || '').trim(); return x ? x[0].toUpperCase() + x.slice(1) : x; };
function datumNl(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Number(m[3]) + '-' + Number(m[2]) + '-' + m[1] : null; }
function bedragenPagina(md, app) {
  md = String(md || '');
  const k = Number(app && app.koers);
  if (!(k > 0 && k < 1000)) return { fout: 'de koers in de app ontbreekt' };
  const fasen = ((app && app.fasen) || []).filter((f) => f && Number(f.gmd) > 0);
  if (!fasen.length || !(Number(app.bouw_gmd) > 0)) return { fout: 'de begroting in de app is leeg' };
  if ((md.match(BEGROTING_RE) || []).length !== 1) return { fout: 'de pagina Donatiedoelen heeft niet precies één begrotingsblok; dat moet de machinekamer bekijken' };
  const eur = (g) => '€ ' + punt(g / k);
  const r = [];
  r.push('<section class="begroting-sectie">', '      <h2>Kosten bouw</h2>',
    '      <p>De bouw verloopt in ' + (['', 'één', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen', 'tien'][fasen.length] || fasen.length) + ' delen. Hieronder een samenvatting van de begroting' + (datumNl(app.datastand) ? ' (stand ' + datumNl(app.datastand) + ')' : '') + '; klik op elk deel voor de uitgebreide uitsplitsing.</p>',
    '', '      <div class="totaal-tabel-wrapper">', '        <table class="totaal-tabel">', '          <thead>', '            <tr>',
    '              <th>Fase</th>', '              <th>Omschrijving</th>', '              <th class="bedrag">GMD</th>', '              <th class="bedrag">EUR</th>',
    '            </tr>', '          </thead>', '          <tbody>');
  for (const f of fasen) {
    r.push('            <tr>', '              <td><strong>' + html(f.naam) + '</strong></td>', '              <td>' + html(hoofdletter(f.omschrijving)) + '</td>',
      '              <td class="bedrag">GMD ' + punt(f.gmd) + '</td>', '              <td class="bedrag">' + eur(f.gmd) + '</td>', '            </tr>');
  }
  r.push('            <tr class="totaal-rij">', '              <td colspan="2"><strong>Totaal bouw</strong></td>',
    '              <td class="bedrag"><strong>GMD ' + punt(app.bouw_gmd) + '</strong></td>', '              <td class="bedrag"><strong>' + eur(app.bouw_gmd) + '</strong></td>',
    '            </tr>', '          </tbody>', '        </table>', '      </div>', '', '      <!-- Uitklapbare details per fase -->', '      <div class="fases">', '');
  for (const f of fasen) {
    const posten = (f.posten || []).filter((p) => p && Number(p.gmd) > 0);
    r.push('        <details class="fase-details">', '          <summary>',
      '            <span class="fase-titel">' + html(f.naam) + ' — ' + html(hoofdletter(f.omschrijving)) + ' (' + eur(f.gmd) + ')</span>', '          </summary>',
      '          <div class="fase-inhoud">', '            <table class="detail-tabel">',
      '              <thead><tr><th>Post</th><th class="bedrag">GMD</th><th class="bedrag">EUR</th></tr></thead>', '              <tbody>');
    for (const p of posten) r.push('                <tr><td>' + html(p.naam) + '</td><td class="bedrag">' + punt(p.gmd) + '</td><td class="bedrag">' + eur(p.gmd) + '</td></tr>');
    r.push('                <tr class="fase-totaal"><td><strong>' + html(f.naam) + ' totaal</strong></td><td class="bedrag"><strong>' + punt(f.gmd) + '</strong></td><td class="bedrag"><strong>' + eur(f.gmd) + '</strong></td></tr>',
      '              </tbody>', '            </table>', '          </div>', '        </details>', '');
  }
  r.push('      </div>', '    </section>');
  let uit = md.replace(BEGROTING_RE, () => r.join('\n'));
  // Jaarlijkse kosten: alleen de euro's naast een GMD-bedrag opnieuw uitrekenen (de GMD-bedragen zelf blijven staan)
  uit = uit.replace(JAARLIJKS_RE, (blok) => blok.replace(/(<td class="bedrag">(?:<strong>)?)([\d.]+)((?:<\/strong>)?<\/td>\s*<td class="bedrag">(?:<strong>)?€ ?)([\d.]+)/g,
    (x, a, g, b) => a + g + b + punt(Number(g.replace(/\./g, '')) / k)));
  uit = uit.replace(/(Wisselkoers circa GMD )\d+( = €\s?1\b)/, (x, a, b) => a + Math.round(k) + b);
  return { tekst: uit };
}
const BEGROTING_TAG = /<\/?(?:section|h2|p|div|table|thead|tbody|tr|th|td|strong|details|summary|span)(?: class="[a-z -]{1,40}")?(?: colspan="\d")?>|<!-- [A-Za-z ]{1,60} -->/g;
function alleenBedragen(oud, nieuw) {
  oud = String(oud || ''); nieuw = String(nieuw || '');
  const bo = oud.match(BEGROTING_RE) || [], bn = nieuw.match(BEGROTING_RE) || [];
  if (bo.length !== 1 || bn.length !== 1) return false;
  const cijferloos = (t) => t.replace(BEGROTING_RE, '§').replace(/\d[\d.]*/g, '#');
  if (cijferloos(oud) !== cijferloos(nieuw)) return false;
  const rest = bn[0].replace(BEGROTING_TAG, ' ');
  return !/[<>{}`]/.test(rest) && !/&(?!amp;|lt;|gt;|quot;|#123;|#125;|nbsp;)/.test(rest);
}

function maak(cfg) {
  const c = Object.assign({ map: '/opt/data/ghawa/site', url: 'https://github.com/Socev/ghawa-site.git', cred: '/opt/data/.git-credentials-socev',
    proefsite: 'https://staging-ghawa.david-e5f.workers.dev', site: 'https://www.ghawa.org', aanPad: '/opt/data/ghawa/site-aan.json',
    logPad: '/opt/data/ghawa/site-log.jsonl', bedragenAanPad: '/opt/data/ghawa/site-bedragen-aan.json', bouwen: true, namen: () => [], nu: () => new Date() }, cfg || {});
  let rij = Promise.resolve();
  let gehaald = 0;
  function opRij(fn) { const p = rij.then(fn, fn); rij = p.then(() => null, () => null); return p; }   // één git-handeling tegelijk
  function draai(cmd, args, opt) {
    // review wv2883 MOET 1: npm (install en bouw) krijgt een kale omgeving zonder één variabele van de pod (geen sleutels) en een eigen HOME
    const kaal = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: path.join(os.tmpdir(), 'ghawa-site-home'), LANG: 'C.UTF-8', CI: '1', ASTRO_TELEMETRY_DISABLED: '1' };
    const env = cmd === 'npm' ? Object.assign(kaal, (opt && opt.env) || {}) : Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false' }, (opt && opt.env) || {});
    return new Promise((ok) => {
      execFile(cmd, args, { cwd: (opt && opt.cwd) || c.map, timeout: (opt && opt.timeout) || 120000, maxBuffer: 32 * 1024 * 1024, env },
      (fout, stdout, stderr) => ok({ ok: !fout, code: fout ? (fout.code == null ? -1 : fout.code) : 0, out: String(stdout || ''), err: String(stderr || '') }));
    });
  }
  const GIT_C = () => ['-c', 'credential.helper=', '-c', 'credential.helper=store --file=' + c.cred, '-c', 'user.name=OVIS GHAWA (Socev)', '-c', 'user.email=bot@ghawa.org',
    '-c', 'commit.gpgsign=false'];
  const git = (args, opt) => draai('git', GIT_C().concat(args), opt);
  async function gitOk(args, opt) { const r = await git(args, opt); if (!r.ok) throw Object.assign(new Error('git ' + args[0] + ': ' + kortFout(r.err || r.out)), { git: true }); return r.out; }
  function kortFout(s) { return String(s || '').replace(/https?:\/\/[^@\s]*@/g, 'https://').split('\n').filter(Boolean).slice(-3).join(' · ').slice(0, 300); }
  const aan = () => { try { return JSON.parse(fs.readFileSync(c.aanPad, 'utf8')).aan === true; } catch (e) { return false; } };
  // wv3954 (L04): de schakelaar voor de bedragenknop (uit tot David Ja zegt op de kaart; het register noemt alleen berichten)
  const bedragenAan = () => { try { return JSON.parse(fs.readFileSync(c.bedragenAanPad, 'utf8')).aan === true; } catch (e) { return false; } };
  function log(x) { try { fs.appendFileSync(c.logPad, JSON.stringify(Object.assign({ op: c.nu().toISOString() }, x)) + '\n', { mode: 0o600 }); } catch (e) { /* log is bijzaak */ } }
  function laatsteLog(n) {
    try { return fs.readFileSync(c.logPad, 'utf8').trim().split('\n').slice(-(n || 5)).map((r) => { try { return JSON.parse(r); } catch (e) { return null; } }).filter(Boolean).reverse(); }
    catch (e) { return []; }
  }
  async function zorgKopie() {
    if (fs.existsSync(path.join(c.map, '.git'))) return;
    fs.mkdirSync(path.dirname(c.map), { recursive: true });
    await gitOk(['clone', '--quiet', c.url, c.map], { cwd: path.dirname(c.map), timeout: 300000 });
  }
  async function haal(dwing) {
    await zorgKopie();
    if (!dwing && Date.now() - gehaald < 60000) return;
    await gitOk(['fetch', '--quiet', '--prune', 'origin']);
    gehaald = Date.now();
  }
  const sha = async (ref) => (await gitOk(['rev-parse', ref])).trim();
  async function boom(ref, map) {   // pad → blob
    const out = await gitOk(['ls-tree', '-r', ref, '--', map]);
    const m = new Map();
    for (const r of out.split('\n')) { const x = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(r); if (x) m.set(x[2], x[1]); }
    return m;
  }
  const toon = (ref, p) => gitOk(['show', ref + ':' + p]);
  const lijstUrl = (basis, slug) => basis.replace(/\/+$/, '') + '/voortgang/' + slug + '/';

  function stand() { return opRij(standNu); }   // review MOET 3: ook lezen in de wachtrij (één git-handeling tegelijk, één stel refs)
  async function standNu() {
    await haal(false);
    const [live, proef] = [await sha('origin/main'), await sha('origin/staging')];
    const bm = await boom('origin/main', NIEUWS), bs = await boom('origin/staging', NIEUWS);
    const paden = [...new Set([...bm.keys(), ...bs.keys()])].filter((p) => /\.md$/.test(p)).sort().reverse();
    const namen = c.namen() || [];
    const berichten = [];
    for (const p of paden) {
      const slug = path.basename(p, '.md');
      const waar = !bm.has(p) ? 'proef' : !bs.has(p) ? 'weg-op-proef' : bm.get(p) === bs.get(p) ? 'live' : 'gewijzigd';
      const md = await toon(bs.has(p) ? 'origin/staging' : 'origin/main', p);
      const k = kop(md);
      const b = { slug, titel: k.titel || slug, datum: k.datum || slug.slice(0, 10), samenvatting: k.samenvatting || '', categorie: k.categorie || null, fotos: k.fotos || 0, waar,
        live_url: bm.has(p) ? lijstUrl(c.site, slug) : null, proef_url: bs.has(p) ? lijstUrl(c.proefsite, slug) : null };
      if (waar !== 'live') {
        const let_op = [];
        const n = namenIn(md, namen); if (n.length) let_op.push('noemt ' + (n.length === 1 ? 'een naam' : n.length + ' namen') + ' uit de donateurslijst: ' + n.join(', '));
        if (IBAN.test(md)) let_op.push('bevat iets dat op een rekeningnummer lijkt');
        b.let_op = let_op;
      }
      berichten.push(b);
    }
    const po = await boom('origin/main', 'src/pages');
    const paginas = [...po.keys()].filter((p) => /\.astro$/.test(p) && !/\[/.test(p)).map((p) => {
      const rel = p.slice('src/pages/'.length).replace(/\.astro$/, '').replace(/(^|\/)index$/, '');
      return { pad: '/' + rel, naam: rel ? rel.split('/').pop().replace(/-/g, ' ') : 'home', url: c.site.replace(/\/+$/, '') + '/' + (rel ? rel + '/' : '') };
    }).sort((a, b) => a.pad.localeCompare(b.pad));
    // Wat Publiceer meeneemt: de wijzigingen op staging sinds het gemeenschappelijke punt (drie punten), en of er iets te publiceren is.
    const vooruit = Number((await gitOk(['rev-list', '--count', 'origin/main..origin/staging'])).trim()) || 0;
    const ns = vooruit ? (await gitOk(['diff', '--name-status', '--no-renames', 'origin/main...origin/staging'])).trim().split('\n').filter(Boolean)
      .map((r) => { const [st, p] = r.split('\t'); return { st: st[0], pad: p }; }) : [];
    const berichtPaden = new Set(berichten.filter((b) => b.waar !== 'live').map((b) => b.slug));
    const bedragenMee = bedragenAan() && ns.some((x) => x.pad === BEDRAG_PAGINA);   // wv3954: de begroting van de app gaat mee
    const andere = ns.filter((x) => !(x.pad.indexOf(NIEUWS + '/') === 0 || x.pad.indexOf(ASSETS + '/') === 0) && !(bedragenMee && x.pad === BEDRAG_PAGINA));
    return { aan: aan(), bedragen_aan: bedragenAan(), proefsite: c.proefsite, site: c.site, live: { sha: live }, proef: { sha: proef, vooruit,
      berichten: berichten.filter((b) => b.waar !== 'live').map((b) => ({ slug: b.slug, titel: b.titel, waar: b.waar })),
      andere: andere.map((x) => x.st + ' ' + x.pad).slice(0, 30), andere_aantal: andere.length, bedragen: bedragenMee, te_publiceren: vooruit > 0 && ns.length > 0, berichten_aantal: berichtPaden.size },
    berichten, paginas, laatste: laatsteLog(5) };
  }

  // Wegwerp-werkboom op een ref; node_modules van de kopie geleend (gelinkt, nooit gecommit: we voegen alleen genoemde paden toe).
  async function inWerkboom(ref, fn) {
    const wb = fs.mkdtempSync(path.join(os.tmpdir(), 'ghawa-site-'));
    fs.rmdirSync(wb);
    await gitOk(['worktree', 'add', '--quiet', '--detach', wb, ref]);
    try {
      if (fs.existsSync(path.join(c.map, 'node_modules'))) fs.symlinkSync(path.join(c.map, 'node_modules'), path.join(wb, 'node_modules'));
      return await fn(wb);
    } finally {
      await git(['worktree', 'remove', '--force', wb]);
      try { fs.rmSync(wb, { recursive: true, force: true }); } catch (e) { /* al weg */ }
      await git(['worktree', 'prune']);
    }
  }
  // Review wv2883 MOET 1: wat de pod bouwt en naar main zet, verschilt van main ALLEEN in berichten en hun foto's. Bouwcode, pakketten en
  // pagina's komen dus altijd van main (wat Cloudflare al bouwt); een andere wijziging op staging gaat via de machinekamer, niet via de app.
  async function alleenBerichten(wb) {
    const raw = (await gitOk(['diff', '--raw', '--no-renames', 'origin/main', 'HEAD'], { cwd: wb })).trim().split('\n').filter(Boolean);
    // review ronde 2 MOET 1: geen symlink in wat afwijkt (een link onder de fotomap zou bij het schrijven een podbestand kunnen raken)
    if (raw.some((r) => /^:\d{6} 120000 /.test(r) || /^:120000 /.test(r))) return 'De proefsite bevat een snelkoppeling (symlink); dat gaat via de machinekamer.';
    const ns = raw.map((r) => r.split('\t').slice(1).join('\t'));
    let anders = ns.filter((p) => !(p.indexOf(NIEUWS + '/') === 0 || p.indexOf(ASSETS + '/') === 0));
    // wv3954 (L04): Donatiedoelen mag afwijken als de schakelaar aan staat en alleen de bedragen anders zijn (alleenBedragen)
    if (anders.length && anders.includes(BEDRAG_PAGINA) && bedragenAan()) {
      let ok = false;
      try { const p = path.join(wb, BEDRAG_PAGINA); ok = fs.lstatSync(p).isFile() && alleenBedragen(await toon('origin/main', BEDRAG_PAGINA), fs.readFileSync(p, 'utf8')); } catch (e) { ok = false; }
      if (!ok) return 'Op de proefsite is de pagina Donatiedoelen anders dan alleen de bedragen; dat gaat via de machinekamer.';
      anders = anders.filter((p) => p !== BEDRAG_PAGINA);
    }
    return anders.length ? 'De proefsite bevat ook andere wijzigingen dan berichten (' + anders.slice(0, 3).join(', ') + (anders.length > 3 ? ', …' : '') + '); dat gaat via de machinekamer.' : null;
  }
  // node_modules van de kopie volgt het lockbestand van main (stempel = sha256), zonder installatiescripts (ZOU 1)
  async function zorgPakketten() {
    const lock = path.join(c.map, 'package-lock.json'), stempel = path.join(c.map, 'node_modules', '.ghawa-lock');
    await gitOk(['checkout', '--quiet', '--detach', '--force', 'origin/main']);
    const h = fs.existsSync(lock) ? crypto.createHash('sha256').update(fs.readFileSync(lock)).digest('hex') : 'geen';
    let oud = ''; try { oud = fs.readFileSync(stempel, 'utf8').trim(); } catch (e) { oud = ''; }
    if (oud === h) return null;
    const i = await draai('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: c.map, timeout: 600000 });
    if (!i.ok) return 'npm ci: ' + kortFout(i.err || i.out);
    fs.writeFileSync(stempel, h + '\n');
    return null;
  }
  async function bouw(wb) {
    const ab = await alleenBerichten(wb);
    if (ab) return ab;
    if (!c.bouwen) return null;
    const pk = await zorgPakketten();
    if (pk) return pk;
    if (!fs.existsSync(path.join(wb, 'node_modules'))) fs.symlinkSync(path.join(c.map, 'node_modules'), path.join(wb, 'node_modules'));
    const r = await draai('npm', ['run', 'build'], { cwd: wb, timeout: 300000 });
    return r.ok ? null : 'Het bouwen van de site mislukt: ' + kortFout((r.out + '\n' + r.err).split('\n').filter((x) => /error|fout|invalid|Error/i.test(x)).join('\n') || r.err || r.out);
  }
  function sharpLaad() {
    const p = c.sharpPad || path.join(c.map, 'node_modules', 'sharp');
    try { return require(p); } catch (e) { return null; }
  }
  const vandaag = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' }).format(c.nu());

  // Staat er op main iets wat staging nog niet heeft (bijv. een vorige publicatie), dan eerst main in staging: de proefsite = live + concepten.
  async function bijMetMain(wb) {
    if ((await git(['merge-base', '--is-ancestor', 'origin/main', 'HEAD'], { cwd: wb })).ok) return null;
    const m = await git(['merge', '--no-ff', '--no-edit', '-m', 'Staging bijgewerkt met main (OVIS GHAWA)', 'origin/main'], { cwd: wb });
    if (!m.ok) { await git(['merge', '--abort'], { cwd: wb }); return { status: 409, ok: false, fout: 'De proefsite loopt uit de pas met de site (samenvoegen lukt niet); dat moet de machinekamer oplossen.' }; }
    return null;
  }
  async function concept(b) {
    if (!aan()) return { status: 403, ok: false, fout: 'Website bewerken staat nog uit (wacht op je Ja op de kaart over publiceren).' };
    const titel = String((b && b.titel) || '').replace(/\s+/g, ' ').trim();
    const tekst = String((b && b.tekst) || '').replace(/\r\n/g, '\n').trim();
    const categorie = CATEGORIEEN.includes(b && b.categorie) ? b.categorie : 'bouw';
    if (titel.length < 3 || titel.length > 120) return { status: 400, ok: false, fout: 'Titel: 3 tot 120 tekens.' };
    if (tekst.length < 20 || tekst.length > 20000) return { status: 400, ok: false, fout: 'Tekst: minstens 20 tekens (hooguit 20.000).' };
    const fotosIn = Array.isArray(b.fotos) ? b.fotos : [];
    if (fotosIn.length > MAX_FOTOS) return { status: 400, ok: false, fout: 'Hooguit ' + MAX_FOTOS + ' foto\'s per bericht.' };
    const fotos = [];
    if (fotosIn.length) {
      const sharp = sharpLaad();
      if (!sharp) return { status: 503, ok: false, fout: 'Foto\'s kunnen nu niet (de beeldbewerking ontbreekt op de pod); probeer het zonder foto of later.' };
      for (let i = 0; i < fotosIn.length; i++) {
        const f = fotosIn[i] || {};
        const b64 = typeof f.bestand === 'string' ? f.bestand : '';
        if (!b64 || b64.length > Math.ceil(MAX_FOTO * 4 / 3) + 8 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) return { status: 400, ok: false, fout: 'Foto ' + (i + 1) + ': leeg of te groot (hooguit 12 MB).' };
        const buf = Buffer.from(b64, 'base64');
        if (!soortFoto(buf)) return { status: 400, ok: false, fout: 'Foto ' + (i + 1) + ': geen jpg, png, webp of heic.' };
        let uit;
        try { uit = await sharp(buf, { failOn: 'error' }).rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85, mozjpeg: true }).toBuffer(); }
        catch (e) { return { status: 400, ok: false, fout: 'Foto ' + (i + 1) + ' is niet te lezen.' }; }
        const alt = String(f.alt || '').replace(/\s+/g, ' ').trim();
        fotos.push({ bytes: uit, bestand: 'foto-' + String(i + 1).padStart(2, '0') + '.jpg', alt: alt.length >= 3 ? alt.slice(0, 200) : 'Foto bij: ' + titel });
      }
    }
    return opRij(async () => {
      await haal(true);
      const datum = vandaag();
      const bs = await boom('origin/staging', NIEUWS), bm = await boom('origin/main', NIEUWS);
      let slug = datum + '-' + slugVan(titel), n = 2;
      while (bs.has(NIEUWS + '/' + slug + '.md') || bm.has(NIEUWS + '/' + slug + '.md')) slug = datum + '-' + slugVan(titel) + '-' + n++;
      const v = { titel, tekst, datum, slug, categorie, type: tekst.length > 1200 ? 'lang' : 'kort', samenvatting: samenvattingVan(tekst), fotos };
      if (v.samenvatting.length < 20) return { status: 400, ok: false, fout: 'Tekst: de eerste zin moet minstens 20 tekens hebben.' };
      return inWerkboom('origin/staging', async (wb) => {
        // Staat er op main iets wat staging nog niet heeft (bijv. een vorige publicatie), dan eerst main in staging: de proefsite = live + concepten.
        const bm2 = await bijMetMain(wb); if (bm2) return bm2;
        // eerst de controle (alleen berichten, geen symlink), dan pas schrijven; elke map op het pad moet een echte map zijn en elk bestand nieuw
        const ab = await alleenBerichten(wb);
        if (ab) return { status: 422, ok: false, fout: 'Er is niets op de proefsite gezet. ' + ab };
        const echteMap = (rel) => { let p = wb; for (const d of rel.split('/')) { p = path.join(p, d); if (!fs.existsSync(p)) fs.mkdirSync(p); else if (!fs.lstatSync(p).isDirectory()) return false; } return true; };
        if (!echteMap(NIEUWS) || (fotos.length && !echteMap(ASSETS))) return { status: 409, ok: false, fout: 'De mappen van de site zijn niet zoals verwacht; dat moet de machinekamer bekijken.' };
        fs.writeFileSync(path.join(wb, NIEUWS, slug + '.md'), markdown(v), { flag: 'wx' });
        const toe = [path.join(NIEUWS, slug + '.md')];
        if (fotos.length) {
          const am = path.join(wb, ASSETS, slug);
          if (fs.existsSync(am)) return { status: 409, ok: false, fout: 'Er staan al foto\'s onder deze naam op de proefsite; kies een andere titel.' };
          fs.mkdirSync(am);
          for (const f of fotos) fs.writeFileSync(path.join(am, f.bestand), f.bytes, { flag: 'wx' });
          toe.push(path.join(ASSETS, slug));
        }
        const fb = await bouw(wb);
        if (fb) return { status: 422, ok: false, fout: 'Er is niets op de proefsite gezet. ' + fb };
        await gitOk(['add', '--'].concat(toe), { cwd: wb });
        await gitOk(['commit', '--quiet', '-m', 'Nieuw bericht (concept, OVIS GHAWA): ' + titel], { cwd: wb });
        const p = await git(['push', '--quiet', 'origin', 'HEAD:refs/heads/staging'], { cwd: wb });
        if (!p.ok) return { status: 409, ok: false, fout: 'Op de proefsite zetten lukte niet (' + kortFout(p.err) + '); probeer het zo opnieuw.' };
        const nieuw = (await gitOk(['rev-parse', 'HEAD'], { cwd: wb })).trim();
        gehaald = 0;
        log({ wat: 'concept', slug, sha: nieuw.slice(0, 12), fotos: fotos.length });
        const let_op = [];
        const nm = namenIn(titel + '\n' + tekst + '\n' + fotos.map((f) => f.alt).join('\n'), c.namen() || []);
        if (nm.length) let_op.push('noemt ' + (nm.length === 1 ? 'een naam' : nm.length + ' namen') + ' uit de donateurslijst: ' + nm.join(', '));
        if (IBAN.test(titel + ' ' + tekst)) let_op.push('bevat iets dat op een rekeningnummer lijkt');
        return { status: 200, ok: true, slug, sha: nieuw, proef_url: lijstUrl(c.proefsite, slug), let_op, samenvatting: v.samenvatting };
      });
    });
  }

  async function weg(b) {
    if (!aan()) return { status: 403, ok: false, fout: 'Website bewerken staat nog uit (wacht op je Ja op de kaart over publiceren).' };   // review MOET 2
    const slug = String((b && b.slug) || '');
    if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9-]{1,60}$/.test(slug)) return { status: 400, ok: false, fout: 'onbekend bericht' };
    return opRij(async () => {
      await haal(true);
      const p = NIEUWS + '/' + slug + '.md';
      const bs = await boom('origin/staging', NIEUWS), bm = await boom('origin/main', NIEUWS);
      if (!bs.has(p)) return { status: 404, ok: false, fout: 'Dat concept staat niet (meer) op de proefsite.' };
      if (bm.has(p)) return { status: 409, ok: false, fout: 'Dit bericht staat al op www.ghawa.org; weghalen van de site gaat niet met deze knop.' };
      const titel = kop(await toon('origin/staging', p)).titel || slug;
      return inWerkboom('origin/staging', async (wb) => {
        await gitOk(['rm', '-r', '--quiet', '--', p], { cwd: wb });
        if (fs.existsSync(path.join(wb, ASSETS, slug))) await gitOk(['rm', '-r', '--quiet', '--', ASSETS + '/' + slug], { cwd: wb });
        await gitOk(['commit', '--quiet', '-m', 'Concept weggehaald (OVIS GHAWA): ' + titel], { cwd: wb });
        const r = await git(['push', '--quiet', 'origin', 'HEAD:refs/heads/staging'], { cwd: wb });
        if (!r.ok) return { status: 409, ok: false, fout: 'Weghalen lukte niet (' + kortFout(r.err) + '); probeer het zo opnieuw.' };
        gehaald = 0;
        log({ wat: 'weg', slug });
        return { status: 200, ok: true, slug };
      });
    });
  }

  async function publiceer(b) {
    if (!aan()) return { status: 403, ok: false, fout: 'Publiceren staat nog uit (wacht op je Ja op de kaart over publiceren).' };
    const gezien = String((b && b.sha) || '');
    if (!/^[0-9a-f]{40}$/.test(gezien)) return { status: 400, ok: false, fout: 'Ververs het scherm en probeer opnieuw.' };
    return opRij(async () => {
      await haal(true);
      const proef = await sha('origin/staging');
      if (proef !== gezien) return { status: 409, ok: false, fout: 'De proefsite is veranderd sinds je keek; er is niets gepubliceerd. Kijk opnieuw en druk dan nog eens.' };
      if ((await git(['merge-base', '--is-ancestor', 'origin/staging', 'origin/main'])).ok) return { status: 409, ok: false, fout: 'Er staat niets nieuws op de proefsite.' };
      const ns = (await gitOk(['diff', '--name-only', '--no-renames', '--diff-filter=AM', 'origin/main...' + proef, '--', NIEUWS])).trim().split('\n').filter(Boolean);
      const slugs = ns.filter((p) => /\.md$/.test(p)).map((p) => path.basename(p, '.md'));
      const tijd = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }).format(c.nu());
      const door = doorTekst(b && b.door);   // wv4664: wie publiceerde (David met vingerafdruk, David op de pc, of de machinekamer met zijn citaat)
      return inWerkboom('origin/main', async (wb) => {
        const m = await git(['merge', '--no-ff', '--no-edit', '-m', 'Publiceren op www.ghawa.org (OVIS GHAWA, ' + (door || 'David met vingerafdruk') + ' ' + tijd + ')' + (slugs.length ? ': ' + slugs.join(', ') : ''), proef], { cwd: wb });
        if (!m.ok) { await git(['merge', '--abort'], { cwd: wb }); return { status: 409, ok: false, fout: 'Samenvoegen met de site lukt niet; er is niets gepubliceerd. Dat moet de machinekamer oplossen.' }; }
        const fb = await bouw(wb);
        if (fb) return { status: 422, ok: false, fout: 'Er is niets gepubliceerd. ' + fb };
        const r = await git(['push', '--quiet', 'origin', 'HEAD:refs/heads/main'], { cwd: wb });
        if (!r.ok) return { status: 409, ok: false, fout: 'Publiceren lukte niet (' + kortFout(r.err) + '); er is niets veranderd. Probeer het zo opnieuw.' };
        const nieuw = (await gitOk(['rev-parse', 'HEAD'], { cwd: wb })).trim();
        gehaald = 0;
        log(Object.assign({ wat: 'publiceer', sha: nieuw.slice(0, 12), proef: proef.slice(0, 12), berichten: slugs }, door ? { door } : {}));
        return { status: 200, ok: true, sha: nieuw, berichten: slugs, urls: slugs.map((s) => lijstUrl(c.site, s)), site: c.site };
      });
    });
  }

  // wv3954 (L04): de begroting van de app op de proefsite (alleen Donatiedoelen, alleen de bedragen). app = ghawa.js siteBedragen().
  async function bedragen(app) {
    if (!aan()) return { status: 403, ok: false, fout: 'Website bewerken staat nog uit (wacht op je Ja op de kaart over publiceren).' };
    if (!bedragenAan()) return { status: 403, ok: false, fout: 'De knop voor de bedragen staat nog uit (wacht op je Ja op de kaart in Voor jou).' };
    if (!app) return { status: 503, ok: false, fout: 'De GHAWA-cijfers zijn nu niet te lezen.' };
    return opRij(async () => {
      await haal(true);
      return inWerkboom('origin/staging', async (wb) => {
        const bm2 = await bijMetMain(wb); if (bm2) return bm2;
        const ab = await alleenBerichten(wb);
        if (ab) return { status: 422, ok: false, fout: 'Er is niets op de proefsite gezet. ' + ab };
        const p = path.join(wb, BEDRAG_PAGINA);
        if (!fs.existsSync(p) || !fs.lstatSync(p).isFile()) return { status: 409, ok: false, fout: 'De pagina Donatiedoelen staat niet op de proefsite; dat moet de machinekamer bekijken.' };
        const oud = fs.readFileSync(p, 'utf8');
        const r = bedragenPagina(oud, app);
        if (r.fout) return { status: 422, ok: false, fout: 'Er is niets op de proefsite gezet: ' + r.fout + '.' };
        const url = c.proefsite.replace(/\/+$/, '') + '/donatiedoelen/';
        if (r.tekst === oud) return { status: 200, ok: true, ongewijzigd: true, proef_url: url };
        if (!alleenBedragen(await toon('origin/main', BEDRAG_PAGINA), r.tekst)) return { status: 422, ok: false, fout: 'Er is niets op de proefsite gezet: de nieuwe pagina wijkt meer af dan alleen de bedragen.' };
        fs.writeFileSync(p, r.tekst);
        const fb = await bouw(wb);
        if (fb) return { status: 422, ok: false, fout: 'Er is niets op de proefsite gezet. ' + fb };
        await gitOk(['add', '--', BEDRAG_PAGINA], { cwd: wb });
        await gitOk(['commit', '--quiet', '-m', 'Bedragen Donatiedoelen gelijk aan OVIS GHAWA (koers ' + Math.round(app.koers) + ', totaal bouw GMD ' + punt(app.bouw_gmd) + ')'], { cwd: wb });
        const ps = await git(['push', '--quiet', 'origin', 'HEAD:refs/heads/staging'], { cwd: wb });
        if (!ps.ok) return { status: 409, ok: false, fout: 'Op de proefsite zetten lukte niet (' + kortFout(ps.err) + '); probeer het zo opnieuw.' };
        const nieuw = (await gitOk(['rev-parse', 'HEAD'], { cwd: wb })).trim();
        gehaald = 0;
        log({ wat: 'bedragen', sha: nieuw.slice(0, 12), koers: Math.round(app.koers) });
        return { status: 200, ok: true, sha: nieuw, proef_url: url };
      });
    });
  }

  // De pagina's met bedragen zoals ze op main staan (= wat Cloudflare op www.ghawa.org zet); wv3954: ref 'origin/staging' = de proefsite.
  function sitePaginas(ref) {
    const r = ref === 'origin/staging' ? ref : 'origin/main';
    return opRij(async () => {
      await haal(false);
      const lees = async (p) => { try { return await toon(r, p); } catch (e) { return ''; } };
      // wv2886 (fase 4): ook de ANBI-pagina's en welke stukken er in public/anbi staan (pad → blob, om een gekopieerd jaarformulier te zien)
      let anbiBestanden = [];
      try { anbiBestanden = [...(await boom('origin/main', 'public/anbi'))]; } catch (e) { anbiBestanden = []; }
      return { donatiedoelen: await lees('src/pages/donatiedoelen.astro'), doneren: await lees('src/pages/doneren.astro'),
        anbi: { statuten: await lees('src/pages/anbi/statuten.astro'), beleidsplan: await lees('src/pages/anbi/beleidsplan.astro'),
          publicatieplicht: await lees('src/pages/anbi/publicatieplicht.astro') }, anbiBestanden };
    });
  }
  return { stand, concept, weg, publiceer, bedragen, sitePaginas, aan, bedragenAan };
}

module.exports = { maak, vergelijk, bedragenPagina, alleenBedragen, BEDRAG_PAGINA, kop, markdown, samenvattingVan, slugVan, namenIn, soortFoto, CATEGORIEEN };
