'use strict';
// wv5215: tel-stem.js — opener, passende zin met vaste natoets, delen, geluid. Puur; verzonnen namen. Gebruik: node test/tel-stem.test.js
const T = require('../tel-stem.js');
let fout = 0, goed = 0;
const toets = (n, ok, x) => { if (ok) goed++; else { fout++; console.log('ROOD  ' + n + (x === undefined ? '' : '  ' + JSON.stringify(x))); } };
// soort
[['Wat is het adres van Anna?', 'vraag'], ['Werkt Anna maandag?', 'vraag'], ['Hey Socev, hoe laat is het overleg', 'vraag'], ['Zoek het adres van Anna op.', 'vraag'], ['Kun je de berichtjes samenvatten en hier vertellen?', 'vraag'],
  ['Zet maar op het lijstje dat er een telefoon besteld moet worden.', 'opdracht'], ['Kun je dat even in een mail naar Anna zetten?', 'opdracht'], ['Ja, help me straks herinneren aan de nieuwsbrief.', 'opdracht'],
  ['Wat betekent entropie?', 'denk'], ['Dalen de kosten eigenlijk al, Socev', 'vraag'], ['Ik merk dat ik veel te vaak bezig ben met dingen afwerken.', 'verhaal']].forEach(([t, s]) => toets('soort: ' + t, T.soortVraag(t) === s, T.soortVraag(t)));
