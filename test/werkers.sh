#!/usr/bin/env bash
# Toetst werkers.js (wv1707, OVIS M4a: Ploeg-register; ontwerplijnen § 6) en de koppeling in server.js. Toetst: het register zelf
# (geen dubbele id's of workflows, soort en model altijd ingevuld, managers bestaan in managers.js), rooster uit n8n-triggerknopen
# (alle vormen die n8n nu gebruikt, uitgeschakelde knoop telt niet), kaal(), hartslagoordeel, stand (uit in n8n, geen hartslag, ergste
# oordeel telt, vaste plek zonder sessie/skill/bron, meetfout), check (ontbreekt, niet actief, hartslag zonder werker, proefrij weg),
# Ploeg.md; in server.js: dispatch, 404 zonder module, /health, RELEASE_OPTIONEEL, Dockerfile, CI-stap.
# Toetsdata verzonnen (openbare repo). Raakt niets buiten een wegwerpmap. Gebruik: bash test/werkers.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs');
process.env.POD_KLOK_MODUS = '/nonexistent/wv4617-pod-klok-modus.json';   // wv4617: toets los van de echte pod-klokstand
const W = require('./werkers.js');
const M = require('./managers.js');
let fouten = 0, goed = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fouten++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 600) + ']' : '')); }

// 1 het register
const ids = W.WERKERS.map((w) => w.id), wfs = W.WERKERS.filter((w) => w.n8n).map((w) => w.n8n).concat(W.OVERIG.map((w) => w.n8n));
toets('1a geen dubbele werker-id', new Set(ids).size === ids.length);
toets('1b geen workflow dubbel (werker of overig)', new Set(wfs).size === wfs.length, wfs.length);
toets('1c soort altijd een van de vier', W.WERKERS.every((w) => W.SOORTEN.indexOf(w.soort) >= 0));
toets('1d model altijd ingevuld', W.WERKERS.every((w) => typeof w.model === 'string' && w.model.length > 0), W.WERKERS.filter((w) => !w.model).map((w) => w.id));
toets('1e trigger n8n of pod(-tijdklok) of tikker', W.WERKERS.every((w) => ['n8n', 'pod', 'pod-tijdklok', 'tikker'].indexOf(w.trigger) >= 0));
toets('1f werker buiten n8n draagt een roostertekst', W.WERKERS.filter((w) => !w.n8n).every((w) => w.rooster));
const mids = new Set(M.MANAGERS.map((m) => m.id).concat((M.DELEN || []).map((d) => d.id)));   // wv3884: sinds wv4116 is 'ui' een deel van de Design Manager (DELEN), geen eigen manager
toets('1g manager-verwijzing bestaat in managers.js', W.WERKERS.filter((w) => w.manager).every((w) => mids.has(w.manager)));
toets('1h elke manager uit managers.js staat in het register', M.MANAGERS.every((m) => W.WERKERS.some((w) => w.manager === m.id)));
toets('1i overig is kanaal, luik of jimmy', W.OVERIG.every((w) => ['kanaal', 'luik', 'jimmy'].indexOf(w.soort) >= 0));
toets('1j workflow-id 16 tekens', wfs.every((i) => /^[A-Za-z0-9]{16}$/.test(i)));
toets('1k hartslag altijd een lijst', W.WERKERS.every((w) => Array.isArray(w.hartslag)));

