// wv5161: proefvraag gelukt = de mail bestaat en Gmail laat ons weer toe: nog eens lezen. Anders de reden mee (404 = bestaat niet; druk = later opnieuw).
const p = ($input.first().json || {}).error;
const eerst = $('Weeg mail').first(0, $runIndex).json.error;
if (!p) return [{ json: { nogeens: true } }];
if (p.druk) return [{ json: { error: p } }];
return [{ json: { error: { message: String((eerst && eerst.message) || eerst || 'niet gelezen') + (p.reden ? ' [' + (p.status || '?') + ' ' + p.reden + ']' : '') } } }];
