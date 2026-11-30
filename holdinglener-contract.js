'use strict';
// ── OVIS HoldingLener fase 4 (wv4443, 30-11-2026; David 30-11 11:13 "Bouwen maar!"; plan v2 § 6 en § 8): het contract van een nieuwe lening ──
// Davids eigen teksten, als sjabloon in git (na te lezen en terug te draaien): de algemene leningsovereenkomst (14 artikelen, dezelfde tekst
// als zijn echte overeenkomsten 2022-1 … 2024-1, uit de oude HoldingLener-repo) en de overeenkomst van geldlening eigen woning (2023, met de
// toestemming van de echtgenoot, art. 1:88 BW). De fouten uit de oude repo zijn eruit: de partijomschrijving volgt de soort partij (bv,
// maatschap, bedrijf, persoon, echtpaar, twee personen) in plaats van altijd "een besloten vennootschap" en "wonende te"; de betaling gaat naar
// de rekening van de schuldeiser (niet die van de schuldenaar); "maandelijkselijkse" is weg; een leeg invulveld houdt het document tegen, er
// komt nooit een {{…}} of lege plek in een contract.
// Puur: geen fs, geen netwerk. contract(x) → { md, titel, ontbreekt: [] }; md is null zolang er iets ontbreekt.
// Het contract is altijd een concept: de app tekent, verstuurt en boekt niets (grondwet 1). In de staat "concept" staat dat bovenaan; in de
// staat "ter tekening" is het document schoon, zodat David het kan printen en tekenen.

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const isoGoed = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
function datumLang(iso) { return isoGoed(iso) ? `${Number(iso.slice(8, 10))} ${MAANDEN[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : ''; }
function geld(c, valuta) {
  const v = Math.abs(c) / 100, [h, d] = v.toFixed(2).split('.');
  return `${valuta === 'GMD' ? 'GMD' : '€'} ${h.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d}`;
}
const pct = (r) => `${String(r).replace('.', ',')}%`;
const lijstNl = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} en ${a[a.length - 1]}`);

// ── bedrag in woorden (Nederlands, zoals in Davids contracten: "zegge: vijfentwintigduizend euro") ──
const EEN = ['nul', 'een', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen', 'tien', 'elf', 'twaalf', 'dertien', 'veertien', 'vijftien',
  'zestien', 'zeventien', 'achttien', 'negentien'];
const TIEN = ['', '', 'twintig', 'dertig', 'veertig', 'vijftig', 'zestig', 'zeventig', 'tachtig', 'negentig'];
function onder100(n) {
  if (n < 20) return EEN[n];
  const t = Math.floor(n / 10), e = n % 10;
  if (!e) return TIEN[t];
  const v = EEN[e];
  return `${v}${/e$/.test(v) ? 'ën' : 'en'}${TIEN[t]}`;   // tweeëntwintig, drieëndertig
}
function onder1000(n) {
  const h = Math.floor(n / 100), r = n % 100;
  return `${h ? (h === 1 ? 'honderd' : EEN[h] + 'honderd') : ''}${r ? onder100(r) : ''}` || 'nul';
}
function woorden(n) {   // gehele getallen tot een miljard
  if (!Number.isInteger(n) || n < 0 || n >= 1e9) return null;
  if (n === 0) return 'nul';
  const mln = Math.floor(n / 1e6), dz = Math.floor((n % 1e6) / 1000), rest = n % 1000;
  const delen = [];
  if (mln) delen.push(`${onder1000(mln) === 'een' ? 'een' : onder1000(mln)} miljoen`);
  if (dz) delen.push(dz === 1 ? 'duizend' : onder1000(dz) + 'duizend');
  if (rest) delen.push(onder1000(rest));
  // "vijfentwintigduizend vijfhonderd": duizendtallen aan elkaar, een miljoen los
  return delen.join(' ').replace(/duizend (?=\S)/, 'duizend ');
}
function bedragWoorden(c, valuta) {
  const e = Math.floor(Math.abs(c) / 100), ct = Math.abs(c) % 100;
  const w = woorden(e);
  if (w === null) return null;
  const munt = valuta === 'GMD' ? 'dalasi' : 'euro';
  return ct ? `${w} ${munt} en ${onder100(ct)} ${valuta === 'GMD' ? 'butut' : 'cent'}` : `${w} ${munt}`;
}

// ── partijen ──
// p: { vorm: 'bv'|'maatschap'|'bedrijf'|'persoon'|'echtpaar'|'personen', naam, naam2?, adres, plaats, kvk?, vertegenwoordiger?, iban? }
const ROL_ZAKELIJK = new Set(['bv', 'maatschap', 'bedrijf']);
function partijOntbreekt(p, wie) {
  const u = [];
  if (!p) return [`${wie}: kies een partij`];
  const leeg = (x) => !String(x || '').trim();
  if (leeg(p.naam)) u.push(`${wie}: de naam in het contract`);
  if ((p.vorm === 'echtpaar' || p.vorm === 'personen') && leeg(p.naam2)) u.push(`${wie}: de naam van de tweede persoon`);
  if (leeg(p.adres)) u.push(`${wie}: het adres`);
  if (leeg(p.plaats)) u.push(`${wie}: de plaats`);
  if (ROL_ZAKELIJK.has(p.vorm) && leeg(p.kvk)) u.push(`${wie}: het KvK-nummer`);
  if (ROL_ZAKELIJK.has(p.vorm) && leeg(p.vertegenwoordiger)) u.push(`${wie}: wie tekent namens ${p.naam || 'deze partij'}`);
  return u;
}
function omschrijving(p, wie) {
  const n = `**${p.naam}**`;
  if (p.vorm === 'bv') return `${n}, een besloten vennootschap met beperkte aansprakelijkheid, statutair gevestigd te ${p.plaats} en kantoorhoudende te ${p.adres}, ingeschreven bij de Kamer van Koophandel onder nummer ${p.kvk}, te dezen rechtsgeldig vertegenwoordigd door ${p.vertegenwoordiger} (hierna te noemen “${wie}”)`;
  if (p.vorm === 'maatschap') return `${n}, een maatschap, gevestigd te ${p.plaats} en kantoorhoudende te ${p.adres}, ingeschreven bij de Kamer van Koophandel onder nummer ${p.kvk}, te dezen vertegenwoordigd door ${p.vertegenwoordiger}, daartoe gemachtigd door de maten (hierna te noemen “${wie}”)`;
  if (p.vorm === 'bedrijf') return `${n}, gevestigd te ${p.plaats} en kantoorhoudende te ${p.adres}, ingeschreven bij de Kamer van Koophandel onder nummer ${p.kvk}, te dezen rechtsgeldig vertegenwoordigd door ${p.vertegenwoordiger} (hierna te noemen “${wie}”)`;
  if (p.vorm === 'echtpaar') return `${n} en **${p.naam2}**, in gemeenschap van goederen gehuwd, beiden wonende te ${p.adres} (hierna samen te noemen “${wie}”)`;
  if (p.vorm === 'personen') return `${n} en **${p.naam2}**, wonende te ${p.adres} (hierna samen te noemen “${wie}”)`;
  return `${n}, wonende te ${p.adres} (hierna te noemen “${wie}”)`;
}
function tekenblok(p, wie) {
  const r = [`**${p.naam}**${p.naam2 ? ` en **${p.naam2}**` : ''}`, '', '_______________________________'];
  if (ROL_ZAKELIJK.has(p.vorm)) r.push(`Namens ${wie}: ${p.vertegenwoordiger}`);
  else r.push(`${wie}: ${p.naam}`);
  if (p.naam2) r.push('', '_______________________________', `${wie}: ${p.naam2}`);
  return r;
}

const PERIODE = { 1: ['maandelijkse', 'per maand'], 3: ['driemaandelijkse', 'per kwartaal'], 6: ['halfjaarlijkse', 'per half jaar'], 12: ['jaarlijkse', 'per jaar'] };

// Het aflossingsschema als bijlage (markdown-tabel)
function bijlage(schema, valuta) {
  const r = ['| Nr | Vervaldatum | Termijn | Rente | Aflossing | Restschuld |', '|---:|---|---:|---:|---:|---:|'];
  for (const x of schema) {
    if (x.soort === 'bijgeschreven') { r.push(`| — | ${datumLang(x.op)} | — | ${geld(x.rente, valuta)} bijgeteld | — | ${geld(x.saldo, valuta)} |`); continue; }
    r.push(`| ${x.nr} | ${datumLang(x.op)} | ${geld(x.termijn, valuta)} | ${geld(x.rente, valuta)} | ${geld(x.aflossing, valuta)} | ${geld(x.saldo, valuta)} |`);
  }
  return r;
}

// Wat er in een contract moet staan voor deze vorm; null = deze vorm heeft (nog) geen contracttekst
function vormOntbreekt(x) {
  const u = [];
  if (!(x.bedrag_c > 0)) u.push('het bedrag');
  if (!isoGoed(x.ingang || '')) u.push('de ingangsdatum');
  if (x.rente == null || x.rente === '') u.push('de rente (0 mag)');
  if (x.vorm === 'annuitair' || x.vorm === 'lineair') {
    if (!(x.termijnen > 0)) u.push('het aantal termijnen');
    if (!isoGoed(x.eerste || '')) u.push('de datum van de eerste termijn');
    if (!x.schema || !x.schema.length) u.push('een schema dat uitkomt (kijk rente, termijnen en eerste termijn na)');
  }
  if ((x.vorm === 'aflossingsvrij' || x.vorm === 'ineens') && !isoGoed(x.einde || '')) u.push('de einddatum (wanneer alles terug moet)');
  return u;
}