// 2 rooster
const iv = (x) => W.intervalTekst(x);
toets('2a dagelijks', iv({ field: 'days', daysInterval: 1, triggerAtHour: 7, triggerAtMinute: 15 }) === 'elke dag 07:15');
toets('2b zonder field = dagen', iv({ triggerAtHour: 7 }) === 'elke dag 07:00');
toets('2c weken', iv({ field: 'weeks', weeksInterval: 1, triggerAtDay: [1], triggerAtHour: 6, triggerAtMinute: 0 }) === 'ma 06:00');
toets('2d minuten', iv({ field: 'minutes', minutesInterval: 30 }) === 'elke 30 min');
toets('2e uren met minuut', iv({ field: 'hours', hoursInterval: 1, triggerAtMinute: 35 }) === 'elk uur op :35');
toets('2f uren zonder minuut', iv({ field: 'hours', hoursInterval: 3 }) === 'elke 3 uur');
toets('2g maand', iv({ field: 'months', triggerAtHour: 5, triggerAtMinute: 30 }) === 'dag 1 van de maand 05:30');
toets('2h cron dag', iv({ field: 'cronExpression', expression: '30 8 * * 6' }) === 'za 08:30');
toets('2i cron werkdagen', iv({ field: 'cronExpression', expression: '5 7 * * 1-5' }) === 'werkdagen 07:05');
toets('2j cron minuten elk uur', iv({ field: 'cronExpression', expression: '5,20,50 * * * *' }) === 'elk uur op :05/:20/:50');
toets('2k cron meerdere uren', iv({ field: 'cronExpression', expression: '30 5,11 * * *' }) === 'elke dag 05:30, 11:30');
toets('2l onbekende cron blijft cron', iv({ field: 'cronExpression', expression: '*/15 * * * *' }) === 'cron */15 * * * *');
const wf = { id: 'Aaaaaaaaaaaaaaa1', active: true, nodes: [
  { type: 'n8n-nodes-base.scheduleTrigger', parameters: { rule: { interval: [{ field: 'days', triggerAtHour: 3, triggerAtMinute: 40 }] } } },
  { type: 'n8n-nodes-base.scheduleTrigger', disabled: true, parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 5 }] } } },
  { type: 'n8n-nodes-base.webhook', parameters: { path: 'x' } }, { type: 'n8n-nodes-base.webhook' }, { type: 'n8n-nodes-base.set' }] };
toets('2m rooster: uitgeschakelde knoop telt niet, webhook één keer', W.rooster(wf) === 'elke dag 03:40 · op afroep', W.rooster(wf));
const k = W.kaal(Object.assign({ name: 'Proef', isArchived: false }, wf));
toets('2n kaal houdt alleen triggerknopen', k.nodes.length === 4 && k.nodes.every((n) => n.type !== 'n8n-nodes-base.set') && W.rooster(k) === W.rooster(wf));
toets('2o kaal: webhook zonder parameters', k.nodes[2].parameters === undefined);

// 3 hartslagoordeel
const NU = Date.parse('2026-11-02T12:00:00Z');
toets('3a geen rij = nooit', W.oordeel(undefined, NU) === 'nooit');
toets('3b vers', W.oordeel({ laatste_ronde: '2026-11-02T11:00:00Z', drempel_min: 120 }, NU) === 'vers');
toets('3c te laat', W.oordeel({ laatste_ronde: '2026-11-02T08:00:00Z', drempel_min: 120 }, NU) === 'te_laat');
toets('3d oordeel van de RPC wint', W.oordeel({ oordeel: 'nooit', laatste_ronde: '2026-11-02T11:00:00Z' }, NU) === 'nooit');

// 4 stand en check (verzonnen: alle register-workflows actief met een rooster, behalve één; één vreemde erbij)
const n8nWerkers = W.WERKERS.filter((w) => w.n8n);
const uitW = n8nWerkers[0];
const live = n8nWerkers.filter((w) => w !== uitW).map((w) => ({ id: w.n8n, name: w.naam, active: true, nodes: wf.nodes }))
  .concat(W.OVERIG.map((w) => ({ id: w.n8n, name: w.naam, active: true, nodes: [] })))
  .concat([{ id: 'Zzzzzzzzzzzzzzz9', name: 'Proef - nieuwe stroom', active: true, nodes: [] }]);
const metHs = W.WERKERS.find((w) => w.hartslag.length >= 2 && w !== uitW);
const hs = [{ component: metHs.hartslag[0], laatste_ronde: '2026-11-02T11:00:00Z', drempel_min: 120 },
  { component: metHs.hartslag[1], laatste_ronde: '2026-11-01T01:00:00Z', drempel_min: 120 },
  { component: 'losse_component', laatste_ronde: '2026-11-02T11:00:00Z', drempel_min: 60 }, { component: 'iets-proef', laatste_ronde: null }];