// opener: nooit twee keer dezelfde achter elkaar, alle varianten komen langs, geen vraagteken (dan zou de microfoon opengaan)
const l = []; for (let i = 0; i < 24; i++) l.push(T.kiesOpener('vraag', l));
toets('opener wisselt', l.every((x, i) => !i || x !== l[i - 1]) && new Set(l).size === T.OPENERS.vraag.length, l);
toets('opener zonder vraagteken of belofte', T.alleOpeners().every((x) => !/\?/.test(x) && /\.$/.test(x) && x.length < 45 && !/geregeld|doe ik|verstuur/i.test(x)));
// natoets van de zin
const z = (zin, bron, op) => T.leesZin({ zin }, bron, op);
toets('goede zin', z('Ik zoek het adres van Anna op.', 'Wat is het adres van Anna?').zin === 'Ik zoek het adres van Anna op.');
toets('naam die hij niet noemde', z('Ik kijk even bij Pieter.', 'Wat is het adres van Anna?').reden === 'naam');
toets("bezit: Anna's", z("Ik zoek Anna's adres op.", 'Wat is het adres van Anna?').zin !== null);
toets('getal dat hij niet noemde', z('Ik kijk in de cijfers van 2024.', 'Wat was de omzet dit jaar?').reden === 'getal');
toets('getal dat hij wel noemde', z('Ik kijk in de cijfers van 2024.', 'Wat was de omzet in 2024?').zin !== null);
['Ik zet dat in je agenda.', 'Dan zet ik het woensdag voor je in de agenda.', 'Ik verstuur de mail.', 'Ik heb het geregeld.', 'Ik boek de parkeerplaats.', 'Ik betaal de rekening.', 'Dan bestel ik er een.'].forEach((x) => toets('belofte: ' + x, z(x, 'woensdag').reden === 'belofte', z(x, 'woensdag')));
toets('kijken of het betaald is mag', z('Ik kijk of het al betaald is.', 'x').zin !== null);
toets('twee naamgenoten', T.mogelijkZin('Wat is het adres van Anna?', ['Anna van Dijk', 'Anna van Laar']) === 'Je bedoelt denk ik Anna van Dijk of Anna van Laar. Ik zoek ze allebei op.' && T.mogelijkZin('Is Anna een leuke naam?', ['Anna A', 'Anna B']) === null && T.mogelijkZin('Adres van Anna?', ['Anna A']) === null);
toets('verzonnen bedrag in woorden', z('Ik verwacht honderd euro terug.', 'Wat krijg ik terug?').zin === null && z('Ik kijk naar die honderd euro.', 'Wat krijg ik terug?').reden === 'getal' && z('Ik kijk naar die honderd euro.', 'Waar bleef die honderd euro?').reden === 'getal' && z('Ik reken op een euro.', 'Hoeveel euro krijg ik?').zin === null && z('Ik kijk naar € 5.', 'Wat is € 5?').zin === null);
toets('mening of bewering', z('Ik denk dat je gelijk hebt.', 'x').zin === null && z('Ik denk even mee.', 'x').zin !== null && z('Ik weet zeker dat het goed komt.', 'x').reden === 'werkwoord');
['Ik ga akkoord met je verlof vanaf maandag.', 'Ik neem haar aan.', 'Ik maak er een einde aan.', 'Ik zet het geld over.', 'Ik zet hem op straat.', 'Ik kijk en geef toestemming.', 'Ik ga het doen.', 'Ik vraag ontslag aan.', 'Ik leg de telefoon neer.'].forEach((x) => toets('geen besluit: ' + x, z(x, 'verlof vanaf maandag').zin === null, z(x, 'verlof vanaf maandag')));
toets('dag die hij niet noemde', z('Ik kijk in het rooster van dinsdag.', 'Wie werkt er maandag?').reden === 'dag' && z('Ik kijk in het rooster van maandag.', 'Wie werkt er maandag?').zin !== null);
toets('gewone vormen', ['Ik ga het even na.', 'Ik zet het op je lijstje.', 'Ik zet een mailtje klaar.', 'Ik maak er een voorstel van.', 'Dat schrijf ik op.', 'Ik zet het erop.', 'Ik zet het even op een rij.', 'Ik loop de afspraken even langs.'].every((x) => z(x, 'x').zin !== null), ['Ik ga het even na.', 'Ik zet het op je lijstje.', 'Ik zet een mailtje klaar.', 'Ik maak er een voorstel van.', 'Dat schrijf ik op.', 'Ik zet het erop.', 'Ik zet het even op een rij.', 'Ik loop de afspraken even langs.'].filter((x) => z(x, 'x').zin === null));
toets('volgorde omgekeerd mag', z('Die haal ik uit de boekhouding.', 'x').zin !== null && z('Dat leg ik je zo uit.', 'x').zin !== null);
toets('voorstel voor de agenda mag', z('Ik maak een voorstel voor je agenda.', 'x').zin !== null);
toets('vraagteken weg', z('Bedoel je Anna, vraag ik me af?', 'Anna').zin === null);
toets('twee zinnen weg', z('Ik kijk even. Het duurt niet lang.', 'x').zin === null);
toets('leeg', z('', 'x').reden === 'leeg' && T.leesZin(null, 'x').zin === null);
toets('feit', z('Ik heb het gevonden, het klopt.', 'x').reden === 'feit');
toets('niet dubbel na de opener', z('Even kijken waar de winkel zit.', 'x', 'Even kijken.').zin === 'Ik kijk waar de winkel zit.', z('Even kijken waar de winkel zit.', 'x', 'Even kijken.'));
toets('niet twee keer even', z('Ik kijk even in Nmbrs.', 'Nmbrs', 'Even kijken.').zin === 'Ik kijk in Nmbrs.' && z('Dat zoek ik even op.', 'x', 'Momentje.').zin === 'Dat zoek ik even op.', z('Ik kijk even in Nmbrs.', 'Nmbrs', 'Even kijken.'));
toets('opener herhaald', z('Ik kijk het even na in je mail, ik ben zo terug.', 'x', 'Ik kijk het even na.').zin === null || !/^Ik kijk het even na/.test(z('Ik kijk het even na in je mail, ik ben zo terug.', 'x', 'Ik kijk het even na.').zin));
// voortgang
toets('voortgang uit de stap', T.voortgangZin(['kijkt in de agenda', 'zoekt in je mail']) === 'Ik zoek nog even in je mail.');
toets('voortgang onbekend', /nog mee bezig\.$/.test(T.voortgangZin(['zoekt iets op'])) && /langer/.test(T.voortgangZin([], 1)));
toets('voortgang bijna', /bijna/.test(T.voortgangZin(['zoekt in je mail', 'werkt aan het antwoord'])));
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