const renteVast = (x) => `De rente staat vast tot ${datumLang(x.rentevast_tot)}. Uiterlijk een maand vóór die datum spreken Partijen schriftelijk de rente voor de periode daarna af; tot dan blijft de huidige rente gelden. Bij een nieuwe rente wordt een nieuw aflossingsschema opgesteld.`;
function artikelAflossing(x, V) {
  const per = PERIODE[x.periode_mnd] || PERIODE[1];
  const r = [];
  const renteRegel = Number(x.rente) > 0 ? `Leningnemer is vanaf ${datumLang(x.ingang)} over het niet afgeloste deel van de Lening een rente verschuldigd van ${pct(x.rente)} per jaar.`
    : 'Over de Lening is geen rente verschuldigd.';
  const laatste = x.schema && x.schema.length ? x.schema[x.schema.length - 1].op : null;
  const n = x.schema ? x.schema.filter((y) => y.soort !== 'bijgeschreven').length : 0;
  if (x.vorm === 'annuitair') {
    const t = (x.schema.find((y) => y.soort !== 'bijgeschreven') || {}).termijn;
    r.push(`Aflossing van de Lening geschiedt in ${n} ${per[0]} termijnen van ${geld(t, V)}, waarin rente en aflossing samen zijn verwerkt, te beginnen op ${datumLang(x.eerste)}. De laatste termijn vervalt op ${datumLang(laatste)}; die termijn kan door afronding enkele centen afwijken.`);
  } else if (x.vorm === 'lineair') {
    const a = (x.schema.find((y) => y.soort !== 'bijgeschreven') || {}).aflossing;
    r.push(`Aflossing van de Lening geschiedt in ${n} ${per[0]} termijnen met een vaste aflossing van ${geld(a, V)}, vermeerderd met de rente over het op dat moment niet afgeloste deel, te beginnen op ${datumLang(x.eerste)}. De laatste termijn vervalt op ${datumLang(laatste)}.`);
  } else if (x.vorm === 'aflossingsvrij') {
    r.push(`De Lening wordt in één keer afgelost op ${datumLang(x.einde)}.`);
    if (Number(x.rente) > 0) r.push(`Tot die datum betaalt Leningnemer de rente ${per[1]} achteraf, voor het eerst ${per[1] === 'per maand' ? 'één maand' : per[1] === 'per kwartaal' ? 'drie maanden' : per[1] === 'per half jaar' ? 'zes maanden' : 'één jaar'} na ${datumLang(x.ingang)}.`);
  } else if (x.vorm === 'ineens') {
    r.push(`De Lening wordt${Number(x.rente) > 0 ? ', vermeerderd met de rente,' : ''} in één keer afgelost op ${datumLang(x.einde)}.`);
    if (Number(x.rente) > 0) r.push('De rente is enkelvoudig (er wordt geen rente over rente berekend) en wordt samen met de hoofdsom op die datum voldaan.');
  } else if (x.vorm === 'opeisbaar') {
    r.push('De Lening heeft geen vaste looptijd. Leninggever kan de Lening geheel of gedeeltelijk opeisen met een opzegtermijn van één maand; Leningnemer betaalt het opgeëiste bedrag binnen die termijn terug.');
  }
  if (x.aflossingsvrij_mnd > 0 && (x.vorm === 'annuitair' || x.vorm === 'lineair')) r.push(`De eerste ${x.aflossingsvrij_mnd} maanden na ${datumLang(x.ingang)} wordt niet afgelost; de rente over die maanden wordt bij de hoofdsom gevoegd (zie Bijlage 1).`);
  r.push(renteRegel);
  if (isoGoed(x.rentevast_tot || '') && Number(x.rente) > 0) r.push(renteVast(x));   // review Codex ronde 3 MOET 1
  if (x.vorm === 'annuitair' || x.vorm === 'lineair') r.push(`Rente en aflossing zijn verwerkt in de ${per[0]} termijnen, zoals uiteengezet in Bijlage 1.`);
  if (x.vervroegd !== false) r.push('Vervroegde, volledige of gedeeltelijke aflossing van de Lening is te allen tijde toegestaan zonder dat daarvoor een vergoeding verschuldigd is.');
  return r;
}