const st = W.stand({ workflows: live, hartslag: hs, nu: NU });
const alle = [].concat(...W.SOORTEN.map((s) => st.groepen[s]));
toets('4a elke werker één kaart, per soort gegroepeerd', alle.length === W.WERKERS.length && W.SOORTEN.every((s) => st.groepen[s].every((x) => x.soort === s)));
const kUit = alle.find((x) => x.id === uitW.id);
toets('4b workflow niet actief = status uit', kUit.status === 'uit' && kUit.actief === false && kUit.rooster === 'staat uit in n8n', kUit);
const kHs = alle.find((x) => x.id === metHs.id);
toets('4c ergste hartslag telt (te laat)', kHs.status === 'te laat' && kHs.laatst === '2026-11-02T11:00:00.000Z', kHs);
const zonder = alle.find((x) => x.n8n && x.id !== uitW.id && !x.hartslag.length);
toets('4d zonder component = geen hartslag, rooster live', zonder.status === 'geen hartslag' && zonder.rooster === 'elke dag 03:40 · op afroep', zonder);
toets('4e component zonder rij = nog nooit', (function () { const w = alle.find((x) => x.hartslag.length && x.id !== metHs.id && x.actief); return w && w.status === 'nog nooit'; })());
toets('4f check: vreemde workflow ontbreekt', st.check.ontbreekt.length === 1 && st.check.ontbreekt[0].id === 'Zzzzzzzzzzzzzzz9', st.check.ontbreekt);
toets('4g check: werker niet actief', st.check.niet_actief.length === 1 && st.check.niet_actief[0].id === uitW.n8n);
toets('4h check: hartslag zonder werker, proefrij weg', JSON.stringify(st.check.hartslag_zonder_werker) === '["losse_component"]', st.check.hartslag_zonder_werker);
toets('4i check: telling actief', st.check.n8n_actief === live.length);
toets('4j sessie en skill buiten de vaste plek', alle.some((x) => x.sessie) && alle.some((x) => x.skill));
// wv3413 (actieplan Fable 19-11, B16): de vier nachtwachters draaien elk in een eigen sessie (n8n Prompt opstellen + Sessie wissen),
// nooit in Davids hoofdgesprek; de sessienaam staat ook in LESSEN_DOMEIN (server.js) als 'pa'.
toets('4j2 nachtwachters in een eigen sessie, niet hoofd', ['actie-bewaker', 'agenda-wachter', 'correspondentie-wachter', 'personeels-wachter'].every(function (sk) {
  const w = W.WERKERS.find((x) => x.skill === sk && x.soort === 'wachter');
  return w && w.sessie === sk;
}), W.WERKERS.filter((x) => /wachter|bewaker/.test(x.skill || '')).map((x) => x.skill + '=' + x.sessie));
const sv = W.stand({ workflows: live, hartslag: hs, nu: NU, vast: true });
const sz = W.stand({ workflows: live, hartslag: hs, nu: NU });
toets('4k wv3446: ook met de oude vaste-plekvlag sessie, skill, bron, uitkomst en id (zelfde uitvoer)', JSON.stringify(sv) === JSON.stringify(sz) && [].concat(...W.SOORTEN.map((s) => sv.groepen[s])).every((x) => 'sessie' in x && 'skill' in x && 'bron' in x));
toets('4k2 wv3446: check met namen en id\'s', sv.check.ontbreekt.length === 1 && sv.check.ontbreekt[0].naam !== '' && sv.check.ontbreekt[0].id !== '' && sv.check.n8n_actief === live.length);
const sw = W.stand({ workflows: { data: [] }, hartslag: { rijen: [] }, nu: NU });
toets('4k3 vreemde vorm (geen lijst) = niet gemeten, niet "alles uit" of "nooit"', [].concat(...W.SOORTEN.map((s) => sw.groepen[s])).every((x) => x.status !== 'uit' && x.status !== 'nog nooit') && sw.check.n8n_actief === null && sw.fout.n8n && sw.fout.hartslag);
const sf = W.stand({ workflows: null, hartslag: null, nu: NU });
const af = [].concat(...W.SOORTEN.map((s) => sf.groepen[s]));
toets('4l meetfout: rooster onleesbaar, actief onbekend, fout gemeld', af.filter((x) => x.n8n).every((x) => x.actief === null && x.rooster === 'n8n nu niet leesbaar') && sf.fout.n8n && sf.fout.hartslag);
toets('4m meetfout: hartslag onbekend, niet "nooit"', af.filter((x) => x.hartslag.length).every((x) => x.status === 'onbekend'));
toets('4n meetfout: check niet gemeten (null)', sf.check.ontbreekt === null && sf.check.hartslag_zonder_werker === null);
toets('4o overig geteld', st.overig.aantal === W.OVERIG.length);
// wv2177: bewust uit (JIMMY) = geen bevinding als hij uit staat; een gewone overig-stroom die uit staat wel
const bewust = W.OVERIG.filter((w) => w.bewust_uit), gewoon = W.OVERIG.find((w) => !w.bewust_uit);
const sb = W.stand({ workflows: live.filter((w) => !bewust.some((b) => b.n8n === w.id) && w.id !== gewoon.n8n), hartslag: hs, nu: NU });
toets('4p check: bewust uit telt niet als uit of weg, gewone overig wel', bewust.length >= 1 && !sb.check.niet_actief.some((x) => bewust.some((b) => b.n8n === x.id)) &&
  sb.check.niet_actief.some((x) => x.id === gewoon.n8n && x.overig), sb.check.niet_actief);
