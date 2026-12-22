'use strict';
// wv4948 (22-12-2026): voorlader voor toetsen met echte sqlite-bestanden: PRAGMA synchronous=OFF op elke databank die de toets opent. De toetsen
// maken honderden wegwerpdatabanken; elke commit wachtte op de schijf (fsync ± 7 ms op een drukke node), zodat pma.sh 156 s duurde op 13 s rekentijd
// en de snelle kern (120 s) elke uitrol tegenhield. Alleen voor toetsen: gebruik NODE_OPTIONS="--require <pad>". Verandert niets aan wat sqlite
// teruggeeft, alleen of het op schijf staat vóór de volgende stap.
const s = require('node:sqlite');
const Echt = s.DatabaseSync;
s.DatabaseSync = class DatabaseSync extends Echt {
  constructor(...a) { super(...a); try { this.exec('PRAGMA synchronous=OFF'); } catch (e) {} }
};