// De algemene leningsovereenkomst (Davids tekst, 14 artikelen)
function algemeen(x, V) {
  const g = x.gever, n = x.nemer, r = [];
  r.push(`# LENINGSOVEREENKOMST ${x.nummer}`, '');
  r.push(`Leningnummer ${x.nummer} · betalingskenmerk **${x.kenmerk}**`, '');
  r.push('**DE ONDERGETEKENDEN:**', '');
  r.push(`1. ${omschrijving(g, 'Leninggever')};`, '');
  r.push(`2. ${omschrijving(n, 'Leningnemer')};`, '');
  r.push('Partijen hierna gezamenlijk te noemen “Partijen” en individueel een “Partij”;', '');
  r.push('**NEMEN HET VOLGENDE IN OVERWEGING:**', '');
  r.push(x.doel ? `A. dat Leningnemer behoefte heeft aan financiering voor ${x.doel} (het “Doel”);` : 'A. dat Leningnemer behoefte heeft aan financiering (het “Doel”);');
  if (alVerstrekt(x)) r.push('B. dat Leninggever Leningnemer ter financiering van het Doel al een geldlening heeft verstrekt, en Partijen de voorwaarden daarvan hierbij alsnog schriftelijk vastleggen;');
  else r.push('B. dat Leninggever bereid is om onder de hierna genoemde voorwaarden een geldlening te verstrekken aan Leningnemer ter financiering van het Doel;');
  r.push('C. dat Partijen de afspraken ter zake van de geldlening en de daaraan verbonden voorwaarden wensen vast te leggen in deze overeenkomst (de “Overeenkomst”);', '');
  r.push('**VERKLAREN TE ZIJN OVEREENGEKOMEN ALS VOLGT:**', '', '---', '');
  let a = 0;
  const art = (kop) => { a++; r.push(`**Artikel ${a}. ${kop}**`, ''); };
  art('LENING');
  if (alVerstrekt(x)) {
    r.push(`Leninggever heeft aan Leningnemer, ter financiering van het Doel, een bedrag van ${geld(x.bedrag_c, V)} (zegge: ${bedragWoorden(x.bedrag_c, V)}) geleend (de “Lening”).`, '');
    r.push(`De Lening is al beschikbaar gesteld: ${lijstNl(x.al_verstrekt.map((y) => `${geld(y.bedrag_c, V)} op ${datumLang(y.op)}`))}. Leningnemer bevestigt met het tekenen van deze Overeenkomst de ontvangst van dit bedrag. Deze Overeenkomst geldt vanaf ${datumLang(x.ingang)}.`, '');
  } else r.push(`Leninggever leent aan Leningnemer, ter financiering van het Doel, een bedrag van ${geld(x.bedrag_c, V)} (zegge: ${bedragWoorden(x.bedrag_c, V)}) (de “Lening”).`, '');
  if (!alVerstrekt(x)) r.push(n.iban ? `De Lening wordt per ${datumLang(x.ingang)} door Leninggever aan Leningnemer beschikbaar gesteld, door overboeking van de Lening op bankrekening ${n.iban} ten name van Leningnemer.`
    : `De Lening wordt per ${datumLang(x.ingang)} door Leninggever aan Leningnemer beschikbaar gesteld, door overboeking naar een door Leningnemer schriftelijk op te geven bankrekening ten name van Leningnemer.`, '');
  if (n.vorm === 'echtpaar' || n.vorm === 'personen') r.push('De personen die samen Leningnemer zijn, zijn ieder hoofdelijk verbonden voor al hetgeen Leningnemer uit hoofde van deze Overeenkomst verschuldigd is.', '');
  art('AFLOSSING EN RENTE');
  for (const z of artikelAflossing(x, V)) r.push(z, '');
  art('BETALING');
  r.push(g.iban ? `Alle betalingen aan Leninggever dienen te geschieden op bankrekening ${g.iban} ten name van Leninggever, onder vermelding van het kenmerk **${x.kenmerk}**.`
    : `Alle betalingen aan Leninggever dienen te geschieden op het door Leninggever aan te wijzen bankrekeningnummer, onder vermelding van het kenmerk **${x.kenmerk}**.`, '');
  r.push('Leningnemer zal elk bedrag dat uit hoofde van deze Overeenkomst aan Leninggever verschuldigd is, zonder kosten voor Leninggever en zonder enige aftrek, verrekening, inhouding of opschorting voor belastingen of anderszins, voldoen in de valuta van de Lening.', '');
  r.push('Leningnemer doet afstand van enige mogelijkheid van verrekening ter zake van wat Leningnemer uit welke hoofde dan ook aan Leninggever verschuldigd is en zal zijn.', '');
  r.push('Betalingen van Leningnemer aan Leninggever komen allereerst in mindering op de aan Leninggever verschuldigde kosten, vervolgens op de aan Leninggever verschuldigde rente en vervolgens op de (resterende) verschuldigde hoofdsom van de Lening.', '');
  art('BEWIJS');
  r.push('Een door Leninggever getekend uittreksel uit haar administratie strekt tot bewijs van haar vorderingen op Leningnemer, behoudens tegenbewijs.', '');
  if (x.zekerheden) {
    art('ZEKERHEDEN');
    r.push(`Leningnemer zal binnen 14 dagen na een schriftelijk verzoek daartoe van Leninggever, tot meerdere zekerheid voor de voldoening van al hetgeen Leningnemer uit hoofde van deze Overeenkomst of van de wet aan Leninggever verschuldigd is of zal worden, aan Leninggever de volgende zekerheid verschaffen, zo hoog mogelijk in rang: ${x.zekerheden}. De kosten van het vestigen en uitwinnen van die zekerheid zijn voor rekening van Leningnemer.`, '');
    r.push('Leningnemer zal de goederen waarop de zekerheid rust niet vervreemden, verpanden of anderszins bezwaren zonder de voorafgaande schriftelijke toestemming van Leninggever.', '');
  }
  art('KOSTEN');
  r.push('Alle kosten in verband met de uitoefening door Leninggever van haar rechten uit deze Overeenkomst zijn voor rekening van Leningnemer.', '');
  art('INFORMATIEPLICHT');
  r.push('Leningnemer zal Leninggever direct schriftelijk op de hoogte stellen van iedere wezenlijke nadelige verandering in de financiële positie van Leningnemer.', '');
  art('VERZUIM EN OPEISBAARHEID');
  r.push('Alle termijnen genoemd in deze Overeenkomst om te betalen of anderszins een prestatie te verrichten zijn fatale termijnen. Verzuim ter zake van welke verbintenis dan ook uit hoofde van de Overeenkomst heeft tot gevolg dat het niet afgeloste deel van de Lening en de overige uit hoofde van deze Overeenkomst door Leningnemer verschuldigde bedragen ineens en geheel opeisbaar zijn.', '');
  r.push('Het niet afgeloste deel van de Lening en de overige ter zake van deze Overeenkomst door Leningnemer aan Leninggever verschuldigde bedragen zijn zonder voorafgaande ingebrekestelling opeisbaar, en Leningnemer is jegens Leninggever direct in verzuim, indien:', '');
  r.push(`${a}.1. Leningnemer een verzoek tot het verlenen van surseance van betaling indient${ROL_ZAKELIJK.has(n.vorm) ? '' : ' of op Leningnemer de wettelijke schuldsaneringsregeling natuurlijke personen van toepassing wordt verklaard'};`);
  r.push(`${a}.2. Leningnemer zelf ${ROL_ZAKELIJK.has(n.vorm) ? 'haar' : 'zijn of haar'} faillissement aanvraagt dan wel ${ROL_ZAKELIJK.has(n.vorm) ? 'haar' : 'zijn of haar'} faillissement wordt uitgesproken na aanvraag door een derde;`);
  r.push(`${a}.3. beslag wordt gelegd op een substantieel deel van ${ROL_ZAKELIJK.has(n.vorm) ? 'de activa' : 'het vermogen'} van Leningnemer;`);
  r.push(`${a}.4. Leningnemer onjuiste of onvolledige informatie heeft verstrekt aan Leninggever, en Leninggever bij kennis van de juiste of volledige informatie de Lening niet of niet onder dezelfde voorwaarden zou hebben verstrekt.`, '');
  art('KENNISGEVINGEN');
  r.push(`Alle mededelingen, kennisgevingen of verklaringen aan (één der) Partijen dienen schriftelijk te worden gericht aan de adressen zoals aangegeven in de aanhef van deze Overeenkomst (${g.adres} voor Leninggever, ${n.adres} voor Leningnemer), behoudens opgave van wijziging door de Partij wier adres wordt gewijzigd.`, '');
  art('WIJZIGINGEN');
  r.push('Deze Overeenkomst kan uitsluitend worden gewijzigd door middel van een schriftelijke, door alle Partijen ondertekende en daartoe strekkende verklaring.', '');
  art('VOLLEDIGE OVEREENKOMST');
  r.push('Deze Overeenkomst beoogt een vastlegging te zijn van alle afspraken die tussen Partijen zijn gemaakt omtrent de Lening, en treedt derhalve in de plaats van alle eerdere overeenkomsten tussen Partijen omtrent de Lening.', '');
  r.push('Indien enige bepaling van deze Overeenkomst ongeldig mocht zijn, zullen de overige bepalingen hun volledige werking behouden. In dat geval zullen Partijen de ongeldige bepaling vervangen door een geldige bepaling overeenkomstig doel en strekking van deze Overeenkomst, zodanig dat de nieuwe bepaling zo weinig als mogelijk verschilt van de ongeldige bepaling.', '');
  art('VERTROUWELIJKHEID');
  r.push('Partijen zullen deze Overeenkomst niet aan een derde openbaren, tenzij dit gebeurt in onderling overleg dan wel indien en voor zover openbaarmaking noodzakelijk of verplicht is op grond van de wet, enig voorschrift van overheidswege of in het kader van bewijsvoering in een juridische of fiscale procedure.', '');
  art('OVERDRACHT');
  r.push('Leningnemer kan rechten of verplichtingen uit deze Overeenkomst alleen met de voorafgaande en schriftelijke toestemming van Leninggever overdragen of doen overnemen door derden. Leninggever kan voorwaarden aan deze toestemming verbinden.', '');
  if (x.bijzonderheden) { art('BIJZONDERE BEPALINGEN'); r.push(x.bijzonderheden, ''); }
  art('TOEPASSELIJK RECHT EN BEVOEGDE RECHTER');
  r.push('Deze Overeenkomst wordt beheerst door Nederlands recht.', '');
  r.push(`Alle geschillen die zich tussen Partijen mochten voordoen met betrekking tot deze Overeenkomst, zullen in eerste instantie uitsluitend worden voorgelegd aan de bevoegde rechter in het arrondissement waar Leninggever ${ROL_ZAKELIJK.has(g.vorm) ? 'gevestigd is' : 'woont'} (${g.plaats}).`, '');
  r.push('---', '', `OVEREENGEKOMEN EN ONDERTEKEND TE ${String(g.plaats).toUpperCase()} OP ______________________ DOOR:`, '');
  r.push(...tekenblok(g, 'Leninggever'), '', '&nbsp;', '');
  r.push(...tekenblok(n, 'Leningnemer'), '');
  r.push('---', '', '**Bijlage 1: Aflossingsschema**', '');
  if (x.schema && x.schema.length) r.push(...bijlage(x.schema, V));
  else r.push(x.vorm === 'opeisbaar' ? 'Geen aflossingsschema: de Lening heeft geen vaste looptijd (zie artikel 2).' : `Geen aflossingsschema: de Lening wordt in één keer afgelost op ${datumLang(x.einde)} (zie artikel 2).`);
  return r;
}

