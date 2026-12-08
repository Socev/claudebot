#!/usr/bin/env node
/*
 * tunnel-inrichten.js — richt de Cloudflare-tunnel socev-olares in (uitwijk stap 2, 6-10-2026).
 * Bouwplan: vault 01_Ontwikkeling/Uitwijk claudebot en n8n - bouwplan (6-10-2026).md §4.4 en §10.
 *
 * Idempotent: elke stap kijkt eerst wat er al staat. Draai als 'claude' in de pod (CLOUDFLARE_API_TOKEN en
 * SUPABASE_SERVICE_ROLE uit de pod-omgeving). Alleen namen en uitkomsten in de uitvoer, nooit een waarde.
 *
 *   node tools/tunnel-inrichten.js toets                 alleen de toets van buiten (via de Cloudflare-rand)
 *   node tools/tunnel-inrichten.js ingress               alleen de ingress opnieuw zetten (zie INGRESS hieronder) + toets
 *   [INVOERCODE=…] node tools/tunnel-inrichten.js inrichten   (zonder INVOERCODE: kluisstap overgeslagen)
 *       1. tunnel socev-olares (remote-managed) zoeken of aanmaken          [token: Cloudflare Tunnel Bewerken]
 *       2. ingress zetten (wat de tunnel doorlaat, zie INGRESS hieronder)
 *       3. tunneltoken -> kluis cloudflare_tunnel_token_olares via sb_secret_toevoegen (eenmalige invoercode)
 *       4. DNS: n8n.huisdokter.dev (oud dood record) en socev.huisdokter.dev -> <id>.cfargotunnel.com
 *       5. overbrugging: draait er nog geen cloudflared, dan één los proces met alleen TUNNEL_TOKEN in de omgeving
 *          (tot de eerstvolgende podstart; daarna start server.js zelf het kind uit de kluiswaarde)
 *       6. toets
 *   node tools/tunnel-inrichten.js app-pod              Socev-app fase 1 (7-10-2026): pod-ingang app-pod.socev.dev
 *       a. servicetoken "Socev-app Functions" (Access) zoeken of aanmaken -> Pages-secrets APP_POD_CLIENT_ID/_SECRET
 *          + /opt/data/socev-app-data/geheim/servicetoken.json (0600, alleen voor de toets hieronder)
 *          (na de productietoets client_secret eruit halen: Fable-review 7-10 #10; de stap blijft dan idempotent)
 *       b. poortgeheim: /opt/data/socev-app-data/geheim/poort.key (0600) -> Pages-secret APP_POORT_SECRET
 *       c. Access-app op app-pod.socev.dev die ALLEEN dat servicetoken toelaat (eerst de deur, dan pas DNS)
 *       d. /opt/data/socev-app-data/config.json (aud, teamdomein, client-id; geen geheimen) voor server.js
 *       e. DNS app-pod.socev.dev -> tunnel; f. ingress (alleen ^/app/); g. toets
 *       Bouwplan: vault 01_Ontwikkeling/Socev-app - bouwplan (7-10-2026).md § 4.5. Nieuwe Pages-secrets werken pas na
 *       een nieuwe Pages-uitrol (npm run deploy in /opt/data/socev-app).
 *   node tools/tunnel-inrichten.js tel                  Spraak via de telefoon (Tasker), wv264 9-10-2026: /tel op socev.huisdokter.dev
 *       a. servicetoken "tasker-pixel" (Access, 1 jaar) zoeken of aanmaken -> /opt/data/socev-app-data/geheim/tel-servicetoken.json
 *          (0600; de pod geeft het één keer door bij /tel/koppel met een verse code uit de app, daarna staat het alleen in Tasker)
 *       b. Access-app op socev.huisdokter.dev/tel/{beurt,uit,deel,gespeeld} die ALLEEN dat token toelaat, met
 *          service_auth_401_redirect (geen inlogpagina onder huisdokter.dev; /tel/koppel valt er bewust buiten)
 *       c. /opt/data/socev-app-data/tel-config.json (aud, teamdomein, client-id; geen geheimen) voor server.js
 *       d. ingress (alleen de vijf /tel-paden) + toets. TEL_DIENST=http://localhost:<poort> stuurt /tel tijdelijk naar
 *          een proefserver (ketentoets vóór de uitrol); daarna 'ingress' zonder TEL_DIENST.
 *       Bouwplan: vault 01_Ontwikkeling/Spraak via de telefoon (Tasker) - bouwplan (9-10-2026).md § 6 en § 8.
 *   node tools/tunnel-inrichten.js qwen-eemwerk         Briefwijzer route lokaal (wv288, 9-10-2026): Qwen 3.8 op de Olares
 *       a. servicetoken "eemwerk-worker" (Access, 1 jaar) zoeken of aanmaken; het geheim staat alleen tijdelijk in
 *          /opt/data/socev-app-data/geheim/eemwerk-servicetoken.json (0600)
 *       b. Worker-secrets LOKAAL_CF_ID/LOKAAL_CF_GEHEIM van Worker eemwerk via wrangler (waarde alleen via stdin)
 *       c. Access-app op qwen-eemwerk.socev.dev die ALLEEN dat token toelaat, service_auth_401_redirect (kale 401;
 *          Fable 9-10 #7); eerst de deur, dan DNS; d. DNS -> tunnel; e. ingress (alleen /v1/chat/completions en /v1/models)
 *          Tweede slot (Fable 9-10 wv288 #1): de ingressregel eist zelf een geldig Access-bewijs (originRequest.access met de
 *          aud uit geheim/qwen-config.json); zonder die aud blijft de hostname helemaal 404.
 *       f. toets; is die volledig groen, dan gaat het tokengeheim van de pod af (Fable 9-10 #9): daarna kent alleen de
 *          Worker het. Rotatie: `qwen-eemwerk --rotatie` (Cloudflare rotate: zelfde client-id, nieuw geheim -> Worker-secrets
 *          opnieuw -> toets -> wissen).
 *       Ontwerp: Socev/eemwerk vervolg/wv286-ontwerp.md; README § Route lokaal.
 *   node tools/tunnel-inrichten.js bank                 Bankluis (wv680, 20-10-2026): bank.socev.dev, alleen GET /bank/terug naar de pod
 *       (geen Access: de bank stuurt Davids browser terug; de pod laat alleen een bekende, onverbruikte state door).
 *       a. ingress (eerst de deur); b. DNS bank.socev.dev -> tunnel; c. toets. Bouwplan bankkoppeling § 5.3.
 *   FAC_EMAILS=<adres>,<adres> [FAC_ALLEEN_KIJKEN=<adres>] node tools/tunnel-inrichten.js facturen [--droog]
 *                                                       Facturen-app F6 (wv856, 23-10-2026): smalle ingang voor de praktijkmanager.
 *       Alleen na Davids Ja (nieuwe Access-apps, servicetoken en DNS) en pas als Facturen live is (F5). --droog: alleen lezen en tonen.
 *       a. Pages-project socev-facturen (zoeken of aanmaken); b. servicetoken "Facturen-ingang Functions" (1 jaar) -> Pages-secrets
 *          FAC_POD_CLIENT_ID/_SECRET + /opt/data/facturen/ingang/geheim/servicetoken.json (0600; na een groene toets het geheim eraf);
 *       c. poortgeheim ingang/geheim/poort.key (0600) -> Pages-secret FAC_POORT_SECRET; d. Pages-secret FAC_TOEGESTAAN = FAC_EMAILS;
 *       e. Access-app op fac-pod.socev.dev: ALLEEN dat servicetoken (kale 401); f. Access-app op facturen.socev.dev: alleen Google-login,
 *          policy = precies FAC_EMAILS, sessie 8 u (Fable wv856 #2); g. ingang/config.json (team, twee aud's, client-id; geen geheimen);
 *       h. DNS fac-pod -> tunnel, ingress alleen ^/fac/ met het Access-bewijs als tweede slot (Fable wv856 #7); i. custom domain
 *          facturen.socev.dev op het Pages-project (+ CNAME); j. gebruikers in de facturendatabase (tools/facturen-gebruiker.js zet; een
 *          adres in FAC_ALLEEN_KIJKEN zonder Bevestigen); k. toets. De site zelf: npm run deploy:facturen in /opt/data/socev-app.
 *       Eén bron voor de adressen (FAC_EMAILS): Access-policy, Pages-secret en tabel gebruiker worden alle drie gezet en vergeleken.
 *   --editor bestaat niet meer (6-10-2026): geen editor en geen inlogpagina onder huisdokter.dev (phishingvlag Google).
 *
 * Nooit `cloudflared tunnel route dns` (kaapt het record); DNS gaat hier via de API.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ACC = '23df9b0607bb70f6d7f15a63ec843d6d';
const ZONE = 'd58516136eb42c086bc872afb55bf169';           // huisdokter.dev
const NAAM = 'socev-olares';
const N8N = 'n8n.huisdokter.dev';
const SOCEV = 'socev.huisdokter.dev';
const N8N_ORIGIN_HOST = 'n8n.primumnonnocere.olares.com'; // vanuit de pod: intern (192.168.20.54), geen Olares-login
// Socev-app (fase 1, 7-10-2026): pod-ingang voor de app-Functions, in de zone socev.dev.
const APP_POD = 'app-pod.socev.dev';
const ZONE_SOCEV = 'e101b5a80b8fb6bf465372bf801e46d3';      // socev.dev
const APP_DATA = '/opt/data/socev-app-data';
const APP_GEHEIM = path.join(APP_DATA, 'geheim');
const APP_ST_NAAM = 'Socev-app Functions';
const APP_ACCESS_NAAM = 'Socev-app pod-ingang (alleen servicetoken)';
const APP_PAGES = 'socev-app';
const TEAM = 'https://huisdokter.cloudflareaccess.com';
const KLUISNAAM = 'cloudflare_tunnel_token_olares';
// Spraak via de telefoon (wv264): eigen servicetoken + Access-app, alleen op de /tel-paden van de vaste naam
const TEL_ST_NAAM = 'tasker-pixel';
const TEL_ACCESS_NAAM = 'Socev telefoon (Tasker) /tel - alleen servicetoken';
const TEL_ACCESS_PADEN = ['tel/beurt', 'tel/uit', 'tel/deel', 'tel/gespeeld'];   // /tel/koppel niet: Tasker heeft dan nog geen token
const TEL_PAD = '^/tel/(koppel|beurt|uit|deel/[0-9a-f]{16}/[0-9]{1,2}|gespeeld/[0-9a-f]{16})$';   // = TEL_ROUTE_RE in server.js
// Briefwijzer route lokaal (wv288): de Worker eemwerk bereikt Qwen 3.8 (llama.cpp op de Olares) alleen via deze hostname,
// achter Access met alleen servicetoken eemwerk-worker. Vanuit de pod is de origin intern (zonder Olares-login) bereikbaar.
const QWEN = 'qwen-eemwerk.socev.dev';
// Bankluis (wv680, 20-10-2026): terugkeer van de bank na koppelen. Alleen GET /bank/terug; geen Access (de bank stuurt Davids
// browser hierheen, een inlog of passkey midden in de koppeling laat de code verlopen). De pod laat alleen een bekende,
// onverbruikte state door (al het andere 404). Bouwplan bankkoppeling § 5.3.
const BANK = 'bank.socev.dev';
// 366ada1d = md5('llamacppqwen3827bggufv3').slice(0, 8): de Olares-app-id, vast zolang deze app blijft (n8n: md5('n8n') = 5877e26c).
// Verandert pas bij een andere app (bv. een v4 of een ander model); dan veranderen ook QWEN_MODEL en de toets. Niet de Olares
// Router als origin: die biedt naast Qwen ook Anthropic-modellen op Davids betaalde sleutel, en de ingress beperkt paden, niet
// het model-veld (wv453, 15-10-2026).
const QWEN_ORIGIN_HOST = '366ada1d.primumnonnocere.olares.com';
const QWEN_ST_NAAM = 'eemwerk-worker';
const QWEN_ACCESS_NAAM = 'Briefwijzer → eigen server (alleen servicetoken)';
const QWEN_MODEL = 'unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_XL';
const QWEN_GEHEIM = 'eemwerk-servicetoken.json';
const EEMWERK = '/opt/data/mk-scripts/eemwerk';
// Facturen-app F6 (wv856): smalle ingang voor de praktijkmanager. Geheimen en config onder /opt/data/facturen/ingang (niet in
// socev-app-data: daar schrijft de machinekamer alleen koppel-heropend en herstel-vervalt).
const FAC_SITE = 'facturen.socev.dev';
const FAC_POD = 'fac-pod.socev.dev';
const FAC_PAGES = 'socev-facturen';
const FAC_REPO = '/opt/data/socev-app';
const FAC_INGANG = path.join(process.env.FACTUREN_DIR || '/opt/data/facturen', 'ingang');
const FAC_GEHEIM = path.join(FAC_INGANG, 'geheim');
const FAC_ST_NAAM = 'Facturen-ingang Functions';
const FAC_POD_ACCESS_NAAM = 'Facturen pod-ingang (alleen servicetoken)';
const FAC_SITE_ACCESS_NAAM = 'Facturen voor de praktijkmanager (facturen.socev.dev)';
const BIN = '/opt/data/bin/cloudflared';
const LOG = '/opt/data/bin/tunnel.log';
const METRICS = '127.0.0.1:' + (process.env.TUNNEL_METRICS_POORT || '20241');   // zelfde poort als server.js (los-proces-herkenning)

// Wat de tunnel doorlaat. Volgorde telt: de eerste regel die past wint. Alles wat niet past: 404.
// Sinds 6-10-2026 avond (Google Safe Browsing vlagde heel huisdokter.dev als phishing, 3e keer): onder huisdokter.dev
// GEEN browser-HTML met invoer of inlog meer. Dus geen editor, geen /form/ (bestandenportaal, secret-invoer, FV2),
// geen Access-inlog, en ook de webhooks die een HTML-pagina geven (kluisluik, FV2-dashboard, agenda-knop) dicht.
// Editor, formulieren, kluisluik en sleutelportaal blijven op de Olares-adressen. Bij een uitwijk komen editor en
// formulieren tijdelijk achter Access op de VPS (bouwplan §6.1), niet via dit script.
// n8n: alleen /webhook/ (machinepaden, POST/JSON). De Worker socev-wachter checkt n8n via /webhook/socev-ping (wv453).
// /healthz/readiness is sinds 15-10-2026 dicht: na de Olares-herstart van 12-10 gaf hij via de tunnel (cloudflared stuurt
// X-Forwarded-For mee) een 302 naar de Olares-login, en een doorverwijzing naar een inlogpagina hoort niet onder huisdokter.dev.
// socev: alleen /health/publiek en de kastjepaden (met hun eigen kastjecontrole).
// (?i) en /+: n8n zoekt webhookpaden niet per se hoofdlettergevoelig op en kan dubbele slashes samenvouwen.
const HTML_WEBHOOKS = '(?i)^/webhook/+(fv2(/|$)|kluis-|agenda-knop-)';
function ingress() {
  const n8nOrigin = { service: 'https://' + N8N_ORIGIN_HOST, originRequest: { httpHostHeader: N8N_ORIGIN_HOST, originServerName: N8N_ORIGIN_HOST } };
  // Qwen pas doorlaten als de Access-app er is; cloudflared controleert dan zelf het Access-bewijs (tweede slot, Fable wv288 #1).
  const qwenAud = (function () { try { return JSON.parse(appGeheimLees('qwen-config.json')).access_aud || ''; } catch (e) { return ''; } })();
  const qwenOrigin = { service: 'https://' + QWEN_ORIGIN_HOST, originRequest: { httpHostHeader: QWEN_ORIGIN_HOST, originServerName: QWEN_ORIGIN_HOST,
    access: { required: true, teamName: TEAM.replace(/^https:\/\/|\.cloudflareaccess\.com$/g, ''), audTag: [qwenAud] } } };
  // Facturen-ingang (wv856): pas doorlaten als de inrichting er is; cloudflared eist dan zelf het Access-bewijs van fac-pod (tweede slot).
  const facAud = (function () { try { return JSON.parse(fs.readFileSync(path.join(FAC_INGANG, 'config.json'), 'utf8')).aud_pod || ''; } catch (e) { return ''; } })();
  const facOrigin = { service: 'http://localhost:8080', originRequest: { access: { required: true, teamName: TEAM.replace(/^https:\/\/|\.cloudflareaccess\.com$/g, ''), audTag: [facAud] } } };
  // Eerst: elk pad met een '..'-segment dicht. cloudflared matcht op het gedecodeerde pad zonder dot-segmenten op te
  // lossen, dus '/webhook/../rest/settings' en '/webhook/%2e%2e/rest' zouden anders op de webhook-regel passen en pas
  // achter de Olares-ingang tot '/rest/...' genormaliseerd worden (review Fable 6-10).
  return { config: { ingress: [
    { hostname: N8N, path: '/\\.\\.(/|\\\\|$)', service: 'http_status:404' },
    { hostname: SOCEV, path: '/\\.\\.(/|\\\\|$)', service: 'http_status:404' },
    { hostname: N8N, path: HTML_WEBHOOKS, service: 'http_status:404' },
    Object.assign({ hostname: N8N, path: '^/webhook/' }, n8nOrigin),
    { hostname: N8N, service: 'http_status:404' },
    { hostname: SOCEV, path: '^/(health/publiek|auto/(ota/?|ws|hartslag|bericht/[0-9a-f]{32}/aankondiging))$', service: 'http://localhost:8080' },
    // Telefoon (Tasker, wv264): alleen de vijf /tel-paden; de query (?wacht=50) telt niet mee in het pad. Access-servicetoken
    // tasker-pixel staat ervóór (behalve /tel/koppel); de pod controleert daarna zelf Access-bewijs, apparaatsleutel en app-sessie.
    { hostname: SOCEV, path: TEL_PAD, service: /^http:\/\/localhost:\d{2,5}$/.test(process.env.TEL_DIENST || '') ? process.env.TEL_DIENST : 'http://localhost:8080' },
    // Socev-app: alleen /app/<kleine letters, cijfers, / en ->; geen punt, geen procentteken (dus ook geen %2e%2e).
    // Daarvóór al: '..'-segmenten 404. De pod controleert daarna zelf poortgeheim, Access-bewijs en sessie.
    { hostname: APP_POD, path: '/\\.\\.(/|\\\\|$)', service: 'http_status:404' },
    { hostname: APP_POD, path: '^/app/[a-z0-9/-]{1,64}$', service: 'http://localhost:8080' },
    { hostname: APP_POD, service: 'http_status:404' },
    // Briefwijzer route lokaal (wv288): alleen de twee OpenAI-paden van Qwen; de rest van de llama.cpp-router (/health,
    // /slots, /props, /metrics, /upstream, /running, /logs, /unload, de web-UI) blijft dicht. Access-servicetoken ervóór.
    { hostname: QWEN, path: '/\\.\\.(/|\\\\|$)', service: 'http_status:404' },
  ].concat([
    // Bankluis (wv680): alleen /bank/terug (de query met code en state telt niet mee in het pad); de rest 404.
    { hostname: BANK, path: '/\\.\\.(/|\\\\|$)', service: 'http_status:404' },
    { hostname: BANK, path: '^/bank/terug$', service: 'http://localhost:8080' },
    // Tibber Data API (wv2625): /tibber/terug sinds 22-11-2026 dicht (wv3930, laadhistorie uit); valt onder de 404 hieronder.
    // Nmbrs (wv2797): terugkeer na Davids toestemming; zelfde soort deur (alleen GET met bekende, onverbruikte state, anders 404)
    { hostname: BANK, path: '^/nmbrs/terug$', service: 'http://localhost:8080' },
    // Homey (wv3460): terugkeer na Davids inlog bij Athom (form_post = POST met formulier, of GET); bekende, onverbruikte state, anders 404
    { hostname: BANK, path: '^/homey/terug$', service: 'http://localhost:8080' },
    // AI Report (wv4465): terugkeer na Davids inlog (GET met code, state, iss); bekende, onverbruikte state, anders 404
    { hostname: BANK, path: '^/aireport/terug$', service: 'http://localhost:8080' },
    { hostname: BANK, service: 'http_status:404' },
    // Facturen-ingang (wv856): alleen /fac/<kleine letters, cijfers, / en ->, en alleen met het Access-bewijs van fac-pod.
    { hostname: FAC_POD, path: '/\\.\\.(/|\\\\|$)', service: 'http_status:404' },
  ]).concat(/^[0-9a-f]{64}$/.test(facAud) ? [Object.assign({ hostname: FAC_POD, path: '^/fac/[a-z0-9/-]{1,64}$' }, facOrigin)] : []).concat([
    { hostname: FAC_POD, service: 'http_status:404' },
  ]).concat(qwenAud ? [Object.assign({ hostname: QWEN, path: '^/v1/(chat/completions|models)$' }, qwenOrigin)] : []).concat([
    { hostname: QWEN, service: 'http_status:404' },
    { service: 'http_status:404' },
  ]) } };
}

async function cf(methode, pad, body) {
  const r = await fetch('https://api.cloudflare.com/client/v4' + pad, {
    method: methode, headers: { authorization: 'Bearer ' + process.env.CLOUDFLARE_API_TOKEN, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  const j = await r.json().catch(function () { return {}; });
  if (!r.ok || j.success === false) {
    const fout = (j.errors || []).map(function (e) { return e.code + ' ' + e.message; }).join('; ');
    throw new Error(methode + ' ' + pad.replace(ACC, '<acc>').replace(ZONE, '<zone>') + ' -> HTTP ' + r.status + (fout ? ' (' + fout + ')' : ''));
  }
  return j.result;
}

async function tunnelZoekOfMaak() {
  const lijst = await cf('GET', '/accounts/' + ACC + '/cfd_tunnel?is_deleted=false&name=' + NAAM);
  if (lijst && lijst.length) { console.log('tunnel bestaat:', lijst[0].id); return lijst[0].id; }
  const t = await cf('POST', '/accounts/' + ACC + '/cfd_tunnel', { name: NAAM, config_src: 'cloudflare' });
  console.log('tunnel aangemaakt:', t.id);
  return t.id;
}

// Staat er nog een Access-app op een huisdokter.dev-host? Dan toont die een inlogpagina onder het domein (6-10-2026).
async function accessOpHuisdokter() {
  const apps = await cf('GET', '/accounts/' + ACC + '/access/apps?per_page=100');
  return (apps || []).filter(function (a) {
    const doelen = [a.domain].concat((a.destinations || []).map(function (d) { return d.uri; })).concat(a.self_hosted_domains || []);
    // wv264: de /tel-app van de telefoon is alleen-servicetoken met service_auth_401_redirect: een kale 401, geen inlogpagina
    if (a.name === TEL_ACCESS_NAAM && a.service_auth_401_redirect === true && doelen.every(function (d) { return !d || /^socev\.huisdokter\.dev\/tel\//.test(String(d)); })) return false;
    return doelen.some(function (d) { return /(^|\.)huisdokter\.dev(\/|$)/.test(String(d || '')); });
  }).map(function (a) { return a.name; });
}

async function tokenNaarKluis(token) {
  const code = process.env.INVOERCODE;
  if (!code) { console.log('kluis ' + KLUISNAAM + ': overgeslagen (geen INVOERCODE)'); return; }
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, ''), key = process.env.SUPABASE_SERVICE_ROLE;
  if (!url || !key) throw new Error('SUPABASE_URL of SUPABASE_SERVICE_ROLE ontbreekt');
  const r = await fetch(url + '/rest/v1/rpc/sb_secret_toevoegen', {
    method: 'POST', headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ p_code: code, p_naam: KLUISNAAM, p_waarde: token, p_omschrijving: 'Token Cloudflare-tunnel socev-olares (uitwijk stap 2)' }),
    signal: AbortSignal.timeout(20000),
  });
  const tekst = await r.text();
  // Alleen status en de velden zonder waarde tonen.
  let j = null; try { j = JSON.parse(tekst); } catch (e) {}
  const kort = j && typeof j === 'object' ? JSON.stringify({ ok: j.ok, actie: j.actie, reden: j.reden, fout: j.fout }) : '(geen json)';
  console.log('kluis ' + KLUISNAAM + ': HTTP ' + r.status + ' ' + kort);
  if (!r.ok || (j && j.ok === false)) throw new Error('kluis weigerde');
}

async function dns(id) {
  const doel = id + '.cfargotunnel.com';
  for (const naam of [N8N, SOCEV]) {
    const bestaand = await cf('GET', '/zones/' + ZONE + '/dns_records?name=' + naam);
    if (bestaand && bestaand.length > 1) throw new Error('dns ' + naam + ': ' + bestaand.length + ' records - eerst met de hand opruimen');
    const body = { type: 'CNAME', name: naam, content: doel, proxied: true, comment: 'tunnel ' + NAAM + ' (uitwijk stap 2, 6-10-2026)' };
    if (bestaand && bestaand.length) {
      if (bestaand[0].content === doel) { console.log('dns ' + naam + ': staat al goed'); continue; }
      await cf('PATCH', '/zones/' + ZONE + '/dns_records/' + bestaand[0].id, body);
      console.log('dns ' + naam + ': vervangen (was ' + bestaand[0].content + ')');
    } else {
      await cf('POST', '/zones/' + ZONE + '/dns_records', body);
      console.log('dns ' + naam + ': aangemaakt');
    }
  }
}

// ── Socev-app pod-ingang (stap app-pod) ──
function appGeheimLees(naam) { try { return fs.readFileSync(path.join(APP_GEHEIM, naam), 'utf8'); } catch (e) { return null; } }
function appGeheimSchrijf(naam, inhoud) {
  fs.mkdirSync(APP_GEHEIM, { recursive: true, mode: 0o700 });
  fs.chmodSync(APP_DATA, 0o700); fs.chmodSync(APP_GEHEIM, 0o700);
  const f = path.join(APP_GEHEIM, naam), tmp = f + '.nieuw';
  fs.writeFileSync(tmp, inhoud, { mode: 0o600 });
  fs.renameSync(tmp, f);
}
// Pages-secret zetten via wrangler; de waarde gaat alleen via stdin, nooit in argv of uitvoer. Werkmap = de eigen repo
// (niet /tmp: daar kan een geplante node_modules liggen). Welke secrets gezet zijn staat in geheim/pages-gezet.json,
// zodat een tweede run na een mislukte wrangler-stap het alsnog doet (review wv55 #9).
const PAGES_GEZET = 'pages-gezet.json';
function pagesGezet() { try { return JSON.parse(appGeheimLees(PAGES_GEZET) || '{}'); } catch (e) { return {}; } }
function pagesSecret(naam, waarde) {
  const r = spawnSync('npx', ['--yes', 'wrangler@4', 'pages', 'secret', 'put', naam, '--project-name', APP_PAGES], {
    input: waarde, encoding: 'utf8', timeout: 120000, cwd: '/opt/data/socev-app',
    env: Object.assign({}, process.env, { CLOUDFLARE_ACCOUNT_ID: ACC, WRANGLER_SEND_METRICS: 'false' }),
  });
  const uit = String((r.stdout || '') + (r.stderr || '')).split(waarde).join('••••');
  if (r.status !== 0) throw new Error('pages secret ' + naam + ': wrangler exit ' + r.status + ' ' + uit.replace(/\s+/g, ' ').slice(-200));
  const g = pagesGezet(); g[naam] = new Date().toISOString(); appGeheimSchrijf(PAGES_GEZET, JSON.stringify(g));
  console.log('pages-secret ' + naam + ': gezet');
}
async function appServicetoken() {
  const lijst = await cf('GET', '/accounts/' + ACC + '/access/service_tokens');
  const bestaand = (lijst || []).find(function (t) { return t.name === APP_ST_NAAM; });
  const lokaal = appGeheimLees('servicetoken.json');
  if (bestaand) {
    if (!lokaal || JSON.parse(lokaal).client_id !== bestaand.client_id) throw new Error('servicetoken "' + APP_ST_NAAM + '" bestaat, maar het geheim staat niet (meer) op de pod - vervangen via de machinekamer (rotate), niet blind opnieuw');
    console.log('servicetoken bestaat (verloopt ' + bestaand.expires_at + ')');
    const st = JSON.parse(lokaal), g = pagesGezet();
    if (!g.APP_POD_CLIENT_ID) pagesSecret('APP_POD_CLIENT_ID', st.client_id);
    if (!g.APP_POD_CLIENT_SECRET) pagesSecret('APP_POD_CLIENT_SECRET', st.client_secret);
    return { id: bestaand.id, client_id: bestaand.client_id };
  }
  const t = await cf('POST', '/accounts/' + ACC + '/access/service_tokens', { name: APP_ST_NAAM, duration: '8760h' });
  appGeheimSchrijf('servicetoken.json', JSON.stringify({ id: t.id, client_id: t.client_id, client_secret: t.client_secret, aangemaakt: new Date().toISOString(), verloopt: t.expires_at || null }));
  console.log('servicetoken aangemaakt (verloopt ' + (t.expires_at || '?') + ')');
  pagesSecret('APP_POD_CLIENT_ID', t.client_id);
  pagesSecret('APP_POD_CLIENT_SECRET', t.client_secret);
  return { id: t.id, client_id: t.client_id };
}
function appPoortgeheim() {
  const bestaand = (appGeheimLees('poort.key') || '').trim();
  if (bestaand) {
    if (!pagesGezet().APP_POORT_SECRET) pagesSecret('APP_POORT_SECRET', bestaand);
    else console.log('poortgeheim staat er al (niet opnieuw gezet)');
    return;
  }
  const g = crypto.randomBytes(32).toString('hex');
  appGeheimSchrijf('poort.key', g);
  pagesSecret('APP_POORT_SECRET', g);
  console.log('poortgeheim aangemaakt');
}
async function appAccess(tokenId) {
  const apps = await cf('GET', '/accounts/' + ACC + '/access/apps?per_page=100');
  const body = { name: APP_ACCESS_NAAM, domain: APP_POD, type: 'self_hosted', session_duration: '24h', app_launcher_visible: false,
    auto_redirect_to_identity: false, service_auth_401_redirect: true, skip_interstitial: true,
    policies: [{ name: 'Alleen servicetoken Socev-app Functions', decision: 'non_identity', precedence: 1, include: [{ service_token: { token_id: tokenId } }] }] };
  const bestaand = (apps || []).find(function (a) { return a.domain === APP_POD; });
  const app = bestaand ? await cf('PUT', '/accounts/' + ACC + '/access/apps/' + bestaand.id, body) : await cf('POST', '/accounts/' + ACC + '/access/apps', body);
  console.log('access-app ' + APP_POD + ': ' + (bestaand ? 'bijgewerkt' : 'aangemaakt'));
  return app.aud;
}
async function appDns(id) {
  const doel = id + '.cfargotunnel.com';
  const bestaand = await cf('GET', '/zones/' + ZONE_SOCEV + '/dns_records?name=' + APP_POD);
  if (bestaand && bestaand.length > 1) throw new Error('dns ' + APP_POD + ': ' + bestaand.length + ' records - eerst met de hand opruimen');
  const body = { type: 'CNAME', name: APP_POD, content: doel, proxied: true, comment: 'tunnel ' + NAAM + ' - Socev-app pod-ingang (fase 1, 7-10-2026)' };
  if (bestaand && bestaand.length && bestaand[0].content === doel) return console.log('dns ' + APP_POD + ': staat al goed');
  if (bestaand && bestaand.length) { await cf('PATCH', '/zones/' + ZONE_SOCEV + '/dns_records/' + bestaand[0].id, body); console.log('dns ' + APP_POD + ': vervangen'); }
  else { await cf('POST', '/zones/' + ZONE_SOCEV + '/dns_records', body); console.log('dns ' + APP_POD + ': aangemaakt'); }
}
async function appPod() {
  const st = await appServicetoken();
  appPoortgeheim();
  const aud = await appAccess(st.id);
  const cfgPad = path.join(APP_DATA, 'config.json');
  fs.writeFileSync(cfgPad + '.nieuw', JSON.stringify({ access_team: TEAM, access_aud: aud, servicetoken_client_id: st.client_id,
    herkomst: 'https://app.socev.dev', rp_id: 'app.socev.dev', bijgewerkt: new Date().toISOString() }, null, 1), { mode: 0o600 });
  fs.renameSync(cfgPad + '.nieuw', cfgPad);
  console.log('config.json geschreven (aud ' + aud.slice(0, 8) + '…)');
  const t = await tunnelZoekOfMaak();
  await appDns(t);
  await cf('PUT', '/accounts/' + ACC + '/cfd_tunnel/' + t + '/configurations', ingress());
  console.log('ingress gezet');
}

// ── Telefoon (Tasker), stap tel (wv264) ──
async function telServicetoken() {
  const lijst = await cf('GET', '/accounts/' + ACC + '/access/service_tokens');
  const bestaand = (lijst || []).find(function (t) { return t.name === TEL_ST_NAAM; });
  const lokaal = appGeheimLees('tel-servicetoken.json');
  if (bestaand) {
    if (!lokaal || JSON.parse(lokaal).client_id !== bestaand.client_id) throw new Error('servicetoken "' + TEL_ST_NAAM + '" bestaat, maar het geheim staat niet (meer) op de pod - vervangen via de machinekamer (rotate), niet blind opnieuw');
    console.log('servicetoken ' + TEL_ST_NAAM + ' bestaat (verloopt ' + bestaand.expires_at + ')');
    return { id: bestaand.id, client_id: bestaand.client_id };
  }
  const t = await cf('POST', '/accounts/' + ACC + '/access/service_tokens', { name: TEL_ST_NAAM, duration: '8760h' });
  appGeheimSchrijf('tel-servicetoken.json', JSON.stringify({ id: t.id, client_id: t.client_id, client_secret: t.client_secret, aangemaakt: new Date().toISOString(), verloopt: t.expires_at || null }));
  console.log('servicetoken ' + TEL_ST_NAAM + ' aangemaakt (verloopt ' + (t.expires_at || '?') + ')');
  return { id: t.id, client_id: t.client_id };
}
async function telAccess(tokenId) {
  const apps = await cf('GET', '/accounts/' + ACC + '/access/apps?per_page=100');
  const body = { name: TEL_ACCESS_NAAM, type: 'self_hosted', domain: SOCEV + '/' + TEL_ACCESS_PADEN[0],
    destinations: TEL_ACCESS_PADEN.map(function (p) { return { type: 'public', uri: SOCEV + '/' + p }; }),
    session_duration: '24h', app_launcher_visible: false, auto_redirect_to_identity: false, service_auth_401_redirect: true, skip_interstitial: true,
    policies: [{ name: 'Alleen servicetoken ' + TEL_ST_NAAM, decision: 'non_identity', precedence: 1, include: [{ service_token: { token_id: tokenId } }] }] };
  const bestaand = (apps || []).find(function (a) { return a.name === TEL_ACCESS_NAAM; });
  const app = bestaand ? await cf('PUT', '/accounts/' + ACC + '/access/apps/' + bestaand.id, body) : await cf('POST', '/accounts/' + ACC + '/access/apps', body);
  console.log('access-app ' + TEL_ACCESS_NAAM + ': ' + (bestaand ? 'bijgewerkt' : 'aangemaakt') + ' (' + ((app.destinations || []).map(function (d) { return d.uri; }).join(', ') || app.domain) + ')');
  return app.aud;
}
async function telStap() {
  const st = await telServicetoken();
  const aud = await telAccess(st.id);
  const cfgPad = path.join(APP_DATA, 'tel-config.json');
  fs.writeFileSync(cfgPad + '.nieuw', JSON.stringify({ access_team: TEAM, access_aud: aud, servicetoken_client_id: st.client_id, bijgewerkt: new Date().toISOString() }, null, 1), { mode: 0o600 });
  fs.renameSync(cfgPad + '.nieuw', cfgPad);
  console.log('tel-config.json geschreven (aud ' + aud.slice(0, 8) + '…)');
  const t = await tunnelZoekOfMaak();
  await cf('PUT', '/accounts/' + ACC + '/cfd_tunnel/' + t + '/configurations', ingress());
  console.log('ingress gezet' + (process.env.TEL_DIENST ? ' (/tel tijdelijk naar ' + process.env.TEL_DIENST + ')' : ''));
}

// ── Briefwijzer route lokaal, stap qwen-eemwerk (wv288) ──
function qwenGeheim() { try { return JSON.parse(appGeheimLees(QWEN_GEHEIM) || 'null'); } catch (e) { return null; } }
// Worker-secret van eemwerk; de waarde alleen via stdin, nooit in argv of uitvoer. Werkmap = de eigen repo (eigen wrangler).
function workerSecret(naam, waarde) {
  const r = spawnSync('npx', ['wrangler', 'secret', 'put', naam], {
    input: waarde, encoding: 'utf8', timeout: 120000, cwd: EEMWERK,
    env: Object.assign({}, process.env, { CLOUDFLARE_ACCOUNT_ID: ACC, WRANGLER_SEND_METRICS: 'false' }),
  });
  const uit = String((r.stdout || '') + (r.stderr || '')).split(waarde).join('••••');
  if (r.status !== 0) throw new Error('worker-secret ' + naam + ': wrangler exit ' + r.status + ' ' + uit.replace(/\s+/g, ' ').slice(-200));
  console.log('worker-secret ' + naam + ' (eemwerk): gezet');
}
async function qwenServicetoken() {
  const lijst = await cf('GET', '/accounts/' + ACC + '/access/service_tokens');
  const bestaand = (lijst || []).find(function (t) { return t.name === QWEN_ST_NAAM; });
  let g = qwenGeheim();
  if (bestaand && process.argv.includes('--rotatie')) {
    if (!g || g.client_id !== bestaand.client_id) throw new Error('rotatie: geheimbestand ontbreekt of hoort niet bij token "' + QWEN_ST_NAAM + '"');
    const t = await cf('POST', '/accounts/' + ACC + '/access/service_tokens/' + bestaand.id + '/rotate');
    g = Object.assign({}, g, { client_secret: t.client_secret, geroteerd: new Date().toISOString() });
    delete g.worker_gezet; delete g.geheim_gewist;
    appGeheimSchrijf(QWEN_GEHEIM, JSON.stringify(g));
    console.log('servicetoken ' + QWEN_ST_NAAM + ' geroteerd (nieuw geheim, zelfde client-id)');
  } else if (bestaand) {
    if (!g || g.client_id !== bestaand.client_id) throw new Error('servicetoken "' + QWEN_ST_NAAM + '" bestaat, maar het geheimbestand hoort er niet bij - vervangen via de machinekamer (rotate), niet blind opnieuw');
    if (!g.client_secret && !g.worker_gezet) throw new Error('servicetoken "' + QWEN_ST_NAAM + '": geheim weg en de Worker-secrets nooit gezet - rotate');
    console.log('servicetoken ' + QWEN_ST_NAAM + ' bestaat (verloopt ' + bestaand.expires_at + ')');
  } else {
    if (g) throw new Error('geheimbestand ' + QWEN_GEHEIM + ' zonder token in Cloudflare - eerst met de hand opruimen');
    const t = await cf('POST', '/accounts/' + ACC + '/access/service_tokens', { name: QWEN_ST_NAAM, duration: '8760h' });
    g = { id: t.id, client_id: t.client_id, client_secret: t.client_secret, aangemaakt: new Date().toISOString(), verloopt: t.expires_at || null };
    appGeheimSchrijf(QWEN_GEHEIM, JSON.stringify(g));   // meteen, zodat een fout hierna het geheim niet kwijtmaakt
    console.log('servicetoken ' + QWEN_ST_NAAM + ' aangemaakt (verloopt ' + (t.expires_at || '?') + ')');
  }
  if (!g.worker_gezet) {
    workerSecret('LOKAAL_CF_ID', g.client_id);
    workerSecret('LOKAAL_CF_GEHEIM', g.client_secret);
    g.worker_gezet = new Date().toISOString();
    appGeheimSchrijf(QWEN_GEHEIM, JSON.stringify(g));
  } else console.log('worker-secrets staan er al (niet opnieuw gezet)');
  return { id: g.id || bestaand.id, client_id: g.client_id };
}
async function qwenAccess(tokenId) {
  const apps = await cf('GET', '/accounts/' + ACC + '/access/apps?per_page=100');
  const body = { name: QWEN_ACCESS_NAAM, domain: QWEN, type: 'self_hosted', session_duration: '24h', app_launcher_visible: false,
    auto_redirect_to_identity: false, service_auth_401_redirect: true, skip_interstitial: true,
    policies: [{ name: 'Alleen servicetoken ' + QWEN_ST_NAAM, decision: 'non_identity', precedence: 1, include: [{ service_token: { token_id: tokenId } }] }] };
  const bestaand = (apps || []).find(function (a) { return a.domain === QWEN; });
  const app = await (bestaand ? cf('PUT', '/accounts/' + ACC + '/access/apps/' + bestaand.id, body) : cf('POST', '/accounts/' + ACC + '/access/apps', body));
  console.log('access-app ' + QWEN + ': ' + (bestaand ? 'bijgewerkt' : 'aangemaakt'));
  if (!app || !/^[0-9a-f]{64}$/.test(app.aud || '')) throw new Error('access-app ' + QWEN + ': geen aud terug');
  appGeheimSchrijf('qwen-config.json', JSON.stringify({ access_team: TEAM, access_aud: app.aud, bijgewerkt: new Date().toISOString() }));
  console.log('qwen-config.json geschreven (aud ' + app.aud.slice(0, 8) + '…)');
}
async function qwenDns(id) {
  const doel = id + '.cfargotunnel.com';
  const bestaand = await cf('GET', '/zones/' + ZONE_SOCEV + '/dns_records?name=' + QWEN);
  if (bestaand && bestaand.length > 1) throw new Error('dns ' + QWEN + ': ' + bestaand.length + ' records - eerst met de hand opruimen');
  const body = { type: 'CNAME', name: QWEN, content: doel, proxied: true, comment: 'tunnel ' + NAAM + ' - Briefwijzer route lokaal (wv288, 9-10-2026)' };
  if (bestaand && bestaand.length && bestaand[0].content === doel) return console.log('dns ' + QWEN + ': staat al goed');
  if (bestaand && bestaand.length) { await cf('PATCH', '/zones/' + ZONE_SOCEV + '/dns_records/' + bestaand[0].id, body); console.log('dns ' + QWEN + ': vervangen'); }
  else { await cf('POST', '/zones/' + ZONE_SOCEV + '/dns_records', body); console.log('dns ' + QWEN + ': aangemaakt'); }
}
async function bankDns(id) {
  const doel = id + '.cfargotunnel.com';
  const bestaand = await cf('GET', '/zones/' + ZONE_SOCEV + '/dns_records?name=' + BANK);
  if (bestaand && bestaand.length > 1) throw new Error('dns ' + BANK + ': ' + bestaand.length + ' records - eerst met de hand opruimen');
  const body = { type: 'CNAME', name: BANK, content: doel, proxied: true, comment: 'tunnel ' + NAAM + ' - bankluis terugkeerpad (wv680, 20-10-2026)' };
  if (bestaand && bestaand.length && bestaand[0].content === doel) return console.log('dns ' + BANK + ': staat al goed');
  if (bestaand && bestaand.length) { await cf('PATCH', '/zones/' + ZONE_SOCEV + '/dns_records/' + bestaand[0].id, body); console.log('dns ' + BANK + ': vervangen'); }
  else { await cf('POST', '/zones/' + ZONE_SOCEV + '/dns_records', body); console.log('dns ' + BANK + ': aangemaakt'); }
}
async function bankStap() {
  const t = await tunnelZoekOfMaak();
  await cf('PUT', '/accounts/' + ACC + '/cfd_tunnel/' + t + '/configurations', ingress());   // eerst de deur (alleen /bank/terug), dan DNS
  console.log('ingress gezet');
  await bankDns(t);
}
// Bankluis: alles behalve /bank/terug met een bekende state is 404, zonder doorverwijzing. Zonder DNS-record: overgeslagen.
async function toetsBank(n404) {
  const rec = await cf('GET', '/zones/' + ZONE_SOCEV + '/dns_records?name=' + BANK).catch(function () { return null; });
  if (!rec || !rec.length) { console.log('OVERGESLAGEN bankluis: nog geen DNS voor ' + BANK + " (stap 'bank')"); return 0; }
  let fout = 0;
  const regel = function (goed, wat, r, extra) { if (!goed) fout++; console.log((goed ? 'GROEN ' : 'ROOD  ') + wat + '  [' + extra + ' -> ' + r.status + (r.location ? ' ' + r.location.slice(0, 50) : '') + ']'); };
  const neppe = '/bank/terug?code=x&state=' + 'a'.repeat(48);
  const neppeTb = '/tibber/terug?code=x&state=' + 'a'.repeat(64);   // wv2625
  const neppeNm = '/nmbrs/terug?code=x&state=' + 'a'.repeat(64);   // wv2797
  const neppeHm = '/homey/terug?code=x&state=' + 'a'.repeat(64);   // wv3460
  const neppeAr = '/aireport/terug?code=x&state=' + 'a'.repeat(64);   // wv4465
  for (const [m, p, wat] of [['GET', '/', 'bank / dicht'], ['GET', '/health', 'bank /health dicht'], ['GET', '/health/publiek', 'bank /health/publiek dicht'],
    ['GET', '/bank/terug', 'terugkeer zonder state 404'], ['GET', neppe, 'terugkeer met onbekende state 404'], ['POST', neppe, 'POST op terugkeer 404'],
    ['GET', '/bank/terug/x', 'subpad dicht'], ['GET', '/app/sessie', 'app-pad niet via bank'], ['GET', '/sleutels', 'sleutelportaal niet via bank'], ['POST', '/smal/bank', 'smalle route niet via bank'],
    ['GET', '/tibber/terug', 'tibber-terugkeer zonder state 404'], ['GET', neppeTb, 'tibber-terugkeer met onbekende state 404'], ['POST', neppeTb, 'POST op tibber-terugkeer 404'],
    ['GET', '/tibber/terug/x', 'tibber-subpad dicht'], ['POST', '/smal/tibber', 'smalle tibber-route niet via bank'],
    ['GET', '/nmbrs/terug', 'nmbrs-terugkeer zonder state 404'], ['GET', neppeNm, 'nmbrs-terugkeer met onbekende state 404'], ['POST', neppeNm, 'POST op nmbrs-terugkeer 404'],
    ['GET', '/nmbrs/terug/x', 'nmbrs-subpad dicht'], ['POST', '/smal/nmbrs', 'smalle nmbrs-route niet via bank'],
    ['GET', '/homey/terug', 'homey-terugkeer zonder state 404'], ['GET', neppeHm, 'homey-terugkeer met onbekende state 404'], ['POST', neppeHm, 'POST op homey-terugkeer zonder formulier 404'],
    ['GET', '/homey/terug/x', 'homey-subpad dicht'], ['POST', '/smal/homey', 'smalle homey-route niet via bank'], ['POST', '/smal/energie', 'smalle energie-route niet via bank'],
    ['GET', '/aireport/terug', 'aireport-terugkeer zonder state 404'], ['GET', neppeAr, 'aireport-terugkeer met onbekende state 404'], ['POST', neppeAr, 'POST op aireport-terugkeer 404'],
    ['GET', '/aireport/terug/x', 'aireport-subpad dicht'], ['POST', '/smal/aireport', 'smalle aireport-route niet via bank']]) {
    const r = await http(m, 'https://' + BANK + p);
    regel(n404(r), wat, r, m + ' ' + p.slice(0, 40));
  }
  for (const p of ['/bank/terug/../health', '/bank/terug/%2e%2e/health', '/bank/%2e%2e/sleutels', '/BANK/terug', '/tibber/terug/../health', '/tibber/%2e%2e/sleutels', '/TIBBER/terug', '/nmbrs/terug/../health', '/nmbrs/%2e%2e/sleutels', '/NMBRS/terug', '/homey/terug/../health', '/homey/%2e%2e/sleutels', '/HOMEY/terug', '/aireport/terug/../health', '/aireport/%2e%2e/sleutels', '/AIREPORT/terug']) {
    const r = await rauw('GET', BANK, p);
    regel(r.status === 404 || r.status === 400, 'bank padtruc dicht', r, 'GET ' + p);
  }
  return fout;
}
async function qwenStap() {
  const st = await qwenServicetoken();
  await qwenAccess(st.id);
  const t = await tunnelZoekOfMaak();
  await qwenDns(t);
  await cf('PUT', '/accounts/' + ACC + '/cfd_tunnel/' + t + '/configurations', ingress());
  console.log('ingress gezet');
}
// Na een volledig groene toets: het geheim van de pod af; alleen de Worker kent het nog (Fable 9-10 #9).
function qwenGeheimWissen() {
  const g = qwenGeheim();
  if (!g || !g.client_secret || !g.worker_gezet) return;
  delete g.client_secret; g.geheim_gewist = new Date().toISOString();
  appGeheimSchrijf(QWEN_GEHEIM, JSON.stringify(g));
  console.log('tokengeheim ' + QWEN_ST_NAAM + ' van de pod gewist (alleen nog Worker-secret)');
}

// ── Facturen-app F6, stap facturen (wv856) ──
// Alleen na Davids Ja en na F5 (bouwplan Facturen-app § 4.3, § 7). FAC_EMAILS is de enige bron voor de adressen.
const FAC_DROOG = process.argv.includes('--droog');
function facGeheimLees(naam) { try { return fs.readFileSync(path.join(FAC_GEHEIM, naam), 'utf8'); } catch (e) { return null; } }
function facGeheimSchrijf(naam, inhoud) {
  fs.mkdirSync(FAC_GEHEIM, { recursive: true, mode: 0o700 });
  fs.chmodSync(FAC_INGANG, 0o700); fs.chmodSync(FAC_GEHEIM, 0o700);
  const f = path.join(FAC_GEHEIM, naam), tmp = f + '.nieuw';
  fs.writeFileSync(tmp, inhoud, { mode: 0o600 });
  fs.renameSync(tmp, f);
}
function facAdressen() {
  const lijst = String(process.env.FAC_EMAILS || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean);
  if (!lijst.length || lijst.length > 4) throw new Error('FAC_EMAILS: 1 tot 4 adressen, met komma (David en Cynthia)');
  for (const e of lijst) if (!/^[^\s@,]+@[^\s@,]+\.[a-z]{2,}$/.test(e)) throw new Error('FAC_EMAILS: geen geldig adres');
  const kijk = String(process.env.FAC_ALLEEN_KIJKEN || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean);
  for (const e of kijk) if (lijst.indexOf(e) < 0) throw new Error('FAC_ALLEEN_KIJKEN: adres staat niet in FAC_EMAILS');
  return { lijst: Array.from(new Set(lijst)).sort(), kijk: kijk };
}
const masker = function (e) { const i = e.indexOf('@'); return e[0] + '…' + e.slice(i); };
function facPagesGezet() { try { return JSON.parse(facGeheimLees('pages-gezet.json') || '{}'); } catch (e) { return {}; } }
// Pages-secret van socev-facturen; de waarde alleen via stdin, nooit in argv of uitvoer (zoals pagesSecret hierboven).
function facPagesSecret(naam, waarde) {
  if (FAC_DROOG) return console.log('DROOG pages-secret ' + naam + ' (' + FAC_PAGES + ') zou gezet worden');
  const r = spawnSync('npx', ['--yes', 'wrangler@4', 'pages', 'secret', 'put', naam, '--project-name', FAC_PAGES], {
    input: waarde, encoding: 'utf8', timeout: 120000, cwd: FAC_REPO,
    env: Object.assign({}, process.env, { CLOUDFLARE_ACCOUNT_ID: ACC, WRANGLER_SEND_METRICS: 'false' }),
  });
  const uit = String((r.stdout || '') + (r.stderr || '')).split(waarde).join('••••');
  if (r.status !== 0) throw new Error('pages secret ' + naam + ': wrangler exit ' + r.status + ' ' + uit.replace(/\s+/g, ' ').slice(-200));
  const g = facPagesGezet(); g[naam] = new Date().toISOString(); facGeheimSchrijf('pages-gezet.json', JSON.stringify(g));
  console.log('pages-secret ' + naam + ' (' + FAC_PAGES + '): gezet');
}
async function facSchrijf(methode, pad, body, wat) {
  if (FAC_DROOG) { console.log('DROOG ' + methode + ' ' + wat); return null; }
  return cf(methode, pad, body);
}
async function facPagesProject() {
  const p = await cf('GET', '/accounts/' + ACC + '/pages/projects/' + FAC_PAGES).catch(function (e) { if (/HTTP 404/.test(e.message)) return null; throw e; });
  if (p) return console.log('pages-project ' + FAC_PAGES + ' bestaat');
  await facSchrijf('POST', '/accounts/' + ACC + '/pages/projects', { name: FAC_PAGES, production_branch: 'main' }, 'pages-project ' + FAC_PAGES + ' aanmaken');
  if (!FAC_DROOG) console.log('pages-project ' + FAC_PAGES + ' aangemaakt');
}
async function facServicetoken() {
  const lijst = await cf('GET', '/accounts/' + ACC + '/access/service_tokens');
  const bestaand = (lijst || []).find(function (t) { return t.name === FAC_ST_NAAM; });
  let g = null; try { g = JSON.parse(facGeheimLees('servicetoken.json') || 'null'); } catch (e) {}
  if (bestaand) {
    if (!g || g.client_id !== bestaand.client_id) throw new Error('servicetoken "' + FAC_ST_NAAM + '" bestaat, maar het geheimbestand hoort er niet bij - vervangen via de machinekamer (rotate), niet blind opnieuw');
    console.log('servicetoken ' + FAC_ST_NAAM + ' bestaat (verloopt ' + bestaand.expires_at + ')');
  } else {
    if (g) throw new Error('geheimbestand servicetoken.json zonder token in Cloudflare - eerst met de hand opruimen');
    if (FAC_DROOG) { console.log('DROOG servicetoken ' + FAC_ST_NAAM + ' (1 jaar) zou aangemaakt worden'); return { id: 'droog', client_id: '0'.repeat(32) + '.access' }; }
    const t = await cf('POST', '/accounts/' + ACC + '/access/service_tokens', { name: FAC_ST_NAAM, duration: '8760h' });
    g = { id: t.id, client_id: t.client_id, client_secret: t.client_secret, aangemaakt: new Date().toISOString(), verloopt: t.expires_at || null };
    facGeheimSchrijf('servicetoken.json', JSON.stringify(g));   // meteen, zodat een fout hierna het geheim niet kwijtmaakt
    console.log('servicetoken ' + FAC_ST_NAAM + ' aangemaakt (verloopt ' + (t.expires_at || '?') + ')');
  }
  const gz = facPagesGezet();
  if (!gz.FAC_POD_CLIENT_ID) facPagesSecret('FAC_POD_CLIENT_ID', g.client_id);
  if (!gz.FAC_POD_CLIENT_SECRET) {
    if (!g.client_secret) throw new Error('servicetoken-geheim staat niet meer op de pod en FAC_POD_CLIENT_SECRET is nooit gezet - rotate');
    facPagesSecret('FAC_POD_CLIENT_SECRET', g.client_secret);
  }
  return { id: g.id || bestaand.id, client_id: g.client_id };
}
function facPoortgeheim() {
  const bestaand = (facGeheimLees('poort.key') || '').trim();
  if (bestaand) { if (!facPagesGezet().FAC_POORT_SECRET) facPagesSecret('FAC_POORT_SECRET', bestaand); else console.log('poortgeheim facturen staat er al'); return; }
  if (FAC_DROOG) return console.log('DROOG poortgeheim facturen zou aangemaakt worden');
  const g = crypto.randomBytes(32).toString('hex');
  facGeheimSchrijf('poort.key', g);
  facPagesSecret('FAC_POORT_SECRET', g);
  console.log('poortgeheim facturen aangemaakt');
}
async function facAccessPod(tokenId) {
  const apps = await cf('GET', '/accounts/' + ACC + '/access/apps?per_page=100');
  const body = { name: FAC_POD_ACCESS_NAAM, domain: FAC_POD, type: 'self_hosted', session_duration: '24h', app_launcher_visible: false,
    auto_redirect_to_identity: false, service_auth_401_redirect: true, skip_interstitial: true,
    policies: [{ name: 'Alleen servicetoken ' + FAC_ST_NAAM, decision: 'non_identity', precedence: 1, include: [{ service_token: { token_id: tokenId } }] }] };
  const bestaand = (apps || []).find(function (a) { return a.domain === FAC_POD; });
  const app = await facSchrijf(bestaand ? 'PUT' : 'POST', '/accounts/' + ACC + '/access/apps' + (bestaand ? '/' + bestaand.id : ''), body, 'access-app ' + FAC_POD);
  if (FAC_DROOG) return bestaand ? bestaand.aud : 'a'.repeat(64);
  if (!app || !/^[0-9a-f]{64}$/.test(app.aud || '')) throw new Error('access-app ' + FAC_POD + ': geen aud terug');
  console.log('access-app ' + FAC_POD + ': ' + (bestaand ? 'bijgewerkt' : 'aangemaakt'));
  return app.aud;
}
async function facAccessSite(adressen) {
  const idps = await cf('GET', '/accounts/' + ACC + '/access/identity_providers');
  const google = (idps || []).filter(function (i) { return i.type === 'google' || i.type === 'google-apps'; });
  if (google.length !== 1) throw new Error('verwacht precies één Google-login in Access, gevonden: ' + google.length);
  const apps = await cf('GET', '/accounts/' + ACC + '/access/apps?per_page=100');
  const body = { name: FAC_SITE_ACCESS_NAAM, domain: FAC_SITE, type: 'self_hosted', session_duration: '8h', app_launcher_visible: false,
    allowed_idps: [google[0].id], auto_redirect_to_identity: true, skip_interstitial: true,
    policies: [{ name: 'Alleen de adressen uit FAC_EMAILS', decision: 'allow', precedence: 1, include: adressen.map(function (e) { return { email: { email: e } }; }) }] };
  const bestaand = (apps || []).find(function (a) { return a.domain === FAC_SITE; });
  const app = await facSchrijf(bestaand ? 'PUT' : 'POST', '/accounts/' + ACC + '/access/apps' + (bestaand ? '/' + bestaand.id : ''), body, 'access-app ' + FAC_SITE + ' (' + adressen.map(masker).join(', ') + ')');
  if (FAC_DROOG) return bestaand ? bestaand.aud : 'b'.repeat(64);
  if (!app || !/^[0-9a-f]{64}$/.test(app.aud || '')) throw new Error('access-app ' + FAC_SITE + ': geen aud terug');
  console.log('access-app ' + FAC_SITE + ': ' + (bestaand ? 'bijgewerkt' : 'aangemaakt') + ' (Google, 8 u, ' + adressen.length + ' adressen)');
  return app.aud;
}
async function facDns(naam, doel, wat) {
  const bestaand = await cf('GET', '/zones/' + ZONE_SOCEV + '/dns_records?name=' + naam);
  if (bestaand && bestaand.length > 1) throw new Error('dns ' + naam + ': ' + bestaand.length + ' records - eerst met de hand opruimen');
  const body = { type: 'CNAME', name: naam, content: doel, proxied: true, comment: wat + ' (wv856, Facturen-app F6)' };
  if (bestaand && bestaand.length && bestaand[0].content === doel) return console.log('dns ' + naam + ': staat al goed');
  await facSchrijf(bestaand && bestaand.length ? 'PATCH' : 'POST', '/zones/' + ZONE_SOCEV + '/dns_records' + (bestaand && bestaand.length ? '/' + bestaand[0].id : ''), body, 'dns ' + naam + ' -> ' + doel);
  if (!FAC_DROOG) console.log('dns ' + naam + ': ' + (bestaand && bestaand.length ? 'vervangen' : 'aangemaakt'));
}
async function facPagesDomein() {
  const d = await cf('GET', '/accounts/' + ACC + '/pages/projects/' + FAC_PAGES + '/domains').catch(function () { return []; });
  if ((d || []).some(function (x) { return x.name === FAC_SITE; })) return console.log('pages-domein ' + FAC_SITE + ' staat er al');
  await facSchrijf('POST', '/accounts/' + ACC + '/pages/projects/' + FAC_PAGES + '/domains', { name: FAC_SITE }, 'pages-domein ' + FAC_SITE);
  if (!FAC_DROOG) console.log('pages-domein ' + FAC_SITE + ' toegevoegd');
}
function facGebruikers(adr) {
  const G = require(path.join(__dirname, 'facturen-gebruiker.js'));
  for (const e of adr.lijst) {
    if (FAC_DROOG) { console.log('DROOG gebruiker ' + masker(e) + (adr.kijk.indexOf(e) >= 0 ? ' (alleen kijken)' : '') + ' zou gezet worden'); continue; }
    G.hoofd(['zet', e].concat(adr.kijk.indexOf(e) >= 0 ? ['--geen-bevestigen'] : []));
  }
}
async function facturenStap() {
  const adr = facAdressen();
  if (FAC_DROOG) console.log('DROOG: alleen lezen; niets wordt aangemaakt of gewijzigd');
  await facPagesProject();
  const st = await facServicetoken();
  facPoortgeheim();
  facPagesSecret('FAC_TOEGESTAAN', adr.lijst.join(','));
  const audPod = await facAccessPod(st.id);
  const audGeb = await facAccessSite(adr.lijst);
  facPagesSecret('ACCESS_AUD', audGeb);   // de middleware van de site eist hem (diffreview wv856 #1); elke run opnieuw, ook bij een nieuwe aud
  if (!FAC_DROOG) {
    fs.mkdirSync(FAC_INGANG, { recursive: true, mode: 0o700 });
    const cfgPad = path.join(FAC_INGANG, 'config.json');
    fs.writeFileSync(cfgPad + '.nieuw', JSON.stringify({ access_team: TEAM, aud_pod: audPod, aud_gebruiker: audGeb, servicetoken_client_id: st.client_id,
      bijgewerkt: new Date().toISOString() }, null, 1), { mode: 0o600 });
    fs.renameSync(cfgPad + '.nieuw', cfgPad);
    console.log('ingang/config.json geschreven (aud ' + audPod.slice(0, 8) + '… en ' + audGeb.slice(0, 8) + '…)');
  }
  let t;
  if (FAC_DROOG) {   // droog: alleen zoeken, nooit een tunnel aanmaken (diffreview wv856 #5)
    const lijst = await cf('GET', '/accounts/' + ACC + '/cfd_tunnel?is_deleted=false&name=' + NAAM);
    if (!lijst || !lijst.length) throw new Error('tunnel ' + NAAM + ' niet gevonden (droog: niets aangemaakt)');
    t = lijst[0].id; console.log('tunnel bestaat: ' + t);
  } else t = await tunnelZoekOfMaak();
  await facSchrijf('PUT', '/accounts/' + ACC + '/cfd_tunnel/' + t + '/configurations', ingress(), 'ingress (fac-pod alleen ^/fac/, met Access-bewijs)');   // eerst de deur, dan DNS
  await facDns(FAC_POD, t + '.cfargotunnel.com', 'tunnel ' + NAAM + ' - Facturen pod-ingang');
  await facPagesDomein();
  await facDns(FAC_SITE, FAC_PAGES + '.pages.dev', 'Pages ' + FAC_PAGES);
  facGebruikers(adr);
}
// Na een volledig groene toets: het servicetokengeheim van de pod af; alleen Pages kent het nog (Fable wv856 #10).
function facGeheimWissen() {
  let g = null; try { g = JSON.parse(facGeheimLees('servicetoken.json') || 'null'); } catch (e) {}
  if (!g || !g.client_secret || !facPagesGezet().FAC_POD_CLIENT_SECRET) return;
  delete g.client_secret; g.geheim_gewist = new Date().toISOString();
  facGeheimSchrijf('servicetoken.json', JSON.stringify(g));
  console.log('servicetokengeheim ' + FAC_ST_NAAM + ' van de pod gewist (alleen nog Pages-secret)');
}
// Facturen-ingang: /fac alleen via fac-pod, alleen met servicetoken, en de pod weigert zonder gebruikers-JWT (403). De site:
// zonder inlog naar de Access-inlog van het team, nooit iets van de app. Niet ingericht: alleen de controle dat /fac elders dicht is.
async function toetsFacturen(n404) {
  let fout = 0;
  const regel = function (goed, wat, r, extra) { if (!goed) fout++; console.log((goed ? 'GROEN ' : 'ROOD  ') + wat + '  [' + extra + ' -> ' + r.status + (r.location ? ' ' + r.location.slice(0, 50) : '') + ']'); };
  for (const host of [N8N, SOCEV, APP_POD, BANK]) { const r = await http('GET', 'https://' + host + '/fac/wie'); regel(n404(r) || r.status === 401 || r.status === 403, '/fac niet via ' + host, r, 'GET ' + host + '/fac/wie'); }
  let cfg = null; try { cfg = JSON.parse(fs.readFileSync(path.join(FAC_INGANG, 'config.json'), 'utf8')); } catch (e) {}
  if (!cfg) { console.log('LET OP  Facturen-ingang nog niet ingericht (geen ingang/config.json): alleen de controle hierboven'); return fout; }
  const gz = facPagesGezet();
  const alle = ['ACCESS_AUD', 'FAC_TOEGESTAAN', 'FAC_POORT_SECRET', 'FAC_POD_CLIENT_ID', 'FAC_POD_CLIENT_SECRET'].filter(function (k) { return !gz[k]; });
  regel(!alle.length, 'Pages-secrets van ' + FAC_PAGES + ' gezet' + (alle.length ? ' (mist: ' + alle.join(', ') + ')' : ''), { status: alle.length ? 0 : 200 }, 'pages-gezet.json');
  const U = 'https://' + FAC_POD;
  let r = await http('GET', U + '/fac/wie');
  regel((r.status === 401 || r.status === 403) && !r.location, 'fac-pod zonder servicetoken: Access weigert (kale 401)', r, 'GET /fac/wie');
  const s = await http('GET', 'https://' + FAC_SITE + '/api/wie');
  regel((s.status === 302 && /cloudflareaccess\.com/.test(s.location)) || s.status === 401 || s.status === 403, 'site zonder inlog: Access (inlog of 401)', s, 'GET ' + FAC_SITE + '/api/wie');
  let g = null; try { g = JSON.parse(facGeheimLees('servicetoken.json') || 'null'); } catch (e) {}
  const poort = (facGeheimLees('poort.key') || '').trim();
  if (!g || !g.client_secret || !poort) { console.log('LET OP  servicetokengeheim staat niet op de pod (bewust gewist): de fac-pod-toetsen met token lopen niet'); return fout; }
  const tok = { 'CF-Access-Client-Id': g.client_id, 'CF-Access-Client-Secret': g.client_secret };
  r = await http('GET', U + '/fac/wie', tok);
  regel(r.status === 403 && /niet toegestaan/.test(r.tekst), 'servicetoken zonder poortgeheim: pod weigert (403)', r, 'GET /fac/wie');
  const metPoort = Object.assign({ 'X-Fac-Poort': poort }, tok);
  r = await http('GET', U + '/fac/wie', metPoort);
  regel(r.status === 403 && /niet toegestaan/.test(r.tekst), 'servicetoken + poortgeheim, zonder gebruikers-JWT: pod weigert (403)', r, 'GET /fac/wie');
  for (const [m, p] of [['GET', '/app/status'], ['POST', '/run'], ['GET', '/health'], ['GET', '/'], ['GET', '/fac'], ['GET', '/FAC/wie'], ['GET', '/sleutels'], ['GET', '/tel/uit']]) {
    r = await http(m, U + p, metPoort);
    regel(n404(r), 'fac-pod ' + p + ' dicht in de tunnel (404)', r, m + ' ' + p);
  }
  for (const p of ['/fac/../app/status', '/fac/%2e%2e/run', '/fac/wie/../../health', '/fac/..%2Fapp%2Fstatus', '/fac/x/..\\run']) {
    r = await rauw('GET', FAC_POD, p, metPoort);
    regel(r.status === 404 || r.status === 400, 'fac-pod padtruc dicht', r, 'GET ' + p);
  }
  // één bron: de adressen in de Access-policy = FAC_EMAILS = de actieve fac-gebruikers in de database (Fable wv856 #8)
  try {
    const adr = facAdressen();
    const apps = await cf('GET', '/accounts/' + ACC + '/access/apps?per_page=100');
    const a = (apps || []).find(function (x) { return x.domain === FAC_SITE; });
    const pol = a ? await cf('GET', '/accounts/' + ACC + '/access/apps/' + a.id + '/policies') : [];
    const inPolicy = [].concat.apply([], (pol || []).map(function (p) { return (p.include || []).map(function (i) { return i.email && i.email.email ? String(i.email.email).toLowerCase() : null; }); })).filter(Boolean).sort();
    const D = require(path.join(__dirname, '..', 'facturen-db.js'));
    const fdb = D.open(process.env.FACTUREN_DIR || '/opt/data/facturen');
    const inDb = fdb.db.prepare("SELECT email FROM gebruiker WHERE ingang = 'fac' AND actief = 1 ORDER BY email").all().map(function (x) { return x.email; });
    fdb.db.close();
    const gelijk = JSON.stringify(inPolicy) === JSON.stringify(adr.lijst) && JSON.stringify(inDb) === JSON.stringify(adr.lijst);
    regel(gelijk, 'adressen gelijk in Access-policy, FAC_EMAILS en de facturendatabase (' + adr.lijst.length + ')', { status: gelijk ? 200 : 0 }, 'vergelijking');
  } catch (e) { console.log('LET OP  adresvergelijking niet uitgevoerd: ' + e.message); }
  return fout;
}

function draaitAl() {
  for (const pid of fs.readdirSync('/proc').filter(function (d) { return /^\d+$/.test(d); })) {
    let cmd = ''; try { cmd = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8'); } catch (e) { continue; }
    const d = cmd.split('\0');
    if ((/cloudflared$/.test(d[0] || '') || /cloudflared$/.test(d[1] || '')) && d.indexOf('tunnel') >= 0 && d.indexOf('run') >= 0) return pid;
  }
  return null;
}

function overbrugging(token) {
  const pid = draaitAl();
  if (pid) { console.log('cloudflared draait al (pid ' + pid + '), geen overbrugging nodig'); return; }
  const fd = fs.openSync(LOG, 'a');
  // Gelijk aan server.js tunnelStart: alleen PATH/HOME/TZ/TUNNEL_TOKEN, log rechtstreeks naar bestand, los van deze shell.
  const k = spawn(BIN, ['tunnel', '--no-autoupdate', '--metrics', METRICS, 'run'], {
    cwd: '/opt/data', detached: true, stdio: ['ignore', fd, fd],
    env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/opt/data', TZ: 'Europe/Amsterdam', TUNNEL_TOKEN: token },
  });
  k.on('error', function (e) { console.error('FOUT: overbrugging start niet (' + e.code + ')'); process.exit(2); });
  k.unref();
  fs.closeSync(fd);
  console.log('overbrugging gestart: los cloudflared-proces pid ' + k.pid + ' (tot de eerstvolgende podstart)');
}

// Rauw pad (geen WHATWG-normalisatie van '..' en %2e): voor de padtrucs (review 6-10).
function rauw(methode, host, pad, koppen) {
  return new Promise(function (ok) {
    const q = require('https').request({ host: host, path: pad, method: methode, timeout: 15000, servername: host, headers: koppen || {} }, function (res) {
      let t = ''; res.setEncoding('utf8');
      res.on('data', function (d) { if (t.length < 300) t += d; });
      res.on('end', function () { ok({ status: res.statusCode, tekst: t, location: res.headers.location || '' }); });
    });
    q.on('timeout', function () { q.destroy(); ok({ status: 0, tekst: 'time-out' }); });
    q.on('error', function (e) { ok({ status: 0, tekst: e.code || 'fout' }); });
    q.end();
  });
}

async function http(methode, url, koppen) {
  try {
    const r = await fetch(url, { method: methode, redirect: 'manual', headers: koppen || {}, signal: AbortSignal.timeout(15000) });
    const t = (await r.text()).slice(0, 300);
    return { status: r.status, tekst: t, location: r.headers.get('location') || '' };
  } catch (e) { return { status: 0, tekst: e.name }; }
}

async function toets() {
  const n404 = function (r) { return r.status === 404 && !r.location; };
  // Dicht in de tunnel = lege 404 van cloudflared; een n8n-404 noemt 'webhook' (dan kwam het verzoek wél bij n8n).
  const tunnel404 = function (r) { return n404(r) && !/webhook/i.test(r.tekst); };
  const regels = [
    ['GET', 'https://' + N8N + '/webhook/socev-ping', function (r) { return r.status === 200 && /"ok":\s*true/.test(r.tekst); }, 'ping-webhook 200 {"ok":true} (wachter n8n-vast)'],
    ['GET', 'https://' + N8N + '/healthz/readiness', n404, 'readiness dicht (sinds 15-10, wv453: gaf de Olares-login)'],
    ['GET', 'https://' + N8N + '/webhook/socev-wachter-ping', function (r) { return r.status === 404 && /webhook/i.test(r.tekst); }, 'n8n-404 met webhook-JSON (n8n antwoordt zelf)'],
    ['GET', 'https://' + N8N + '/', n404, 'editor dicht (404, geen redirect, geen Access)'],
    ['GET', 'https://' + N8N + '/signin', n404, 'n8n-inlog dicht'],
    ['GET', 'https://' + N8N + '/rest/settings', n404, '/rest dicht'],
    ['GET', 'https://' + N8N + '/form/files', n404, 'bestandenportaal niet via huisdokter.dev'],
    ['GET', 'https://' + N8N + '/form/secret-invoer', n404, 'secret-invoer niet via huisdokter.dev'],
    ['GET', 'https://' + N8N + '/form-waiting/1', n404, 'form-waiting dicht'],
    ['GET', 'https://' + N8N + '/webhook-test/x', n404, 'webhook-test dicht'],
    ['GET', 'https://' + N8N + '/webhook/kluis-x', tunnel404, 'kluisluik (HTML) dicht'],
    ['GET', 'https://' + N8N + '/webhook/fv2', tunnel404, 'FV2-dashboard (HTML) dicht'],
    ['GET', 'https://' + N8N + '/webhook/fv2/status', tunnel404, 'FV2-subpad (HTML) dicht'],
    ['GET', 'https://' + N8N + '/webhook/agenda-knop-x', tunnel404, 'agenda-knop (HTML) dicht'],
    ['GET', 'https://' + N8N + '/rest/oauth2-credential/callback', n404, 'oauth-callback dicht'],
    ['GET', 'https://' + N8N + '/api/v1/workflows', n404, '/api/v1 dicht'],
    ['GET', 'https://' + N8N + '/mcp-server/http', n404, '/mcp-server dicht'],
    ['GET', 'https://' + N8N + '/healthz', n404, '/healthz dicht'],
    ['GET', 'https://' + N8N + '/healthz/readiness/x', n404, 'subpad onder readiness dicht'],
    ['GET', 'https://' + SOCEV + '/health/publiek', function (r) { return r.status === 200 && /"ok":true/.test(r.tekst) && !/secrets/.test(r.tekst); }, 'pod /health/publiek 200, klein'],
    ['GET', 'https://' + SOCEV + '/health', function (r) { return r.status === 404; }, 'pod /health dicht'],
    ['POST', 'https://' + SOCEV + '/run', function (r) { return r.status === 404; }, '/run 404'],
    ['GET', 'https://' + SOCEV + '/result/x', function (r) { return r.status === 404; }, '/result 404'],
    ['POST', 'https://' + SOCEV + '/agent', function (r) { return r.status === 404; }, '/agent 404'],
    ['GET', 'https://' + SOCEV + '/agents', function (r) { return r.status === 404; }, '/agents 404'],
    ['GET', 'https://' + SOCEV + '/sleutels', function (r) { return r.status === 404 && !r.location; }, '/sleutels 404 (sleutelportaal alleen via Olares)'],
    ['GET', 'https://' + SOCEV + '/', function (r) { return r.status === 404 && !r.location; }, 'socev / 404'],
    ['GET', 'https://' + SOCEV + '/auto/ota', function (r) { return r.status === 403; }, 'kastje-OTA bereikt de pod (403 zonder kastjesleutel, zoals via Olares)'],
    ['GET', 'https://' + SOCEV + '/auto/hartslag', function (r) { return r.status === 405; }, 'kastje-hartslag bereikt de pod (405 op GET)'],
  ];
  const dicht = function (r) { return r.status === 404 || r.status === 400; };
  const trucs = [[N8N, '/webhook/../rest/settings'], [N8N, '/webhook/%2e%2e/form/files'], [N8N, '/webhook/x/../kluis-x'], [N8N, '/WEBHOOK/kluis-x'], [N8N, '/webhook//kluis-x'], [N8N, '/webhook/KLUIS-x'], [N8N, '/webhook/%6Bluis-x'], [N8N, '/webhook/..%2Frest/settings'],
    [N8N, '/webhook/%2E%2E/%2E%2E/rest/login'], [N8N, '/form/..\\rest/settings'], [SOCEV, '/auto/ota/../../health'],
    [SOCEV, '/auto/ota/..%2F..%2Fhealth'], [SOCEV, '/health%2Fpubliek/../../health'], [SOCEV, '/auto/ota/%2e%2e/%2e%2e/run']];
  let fout = 0;
  for (const [m, url, ok, wat] of regels) {
    const r = await http(m, url);
    const goed = ok(r);
    if (!goed) fout++;
    console.log((goed ? 'GROEN ' : 'ROOD  ') + wat + '  [' + m + ' ' + url.replace('https://', '') + ' -> ' + r.status + (r.location ? ' ' + r.location.slice(0, 60) : '') + ']');
  }
  for (const [host, pad] of trucs) {
    const r = await rauw('GET', host, pad);
    const goed = dicht(r);
    if (!goed) fout++;
    console.log((goed ? 'GROEN ' : 'ROOD  ') + 'padtruc dicht  [GET ' + host + pad + ' -> ' + r.status + ']');
  }
  fout += await toetsAppPod(n404);
  fout += await toetsTel();
  fout += await toetsQwen(n404);
  fout += await toetsBank(n404);
  fout += await toetsFacturen(n404);   // wv856
  const apps = await accessOpHuisdokter().catch(function (e) { return ['(niet leesbaar: ' + e.message + ')']; });
  if (apps.length) fout++;
  console.log((apps.length ? 'ROOD  ' : 'GROEN ') + 'geen Access-app op huisdokter.dev' + (apps.length ? ' [' + apps.join('; ') + ']' : ''));
  console.log(fout ? fout + ' ROOD' : 'TOETS GROEN');
  return fout;
}

// Socev-app pod-ingang. Zonder servicetoken weigert Access; met servicetoken komt alleen /app/<…> bij de pod, en de pod
// weigert zonder poortgeheim (401) en zonder sessie (401). Staat de ingang nog niet (geen geheimbestand), dan alleen
// de controle dat de andere hosts /app/ niet doorlaten.
async function toetsAppPod(n404) {
  let fout = 0;
  const regel = function (goed, wat, r, extra) { if (!goed) fout++; console.log((goed ? 'GROEN ' : 'ROOD  ') + wat + '  [' + extra + ' -> ' + r.status + (r.location ? ' ' + r.location.slice(0, 50) : '') + ']'); };
  for (const host of [N8N, SOCEV]) { const r = await http('GET', 'https://' + host + '/app/status'); regel(n404(r), '/app/ niet via ' + host, r, 'GET ' + host + '/app/status'); }
  const stTekst = appGeheimLees('servicetoken.json'), poort = (appGeheimLees('poort.key') || '').trim();
  if (!stTekst || !poort) { console.log('LET OP  app-pod nog niet ingericht (geen servicetoken/poortgeheim op de pod): alleen de controle hierboven'); return fout; }
  const st = JSON.parse(stTekst);
  if (!st.client_secret) {
    // Na de productietoets is het geheim van het servicetoken van de pod gewist (Fable-review 7-10 #10); alleen Pages kent het nog.
    const r0 = await http('GET', 'https://' + APP_POD + '/app/status');
    regel(r0.status === 401 || r0.status === 403 || (r0.status === 302 && /cloudflareaccess/.test(r0.location)), 'app-pod zonder servicetoken: Access weigert', r0, 'GET /app/status');
    console.log('LET OP  servicetoken-geheim staat niet op de pod (bewust gewist): de app-pod-toetsen met servicetoken lopen niet');
    return fout;
  }
  const tok = { 'CF-Access-Client-Id': st.client_id, 'CF-Access-Client-Secret': st.client_secret };
  const metPoort = Object.assign({ 'X-App-Poort': poort }, tok);
  const U = 'https://' + APP_POD;
  let r = await http('GET', U + '/app/status');
  regel(r.status === 401 || r.status === 403 || (r.status === 302 && /cloudflareaccess/.test(r.location)), 'app-pod zonder servicetoken: Access weigert', r, 'GET /app/status');
  r = await http('GET', U + '/app/status', { 'CF-Access-Client-Id': st.client_id, 'CF-Access-Client-Secret': 'fout' });
  regel(r.status === 401 || r.status === 403 || r.status === 302, 'app-pod met fout servicetoken: Access weigert', r, 'GET /app/status');
  r = await http('GET', U + '/app/status', tok);
  regel(r.status === 401 && /niet toegestaan/.test(r.tekst), 'servicetoken zonder poortgeheim: pod weigert (401)', r, 'GET /app/status');
  r = await http('GET', U + '/app/status', Object.assign({}, tok, { 'X-App-Poort': 'f'.repeat(64) }));
  regel(r.status === 401, 'servicetoken + fout poortgeheim: 401', r, 'GET /app/status');
  r = await http('GET', U + '/app/status', metPoort);
  regel(r.status === 200 && /"koppelen_open"/.test(r.tekst), 'servicetoken + poortgeheim: pod accepteert het Access-bewijs (status 200)', r, 'GET /app/status');
  r = await http('GET', U + '/app/apparaten', metPoort);
  regel(r.status === 401 && /vingerafdruk/.test(r.tekst), 'alles behalve een pod-sessie: 401', r, 'GET /app/apparaten');
  for (const [m, pad] of [['POST', '/run'], ['GET', '/result/x'], ['POST', '/agent'], ['GET', '/agents'], ['GET', '/health'], ['GET', '/health/publiek'], ['GET', '/'], ['GET', '/sleutels'], ['GET', '/auto/ota'], ['GET', '/app'], ['GET', '/app/STATUS']]) {
    r = await http(m, U + pad, metPoort);
    regel(n404(r), 'app-pod ' + pad + ' dicht in de tunnel (404)', r, m + ' ' + pad);
  }
  for (const pad of ['/app/../run', '/app/%2e%2e/run', '/app/%2E%2E/health', '/app/..%2Frun', '/app/status/../../health', '/app/x/..\\run', '/app//../run', '/app/status%2F..%2F..%2Frun']) {
    r = await rauw('GET', APP_POD, pad, metPoort);
    regel(r.status === 404 || r.status === 400, 'app-pod padtruc dicht', r, 'GET ' + pad);
  }
  return fout;
}

// Telefoon (wv264): zonder servicetoken weigert Access (kale 401, geen inlogpagina) op de vier paden; /tel/koppel bereikt de
// pod; met het token komt het verzoek bij de pod, die zonder apparaatsleutel 401 geeft. Andere /tel-paden en padtrucs: 404.
// Een echte apparaatsleutel gebruikt deze toets nooit (dat zou Davids koppeling vervangen); die route toetst test/tel-poort.sh.
async function toetsTel() {
  let fout = 0;
  const regel = function (goed, wat, r, extra) { if (!goed) fout++; console.log((goed ? 'GROEN ' : 'ROOD  ') + wat + '  [' + extra + ' -> ' + r.status + (r.location ? ' ' + r.location.slice(0, 50) : '') + ']'); };
  const tokTekst = appGeheimLees('tel-servicetoken.json');
  if (!tokTekst) { console.log('LET OP  /tel nog niet ingericht (geen tel-servicetoken.json): alleen de controle dat /tel dicht is'); }
  const U = 'https://' + SOCEV, ID = '0123456789abcdef';
  const paden = [['POST', '/tel/beurt'], ['GET', '/tel/uit?wacht=50'], ['GET', '/tel/deel/' + ID + '/1'], ['POST', '/tel/gespeeld/' + ID]];
  const geenInlog = function (r) { return !r.location && !/<form|<input|cloudflareaccess\.com\/cdn-cgi\/access\/login/i.test(r.tekst); };
  for (const [m, p] of paden) {
    const r = await http(m, U + p);
    regel(tokTekst ? (r.status === 401 || r.status === 403) && geenInlog(r) : r.status === 404, tokTekst ? 'tel zonder servicetoken: Access weigert, geen inlogpagina' : '/tel nog dicht (404)', r, m + ' ' + p);
  }
  try {   // de volledige weigerpagina: geen formulier, invoerveld of inloglink (huisdokter.dev, phishingvlag 6-10)
    const v = await fetch(U + '/tel/uit', { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const h = (await v.text()).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '');
    regel(!/<form|<input|cdn-cgi\/access\/login|<a [^>]*href/i.test(h) && !v.headers.get('location'), 'tel-weigerpagina zonder formulier, invoer of inloglink', { status: v.status }, 'GET /tel/uit (hele pagina)');
  } catch (e) { regel(false, 'tel-weigerpagina lezen', { status: 0 }, e.name); }
  if (!tokTekst) return fout;
  const t = JSON.parse(tokTekst), tok = { 'CF-Access-Client-Id': t.client_id, 'CF-Access-Client-Secret': t.client_secret };
  let r = await http('POST', U + '/tel/koppel');
  regel(r.status === 401 && /koppelcode/.test(r.tekst), 'tel/koppel zonder token bereikt de pod (401: geen geldige koppelcode)', r, 'POST /tel/koppel');
  r = await http('GET', U + '/tel/uit?wacht=50', { 'CF-Access-Client-Id': t.client_id, 'CF-Access-Client-Secret': 'fout' });
  regel((r.status === 401 || r.status === 403) && !/niet toegestaan/.test(r.tekst), 'tel met fout tokengeheim: Access weigert', r, 'GET /tel/uit');
  for (const [m, p] of paden) {
    r = await http(m, U + p, tok);
    regel(r.status === 401 && /niet toegestaan/.test(r.tekst), 'tel met token, zonder apparaatsleutel: de pod weigert (401)', r, m + ' ' + p);
  }
  for (const [m, p] of [['GET', '/tel'], ['GET', '/tel/'], ['GET', '/tel/x'], ['GET', '/tel/deel/' + ID + '/123'], ['POST', '/tel/gespeeld'], ['GET', '/tel/deel/ABCDEF0123456789/1'], ['GET', '/TEL/uit']]) {
    r = await http(m, U + p, tok);
    regel(r.status === 404 && !/niet toegestaan/.test(r.tekst), 'ander /tel-pad dicht in de tunnel (404)', r, m + ' ' + p);
  }
  for (const p of ['/tel/uit/../../health', '/tel/%2e%2e/health', '/tel/koppel/../beurt', '/tel/koppel%2F..%2Fbeurt', '/tel/deel/' + ID + '/1/../../../run']) {
    r = await rauw('GET', SOCEV, p, tok);
    regel(r.status === 404 || r.status === 400, 'tel padtruc dicht', r, 'GET ' + p);
  }
  return fout;
}

// Briefwijzer route lokaal (wv288): zonder of met fout token weigert Access (kale 401/403, geen inlogpagina); met het token
// (alleen zolang het geheim nog op de pod staat) komen alleen /v1/models en /v1/chat/completions bij Qwen, de rest 404.
async function toetsQwen(n404) {
  let fout = 0;
  const regel = function (goed, wat, r, extra) { if (!goed) fout++; console.log((goed ? 'GROEN ' : 'ROOD  ') + wat + '  [' + extra + ' -> ' + r.status + (r.location ? ' ' + r.location.slice(0, 50) : '') + ']'); };
  for (const host of [N8N, SOCEV, APP_POD]) { const r = await http('GET', 'https://' + host + '/v1/models'); regel(n404(r) || r.status === 401 || r.status === 403, '/v1/models niet via ' + host, r, 'GET ' + host + '/v1/models'); }
  const g = qwenGeheim();
  if (!g) { console.log('LET OP  ' + QWEN + ' nog niet ingericht (geen ' + QWEN_GEHEIM + '): alleen de controle hierboven'); return fout; }
  const U = 'https://' + QWEN;
  const geenInlog = function (r) { return !r.location && !/<form|<input|cdn-cgi\/access\/login/i.test(r.tekst); };
  for (const [m, p] of [['GET', '/v1/models'], ['POST', '/v1/chat/completions'], ['GET', '/health'], ['GET', '/']]) {
    const r = await http(m, U + p);
    regel((r.status === 401 || r.status === 403) && geenInlog(r), 'qwen zonder servicetoken: Access weigert, geen inlogpagina', r, m + ' ' + p);
  }
  try {   // de volledige weigerpagina: geen formulier, invoerveld of inloglink (Fable wv288 #3)
    const v = await fetch(U + '/v1/models', { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const h = (await v.text()).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '');
    regel(!/<form|<input|cdn-cgi\/access\/login|<a [^>]*href/i.test(h) && !v.headers.get('location'), 'qwen-weigerpagina zonder formulier, invoer of inloglink', { status: v.status }, 'GET /v1/models (hele pagina)');
  } catch (e) { regel(false, 'qwen-weigerpagina lezen', { status: 0 }, e.name); }
  let r = await http('GET', U + '/v1/models', { 'CF-Access-Client-Id': g.client_id, 'CF-Access-Client-Secret': 'fout' });
  regel((r.status === 401 || r.status === 403) && geenInlog(r), 'qwen met fout tokengeheim: Access weigert', r, 'GET /v1/models');
  if (!g.client_secret) { console.log('LET OP  tokengeheim ' + QWEN_ST_NAAM + ' staat niet op de pod (bewust gewist): de qwen-toetsen met token lopen niet'); return fout; }
  const tok = { 'CF-Access-Client-Id': g.client_id, 'CF-Access-Client-Secret': g.client_secret };
  try {
    const v = await fetch(U + '/v1/models', { headers: tok, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const d = await v.json().catch(function () { return null; });
    regel(v.status === 200 && Array.isArray(d && d.data) && d.data.some(function (x) { return x && x.id === QWEN_MODEL; }), 'qwen met token: /v1/models 200 met ' + QWEN_MODEL, { status: v.status }, 'GET /v1/models');
  } catch (e) { regel(false, 'qwen /v1/models met token', { status: 0 }, e.name); }
  try {   // streaming door tunnel en Access: alleen de kop en het eerste stuk lezen, dan afbreken (Qwen stopt dan met genereren)
    const ac = new AbortController(), klok = setTimeout(function () { ac.abort(); }, 120000);
    const v = await fetch(U + '/v1/chat/completions', { method: 'POST', redirect: 'manual', signal: ac.signal,
      headers: Object.assign({ 'content-type': 'application/json' }, tok),
      body: JSON.stringify({ model: QWEN_MODEL, stream: true, max_tokens: 5, messages: [{ role: 'user', content: 'Zeg ok.' }], chat_template_kwargs: { enable_thinking: false } }) });
    const soort = v.headers.get('content-type') || '';
    let eerste = '';
    if (v.body) { const rd = v.body.getReader(); const s = await rd.read(); eerste = s.value ? Buffer.from(s.value).toString('utf8') : ''; }
    clearTimeout(klok); ac.abort();
    regel(v.status === 200 && /text\/event-stream/.test(soort) && /^data:/m.test(eerste), 'qwen met token: chat/completions streamt (text/event-stream)', { status: v.status }, 'POST /v1/chat/completions ' + soort.split(';')[0]);
  } catch (e) { regel(false, 'qwen chat/completions met token', { status: 0 }, e.name); }
  for (const [m, p] of [['GET', '/v1/models/x'], ['GET', '/health'], ['GET', '/slots'], ['GET', '/props'], ['GET', '/metrics'], ['GET', '/'],
    ['GET', '/v1/chat/completions/'], ['GET', '/V1/models'], ['GET', '/v1/completions'], ['GET', '/v1/embeddings'], ['GET', '/upstream/' + encodeURIComponent(QWEN_MODEL) + '/health'],
    ['GET', '/running'], ['GET', '/logs'], ['GET', '/unload'], ['GET', '/ui']]) {
    r = await http(m, U + p, tok);
    regel(n404(r), 'qwen ' + p + ' dicht in de tunnel (404)', r, m + ' ' + p);
  }
  for (const p of ['/v1/../health', '/v1/%2e%2e/health', '/v1/%2E%2E/slots', '/v1/models/../../health', '/v1/models%2F..%2F..%2Fhealth', '/v1/chat/completions/../../../props', '/v1/x/..\\health']) {
    r = await rauw('GET', QWEN, p, tok);
    regel(r.status === 404 || r.status === 400, 'qwen padtruc dicht', r, 'GET ' + p);
  }
  return fout;
}

(async function () {
  const stap = process.argv[2] || 'toets';
  // Uitwijk stap 6d (review 8-10 #2): dit script raakt socev-olares en start zo nodig een cloudflared met een vers
  // token van de Cloudflare-API. Op de VPS-pod (SOCEV_KANT=vps) zou dat een tweede connector aan de Olares-tunnel
  // hangen; daar weigert het daarom alles.
  const kant = process.env.SOCEV_KANT || 'olares';
  if (kant !== 'olares') { console.error('tunnel-inrichten: kant ' + kant + ': dit script hoort alleen bij Olares (socev-olares); niets gedaan'); process.exit(2); }
  try {
    if (process.argv.includes('--editor')) throw new Error('--editor bestaat niet meer: geen editor of inlog onder huisdokter.dev (phishingvlag Google, 6-10-2026); editor via n8n.primumnonnocere.olares.com');
    if (stap === 'toets') process.exit(await toets() ? 1 : 0);
    if (stap === 'ingress') {
      const t = await tunnelZoekOfMaak();
      await cf('PUT', '/accounts/' + ACC + '/cfd_tunnel/' + t + '/configurations', ingress());
      console.log('ingress gezet');
      await new Promise(function (r) { setTimeout(r, 15000); });
      process.exit(await toets() ? 1 : 0);
    }
    if (stap === 'app-pod') {
      await appPod();
      await new Promise(function (r) { setTimeout(r, 20000); });
      process.exit(await toets() ? 1 : 0);
    }
    if (stap === 'tel') {
      await telStap();
      await new Promise(function (r) { setTimeout(r, 20000); });
      process.exit(await toets() ? 1 : 0);
    }
    if (stap === 'qwen-eemwerk') {
      await qwenStap();
      await new Promise(function (r) { setTimeout(r, 20000); });
      const f = await toets();
      if (!f) qwenGeheimWissen();
      else console.log('LET OP  toets niet groen: tokengeheim blijft (0600) op de pod tot een groene toets; daarna opnieuw qwen-eemwerk draaien');
      process.exit(f ? 1 : 0);
    }
    if (stap === 'bank') {
      await bankStap();
      await new Promise(function (r) { setTimeout(r, 20000); });
      process.exit(await toets() ? 1 : 0);
    }
    if (stap === 'facturen') {   // wv856: alleen na Davids Ja en na F5
      await facturenStap();
      if (FAC_DROOG) process.exit(0);
      await new Promise(function (r) { setTimeout(r, 20000); });
      const f = await toets();
      if (!f) facGeheimWissen();
      else console.log('LET OP  toets niet groen: servicetokengeheim blijft (0600) op de pod tot een groene toets; daarna opnieuw facturen draaien');
      process.exit(f ? 1 : 0);
    }
    if (stap !== 'inrichten') throw new Error('onbekende stap ' + stap + ' (toets | ingress | app-pod | tel | qwen-eemwerk | bank | facturen | inrichten)');
    const id = await tunnelZoekOfMaak();
    await cf('PUT', '/accounts/' + ACC + '/cfd_tunnel/' + id + '/configurations', ingress());
    console.log('ingress gezet');
    const token = await cf('GET', '/accounts/' + ACC + '/cfd_tunnel/' + id + '/token');
    await tokenNaarKluis(token);
    await dns(id);
    overbrugging(token);
    await new Promise(function (r) { setTimeout(r, 20000); });
    process.exit(await toets() ? 1 : 0);
  } catch (e) {
    console.error('FOUT: ' + e.message);
    process.exit(2);
  }
})();
