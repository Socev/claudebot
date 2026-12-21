'use strict';
// server-delen/modelaliassen.js — uit server.js geknipt (regels 673–725 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
// ── Modelaliassen ───────────────────────────────────────────────────────────
const MODEL_ALIASSEN = {
  snel: 'jimmy-snel',    // DeepSeek V4 Flash via Inceptron — werkpaard
  groot: 'jimmy-groot',  // GLM 5.2 via Inceptron — controleur / moeilijk werk
  lokaal: 'jimmy-klein', // Qwen via Ollama — eigen hardware, gratis
  // Tweede brein (5-9-2026): een alias met het voorvoegsel 'codex:' kiest
  // meteen de Codex-runtime; wat achter de dubbele punt staat is het model
  // (leeg = de standaard uit runtime.json of config.toml). Zo kan een workflow
  // of David zeggen "model: astra" zonder apart runtime: codex mee te geven.
  astra: 'codex:gpt-6.3-astra', // zwaarste: plannen, reviews (wv4839 16-12: was gpt-6-astra; vereist codex-cli >= 0.166)
  sol: 'codex:gpt-6.2-sol',     // dagelijks brein op de Codex-stand (tegenhanger van Opus; wv4839 16-12: was gpt-5.6-sol)
  terra: 'codex:gpt-6.1-terra', // sneller, goedkoper in het venster (wv2078, David 31-10: GPT-6.1 Terra; gpt-5.6-terra blijft kiesbaar)
  luna: 'codex:gpt-6-luna',     // snelste (wv4839 16-12: was gpt-5.6-luna)
  codex: 'codex:',
  claude: 'claude:',
  // Derde brein (27-9-2026): Gemini via de Antigravity CLI ('agy'). Het model-id draagt zelf het
  // denkniveau (-high/-medium/-low/-xhigh); 'gemini:' zonder model = wat agy kiest (15-12: Gemini 4 Neon High) op CLAUDE_EFFORT.
  // wv4837 (15-12): de Gemini 3-ids bestaan niet meer in agy; flash = het snelle Gemini 4-model, geminipro = het zware.
  gemini: 'gemini:',
  flash: 'gemini:gemini-4-hydrogen-high',
  geminipro: 'gemini:gemini-4-carbon-high',
  // Opus 5.5 (22-9-2026): $4/$20 in plaats van $5/$25, ~40% goedkoper te draaien en ruim 30%
  // sneller dan Opus 5, en volgens Anthropic terughoudender met moeilijk terug te draaien
  // handelingen. Vereist Claude Code >= 2.1.280; het image dat die CLI meebrengt is die van 22-9.
  opus55: 'claude-opus-5-5',
  // 21-12-2026: Opus 5.6 en Sonnet 5.6 ($4/$20 en $2/$10; denken staat altijd aan, uitzetten geeft een fout); proefbeurt op deze pod geslaagd.
  opus56: 'claude-opus-5-6',
  sonnet56: 'claude-sonnet-5-6'
};
// Modelkeuze op ÉÉN plek (review podcode 23-9-2026). Geeft { runtime, model } terug, of null als de naam
// niet te plaatsen is. runtime is null als de naam niets over de runtime zegt (leeg = de standaard).
// Geschiedenis: tot 22-9 werd een onbekende naam stil genegeerd (de beurt draaide dan gewoon op het
// standaardmodel); op 22-9 kwam er een weigering, maar die gold niet voor POST /runtime, en bij een
// model van de andere runtime viel hij nog stil terug. Nu geldt dezelfde controle overal.
const MODEL_TEKENS = /^[A-Za-z0-9._:-]{1,80}$/;
function ontleedModel(name) {
  const ruw = (name == null ? '' : String(name)).trim();
  if (!ruw) return { runtime: null, model: '' };
  const key = ruw.toLowerCase();
  let doel = Object.prototype.hasOwnProperty.call(MODEL_ALIASSEN, key) ? MODEL_ALIASSEN[key] : ruw;
  if (!MODEL_TEKENS.test(doel)) return null;
  const m = /^(claude|codex|gemini):(.*)$/.exec(doel);
  if (m) return { runtime: m[1], model: m[2] };                     // 'claude:' / 'codex:' / 'gemini:' = standaardmodel van die runtime
  if (/^claude-.+/i.test(doel)) return { runtime: 'claude', model: doel };
  if (/^jimmy-.+/i.test(doel)) return { runtime: 'claude', model: doel };
  if (/^(gpt-.+|o\d.*)$/i.test(doel)) return { runtime: 'codex', model: doel };   // kaal gpt-id hoort bij Codex
  if (/^gemini-.+/i.test(doel)) return { runtime: 'gemini', model: doel };        // kaal gemini-id hoort bij agy
  return null;
}
function modelFout(naam, runtime, ont) {
  if (ont === null) return { error: 'onbekend-model', melding: 'onbekend model; geldig zijn de aliassen ' +
    Object.keys(MODEL_ALIASSEN).join(', ') + ', of een volledig model-id (claude-…, gpt-…, gemini-…). Laat het veld leeg voor de standaard.',
    lengte: String(naam || '').length };
  if (runtime && ont.runtime && ont.runtime !== runtime) return { error: 'model-past-niet-bij-runtime',
    melding: 'dit model hoort bij runtime ' + ont.runtime + ', niet bij ' + runtime + '. Kies een van de twee, of laat de runtime leeg.' };
  return null;
}
  return { MODEL_ALIASSEN, modelFout, ontleedModel };
};