// wv3871: bewust_uit geldt ook voor n8n-werkers (FV2 uit sinds 21-11); een gewone n8n-werker die uit staat blijft een bevinding
const bewustN = W.WERKERS.filter((w) => w.n8n && w.bewust_uit), gewoonN = W.WERKERS.find((w) => w.n8n && !w.bewust_uit);
const sbn = W.stand({ workflows: live.filter((w) => !bewustN.some((b) => b.n8n === w.id) && w.id !== gewoonN.n8n), hartslag: hs, nu: NU });
toets('4q wv3871 check: n8n-werker bewust uit telt niet als uit, gewone n8n-werker wel', bewustN.length >= 2 && !sbn.check.niet_actief.some((x) => bewustN.some((b) => b.n8n === x.id)) &&
  sbn.check.niet_actief.some((x) => x.id === gewoonN.n8n && !x.overig), sbn.check.niet_actief);
// wv4617: pod-klok live (wv4601) = de pod start de stroom; n8n uit is dan geen bevinding en geen status 'uit'; schaduw wel
const pkW = W.WERKERS.find((w) => w.n8n && !w.bewust_uit);
const spk = W.stand({ workflows: live.filter((w) => w.id !== pkW.n8n), hartslag: hs, nu: NU, podKlok: [pkW.n8n] });
const kpk = [].concat(...Object.values(spk.groepen)).find((x) => x.id === pkW.id);
toets('4r wv4617 pod-klok live: niet uit, geen bevinding, rooster pod-klok', !spk.check.niet_actief.some((x) => x.id === pkW.n8n) && kpk.status !== 'uit' &&
  kpk.actief === true && kpk.rooster === 'pod-klok (n8n staat bewust uit)', kpk);
const spk0 = W.stand({ workflows: live.filter((w) => w.id !== pkW.n8n), hartslag: hs, nu: NU, podKlok: [] });
toets('4s wv4617 zonder pod-klok blijft n8n uit een bevinding', spk0.check.niet_actief.some((x) => x.id === pkW.n8n));

// 5 Ploeg.md
const md = W.markdown(st, '2026-11-02');
toets('5a kop en vier groepen', /^---\n/.test(md) && W.SOORTEN.every((s) => md.indexOf('## ' + { agent: 'Agents', wachter: 'Wachters', manager: 'Managers', routine: 'Routines' }[s] + ' (') >= 0));
toets('5b ontbrekende workflow in een eigen kopje', md.indexOf('## Niet in het register') >= 0 && md.indexOf('Zzzzzzzzzzzzzzz9') >= 0);
// wv4731: de Planners-tabel (3 kolommen) staat vóór de vier groepen (7 kolommen)
const mdPl = md.slice(md.indexOf('## Planners'), md.indexOf('## Agents')), mdGr = md.slice(md.indexOf('## Agents'));
toets('5c geen | in een cel breekt de tabel', mdGr.split('\n').filter((r) => /^\| /.test(r) && !/^\|---/.test(r)).every((r) => r.split(' | ').length === 7)
  && mdPl.split('\n').filter((r) => /^\| /.test(r) && !/^\|---/.test(r)).every((r) => r.split(' | ').length === 3));
toets('5d wv4731 Planners-sectie vóór de groepen, met stand per manier', md.indexOf('## Planners: wat wanneer draait') > 0 && md.indexOf('## Planners') < md.indexOf('## Agents')
  && /\*\*Stand:\*\* \d+ n8n-rooster, \d+ pod-klok, \d+ pod-code, \d+ werkvoorraad-reeks/.test(md));