// De overeenkomst van geldlening eigen woning (Davids tekst van 2023, met de toestemming van de echtgenoot)
function eigenWoning(x, V) {
  const g = x.gever, n = x.nemer, r = [];
  const laatste = x.schema[x.schema.length - 1].op;
  const per = PERIODE[x.periode_mnd] || PERIODE[1];
  // review Codex MOET 2: de omschrijving volgt de vorm van de partij (alleen een bv heet "de besloten vennootschap"; twee personen allebei)
  const gOm = g.vorm === 'bv' ? `de besloten vennootschap **${g.naam}**, gevestigd te ${g.plaats}, kantoor houdende te ${g.adres}, ingeschreven bij de Kamer van Koophandel onder nummer ${g.kvk}, hierbij rechtsgeldig vertegenwoordigd door haar bestuurder, ${g.vertegenwoordiger}, gemelde vennootschap hierna ook te noemen: “Schuldeiser”;`
    : g.vorm === 'persoon' ? `**${g.naam}**, wonende te ${g.adres}, hierna ook te noemen: “Schuldeiser”;` : `${omschrijving(g, 'Schuldeiser')};`;
  const nOm = n.vorm === 'echtpaar' ? `**${n.naam}** en **${n.naam2}**, in gemeenschap van goederen gehuwd, beiden wonende te ${n.adres}, hierna samen ook te noemen: “Schuldenaar”;`
    : n.vorm === 'persoon' ? `**${n.naam}**, wonende te ${n.adres}${x.toestemming ? `, in gemeenschap van goederen gehuwd met **${x.toestemming}**` : ''}, hierna ook te noemen: “Schuldenaar”;`
      : `${omschrijving(n, 'Schuldenaar')};`;
  r.push(`# OVEREENKOMST VAN GELDLENING EIGEN WONING ${x.nummer}`, '');
  r.push(`Leningnummer ${x.nummer} · betalingskenmerk **${x.kenmerk}**`, '');
  r.push('**Ondergetekenden:**', '', `1. ${gOm}`, '', `2. ${nOm}`, '', 'ondergetekenden sub 1 en sub 2, hierna samen ook te noemen: “Partijen”.', '');
  r.push('**In aanmerking nemende dat:**', '');
  r.push(`- Schuldeiser per ${datumLang(x.ingang)} een bedrag van ${geld(x.bedrag_c, V)} (zegge: ${bedragWoorden(x.bedrag_c, V)}), hierna ook te noemen: “de Geldlening”, uitleent aan Schuldenaar ${x.doel ? `voor ${x.doel} van` : 'ten behoeve van'} de eigen woning van Schuldenaar, staande en gelegen te ${x.woning}, hierna ook te noemen: “de Woning”;`);
  r.push('- Partijen de voorwaarden waaronder de geldlening wordt verstrekt, hierbij schriftelijk vastleggen.', '');
  r.push('**Verklaren als volgt te zijn overeengekomen:**', '', '---', '');
  r.push(`1. Met inachtneming van het vorenstaande verstrekt Schuldeiser per ${datumLang(x.ingang)} ter leen aan Schuldenaar, gelijk Schuldenaar van Schuldeiser ter leen ontvangt, een bedrag van ${geld(x.bedrag_c, V)} (zegge: ${bedragWoorden(x.bedrag_c, V)}), hierna ook te noemen: “de hoofdsom”, onder de navolgende voorwaarden en bedingen.`, '');
  r.push(Number(x.rente) > 0 ? `2. Over de hoofdsom of het pro resto bedrag vergoedt Schuldenaar aan Schuldeiser op jaarbasis een rente gelijk aan ${pct(x.rente)}.${isoGoed(x.rentevast_tot || '') ? ' ' + renteVast(x) : ''}` : '2. Over de hoofdsom is geen rente verschuldigd.', '');
  r.push(`3. a. De hoofdsom wordt door Schuldenaar uiterlijk op ${datumLang(laatste)} geheel afgelost.`);
  r.push(`   b. Het aflossingsschema start per ${datumLang(x.eerste)}.${x.aflossingsvrij_mnd > 0 ? ` De eerste ${x.aflossingsvrij_mnd} maanden na ${datumLang(x.ingang)} wordt niet afgelost; de rente over die maanden wordt bij de hoofdsom gevoegd.` : ''}`);
  r.push(`   c. De hoofdsom wordt ${x.vorm === 'annuitair' ? 'annuïtair' : 'lineair'} afgelost conform het aflossingsschema in Bijlage 1. Schuldenaar betaalt iedere termijn (${per[1]}) het termijnbedrag zoals genoemd in Bijlage 1.`);
  r.push('   d. Wanneer de hoofdsom of de rente wijzigt, wordt zo nodig een nieuw aflossingsschema opgesteld.');
  r.push(g.iban ? `   e. Alle betalingen uit hoofde van deze overeenkomst vinden plaats op bankrekening ${g.iban} ten name van Schuldeiser, onder vermelding van het kenmerk **${x.kenmerk}**.`
    : `   e. Alle betalingen uit hoofde van deze overeenkomst vinden plaats op de door Schuldeiser aan te geven bankrekening, onder vermelding van het kenmerk **${x.kenmerk}**.`);
  r.push('   f. De termijnen zijn terstond opeisbaar door Schuldeiser zonder dat daarvoor enige vorm van ingebrekestelling, sommatie of andere rechtshandeling is vereist.');
  r.push(x.vervroegd !== false ? '   g. Schuldenaar is te allen tijde bevoegd tot gehele of gedeeltelijke vervroegde aflossing van de hoofdsom of het pro resto bedrag. Schuldenaar is ter zake van deze vervroegde aflossing geen boete verschuldigd.'
    : '   g. Vervroegde aflossing van de hoofdsom of het pro resto bedrag is alleen mogelijk met voorafgaande schriftelijke toestemming van Schuldeiser.', '');   // review Codex ronde 2 MOET 3
  r.push('4. a. Tot zekerheid voor de nakoming van de verplichtingen uit deze overeenkomst is het Schuldenaar zonder voorafgaande schriftelijke toestemming van Schuldeiser niet toegestaan om, zolang Schuldeiser nog enige vordering uit hoofde van deze overeenkomst heeft, de Woning geheel of gedeeltelijk te vervreemden, te bezwaren of in gebruik aan derden af te staan, noch om enige titel daartoe te vestigen.');
  r.push('   b. Schuldenaar verbindt zich jegens Schuldeiser onherroepelijk om op eerste schriftelijke vordering van Schuldeiser voor de terugbetaling van al hetgeen Schuldenaar op grond van deze overeenkomst verschuldigd is een recht van hypotheek te verstrekken op de Woning in de hoogst mogelijke rang, en op enige andere wijze in de door Schuldeiser gewenste omvang en vorm zekerheid te stellen of gestelde zekerheid aan te vullen.', '');
  r.push('5. De hoofdsom of het pro resto bedrag alsmede de hierover verschuldigde rente zijn direct voor het geheel opeisbaar, zonder dat daartoe enige vorm van ingebrekestelling, sommatie of andere rechtshandeling is vereist, indien:');
  r.push('   a. Schuldenaar overlijdt;');
  r.push('   b. Schuldenaar surseance van betaling aanvraagt, failliet wordt verklaard, onder curatele wordt gesteld of wanneer op Schuldenaar de wettelijke schuldsaneringsregeling natuurlijke personen van toepassing wordt verklaard;');
  r.push('   c. de Woning geheel of gedeeltelijk wordt vervreemd;');
  r.push('   d. Schuldenaar enige uit deze overeenkomst voortvloeiende verplichting niet nakomt of handelt in strijd daarmee.', '');
  r.push('6. Schuldenaar is niet bevoegd zich eenzijdig op verrekening te beroepen ter zake van de schulden die voor hem of haar voortvloeien uit deze overeenkomst.', '');
  r.push('7. Indien één of meer bepalingen van deze overeenkomst in rechte onverbindend worden verklaard of om welke reden dan ook anderszins onverbindend mochten blijken te zijn, wordt daardoor de geldigheid van de overige bepalingen niet aangetast. Partijen zullen in dat geval in overleg treden om een onverbindende bepaling te vervangen door een bepaling die wel verbindend is en die zo min mogelijk afwijkt van de oorspronkelijke bepaling, mede gelet op het doel en de strekking van die bepaling en van de overeenkomst.', '');
  r.push('8. Alle kosten waartoe deze overeenkomst direct of indirect aanleiding mocht geven, komen ten laste van Schuldenaar.', '');
  let k = 9;
  if (x.bijzonderheden) { r.push(`${k}. ${x.bijzonderheden}`, ''); k++; }
  r.push(`${k}. Op deze overeenkomst is uitsluitend Nederlands recht van toepassing. Alle geschillen worden voorgelegd aan de bevoegde rechter in het arrondissement waarin Schuldeiser ${ROL_ZAKELIJK.has(g.vorm) ? 'gevestigd is' : 'woont'}.`, '');
  r.push(`${k + 1}. Partijen doen voor zover mogelijk afstand van hun recht ontbinding of vernietiging van deze overeenkomst te vorderen.`, '');
  if (x.toestemming && n.vorm !== 'echtpaar') {
    r.push('---', '', '**Toestemming**', '');
    r.push(`De echtgeno(o)t(e) van Schuldenaar, **${x.toestemming}**, verklaart door medeondertekening van deze overeenkomst toestemming te verlenen als bedoeld in artikel 1:88 lid 1 sub a van het Burgerlijk Wetboek voor het aangaan van de in deze overeenkomst beschreven rechtshandelingen.`, '');
  }
  r.push('---', '', `Aldus vastgelegd en getekend te ${g.plaats} op ______________________.`, '');
  r.push('**Schuldeiser**', '', ...tekenblok(g, 'Schuldeiser').slice(1), '', '&nbsp;', '');
  r.push('**Schuldenaar**', '', ...tekenblok(n, 'Schuldenaar').slice(1), '');
  if (x.toestemming && n.vorm !== 'echtpaar') r.push('', '**Voor toestemming (art. 1:88 BW)**', '', '_______________________________', x.toestemming, '');
  r.push('---', '', '**Bijlage 1: Aflossingsschema**', '', ...bijlage(x.schema, V));
  return r;
}

// x: { nummer, kenmerk, staat, soort, vorm, bedrag_c, valuta, rente, ingang, eerste, termijnen, periode_mnd, aflossingsvrij_mnd, einde, doel,
//      zekerheden, bijzonderheden, vervroegd, toestemming, gever, nemer, schema, vandaag,
//      wv4448: taal ('nl' | 'en'), al_verstrekt ([{ op, bedrag_c }]: een vastlegging van een lening die al is uitbetaald),
//      rc_aflossing_c / rc_vrij_c (rekening-courant: jaarlijkse aflossing, rentevrij zolang de stand het hele jaar niet hoger komt) }
function contract(x) {
  const V = x.valuta === 'GMD' ? 'GMD' : 'EUR';
  const en = x.taal === 'en';
  const ontbreekt = [];
  const rc = x.soort === 'rekening-courant' || x.vorm === 'rekening-courant';
  if (rc) return rcContract(x, V, en);   // wv4448 (fase 7): de rekening-courantovereenkomst als tekst
  if (en && x.soort === 'woninglening') ontbreekt.push('een woninglening alleen in het Nederlands (de renteaftrek is Nederlands)');
  if (x.soort === 'woninglening' && x.vorm !== 'annuitair' && x.vorm !== 'lineair') ontbreekt.push('een woninglening is annuïtair of lineair (zo vraagt de renteaftrek het)');
  if (x.soort === 'woninglening' && !String(x.woning || '').trim()) ontbreekt.push('het adres van de woning');
  ontbreekt.push(...partijOntbreekt(x.gever, 'Gever'), ...partijOntbreekt(x.nemer, 'Nemer'), ...vormOntbreekt(x));
  if (!x.nummer) ontbreekt.push('het leningnummer');
  if (!x.kenmerk) ontbreekt.push('het betalingskenmerk');
  if (x.bedrag_c > 0 && bedragWoorden(x.bedrag_c, V) === null) ontbreekt.push('een bedrag onder een miljard');
  if (alVerstrekt(x) && x.soort === 'woninglening') ontbreekt.push('een vastlegging achteraf alleen voor een gewone lening');
  if (ontbreekt.length) return { md: null, titel: null, ontbreekt };
  const regels = x.soort === 'woninglening' ? eigenWoning(x, V) : en ? algemeenEn(x, V) : algemeen(x, V);
  return afronden(x, regels, en ? `Loan Agreement ${x.nummer} ${x.gever.naam} to ${x.nemer.naam}${x.staat === 'concept' ? ' (draft)' : ''}`
    : `${x.soort === 'woninglening' ? 'Overeenkomst geldlening eigen woning' : 'Leningsovereenkomst'} ${x.nummer} ${x.gever.naam} aan ${x.nemer.naam}${x.staat === 'concept' ? ' (concept)' : ''}`, en);
}
// De conceptregel bovenaan, het laatste vangnet (nooit een lege plek of {{…}}) en de titel
function afronden(x, regels, titel, en) {
  if (x.staat === 'concept') regels.splice(1, 0, en ? `> **DRAFT** — not yet for signature. Made with HoldingLener on ${datumEn(x.vandaag)}. Change the loan in the app and make the agreement again; set it to "ter tekening" when it is ready to be signed.`
    : `> **CONCEPT** — nog niet ter tekening. Gemaakt met HoldingLener op ${datumLang(x.vandaag)}. Pas de lening in de app aan en maak het contract opnieuw; zet hem op "ter tekening" als hij klaar is om te tekenen.`, '');
  const md = regels.join('\n');
  if (/\{\{|\}\}|<<|>>|undefined|null\b|NaN|(^|\s)(te|op|van|at|on|of) ?[,.;]/.test(md.replace(/_{3,}/g, 'LIJN'))) return { md: null, titel: null, ontbreekt: ['het contract had nog een lege plek; dat is een fout in de app (gemeld als regel in het logboek)'], lek: true };
  return { md, titel, ontbreekt: [] };
}

