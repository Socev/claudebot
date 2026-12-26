// Naar het luik: alleen het antwoord. In de meeloopstand leest niemand dit.
const s = $input.first().json;
return [{ json: s.antwoord || { fout: s.actie + ' mislukt: geen antwoord van Googles mailtoegang', weg: 'google' } }];