toets('5e wv4731 manier per werker', W.manierVan({ trigger: 'tikker', id: 'x' }) === 'werkvoorraad' && W.manierVan({ trigger: 'tikker', id: 'agents' }) === null
  && W.manierVan({ trigger: 'pod-tijdklok' }) === 'pod' && W.manierVan({ trigger: 'n8n', rooster: 'pod-klok (n8n staat bewust uit)', actief: true }) === 'pod-klok'
  && W.manierVan({ trigger: 'n8n', rooster: 'op afroep', actief: true }) === null && W.manierVan({ trigger: 'n8n', rooster: 'elke dag 04:45', actief: true }) === 'n8n'
  && W.manierVan({ trigger: 'n8n', rooster: 'elke dag 04:45', actief: false }) === null);
toets('5f wv4731 klokken alleen bij pod-werkers, reeks alleen bij de tikker', W.WERKERS.filter((w) => w.klokken).every((w) => !w.n8n)
  && W.WERKERS.filter((w) => w.reeks).every((w) => w.trigger === 'tikker') && Object.keys(W.KLOK_INTERN).length > 0);
toets('5d tijd in Nederlandse tijd', md.indexOf('2-11 12:00') >= 0 || md.indexOf('2-11, 12:00') >= 0, md.split('\n').find((r) => r.indexOf(kHs.naam) >= 0));

