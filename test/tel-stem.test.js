'use strict';
// wv5215: tel-stem.js — opener, passende zin met vaste natoets, delen, geluid. Puur; verzonnen namen. Gebruik: node test/tel-stem.test.js
const T = require('../tel-stem.js');
let fout = 0, goed = 0;
const toets = (n, ok, x) => { if (ok) goed++; else { fout++; console.log('ROOD  ' + n + (x === undefined ? '' : '  ' + JSON.stringify(x))); } };
// voortgang
toets('voortgang uit de stap', T.voortgangZin(['kijkt in de agenda', 'zoekt in je mail']) === 'Ik zoek nu in je mail.', T.voortgangZin(['kijkt in de agenda', 'zoekt in je mail']));
toets('niets concreets = niets zeggen (wv5246)', T.voortgangZin(['zoekt iets op']) === '' && T.voortgangZin([]) === '' && T.voortgangZin(['werkt aan het antwoord']) === '');
{ const g = T.gehoord(); let p = 0; for (let i = 0; i < g.length; i += 2) p = Math.max(p, Math.abs(g.readInt16LE(i))); toets('gehoord: kort en zacht', g.length === 9600 && p > 500 && p < 2500, [g.length, p]); }
// delen
let d = T.delen('Tot en met 30 april 2027. Dat is de lening op naam van Voorbeeld B.V. in de boeken. Je hebt nog vijf termijnen.');
toets('eerste deel = eerste zin', d[0] === 'Tot en met 30 april 2027.' && d.length === 2, d);
toets('afkorting knipt niet', T.zinnen('Voorbeeld B.V. betaalt. Klaar.').length === 2 && T.zinnen('Vraag het dr. Jansen. Klaar.').length === 2, T.zinnen('Voorbeeld B.V. betaalt. Klaar.'));
toets('kort eerste zinnetje krijgt gezelschap', T.delen('Ja. Dat klopt helemaal, zover ik zie. En nog wat.')[0].length >= 25, T.delen('Ja. Dat klopt helemaal, zover ik zie. En nog wat.'));
const lang = 'woord '.repeat(200) + 'einde. Tweede zin.'; d = T.delen(lang);
toets('lange zin geknipt, niets kwijt', d[0].length <= 171 && d.join(' ').replace(/\s+/g, ' ') === lang.replace(/\s+/g, ' ').trim(), d.map((x) => x.length));
toets('leeg geeft geen delen', T.delen('').length === 0);
toets('bedrag en tijd blijven heel', T.delen('Het is € 1.250,50 om 09.00 uur.').length === 1);
// nummers
toets('telefoonnummer gesproken', /^Het nummer is nul zes, /.test(T.nummersUit('Het nummer is 06 1234 5678.')) && !/\d/.test(T.nummersUit('06-12345678')), T.nummersUit('Het nummer is 06 1234 5678.'));
toets('geen telefoonnummer blijft', T.nummersUit('In 2027 is het € 1.200.') === 'In 2027 is het € 1.200.');
// namen rechtzetten
const ix = T.naamIndex(['Lieneke Voorbeeld', 'Amadou V', 'Sanne', 'Sanna', 'Anna']);
toets('naam recht', T.namenRecht('Wat is het nummer van Lineke?', ix) === 'Wat is het nummer van Lieneke?' && T.namenRecht('Heeft Amado al gereageerd?', ix) === 'Heeft Amadou al gereageerd?', T.namenRecht('Wat is het nummer van Lineke?', ix));
toets('bekende naam en gewoon woord blijven', T.namenRecht('Werkt Sanne of Anna op Maandag in Leusden?', ix) === 'Werkt Sanne of Anna op Maandag in Leusden?');
const ei = T.naamIndex(['Fenneke Voorbeeld', 'Karin'], ['Fenneke Voorbeeld', 'Karin']);
toets('eigen mensen: één klank ernaast mag, een heel andere naam niet', T.namenRecht('Werkt Fennoke maandag met Bart in Leusden?', ei) === 'Werkt Fenneke maandag met Bart in Leusden?', T.namenRecht('Werkt Fennoke maandag met Bart in Leusden?', ei));
// geluid
const s = T.stilte(150); toets('stilte is een geldige wav', s.toString('ascii', 0, 4) === 'RIFF' && s.length === 44 + 7200 && s.readUInt32LE(40) === 7200);
const raw = Buffer.alloc(2 * 24000); for (let i = 9600; i < 14400; i++) raw.writeInt16LE(i % 2 ? 9000 : -9000, i * 2);
const t = T.trim(raw, 24000, 40, 250); toets('stilte eraf, geluid heel', Math.abs(t.length / 2 / 24000 - (0.04 + 0.2 + 0.25)) < 0.02, t.length / 48000);
toets('alleen stilte blijft', T.trim(Buffer.alloc(4800), 24000).length === 4800);
// spook
toets('spookzin', T.spook('Ondertiteling door de Amara.org gemeenschap') && T.spook('Bedankt voor het kijken.') && !T.spook('Zijn er nieuwe abonnees bij de nieuwsbrief van de stichting?'));
console.log(fout ? fout + ' ROOD, ' + goed + ' GROEN' : 'ALLES GROEN (' + goed + ')'); process.exit(fout ? 1 : 0);
