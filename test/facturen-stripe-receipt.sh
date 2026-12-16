#!/usr/bin/env bash
# David 16-12-2026: Stripe-mail met Invoice + Receipt → alleen de Invoice aanbieden. Synthetisch. Gebruik: bash test/facturen-stripe-receipt.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --test --test-reporter=spec test/facturen-stripe-receipt.test.js
