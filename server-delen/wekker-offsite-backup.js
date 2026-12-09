'use strict';
// server-delen/wekker-offsite-backup.js — uit server.js geknipt (regels 29130–29318 van f6bf0bb) met tools/knip-deel.js (wv4733, C1g).
// Het knipsel hieronder is ongewijzigd; alleen kop en staart zijn nieuw. Werkt dit deel met iets nieuws uit server.js, zet de naam dan in
// de kop (en in het S-object in server.js): node tools/knip-deel.js --toets zegt welke. Patroon en regels: server-delen/LEESMIJ.md.
module.exports = function maak(S) {
  const __dirname = S.podMap, require = S.require;   // paden en require zoals in server.js
  const { KILL_GRACE_MS, ROL_BESTAND, ROL_KANT, fs, logError, rol, rolPrimair, schrijfLog, serverPad, serverProefDeel, spawn, velden } = S;
  // via S.<naam> (verandert of bestaat pas later in server.js): nu
// ── wekker voor de offsite-backup ───────────────────────────────────────────
// Waarom dit bestaat: /opt/data/bin/vault-offsite.sh bestaat en werkt, maar
// NIETS riep het periodiek aan. Er is geen cron in deze container en run.sh
// maakt alleen lokale snapshots (vault_snapshot_indien_nodig). De offsite-kopie
// hing dus aan een handmatige aanroep. Deze wekker geeft hem een hartslag.
//
// Het script is zelf idempotent (eigen dagstempel, uur-backoff en een eigen
// niet-blokkerende flock), dus vaker tikken dan eens per dag is veilig: een
// overbodige tik is een no-op. Daarom mag het interval kort zijn.
const OFFSITE_INTERVAL_MIN = parseInt(process.env.OFFSITE_INTERVAL_MIN || '30', 10);
const OFFSITE_START_DELAY_MIN = parseInt(process.env.OFFSITE_START_DELAY_MIN || '5', 10);
const OFFSITE_TIMEOUT_MIN = parseInt(process.env.OFFSITE_TIMEOUT_MIN || '15', 10);
const OFFSITE_SCRIPT = serverPad('offsite_script', process.env.OFFSITE_SCRIPT, '/opt/data/bin/vault-offsite.sh', serverProefDeel('vault-offsite.sh'));
const OFFSITE_BACKUP_LOG = serverPad('offsite_log', process.env.OFFSITE_BACKUP_LOG, '/opt/data/bin/backup.log', serverProefDeel('backup.log'));

const offsite = {
  // `actief` heeft een verwarrende geschiedenis: het betekent 'er draait op dit
  // moment een ronde', maar het LEEST als 'de wekker staat aan'. Een wachter die
  // erop afgaat, meldt een storing zodra een tik wordt overgeslagen. Het veld
  // blijft staan met precies zijn oude gedrag, maar WACHTERS MOETEN
  // `wekker_aan` GEBRUIKEN, en `ronde_bezig` voor 'draait er nu iets'.
  actief: false, reden_uit: null, bezig: false, kind: null,
  // wekker_gepland: de timer is ingepland en de grendel staat niet aan. Blijft
  // true tijdens de startvertraging en tussen twee rondes door.
  wekker_gepland: false,
  // startvertraging_tot: tot dit moment hoort er nog niets gedraaid te hebben.
  // Zonder dit veld is 'nog nooit gedraaid' niet te onderscheiden van 'stuk'.
  startvertraging_tot: null,
  // De reden van de laatste OVERGESLAGEN tik. Hoort niet in reden_uit: een
  // overgeslagen tik betekent niet dat de wekker uit staat.
  laatste_overslag_reden: null,
  laatste_start: null, laatste_einde: null, laatste_duur_s: null,
  // overgeslagen_geheugen is vervallen met de capaciteitspoort (26-8-2026):
  // zonder de geheugenmeting kon die teller nooit meer oplopen, en een veld dat
  // altijd 0 meldt leest als 'nooit overgeslagen' in plaats van 'wordt niet
  // gemeten'.
  laatste_afloop: null, overgeslagen_bezig: 0,
  script_gemeld: false
};

// Grendel tegen twee aanroepers. Zodra run.sh de offsite-ronde zelf doet,
// exporteert het OFFSITE_DOOR_RUNSH en zet deze timer zichzelf uit. Twee
// aanroepers zouden elkaar niet stukmaken (het script heeft een eigen flock),
// maar wel een verwarrend dubbel spoor in backup.log achterlaten.
// Een opmerking in commentaar is geen grendel; deze drie regels wel.
function offsiteDoorRunsh() {
  return process.env.OFFSITE_DOOR_RUNSH !== undefined && process.env.OFFSITE_DOOR_RUNSH !== null;
}

function offsiteKlaarVoorTik() {
  if (offsiteDoorRunsh()) return 'run.sh neemt over (OFFSITE_DOOR_RUNSH)';
  if (!rolPrimair()) return 'passief (' + rol.reden + ')';
  if (offsite.bezig) { offsite.overgeslagen_bezig++; return 'vorige ronde loopt nog'; }
  // accessSync met X_OK: bestaan is niet genoeg, spawn van een niet-uitvoerbaar
  // bestand faalt pas op EACCES en dat is een nodeloze foutregel per tik.
  try {
    fs.accessSync(OFFSITE_SCRIPT, fs.constants.X_OK);
  } catch (e) {
    if (!offsite.script_gemeld) {
      offsite.script_gemeld = true;
      schrijfLog(S.nu() + ' offsite ' + velden({ besluit: 'uit', reden: 'script ontbreekt of niet uitvoerbaar', code: e.code }));
    }
    return 'script ontbreekt of is niet uitvoerbaar';
  }
  // Hier stond een vierde afbreekgrond: overslaan als er te weinig geheugen
  // vrij was. Die leunde op leesGeheugen() uit de capaciteitspoort, en die is
  // teruggedraaid (26-8-2026, besluit David): de OOM-kills kwamen doordat de pod
  // maar 4 GiB had, niet doordat er te veel werk binnenkwam. Met 16 GiB is een
  // mechanisme dat werk kan weigeren geen bescherming meer maar een extra
  // foutbron. De wekker tikt dus voortaan ongeacht het geheugen.
  return null;
}

function offsiteTik() {
  const beletsel = offsiteKlaarVoorTik();
  if (beletsel) {
    offsite.actief = false;              // oude betekenis, bewust ongewijzigd
    offsite.laatste_overslag_reden = beletsel;
    // reden_uit blijft voorbehouden aan de ECHTE uit-redenen. Alleen de grendel
    // zet de wekker daadwerkelijk stil; 'vorige ronde loopt nog' of 'te weinig
    // geheugen' is een overgeslagen tik, geen uitgeschakelde wekker.
    if (offsiteDoorRunsh()) {
      offsite.wekker_gepland = false;
      offsite.reden_uit = beletsel;
    }
    return;
  }
  offsite.actief = true;
  offsite.laatste_overslag_reden = null;

  let kind;
  try {
    // detached: eigen procesgroep, nodig om straks de HELE groep te kunnen
    // doden. unref() wordt bewust NIET aangeroepen - het handvat is nodig voor
    // de timeout, en unref plus een timeout is technisch tegenstrijdig.
    // stdio 'ignore': het script schrijft zelf naar backup.log; zouden we pipes
    // openen zonder te lezen, dan groeit de uitvoer in de Node-heap.
    // kant en rolbestand mee: de offsite-naam krijgt de kant, en het script toetst de rol zelf nog eens.
    kind = spawn(OFFSITE_SCRIPT, [], { detached: true, stdio: 'ignore',
      env: Object.assign({}, process.env, { SOCEV_KANT: ROL_KANT, ROL_BESTAND: ROL_BESTAND }) });
  } catch (e) {
    offsite.laatste_afloop = 'spawnfout';
    logError('offsite-spawn', e);
    return;
  }
  offsite.bezig = true;
  offsite.kind = kind;
  offsite.laatste_start = Date.now();
  offsite.laatste_einde = null;

  let gedood = false;
  const klok = setTimeout(function () {
    gedood = true;
    // De PROCESGROEP, niet het kind: vault-offsite.sh start rclone, en
    // kind.kill() zou die kleinkinderen laten leven. Zelfde patroon als
    // killGroup() in processJob.
    try { process.kill(-kind.pid, 'SIGTERM'); } catch (e) { try { kind.kill('SIGTERM'); } catch (e2) {} }
    setTimeout(function () {
      try { process.kill(-kind.pid, 'SIGKILL'); } catch (e) { try { kind.kill('SIGKILL'); } catch (e2) {} }
    }, KILL_GRACE_MS);
  }, OFFSITE_TIMEOUT_MIN * 60 * 1000);

  kind.on('error', function (e) {
    clearTimeout(klok);
    offsite.bezig = false; offsite.kind = null;
    offsite.laatste_afloop = 'spawnfout';
    offsite.laatste_einde = Date.now();
    logError('offsite-kind', e);
  });

  // Op 'exit', niet op 'close': met stdio 'ignore' zijn er geen pipes, en zo
  // blijft de bezig-vlag niet hangen aan een kleinkind dat nog leeft.
  kind.on('exit', function (code) {
    clearTimeout(klok);
    offsite.bezig = false; offsite.kind = null;
    offsite.laatste_einde = Date.now();
    offsite.laatste_duur_s = Math.round((offsite.laatste_einde - offsite.laatste_start) / 1000);
    // De exitcode wordt genegeerd: het script bepaalt zelf of een ronde nodig
    // was en meldt zijn eigen fouten in backup.log. Wel vastgelegd.
    offsite.laatste_afloop = gedood ? 'timeout' : 'klaar';
    schrijfLog(S.nu() + ' offsite ' + velden({ afloop: offsite.laatste_afloop, duur_s: offsite.laatste_duur_s, code: code }));
  });
}

function offsiteInfo() {
  const info = {
    // Voor wachters: wekker_aan en ronde_bezig. `actief` staat er alleen nog
    // voor wie het oude veld al leest — zie de opmerking bij `const offsite`.
    wekker_aan: offsite.wekker_gepland,
    ronde_bezig: offsite.bezig,
    startvertraging_tot_iso: offsite.startvertraging_tot
      ? new Date(offsite.startvertraging_tot).toISOString() : null,
    laatste_overslag_reden: offsite.laatste_overslag_reden,
    actief: offsite.actief, reden_uit: offsite.reden_uit,
    interval_min: OFFSITE_INTERVAL_MIN,
    laatste_start_iso: offsite.laatste_start ? new Date(offsite.laatste_start).toISOString() : null,
    laatste_einde_iso: offsite.laatste_einde ? new Date(offsite.laatste_einde).toISOString() : null,
    laatste_duur_s: offsite.laatste_duur_s,
    laatste_afloop: offsite.laatste_afloop,
    overgeslagen_bezig: offsite.overgeslagen_bezig,
    backup_log_minuten_stil: null
  };
  // Uit de MTIME, net als syncInfo. De INHOUD wordt bewust niet geparsed: dat
  // zou server.js koppelen aan de bewoordingen van het backupscript.
  try {
    const st = fs.statSync(OFFSITE_BACKUP_LOG);
    info.backup_log_minuten_stil = Math.round((Date.now() - st.mtimeMs) / 60000);
  } catch (e) {}
  return info;
}

// Eerste tik PAS na de startvertraging, niet op t=0. Zonder die vertraging zou
// een herstartlus het script elke 40 seconden opnieuw starten en afkappen.
if (OFFSITE_INTERVAL_MIN > 0 && !offsiteDoorRunsh()) {
  // Vanaf hier staat de wekker aan, ook al draait er nog niets: de eerste tik
  // komt pas na de startvertraging. Een wachter ziet dat aan wekker_aan plus
  // startvertraging_tot_iso, en hoeft dus niet te raden of hij stuk is.
  offsite.wekker_gepland = true;
  offsite.startvertraging_tot = Date.now() + OFFSITE_START_DELAY_MIN * 60 * 1000;
  setTimeout(function () {
    offsite.startvertraging_tot = null;
    offsiteTik();
    setInterval(offsiteTik, OFFSITE_INTERVAL_MIN * 60 * 1000);
  }, OFFSITE_START_DELAY_MIN * 60 * 1000);
} else {
  offsite.reden_uit = offsiteDoorRunsh()
    ? 'run.sh neemt over (OFFSITE_DOOR_RUNSH)'
    : 'uitgezet (OFFSITE_INTERVAL_MIN=0)';
}
  return { offsiteInfo };
};
