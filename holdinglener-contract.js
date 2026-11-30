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
  r.push('B. dat Leninggever bereid is om onder de hierna genoemde voorwaarden een geldlening te verstrekken aan Leningnemer ter financiering van het Doel;');
  r.push('C. dat Partijen de afspraken ter zake van de geldlening en de daaraan verbonden voorwaarden wensen vast te leggen in deze overeenkomst (de “Overeenkomst”);', '');
  r.push('**VERKLAREN TE ZIJN OVEREENGEKOMEN ALS VOLGT:**', '', '---', '');
  let a = 0;
  const art = (kop) => { a++; r.push(`**Artikel ${a}. ${kop}**`, ''); };
  art('LENING');
  r.push(`Leninggever leent aan Leningnemer, ter financiering van het Doel, een bedrag van ${geld(x.bedrag_c, V)} (zegge: ${bedragWoorden(x.bedrag_c, V)}) (de “Lening”).`, '');
  r.push(n.iban ? `De Lening wordt per ${datumLang(x.ingang)} door Leninggever aan Leningnemer beschikbaar gesteld, door overboeking van de Lening op bankrekening ${n.iban} ten name van Leningnemer.`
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
//      zekerheden, bijzonderheden, vervroegd, toestemming, gever, nemer, schema, vandaag }
function contract(x) {
  const V = x.valuta === 'GMD' ? 'GMD' : 'EUR';
  const ontbreekt = [];
  if (x.soort === 'rekening-courant' || x.vorm === 'rekening-courant') return { md: null, titel: null, ontbreekt: ['de tekst voor een rekening-courantovereenkomst komt later (fase 7); leg deze lening nu vast zonder contract uit de app'] };
  if (x.soort === 'woninglening' && x.vorm !== 'annuitair' && x.vorm !== 'lineair') ontbreekt.push('een woninglening is annuïtair of lineair (zo vraagt de renteaftrek het)');
  if (x.soort === 'woninglening' && !String(x.woning || '').trim()) ontbreekt.push('het adres van de woning');
  ontbreekt.push(...partijOntbreekt(x.gever, 'Gever'), ...partijOntbreekt(x.nemer, 'Nemer'), ...vormOntbreekt(x));
  if (!x.nummer) ontbreekt.push('het leningnummer');
  if (!x.kenmerk) ontbreekt.push('het betalingskenmerk');
  if (x.bedrag_c > 0 && bedragWoorden(x.bedrag_c, V) === null) ontbreekt.push('een bedrag onder een miljard');
  if (ontbreekt.length) return { md: null, titel: null, ontbreekt };
  const regels = x.soort === 'woninglening' ? eigenWoning(x, V) : algemeen(x, V);
  if (x.staat === 'concept') regels.splice(1, 0, `> **CONCEPT** — nog niet ter tekening. Gemaakt met HoldingLener op ${datumLang(x.vandaag)}. Pas de lening in de app aan en maak het contract opnieuw; zet hem op "ter tekening" als hij klaar is om te tekenen.`, '');
  const md = regels.join('\n');
  // laatste vangnet: nooit een lege plek of een {{…}} in een contract
  if (/\{\{|\}\}|undefined|null\b|NaN|(^|\s)(te|op|van) ?[,.;]/.test(md.replace(/_{3,}/g, 'LIJN'))) return { md: null, titel: null, ontbreekt: ['het contract had nog een lege plek; dat is een fout in de app (gemeld als regel in het logboek)'], lek: true };
  const titel = `${x.soort === 'woninglening' ? 'Overeenkomst geldlening eigen woning' : 'Leningsovereenkomst'} ${x.nummer} ${x.gever.naam} aan ${x.nemer.naam}${x.staat === 'concept' ? ' (concept)' : ''}`;
  return { md, titel, ontbreekt: [] };
}

module.exports = { contract, bedragWoorden, woorden, datumLang, partijOntbreekt };