// 6 koppeling in server.js, image en CI
const s = require(require('path').resolve('test/server-bron.js')).plat();
toets('6a dispatch GET /app/werkers', /route === 'GET \/app\/werkers'\) return typeof appWerkers === 'function'/.test(s));
toets('6b 404 zonder module', /if \(!WERKERS_MOD\) return appWeiger\(res, 404/.test(s));
toets('6c /health werkers', /werkers: typeof werkersInfo === 'function'/.test(s));
toets('6d alleen actieve workflows, 25 per pagina, kaal in de buffer', s.indexOf("'/workflows?limit=25&active=true&excludePinnedData=true'") >= 0 && s.indexOf('WERKERS_MOD.kaal(w)') >= 0);
toets('6d2 één lezing tegelijk (gedeelde promise), vreemde vorm = fout', /werkersN8nBezig = werkersWorkflowsLees\(\)\.finally/.test(s) && /if \(!j \|\| !Array\.isArray\(j\.data\)\) throw/.test(s));
const wsrc = fs.readFileSync('werkers.js', 'utf8');
toets('6j CLI schrijft alleen via vault-veilig.js uit de release', /require\(path\.join\(__dirname, 'vault-veilig\.js'\)\)/.test(wsrc) && !/writeFileSync\(tmp/.test(wsrc) && !/mk-scripts\/veilig/.test(wsrc));
toets('6k CLI: hartslag via mk_hartslag_stand (één definitie)', /from public\.mk_hartslag_stand\(\)/.test(wsrc));
toets('6e schakelaars doorgegeven, geen vaste-plekvlag meer (wv3446)', /WERKERS_MOD\.stand\(\{ workflows: wf, hartslag: hs, schakelaars: sk \}\)/.test(s));
toets('6f stil in het auditlog', /appWerkers[\s\S]{0,1600}res\._app\.stil = true/.test(s));
const u = fs.readFileSync('uitrol.sh', 'utf8');
toets('6g RELEASE_OPTIONEEL', /RELEASE_OPTIONEEL="[^"]*\bwerkers\.js\b/.test(u));
toets('6h Dockerfile', /COPY werkers\.js \/app\/release-bootstrap\/werkers\.js/.test(fs.readFileSync('Dockerfile', 'utf8')));
toets('6i CI-stap', /bash test\/werkers\.sh/.test(fs.readFileSync('.github/workflows/build.yml', 'utf8')));

// 7 schakelaar (wv1733, OVIS M4b)
const uitzetbaar = W.WERKERS.find((w) => w.n8n && w.uitzetbaar !== false), nietUit = W.WERKERS.find((w) => w.n8n && w.uitzetbaar === false), pod = W.WERKERS.find((w) => !w.n8n);
const sk = W.schakelKeuze;
toets('7a uit: uitzetbaar, zonder vingerafdruk', JSON.stringify(sk(uitzetbaar, 'uit', null)) === JSON.stringify({ actie: 'uit', vers: false }));
toets('7b uit: niet-uitzetbaar geweigerd', sk(nietUit, 'uit', null).status === 409);
toets('7c pauze: alleen niet-uitzetbaar, met vingerafdruk', sk(nietUit, 'pauze', null).vers === true && sk(uitzetbaar, 'pauze', null).status === 409);
toets('7d aan: alleen met rij, met vingerafdruk; zonder rij = al aan', sk(uitzetbaar, 'aan', { stand: 'uit' }).vers === true && sk(uitzetbaar, 'aan', null).al === true);
toets('7e pod-werker: schakelaar volgt', sk(pod, 'uit', null).status === 409);
toets('7f onbekend en ongeldig', sk(null, 'uit', null).status === 404 && sk(uitzetbaar, 'weg', null).status === 400 && sk(uitzetbaar, 'archiveer', null).status === 400);
toets('7g al uit = al; pauze op uit = eerst aan', sk(uitzetbaar, 'uit', { stand: 'uit' }).al === true && sk(nietUit, 'pauze', { stand: 'uit' }).status === 409);
const live7 = live.filter((w) => w.id !== nietUit.n8n && w.id !== uitzetbaar.n8n);
const rij = [{ werker: uitzetbaar.id, stand: 'uit', geldig: true, verlopen: false, sinds: '2026-11-02T10:00:00Z' },
  { werker: nietUit.id, stand: 'pauze', geldig: true, verlopen: true, tot: '2026-11-02T11:50:00Z' }];
const s7 = W.stand({ workflows: live7, hartslag: hs, schakelaars: rij, nu: NU });
const a7 = [].concat(...W.SOORTEN.map((x) => s7.groepen[x]));
const ku = a7.find((x) => x.id === uitzetbaar.id), kn = a7.find((x) => x.id === nietUit.id);
toets('7h kaart: uit door David, knop aan', ku.status === 'uit door David' && JSON.stringify(ku.kan) === '["aan"]' && ku.schakelaar.stand === 'uit', ku);
toets('7i kaart: verlopen pauze zichtbaar', kn.status === 'pauze voorbij, nog uit' && JSON.stringify(kn.kan) === '["aan"]', kn);
toets('7j check: uit door David is geen bevinding, verlopen pauze wel', !s7.check.niet_actief.some((x) => x.id === uitzetbaar.n8n) && s7.check.niet_actief.some((x) => x.id === nietUit.n8n));
toets('7k knoppen: uitzetbaar uit, anders pauze, pod-werker geen; wv3446: de oude vaste-plekvlag verandert niets', a7.find((x) => x.n8n && x.id !== uitzetbaar.id && x.uitzetbaar && x.actief).kan[0] === 'uit' &&
  a7.find((x) => x.id === pod.id).kan.length === 0 && [].concat(...W.SOORTEN.map((x) => W.stand({ workflows: live7, hartslag: hs, schakelaars: rij, nu: NU, vast: true }).groepen[x])).some((x) => x.kan.length > 0));
const s7z = W.stand({ workflows: live.concat([{ id: uitzetbaar.n8n, name: 'x', active: true, nodes: [] }]), hartslag: hs, schakelaars: [{ werker: uitzetbaar.id, stand: 'uit', geldig: true }], nu: NU });
const kz = [].concat(...W.SOORTEN.map((x) => s7z.groepen[x])).find((x) => x.id === uitzetbaar.id);
toets('7q uit-rij maar n8n actief: rij telt niet (Opus Z2)', kz.status !== 'uit door David' && kz.schakelaar === null && JSON.stringify(kz.kan) === '["uit"]', kz);
const kgeen = [].concat(...W.SOORTEN.map((x) => W.stand({ workflows: live7, hartslag: hs, schakelaars: [], nu: NU }).groepen[x])).find((x) => x.id === uitzetbaar.id);
toets('7r zonder rij al uit in n8n: geen knop (Opus KAN-4)', kgeen.status === 'uit' && kgeen.kan.length === 0, kgeen);
toets('7s beveiliging, foutteller en Locatie alleen pauze (Opus M4)', ['n8n-I33oOyrHzUdK1hSM', 'n8n-FyzsteLHpvRHhrdk', 'n8n-1w4T7mdQ1NqYSxJP', 'n8n-Oo1wBLEJJYpua3UP', 'n8n-2vnKvuZ4Cu3SEcNJ'].every((i) => W.PER_ID[i].uitzetbaar === false));
toets('7t server: concept klaar = weigeren, time-out = opnieuw lezen, slot per werker, bericht bij mislukte pauze',
  /wf\.versionId !== wf\.activeVersionId\) return appWeiger\(res, 409/.test(s) && /nog\.active !== false/.test(s) && /werkersSchakelBezig\.has\(id\)/.test(s) && /w\.uitzetbaar === false && typeof appTelegram === 'function'/.test(s));
const s7f = W.stand({ workflows: live7, hartslag: hs, schakelaars: null, nu: NU });
toets('7l schakelaarstand onleesbaar: geen knoppen, fout gemeld', [].concat(...W.SOORTEN.map((x) => s7f.groepen[x])).every((x) => x.kan.length === 0) && !!s7f.fout.schakelaar);
toets('7m server: route, vingerafdruk pas na de keuzeregels, één per schakeling, nooit archiveren',
  /route === 'POST \/app\/werkers\/schakel'\) return typeof appWerkerSchakel/.test(s) && /schakelKeuze\(w, actie, sk\)[\s\S]{0,900}const versEis = k\.vers \|\| \(a && a\.soort === 'vast'\);[^\n]*\n\s*if \(versEis && !appVersOk\(a, s\)\)/.test(s) &&
  /if \(versEis\) s\.vers_tot = 0/.test(s) && !/\/archive|DELETE', '\/workflows/.test(s.slice(s.indexOf('wv1733 (OVIS M4b): schakelaar per werker'), s.indexOf('werkersPauzeTik(); }, 2'))));
