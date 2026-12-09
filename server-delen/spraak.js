'use strict';
// server-delen/spraak.js — uit server.js geknipt (regels 18088–18133 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { appStaat } = S;
// ── wv172: spraak in en uit (microfoonknop en 'voorlezen' in de app, 8-10-2026) ──
// Gemeten 8-10: het hoofdkanaal in Telegram heeft geen eigen spraaktak (Claude via Telegram leest msg.voice niet). De
// bestaande routes die we hergebruiken: Whisper via Cloudflare Workers AI (whisper-large-v3-turbo, zoals het spraakkastje
// in de auto; CLOUDFLARE_AI_TOKEN_AUTO heeft alleen Workers AI-rechten) en de Gemini-stem van het ochtendbericht en de
// skill voorlezen (gemini-3.8-flash-tts, stem nl-nl-assistant-6; zoals het kastje met GEMINI_API_KEY_AUTO). Bewust niet via
// n8n: n8n bewaart de binaire data van elke run, en audio hoort nergens bewaard te worden. Audio leeft alleen in het
// geheugen van dit ene verzoek (geen schijf, geen cache); het auditlog krijgt alleen seconden en tekens, nooit tekst.
const APP_SPRAAK_MAX_S = 120;
const APP_SPRAAK_MAX_BYTES = 44 + 16000 * 2 * (APP_SPRAAK_MAX_S + 5);   // WAV 16 kHz mono 16 bit (de app maakt hem), 5 s speling
const APP_SPRAAK_PER_UUR = 150;   // wv4188 (3C158): lang inspreken = één stuk per minuut; een uur praten past er ruim in
const APP_VOORLEES_PER_UUR = 240;          // delen, niet antwoorden
// Dagplafond (Fable K7): de Gemini-sleutel is die van het kastje; een quotum dat op is, maakt het kastje in de auto stil.
const APP_VOORLEES_PER_DAG = 300;
const APP_VOORLEES_TEKST_MAX = 16000;
const APP_VOORLEES_EERSTE = 280;           // eerste deel kort: na ± 8 s geluid
const APP_VOORLEES_DEEL = 900;             // ± 1 min geluid, ± 25 s inspreken (gemeten 3,3 s + 25 ms per teken)
// "Zo Kef" gaf bij Gemini een pauze ("Zoo… Kef"); het kastje zegt daarom Zo-kef (AUTO_NAAM_UITSPRAAK, werkles 4-10).
const APP_NAAM_UITSPRAAK = process.env.APP_NAAM_UITSPRAAK || 'Zo-kef';
const APP_STT_URL = 'https://api.cloudflare.com/client/v4/accounts/' + (process.env.CF_ACCOUNT_ID || '23df9b0607bb70f6d7f15a63ec843d6d') + '/ai/run/@cf/openai/whisper-large-v3-turbo';
const APP_TTS_STIJL = 'Rustig en helder, alsof je David even belt: vriendelijk, zakelijk-warm, natuurlijke pauzes tussen de onderwerpen. Vertellend, niet voorlezend.';
// Bekende spookzinnen van Whisper op stilte of geruis (uit socev-auto src/voorgesprek.js); alleen als de hele opname dat is.
const APP_SPOOK = /amara\.org|ondertitel|bedankt voor het (kijken|luisteren)|dank (je|u) (wel )?voor het (kijken|luisteren)|abonneer|^\W*(thank you( (very much|for watching))?|thanks for watching|you|bye)\W*$/i;
appStaat.tellers.spraak = []; appStaat.tellers.voorlees = []; appStaat.tellers.voorleesdag = [];

// Seconden spraak in een WAV zoals de app hem maakt (PCM 16 bit, mono, 16 kHz, kop van 44 bytes); anders null.
function appWavSeconden(b) {
  if (b.length < 46 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 16) !== 'WAVEfmt ' || b.toString('ascii', 36, 40) !== 'data') return null;
  if (b.readUInt16LE(20) !== 1 || b.readUInt16LE(22) !== 1 || b.readUInt32LE(24) !== 16000 || b.readUInt16LE(34) !== 16) return null;
  const n = b.readUInt32LE(40);
  if (n !== b.length - 44 || n % 2) return null;
  return n / 32000;
}
// wv2536: hint = extra woorden voor de uitschrijver (MemoryLane: de namen van Davids familie uit de vault), achter "Socev"
// wv4176 (3C150): de namenlijst van het gesprek is langer (spraak-namen.js MAX_TEKENS 560); MemoryLane en de rest blijven op hun eigen lengte.
async function appWhisper(wav, hint, max) {
  const prompt = 'Socev' + (hint ? ', ' + String(hint).replace(/[\u0000-\u001f]+/g, ' ').slice(0, max || 400) : '');
  const r = await fetch(APP_STT_URL, { method: 'POST', signal: AbortSignal.timeout(50000),
    headers: { Authorization: 'Bearer ' + process.env.CLOUDFLARE_AI_TOKEN_AUTO, 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio: wav.toString('base64'), language: 'nl', vad_filter: true, initial_prompt: prompt }) });
  const j = await r.json().catch(function () { return {}; });
  if (!r.ok || !j.success) throw new Error('Whisper ' + r.status);
  const t = String((j.result && j.result.text) || '').replace(/\s+/g, ' ').trim();
  // alleen een spookzin als dat de hele opname is: de ondertitel-aftiteling, of een korte zin (Fable K9)
  const woorden = t.split(/\s+/).length;
  return (woorden <= 8 && /amara\.org|^ondertitel(ing|d) (door|van)/i.test(t)) || (woorden <= 4 && APP_SPOOK.test(t)) ? '' : t;
}
  return { APP_NAAM_UITSPRAAK, APP_SPRAAK_MAX_BYTES, APP_SPRAAK_MAX_S, APP_SPRAAK_PER_UUR, APP_TTS_STIJL, APP_VOORLEES_DEEL, APP_VOORLEES_EERSTE, APP_VOORLEES_PER_DAG, APP_VOORLEES_PER_UUR, APP_VOORLEES_TEKST_MAX, appWavSeconden, appWhisper };
};