// ── wv4448 (fase 7, plan v2 § 8): Engels, dalasi, rekening-courantovereenkomst, kwijtingsverklaring ──
// Engels: dezelfde 14 artikelen als de Nederlandse algemene overeenkomst (Davids tekst), voor leningen aan iemand in Gambia. Het recht blijft
// Nederlands (de gever zit in Nederland). Dalasi: het bedrag staat in GMD en wordt nergens omgerekend. Een woninglening blijft Nederlands.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function datumEn(iso) { return isoGoed(iso) ? `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : ''; }
function geldEn(c, valuta) {
  const v = Math.abs(c) / 100, [h, d] = v.toFixed(2).split('.');
  return `${valuta === 'GMD' ? 'GMD' : 'EUR'} ${h.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${d}`;
}
const pctEn = (r) => `${String(r)}%`;
const ONE = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function under100En(n) { return n < 20 ? ONE[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONE[n % 10] : ''); }
function under1000En(n) { const h = Math.floor(n / 100), r = n % 100; return [h ? ONE[h] + ' hundred' : '', r ? (h ? 'and ' : '') + under100En(r) : ''].filter(Boolean).join(' ') || 'zero'; }
function wordsEn(n) {
  if (!Number.isInteger(n) || n < 0 || n >= 1e9) return null;
  if (n === 0) return 'zero';
  const mln = Math.floor(n / 1e6), th = Math.floor((n % 1e6) / 1000), rest = n % 1000, u = [];
  if (mln) u.push(under1000En(mln) + ' million');
  if (th) u.push(under1000En(th) + ' thousand');
  if (rest) u.push((rest < 100 && (mln || th) ? 'and ' : '') + under1000En(rest));
  return u.join(' ');
}
function bedragWoordenEn(c, valuta) {
  const e = Math.floor(Math.abs(c) / 100), ct = Math.abs(c) % 100, w = wordsEn(e);
  if (w === null) return null;
  const munt = valuta === 'GMD' ? 'dalasi' : e === 1 ? 'euro' : 'euros';
  return ct ? `${w} ${munt} and ${under100En(ct)} ${valuta === 'GMD' ? 'butut' : ct === 1 ? 'cent' : 'cents'}` : `${w} ${munt}`;
}
const alVerstrekt = (x) => Array.isArray(x.al_verstrekt) && x.al_verstrekt.length > 0 && x.al_verstrekt.every((y) => isoGoed(y.op || '') && y.bedrag_c > 0);
const lijstEn = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
function omschrijvingEn(p, wie) {
  const n = `**${p.naam}**`;
  if (p.vorm === 'bv') return `${n}, a private limited liability company (besloten vennootschap) incorporated under the laws of the Netherlands, having its registered office in ${p.plaats} and its office address at ${p.adres}, registered with the Netherlands Chamber of Commerce under number ${p.kvk}, duly represented by ${p.vertegenwoordiger} (hereinafter “${wie}”)`;
  if (p.vorm === 'maatschap') return `${n}, a partnership (maatschap) established in ${p.plaats} with its office address at ${p.adres}, registered with the Netherlands Chamber of Commerce under number ${p.kvk}, represented by ${p.vertegenwoordiger}, authorised by the partners (hereinafter “${wie}”)`;
  if (p.vorm === 'bedrijf') return `${n}, established in ${p.plaats} with its office address at ${p.adres}, registered with the Chamber of Commerce under number ${p.kvk}, duly represented by ${p.vertegenwoordiger} (hereinafter “${wie}”)`;
  if (p.vorm === 'echtpaar') return `${n} and **${p.naam2}**, married in community of property, both residing at ${p.adres} (hereinafter together “${wie}”)`;
  if (p.vorm === 'personen') return `${n} and **${p.naam2}**, residing at ${p.adres} (hereinafter together “${wie}”)`;
  return `${n}, residing at ${p.adres} (hereinafter “${wie}”)`;
}
function tekenblokEn(p, wie) {
  const r = [`**${p.naam}**${p.naam2 ? ` and **${p.naam2}**` : ''}`, '', '_______________________________'];
  if (ROL_ZAKELIJK.has(p.vorm)) r.push(`On behalf of the ${wie}: ${p.vertegenwoordiger}`);
  else r.push(`${wie}: ${p.naam}`);
  if (p.naam2) r.push('', '_______________________________', `${wie}: ${p.naam2}`);
  return r;
}
const PERIOD_EN = { 1: ['monthly', 'per month', 'one month'], 3: ['quarterly', 'per quarter', 'three months'], 6: ['half-yearly', 'per half year', 'six months'], 12: ['annual', 'per year', 'one year'] };
function bijlageEn(schema, valuta) {
  const r = ['| No | Due date | Instalment | Interest | Repayment | Outstanding |', '|---:|---|---:|---:|---:|---:|'];
  for (const x of schema) {
    if (x.soort === 'bijgeschreven') { r.push(`| — | ${datumEn(x.op)} | — | ${geldEn(x.rente, valuta)} added | — | ${geldEn(x.saldo, valuta)} |`); continue; }
    r.push(`| ${x.nr} | ${datumEn(x.op)} | ${geldEn(x.termijn, valuta)} | ${geldEn(x.rente, valuta)} | ${geldEn(x.aflossing, valuta)} | ${geldEn(x.saldo, valuta)} |`);
  }
  return r;
}
function artikelAflossingEn(x, V) {
  const per = PERIOD_EN[x.periode_mnd] || PERIOD_EN[1];
  const r = [];
  const laatste = x.schema && x.schema.length ? x.schema[x.schema.length - 1].op : null;
  const n = x.schema ? x.schema.filter((y) => y.soort !== 'bijgeschreven').length : 0;
  if (x.vorm === 'annuitair') {
    const t = (x.schema.find((y) => y.soort !== 'bijgeschreven') || {}).termijn;
    r.push(`The Loan shall be repaid in ${n} ${per[0]} instalments of ${geldEn(t, V)}, each consisting of interest and repayment, starting on ${datumEn(x.eerste)}. The last instalment falls due on ${datumEn(laatste)}; it may differ by a few cents because of rounding.`);
  } else if (x.vorm === 'lineair') {
    const a = (x.schema.find((y) => y.soort !== 'bijgeschreven') || {}).aflossing;
    r.push(`The Loan shall be repaid in ${n} ${per[0]} instalments with a fixed repayment of ${geldEn(a, V)}, plus interest on the amount outstanding at that time, starting on ${datumEn(x.eerste)}. The last instalment falls due on ${datumEn(laatste)}.`);
  } else if (x.vorm === 'aflossingsvrij') {
    r.push(`The Loan shall be repaid in one payment on ${datumEn(x.einde)}.`);
    if (Number(x.rente) > 0) r.push(`Until that date the Borrower pays the interest ${per[1]} in arrears, for the first time ${per[2]} after ${datumEn(x.ingang)}.`);
  } else if (x.vorm === 'ineens') {
    r.push(`The Loan${Number(x.rente) > 0 ? ', together with the interest,' : ''} shall be repaid in one payment on ${datumEn(x.einde)}.`);
    if (Number(x.rente) > 0) r.push('The interest is simple interest (no interest is charged on interest) and is paid together with the principal on that date.');
  } else if (x.vorm === 'opeisbaar') {
    r.push('The Loan has no fixed term. The Lender may demand repayment of the Loan in whole or in part with one month’s notice; the Borrower repays the amount demanded within that period.');
  }
  if (x.aflossingsvrij_mnd > 0 && (x.vorm === 'annuitair' || x.vorm === 'lineair')) r.push(`No repayment is made in the first ${x.aflossingsvrij_mnd} months after ${datumEn(x.ingang)}; the interest over those months is added to the principal (see Schedule 1).`);
  r.push(Number(x.rente) > 0 ? `From ${datumEn(x.ingang)} the Borrower owes interest of ${pctEn(x.rente)} per year on the outstanding amount of the Loan.` : 'No interest is due on the Loan.');
  if (isoGoed(x.rentevast_tot || '') && Number(x.rente) > 0) r.push(`The interest rate is fixed until ${datumEn(x.rentevast_tot)}. No later than one month before that date the Parties shall agree in writing on the interest rate for the period thereafter; until then the current rate continues to apply. A new repayment schedule is drawn up for a new rate.`);
  if (x.vorm === 'annuitair' || x.vorm === 'lineair') r.push(`Interest and repayment are included in the ${per[0]} instalments, as set out in Schedule 1.`);
  if (x.vervroegd !== false) r.push('Early repayment of the Loan, in whole or in part, is permitted at any time without any fee.');
  return r;
}
function algemeenEn(x, V) {
  const g = x.gever, n = x.nemer, r = [];
  r.push(`# LOAN AGREEMENT ${x.nummer}`, '');
  r.push(`Loan number ${x.nummer} · payment reference **${x.kenmerk}**`, '');
  r.push('**THE UNDERSIGNED:**', '');
  r.push(`1. ${omschrijvingEn(g, 'Lender')};`, '');
  r.push(`2. ${omschrijvingEn(n, 'Borrower')};`, '');
  r.push('hereinafter together the “Parties” and each a “Party”;', '');
  r.push('**WHEREAS:**', '');
  r.push(x.doel ? `A. the Borrower needs financing for ${x.doel} (the “Purpose”);` : 'A. the Borrower needs financing (the “Purpose”);');
  r.push(alVerstrekt(x) ? 'B. the Lender has already made a loan available to the Borrower for the Purpose, and the Parties hereby record its terms in writing;'
    : 'B. the Lender is willing to make a loan available to the Borrower for the Purpose on the terms set out below;');
  r.push('C. the Parties wish to record the arrangements regarding the loan and its terms in this agreement (the “Agreement”);', '');
  r.push('**HAVE AGREED AS FOLLOWS:**', '', '---', '');
  let a = 0;
  const art = (kop) => { a++; r.push(`**Article ${a}. ${kop}**`, ''); };
  art('LOAN');
  if (alVerstrekt(x)) {
    r.push(`The Lender has lent to the Borrower, for the Purpose, an amount of ${geldEn(x.bedrag_c, V)} (in words: ${bedragWoordenEn(x.bedrag_c, V)}) (the “Loan”).`, '');
    r.push(`The Loan has already been made available: ${lijstEn(x.al_verstrekt.map((y) => `${geldEn(y.bedrag_c, V)} on ${datumEn(y.op)}`))}. By signing this Agreement the Borrower confirms receipt of this amount. This Agreement applies from ${datumEn(x.ingang)}.`, '');
  } else {
    r.push(`The Lender lends to the Borrower, for the Purpose, an amount of ${geldEn(x.bedrag_c, V)} (in words: ${bedragWoordenEn(x.bedrag_c, V)}) (the “Loan”).`, '');
    r.push(n.iban ? `The Loan is made available on ${datumEn(x.ingang)} by transfer to bank account ${n.iban} in the name of the Borrower.`
      : `The Loan is made available on ${datumEn(x.ingang)} by transfer to a bank account in the name of the Borrower, to be specified by the Borrower in writing.`, '');
  }
  if (V === 'GMD') r.push('The Loan is denominated in Gambian dalasi (GMD). All amounts under this Agreement are owed and paid in GMD; no conversion into another currency applies.', '');
  if (n.vorm === 'echtpaar' || n.vorm === 'personen') r.push('The persons who together are the Borrower are each jointly and severally liable for everything the Borrower owes under this Agreement.', '');
  art('REPAYMENT AND INTEREST');
  for (const z of artikelAflossingEn(x, V)) r.push(z, '');
  art('PAYMENT');
  r.push(g.iban ? `All payments to the Lender shall be made to bank account ${g.iban} in the name of the Lender, stating the reference **${x.kenmerk}**.`
    : `All payments to the Lender shall be made to the bank account designated by the Lender, stating the reference **${x.kenmerk}**.`, '');
  r.push('The Borrower shall pay every amount owed to the Lender under this Agreement without costs for the Lender and without any deduction, set-off, withholding or suspension for taxes or otherwise, in the currency of the Loan.', '');
  r.push('The Borrower waives any right of set-off in respect of anything the Borrower owes or will owe to the Lender on any account.', '');
  r.push('Payments by the Borrower to the Lender are applied first to costs owed to the Lender, then to interest owed to the Lender and then to the (remaining) principal of the Loan.', '');
  art('EVIDENCE');
  r.push('An extract from the Lender’s records, signed by the Lender, constitutes evidence of the Lender’s claims on the Borrower, subject to proof to the contrary.', '');
  if (x.zekerheden) {
    art('SECURITY');
    r.push(`Within 14 days of a written request by the Lender, the Borrower shall provide the Lender, as additional security for the payment of everything the Borrower owes or will owe under this Agreement or by law, with the following security, ranking as high as possible: ${x.zekerheden}. The costs of creating and enforcing that security are borne by the Borrower.`, '');
    r.push('The Borrower shall not sell, pledge or otherwise encumber the assets on which the security rests without the prior written consent of the Lender.', '');
  }
  art('COSTS');
  r.push('All costs relating to the exercise by the Lender of its rights under this Agreement are borne by the Borrower.', '');
  art('DUTY TO INFORM');
  r.push('The Borrower shall immediately inform the Lender in writing of any material adverse change in the Borrower’s financial position.', '');
  art('DEFAULT AND ACCELERATION');
  r.push('All periods stated in this Agreement for payment or any other performance are strict deadlines. Default in respect of any obligation under the Agreement means that the outstanding amount of the Loan and all other amounts owed by the Borrower under this Agreement become due and payable at once and in full.', '');
  r.push('The outstanding amount of the Loan and all other amounts owed by the Borrower to the Lender under this Agreement become due without prior notice of default, and the Borrower is in default towards the Lender immediately, if:', '');
  r.push(`${a}.1. the Borrower applies for a suspension of payments${ROL_ZAKELIJK.has(n.vorm) ? '' : ' or a debt restructuring scheme for natural persons is declared applicable to the Borrower'};`);
  r.push(`${a}.2. the Borrower files for ${ROL_ZAKELIJK.has(n.vorm) ? 'its' : 'his or her'} own bankruptcy or is declared bankrupt at the request of a third party;`);
  r.push(`${a}.3. an attachment is levied on a substantial part of the ${ROL_ZAKELIJK.has(n.vorm) ? 'assets' : 'property'} of the Borrower;`);
  r.push(`${a}.4. the Borrower has provided incorrect or incomplete information to the Lender, and the Lender would not have made the Loan, or not on the same terms, had it known the correct or complete information.`, '');
  art('NOTICES');
  r.push(`All communications, notices or statements to (one of) the Parties shall be made in writing to the addresses stated at the beginning of this Agreement (${g.adres} for the Lender, ${n.adres} for the Borrower), unless a Party gives notice of a change of address.`, '');
  art('AMENDMENTS');
  r.push('This Agreement may only be amended by a written statement to that effect signed by all Parties.', '');
  art('ENTIRE AGREEMENT');
  r.push('This Agreement records all arrangements made between the Parties regarding the Loan, and therefore replaces all earlier agreements between the Parties regarding the Loan.', '');
  r.push('If any provision of this Agreement is invalid, the other provisions remain in full force. In that case the Parties shall replace the invalid provision with a valid provision in accordance with the purpose and intent of this Agreement, differing as little as possible from the invalid provision.', '');
  art('CONFIDENTIALITY');
  r.push('The Parties shall not disclose this Agreement to any third party, unless by mutual agreement or if and to the extent that disclosure is necessary or required by law, by any government regulation or for evidence in legal or tax proceedings.', '');
  art('TRANSFER');
  r.push('The Borrower may only transfer rights or obligations under this Agreement, or have them assumed by third parties, with the prior written consent of the Lender. The Lender may attach conditions to this consent.', '');
  if (x.bijzonderheden) { art('SPECIAL PROVISIONS'); r.push(x.bijzonderheden, ''); }
  art('GOVERNING LAW AND JURISDICTION');
  r.push('This Agreement is governed by the laws of the Netherlands.', '');
  r.push(`All disputes between the Parties relating to this Agreement shall in the first instance be submitted exclusively to the competent court in the district where the Lender ${ROL_ZAKELIJK.has(g.vorm) ? 'has its registered office' : 'resides'} (${g.plaats}), the Netherlands.`, '');
  r.push('This Agreement has been drawn up in English. If it is translated, the English text prevails.', '');
  r.push('---', '', 'AGREED AND SIGNED:', '', 'Place: ______________________  Date: ______________________', '');
  r.push(...tekenblokEn(g, 'Lender'), '', '&nbsp;', '');
  r.push(...tekenblokEn(n, 'Borrower'), '');
  r.push('---', '', '**Schedule 1: Repayment schedule**', '');
  if (x.schema && x.schema.length) r.push(...bijlageEn(x.schema, V));
  else r.push(x.vorm === 'opeisbaar' ? 'No repayment schedule: the Loan has no fixed term (see Article 2).' : `No repayment schedule: the Loan is repaid in one payment on ${datumEn(x.einde)} (see Article 2).`);
  return r;
}