toets('7n server: aanzetten alleen als de gepubliceerde versie gelijk is', /wf\.versionId !== sk\.versie/.test(s) && /p_versie: String\(wf\.activeVersionId\)/.test(s));
toets('7o server: rij eerst, mislukt deactiveren = rij weg', /mk_schakelaar_zet[\s\S]{0,900}\/deactivate'\); \}\s*catch[\s\S]{0,900}mk_schakelaar_wis/.test(s));
toets('7p server: wv2547 vaste plek mag schakelen (verse vingerafdruk), alleen dicht met APP_VAST_BEHEER_DICHT; knoppen niet meer weg', /appWerkerSchakel[\s\S]{0,300}if \(appVastBeheerDicht\(a\)\) return appWeiger\(res, 403/.test(s) && /'POST \/app\/werkers\/schakel'\]\);/.test(s) && /if \(appVastBeheerDicht\(a\)\) Object\.keys\(uit\.groepen/.test(s) && !/if \(a && a\.soort === 'vast'\) Object\.keys\(uit\.groepen/.test(s) && /^const APP_VAST_BEHEER_DICHT = false;/m.test(s));
const vm = require('vm');
// wv2547: schakelmatrix appBeheerVanafVast — de agenda volgt alleen APP_VAST_AGENDA_DICHT (review ZOU 1), de rest alleen APP_VAST_BEHEER_DICHT,
// zichzelf intrekken mag altijd, een meereizend apparaat nooit geweigerd
{
  const g = (re) => re.exec(s)[0];
  const code = g(/^const APP_VAST_AGENDA_DICHT = [^\n]*\n/m) + g(/^const APP_VAST_BEHEER_DICHT = [^\n]*\n/m) + g(/^const APP_BEHEER_ROUTES = new Set\([\s\S]*?\]\);/m) + '\n' + g(/^function appBeheerVanafVast[\s\S]*?\n\}\n/m);
  const uit = [];
  for (const [ag, bh] of [[false, false], [true, false], [false, true], [true, true]]) {
    const c = code.replace('APP_VAST_AGENDA_DICHT = false', 'APP_VAST_AGENDA_DICHT = ' + ag).replace('APP_VAST_BEHEER_DICHT = false', 'APP_VAST_BEHEER_DICHT = ' + bh);
    const cx = {}; vm.createContext(cx); vm.runInContext(c + ';globalThis.f = appBeheerVanafVast', cx);
    const v = { soort: 'vast', id: 'x' };
    uit.push([cx.f('POST /app/agenda', v, {}), cx.f('POST /app/modellen', v, {}), cx.f('POST /app/facturen/leverancier/verzendwijze', v, {}), cx.f('POST /app/apparaat/intrekken', v, { id: 'x' }), cx.f('POST /app/modellen', { soort: 'reist' }, {})].join(','));
  }
  toets('7z server: wv2547 schakelmatrix (agenda los van beheer; zelf intrekken en meereizend altijd)', JSON.stringify(uit) === JSON.stringify(['false,false,false,false,false', 'true,false,false,false,false', 'false,true,true,false,false', 'true,true,true,false,false']), JSON.stringify(uit));
}

console.log('\n' + goed + ' groen, ' + fouten + ' rood');
process.exit(fouten ? 1 : 0);
JS
