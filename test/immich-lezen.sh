#!/bin/bash
# wv4859: /smal/immich (Socev leest foto's) met nep-Immich; zie test/immich-lezen.test.js
cd "$(dirname "$0")/.." && node --test test/immich-lezen.test.js