// De rekening-courantovereenkomst (Davids tekst van 1-10-2023, zonder de twee vergeten invulplekken: de kosten zijn voor de schuldenaar, de
// rechter is die van de plaats van de gever). Rente over de gemiddelde stand ((stand 1 januari + stand 31 december) / 2), per jaar bijgeschreven;
// rentevrij zolang de stand het hele jaar niet boven rc_vrij_c komt (alleen als David dat invult); jaarlijkse aflossing alleen als hij die invult.
function rcContract(x, V, en) {
  const ontbreekt = [];
  if (x.soort === 'woninglening') ontbreekt.push('een woninglening is geen rekening-courant');
  ontbreekt.push(...partijOntbreekt(x.gever, 'Gever'), ...partijOntbreekt(x.nemer, 'Nemer'));
  if (!(x.bedrag_c > 0)) ontbreekt.push('het maximum van de rekening-courant (het bedrag)');
  if (!isoGoed(x.ingang || '')) ontbreekt.push('de ingangsdatum');
  if (x.rente == null || x.rente === '') ontbreekt.push('de rente (0 mag)');
  if (!x.nummer) ontbreekt.push('het leningnummer');
  if (!x.kenmerk) ontbreekt.push('het betalingskenmerk');
  if (x.bedrag_c > 0 && (en ? bedragWoordenEn : bedragWoorden)(x.bedrag_c, V) === null) ontbreekt.push('een bedrag onder een miljard');
  if (ontbreekt.length) return { md: null, titel: null, ontbreekt };
  const g = x.gever, n = x.nemer, r = [];
  const G = en ? geldEn : geld, D = en ? datumEn : datumLang, W = en ? bedragWoordenEn : bedragWoorden, P = en ? pctEn : pct;
  const eersteJaar = `${Number(x.ingang.slice(0, 4)) + 1}-12-31`;   // zoals 2023: ingang 1-10-2023, eerste aflossing 31-12-2024
  const rente = Number(x.rente) > 0, afl = x.rc_aflossing_c > 0, vrij = rente && x.rc_vrij_c > 0;
  if (!en) {
    r.push(`# REKENING-COURANTOVEREENKOMST ${x.nummer}`, '', `Nummer ${x.nummer} · betalingskenmerk **${x.kenmerk}**`, '', '**DE ONDERGETEKENDEN:**', '');
    r.push(`1. ${omschrijving(g, 'Schuldeiser')};`, '', `2. ${omschrijving(n, 'Schuldenaar')};`, '', 'Partijen hierna gezamenlijk te noemen “Partijen”;', '');
    r.push('**NEMEN IN AANMERKING:**', '', 'dat tussen Partijen regelmatig transacties plaatsvinden (zoals betalingen voor elkaar en openstaande declaraties) die zij niet telkens afzonderlijk willen afrekenen, maar boeken in rekening-courant, en dat zij de voorwaarden daarvan schriftelijk willen vastleggen;', '');
    r.push('**KOMEN OVEREEN ALS VOLGT:**', '', '---', '');
    r.push('**Artikel 1. Rekening-courant**', '', `Partijen houden met ingang van ${D(x.ingang)} een rekening-courant aan, waarin alle onderlinge vorderingen en betalingen worden geboekt. Het saldo van de rekening-courant is één vordering van Schuldeiser op Schuldenaar (of, als het saldo omslaat, andersom).`, '');
    r.push('**Artikel 2. Maximum**', '', `Het saldo ten gunste van Schuldeiser bedraagt ten hoogste ${G(x.bedrag_c, V)} (zegge: ${W(x.bedrag_c, V)}). Komt het saldo daarboven, dan lost Schuldenaar het meerdere binnen een maand af.`, '');
    r.push('**Artikel 3. Rente**', '', rente ? `Over het saldo is Schuldenaar een rente verschuldigd van ${P(x.rente)} per jaar, berekend over de gemiddelde stand van het jaar (de stand op 1 januari plus de stand op 31 december, gedeeld door twee). De rente wordt per 31 december bij het saldo gevoegd, tenzij Schuldenaar haar vóór die datum betaalt.${vrij ? ` Over een jaar waarin het saldo op geen enkel moment hoger is geweest dan ${G(x.rc_vrij_c, V)}, is geen rente verschuldigd.` : ''}` : 'Over het saldo is geen rente verschuldigd.', '');
    r.push('**Artikel 4. Aflossing**', '', afl ? `Schuldenaar lost jaarlijks ${G(x.rc_aflossing_c, V)} af, per 31 december, voor het eerst op ${D(eersteJaar)}, voor zover het saldo dan zo hoog is. Eerder of meer aflossen mag altijd, zonder boete.` : 'Schuldenaar mag het saldo altijd geheel of gedeeltelijk aflossen, zonder boete. Bij het einde van deze overeenkomst wordt het saldo in één keer afgelost.', '');
    r.push('**Artikel 5. Betaling en bewijs**', '', `${g.iban ? `Betalingen aan Schuldeiser gaan naar bankrekening ${g.iban}` : 'Betalingen aan Schuldeiser gaan naar de door Schuldeiser aan te wijzen bankrekening'}, onder vermelding van het kenmerk **${x.kenmerk}**. Partijen stellen elk jaar samen het saldo per 31 december vast; de administratie van Schuldeiser geldt als bewijs, behoudens tegenbewijs.`, '');
    r.push('**Artikel 6. Zekerheid**', '', 'Schuldenaar verschaft op eerste verzoek van Schuldeiser aanvullende zekerheid voor de terugbetaling van het saldo en de rente.', '');
    r.push('**Artikel 7. Duur en opzegging**', '', 'Deze overeenkomst geldt voor onbepaalde tijd. Elke Partij kan haar schriftelijk opzeggen met een opzegtermijn van ten minste twaalf maanden. Aan het einde van de opzegtermijn zijn het saldo en de rente direct opeisbaar.', '');
    r.push('**Artikel 8. Einde van rechtswege**', '', `Deze overeenkomst eindigt van rechtswege, en het saldo met de rente is direct opeisbaar, bij overlijden${ROL_ZAKELIJK.has(n.vorm) ? ' of ontbinding' : ''} van Schuldenaar, als Schuldenaar in verzuim is, bij faillissement of surseance van betaling, bij beslag op een wezenlijk deel van het vermogen van Schuldenaar, of als het vermogen van Schuldenaar onder bewind wordt gesteld.`, '');
    r.push('**Artikel 9. Kosten**', '', 'De kosten van deze overeenkomst en van het innen van wat Schuldenaar verschuldigd is, komen voor rekening van Schuldenaar.', '');
    r.push('**Artikel 10. Fiscale bepaling**', '', 'Is de Belastingdienst van oordeel dat deze overeenkomst een belastbaar element bevat dat Partijen niet hebben bedoeld, dan passen Partijen de overeenkomst zo aan, zo nodig met terugwerkende kracht, dat dat element vervalt.', '');
    let k = 11;
    if (x.bijzonderheden) { r.push(`**Artikel ${k}. Bijzondere bepalingen**`, '', x.bijzonderheden, ''); k++; }
    r.push(`**Artikel ${k}. Toepasselijk recht en bevoegde rechter**`, '', `Op deze overeenkomst is Nederlands recht van toepassing. Geschillen worden voorgelegd aan de bevoegde rechter in het arrondissement waar Schuldeiser ${ROL_ZAKELIJK.has(g.vorm) ? 'gevestigd is' : 'woont'} (${g.plaats}).`, '');
    r.push('---', '', `Aldus overeengekomen en getekend te ${g.plaats} op ______________________.`, '');
    r.push(...tekenblok(g, 'Schuldeiser'), '', '&nbsp;', '', ...tekenblok(n, 'Schuldenaar'), '');
  } else {
    r.push(`# CURRENT ACCOUNT AGREEMENT ${x.nummer}`, '', `Number ${x.nummer} · payment reference **${x.kenmerk}**`, '', '**THE UNDERSIGNED:**', '');
    r.push(`1. ${omschrijvingEn(g, 'Creditor')};`, '', `2. ${omschrijvingEn(n, 'Debtor')};`, '', 'hereinafter together the “Parties”;', '');
    r.push('**WHEREAS:**', '', 'the Parties regularly carry out transactions with each other (such as payments made for each other and outstanding expense claims) which they do not wish to settle one by one, but to book in a current account, and they wish to record its terms in writing;', '');
    r.push('**HAVE AGREED AS FOLLOWS:**', '', '---', '');
    r.push('**Article 1. Current account**', '', `From ${D(x.ingang)} the Parties keep a current account in which all mutual claims and payments are booked. The balance of the current account is one claim of the Creditor on the Debtor (or, if the balance turns, the other way round).`, '');
    r.push('**Article 2. Maximum**', '', `The balance in favour of the Creditor shall not exceed ${G(x.bedrag_c, V)} (in words: ${W(x.bedrag_c, V)}). If the balance exceeds it, the Debtor repays the excess within one month.`, '');
    if (V === 'GMD') r.push('The current account is kept in Gambian dalasi (GMD); no conversion into another currency applies.', '');
    r.push('**Article 3. Interest**', '', rente ? `The Debtor owes interest of ${P(x.rente)} per year on the balance, calculated on the average balance of the year (the balance on 1 January plus the balance on 31 December, divided by two). The interest is added to the balance on 31 December, unless the Debtor pays it before that date.${vrij ? ` No interest is due for a year in which the balance has at no time exceeded ${G(x.rc_vrij_c, V)}.` : ''}` : 'No interest is due on the balance.', '');
    r.push('**Article 4. Repayment**', '', afl ? `The Debtor repays ${G(x.rc_aflossing_c, V)} each year, on 31 December, for the first time on ${D(eersteJaar)}, to the extent the balance is that high. Earlier or larger repayments are always permitted, without any fee.` : 'The Debtor may repay the balance in whole or in part at any time, without any fee. At the end of this agreement the balance is repaid in one payment.', '');
    r.push('**Article 5. Payment and evidence**', '', `${g.iban ? `Payments to the Creditor are made to bank account ${g.iban}` : 'Payments to the Creditor are made to the bank account designated by the Creditor'}, stating the reference **${x.kenmerk}**. Each year the Parties together confirm the balance on 31 December; the Creditor’s records constitute evidence, subject to proof to the contrary.`, '');
    r.push('**Article 6. Security**', '', 'At the first request of the Creditor, the Debtor provides additional security for the repayment of the balance and the interest.', '');
    r.push('**Article 7. Term and termination**', '', 'This agreement is entered into for an indefinite period. Each Party may terminate it in writing with a notice period of at least twelve months. At the end of the notice period the balance and the interest are immediately due.', '');
    r.push('**Article 8. Automatic termination**', '', `This agreement ends automatically, and the balance with interest is immediately due, upon the death${ROL_ZAKELIJK.has(n.vorm) ? ' or dissolution' : ''} of the Debtor, if the Debtor is in default, upon bankruptcy or suspension of payments, upon attachment of a substantial part of the Debtor’s property, or if the Debtor’s property is placed under administration.`, '');
    r.push('**Article 9. Costs**', '', 'The costs of this agreement and of collecting what the Debtor owes are borne by the Debtor.', '');
    r.push('**Article 10. Tax provision**', '', 'If the Dutch tax authorities consider that this agreement contains a taxable element not intended by the Parties, the Parties shall amend the agreement, retroactively if necessary, so that this element no longer applies.', '');
    let k = 11;
    if (x.bijzonderheden) { r.push(`**Article ${k}. Special provisions**`, '', x.bijzonderheden, ''); k++; }
    r.push(`**Article ${k}. Governing law and jurisdiction**`, '', `This agreement is governed by the laws of the Netherlands. Disputes are submitted to the competent court in the district where the Creditor ${ROL_ZAKELIJK.has(g.vorm) ? 'has its registered office' : 'resides'} (${g.plaats}), the Netherlands.`, '');
    r.push('---', '', 'AGREED AND SIGNED:', '', 'Place: ______________________  Date: ______________________', '');
    r.push(...tekenblokEn(g, 'Creditor'), '', '&nbsp;', '', ...tekenblokEn(n, 'Debtor'), '');
  }
  return afronden(x, r, en ? `Current Account Agreement ${x.nummer} ${g.naam} and ${n.naam}${x.staat === 'concept' ? ' (draft)' : ''}` : `Rekening-courantovereenkomst ${x.nummer} ${g.naam} en ${n.naam}${x.staat === 'concept' ? ' (concept)' : ''}`, en);
}

// De kwijtingsverklaring: een overeenkomst (art. 6:160 BW: de schuld gaat teniet door een overeenkomst waarbij de schuldeiser afstand doet), dus
// beide partijen tekenen. Altijd een concept: David tekent en geeft hem zelf. k: { taal, gever: {naam, vorm, vertegenwoordiger?, naam2?, plaats?},
// nemer, lening: naam van de lening, nummer?, geheel, bedrag_c, valuta, op (ingang), openstaand_c (vóór de kwijtschelding), vandaag, proef }
function kwijting(k) {
  const en = k.taal === 'en', V = k.valuta === 'GMD' ? 'GMD' : 'EUR';
  const ontbreekt = [];
  if (!k.gever || !String(k.gever.naam || '').trim()) ontbreekt.push('de naam van de gever');
  if (!k.nemer || !String(k.nemer.naam || '').trim()) ontbreekt.push('de naam van de nemer');
  if (!isoGoed(k.op || '')) ontbreekt.push('de datum van de kwijtschelding');
  if (!(k.bedrag_c > 0)) ontbreekt.push('het bedrag');
  if (ontbreekt.length) return { md: null, titel: null, ontbreekt };
  const G = en ? geldEn : geld, D = en ? datumEn : datumLang, W = en ? bedragWoordenEn : bedragWoorden;
  const g = k.gever, n = k.nemer, r = [];
  const wieG = (p) => `**${p.naam}**${p.naam2 ? (en ? ` and **${p.naam2}**` : ` en **${p.naam2}**`) : ''}${ROL_ZAKELIJK.has(p.vorm) && p.vertegenwoordiger ? (en ? `, represented by ${p.vertegenwoordiger}` : `, vertegenwoordigd door ${p.vertegenwoordiger}`) : ''}`;
  const lening = `“${k.lening}”${k.nummer ? (en ? ` (loan number ${k.nummer})` : ` (leningnummer ${k.nummer})`) : ''}`;
  if (!en) {
    r.push('# KWIJTINGSVERKLARING', '');
    if (k.proef) r.push('> **PROEF** — hoort bij een proef in HoldingLener die nog niet bevestigd is.', '');
    r.push('> **CONCEPT** — de app tekent en verstuurt niets; David tekent en geeft hem zelf.', '');
    r.push('**De ondergetekenden:**', '', `1. ${wieG(g)}, hierna “Schuldeiser”;`, '', `2. ${wieG(n)}, hierna “Schuldenaar”;`, '');
    r.push('**verklaren als volgt:**', '');
    r.push(`1. Schuldenaar is aan Schuldeiser verschuldigd uit hoofde van de lening ${lening}${k.openstaand_c > 0 ? `; het openstaande bedrag op ${D(k.op)} is ${G(k.openstaand_c, V)}` : ''}.`, '');
    r.push(k.geheel ? `2. Schuldeiser scheldt Schuldenaar met ingang van ${D(k.op)} het gehele openstaande bedrag van ${G(k.bedrag_c, V)} (zegge: ${W(k.bedrag_c, V)}) kwijt, met de rente die daarover nog verschuldigd zou zijn. Schuldenaar aanvaardt die kwijtschelding.`
      : `2. Schuldeiser scheldt Schuldenaar met ingang van ${D(k.op)} een bedrag van ${G(k.bedrag_c, V)} (zegge: ${W(k.bedrag_c, V)}) kwijt. Schuldenaar aanvaardt die kwijtschelding.`, '');
    r.push(k.geheel ? '3. Daarmee is de lening geëindigd. Partijen hebben uit deze lening over en weer niets meer van elkaar te vorderen.'
      : `3. Voor het overige blijft de lening ongewijzigd${k.openstaand_c > k.bedrag_c ? `; er blijft ${G(k.openstaand_c - k.bedrag_c, V)} openstaan` : ''}.`, '');
    r.push('---', '', 'Plaats: ______________________  Datum: ______________________', '');
    r.push(...tekenblok(g, 'Schuldeiser'), '', '&nbsp;', '', ...tekenblok(n, 'Schuldenaar'), '');
  } else {
    r.push('# RELEASE FROM DEBT', '');
    if (k.proef) r.push('> **TRIAL** — belongs to a trial in HoldingLener that has not been confirmed.', '');
    r.push('> **DRAFT** — the app signs and sends nothing; David signs and hands it over himself.', '');
    r.push('**The undersigned:**', '', `1. ${wieG(g)}, hereinafter the “Creditor”;`, '', `2. ${wieG(n)}, hereinafter the “Debtor”;`, '');
    r.push('**declare as follows:**', '');
    r.push(`1. The Debtor owes the Creditor under the loan ${lening}${k.openstaand_c > 0 ? `; the amount outstanding on ${D(k.op)} is ${G(k.openstaand_c, V)}` : ''}.`, '');
    r.push(k.geheel ? `2. With effect from ${D(k.op)} the Creditor releases the Debtor from the entire outstanding amount of ${G(k.bedrag_c, V)} (in words: ${W(k.bedrag_c, V)}), including any interest that would still be due on it. The Debtor accepts this release.`
      : `2. With effect from ${D(k.op)} the Creditor releases the Debtor from an amount of ${G(k.bedrag_c, V)} (in words: ${W(k.bedrag_c, V)}). The Debtor accepts this release.`, '');
    r.push(k.geheel ? '3. The loan has thereby ended. The Parties have no further claims on each other under this loan.'
      : `3. In all other respects the loan remains unchanged${k.openstaand_c > k.bedrag_c ? `; ${G(k.openstaand_c - k.bedrag_c, V)} remains outstanding` : ''}.`, '');
    r.push('4. This release is governed by the laws of the Netherlands.', '');
    r.push('---', '', 'Place: ______________________  Date: ______________________', '');
    r.push(...tekenblokEn(g, 'Creditor'), '', '&nbsp;', '', ...tekenblokEn(n, 'Debtor'), '');
  }
  const md = r.join('\n');
  if (/\{\{|\}\}|<<|>>|undefined|null\b|NaN/.test(md)) return { md: null, titel: null, ontbreekt: ['de verklaring had nog een lege plek; dat is een fout in de app'], lek: true };
  return { md, titel: `${en ? 'Release from debt' : 'Kwijtingsverklaring'} ${k.lening} ${g.naam} aan ${n.naam}${k.proef ? (en ? ' (trial)' : ' (proef)') : ''}`, ontbreekt: [] };
}

module.exports = { contract, kwijting, bedragWoorden, bedragWoordenEn, woorden, wordsEn, datumLang, datumEn, partijOntbreekt };
