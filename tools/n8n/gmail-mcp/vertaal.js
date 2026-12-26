// Googles antwoord naar de vorm van het lees-luik. Een fout staat in result.isError (HTTP 200) of in de HTTP-status; {} zonder threads = nul treffers.
const s = JSON.parse(JSON.stringify($('Weeg').first(0, $runIndex).json));
const TZ = 'Europe/Amsterdam', LIMIET = /rate limit|too many|quota|resource.?exhausted/i;
const ant = $input.all().map(x => x.json || {});
const lees = (r) => {
  if (!r || r.error || !r.statusCode) { const t = String((r && r.error && (r.error.message || r.error)) || 'geen antwoord').slice(0, 200); return { http: 0, fout: t, toegang: /invalid_grant|refresh|credential|unauthori[sz]ed/i.test(t) }; }
  const http = Number(r.statusCode); let b = r.data !== undefined ? r.data : r.body;
  if (typeof b === 'string') { const d = b.split('\n').filter(x => x.startsWith('data:')).map(x => x.slice(5).trim()); try { b = JSON.parse(d.length ? d[d.length - 1] : b); } catch (e) { b = null; } }
  const res = b && b.result, t = String((res && res.isError && ((res.content || [])[0] || {}).text) || (b && b.error && b.error.message) || '').slice(0, 200);
  if (http !== 200 || !res || res.isError || (b && b.error)) return { http, fout: t || (http === 200 ? 'onleesbaar antwoord' : 'HTTP ' + http), druk: http === 429 || LIMIET.test(t), dagop: /per day|daily/i.test(t), toegang: http === 401 || /invalid (token|authentication)|insufficient/i.test(t) };
  return { http, data: res.structuredContent && typeof res.structuredContent === 'object' ? res.structuredContent : {} };
};
const rs = s.vragen.map((v, i) => lees(ant[i])), r = rs[0];
s.ms += Date.now() - $('Vragen').first(0, $runIndex).json.begin;
s.http = r.http; s.terug = s.vragen.reduce((n, v, i) => n + (rs[i].http > 0 && rs[i].http !== 200 ? v.kost[0] : 0), 0);   // alleen een echte weigering telt bij Google niet mee; bij een time-out weten we het niet (review Codex MOET 1)
s.uitkomst = r.fout ? (r.druk ? 'google druk' : r.toegang ? 'geen toegang' : 'fout') : 'goed'; s.google_fout = r.fout || '';
const namen = (m) => new Map((m.addressDisplayNames || []).map(a => [String(a.emailAddress || '').toLowerCase(), String(a.displayName || '')]));
const adr = (m, l) => { const n = namen(m); return (Array.isArray(l) ? l : l ? [l] : []).map(a => { const d = n.get(String(a).toLowerCase()); return d ? (/[",;<>@]/.test(d) ? '"' + d.replace(/["\\]/g, '\\$&') + '"' : d) + ' <' + a + '>' : String(a); }).join(', '); };
const tijd = (m) => { const ms = Number(m.internalDate) || Date.parse(m.date || ''); return Number.isFinite(ms) ? ms : 0; };
const dat = (m) => { const ms = tijd(m); if (!ms) return { datum: '', datum_lokaal: '', dag_lokaal: '' }; const utc = new Date(ms).toISOString(), l = DateTime.fromISO(utc, { zone: 'utc' }).setZone(TZ).toISO({ suppressMilliseconds: true }); return { datum: utc, datum_lokaal: l, dag_lokaal: l.slice(0, 10) }; };
const plat = (t) => String(t || '').replace(/&#(\d{1,6});/g, (x, n) => { try { return String.fromCodePoint(Number(n)); } catch (e) { return x; } }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const lab = new Map(((rs[1] && rs[1].data && rs[1].data.labels) || []).map(l => [String(l.labelId), String(l.name || l.labelId)]));
const labels = (l) => { const h = new Set((l || []).map(String)); return [...lab].filter(([id]) => h.delete(id)).map(([, n]) => n).concat([...h]); };
const kop = (m, id) => ({ id: String(id || m.id || ''), thread_id: String(m.threadId || ''), ...dat(m), van: adr(m, m.sender), aan: adr(m, m.toRecipients), cc: adr(m, m.ccRecipients), bcc: adr(m, m.bccRecipients), antwoord_aan: '', onderwerp: String(m.subject || '') });
const rij = (m, id) => ({ ...kop(m, id), snippet: plat(m.snippet || String(m.plaintextBody || '').replace(/\s+/g, ' ').trim()).slice(0, 250), labels: labels(m.labelIds) });
const brief = (m, id) => { const t = String(m.plaintextBody || '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n'); return { ...kop(m, id), tekst: t.slice(0, 12000), tekst_afgekapt: t.length > 12000 }; };
const mis = (t) => r.druk ? { druk: true, wacht_s: 60, fout: 'Gmail is even druk (Google: ' + t + '); dit is niet "niets gevonden"', melding: 'Gmail is even druk; over een minuut opnieuw' + (r.dagop ? ' (of pas na 09:00: Google noemt een dagelijkse grens)' : '') }
  : { fout: s.actie + ' mislukt: ' + (r.toegang ? 'Googles mailtoegang werkt niet (' + t + ')' : t), melding: 'fout bij Googles mailtoegang: ' + t, ...(r.toegang ? { toegang_weg: true } : {}) };
// Google geeft hele gesprekken, dus ook mails die zelf niet aan de vraag voldoen. Eruit gaat alleen wat zeker niet klopt met een los verplicht
// stuk van de vraag; bij OR, haakjes, accolades of een min-teken blijft alles staan.
const eisen = () => {
  const q = s.query; if (/[(){}]|\bOR\b|\bAROUND\b/.test(q)) return [];
  const gl = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), uit = [], DAG = 86400000;
  const middernacht = (v) => { const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(v); return m ? DateTime.fromISO([m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-'), { zone: TZ }).toMillis() : /^\d{9,10}$/.test(v) ? Number(v) * 1000 : NaN; };
  const duur = (v) => { const m = /^(\d{1,4})([dmy])$/i.exec(v); return m ? Number(m[1]) * { d: 1, m: 31, y: 366 }[m[2].toLowerCase()] * DAG : NaN; };
  for (const m of q.matchAll(/(?:^|\s)([a-z_]+):("[^"]*"|\S+)/gi)) {
    const op = m[1].toLowerCase(), v = m[2].replace(/"/g, ''), t = middernacht(v), d = duur(v);
    if (op === 'from' && v.toLowerCase() === 'me') uit.push(x => (x.labelIds || []).includes('SENT'));
    else if (op === 'from' && v) { const w = gl(v).split(/[^a-z0-9]+/).filter(Boolean); uit.push(x => { const h = gl(adr(x, x.sender)); return w.every(y => h.includes(y)); }); }
    else if (op === 'to' && v && v.toLowerCase() !== 'me') { const w = gl(v).split(/[^a-z0-9]+/).filter(Boolean); uit.push(x => { const h = gl([x.toRecipients, x.ccRecipients, x.bccRecipients].map(l => adr(x, l)).join(' ')); return w.every(y => h.includes(y)); }); }
    else if (op === 'label') { const k = (t) => gl(t).replace(/[\s/]+/g, '-'), id = [...lab].find(([, n]) => k(n) === k(v)); if (id) uit.push(x => (x.labelIds || []).map(String).includes(id[0])); }
    else if (op === 'in' && /^(inbox|sent)$/i.test(v)) uit.push(x => (x.labelIds || []).includes(v.toUpperCase()));
    else if (op === 'is' && /^unread$/i.test(v)) uit.push(x => (x.labelIds || []).includes('UNREAD'));
    else if ((op === 'after' || op === 'newer') && t) uit.push(x => tijd(x) >= t - DAG); else if ((op === 'before' || op === 'older') && t) uit.push(x => tijd(x) < t + DAG);   // een dag speling: Google rekent niet in onze tijdzone
    else if (op === 'newer_than' && d) uit.push(x => tijd(x) >= Date.now() - d - DAG);
  }
  return uit;
};
const naar = (naam, args, kost) => ({ naam, args, kost }), klaar = (a) => { s.antwoord = { ...a, weg: 'google' }; s.vragen = []; };
s.meting = s.meting || {};
const naam = s.vragen[0].naam, CONCEPT = /because it's a draft/i.test(r.fout || '');
if (naam === 'search_threads' || (naam === 'list_drafts' && s.actie === 'mail_zoeken')) {
  if (r.fout) klaar({ query: s.query, ...mis(r.fout) });
  else {
    const concept = naam === 'list_drafts', th = concept ? [] : (r.data.threads || []), cr = concept ? r : rs[2], cs = ((cr && cr.data && cr.data.drafts) || []).map(d => ({ ...d, id: d.messageId })), alle = concept ? cs : th.flatMap(t => (t.messages || []).map(m => ({ ...m, threadId: m.threadId || t.id }))).concat(cs);
    const e = concept ? [] : eisen(), over = alle.filter(m => e.every(f => f(m))), mails = (over.length ? over : alle).sort((a, b) => tijd(b) - tijd(a)).slice(0, s.max).map(m => rij(m));
    const kort = th.filter(t => Number(t.messageCount) > (t.messages || []).length).map(t => ({ thread_id: String(t.id), mails: Number(t.messageCount), getoond: (t.messages || []).length }));
    s.alle = alle.map(m => String(m.id)); s.meting.onvolledig = kort.length;
    klaar({ query: s.query, aantal: mails.length, mails, niet_gegeven: ['antwoord_aan'],
      let_op: concept ? undefined : 'Google zoekt hele gesprekken, zonder ' + (rs[2] && !rs[2].fout ? '' : 'concepten en ') + 'spam: er kan een mail tussen staan die zelf niet aan de vraag voldoet',
      ...(kort.length ? { onvolledige_gesprekken: kort } : {}), ...(r.data.omittedContent ? { weggelaten_door_google: r.data.omittedContent } : {}) });
  }
} else if (naam === 'get_message') {
  if (CONCEPT) s.vragen = [naar('list_drafts', { pageSize: 50 }, [10, 600])];   // een concept heeft bij Google een eigen nummer: eerst opzoeken
  else if (r.fout) klaar(mis(r.fout));
  else if (String(r.data.id || '') !== s.id) klaar({ fout: 'mail_lezen mislukt: andere mail terug' });
  else klaar({ ...brief(r.data), niet_gegeven: ['antwoord_aan'] });
} else if (naam === 'list_drafts') {
  const d = r.fout ? null : (r.data.drafts || []).find(x => String(x.messageId) === s.id);
  if (d) s.vragen = [naar('get_draft', { draftId: String(d.id), messageFormat: 'PLAIN_TEXT' }, [1, 60])];
  else klaar(mis(r.fout || 'dit concept staat niet bij de nieuwste 50 concepten'));
} else if (naam === 'get_draft') klaar(r.fout ? mis(r.fout) : { ...brief(r.data, r.data.messageId), niet_gegeven: ['antwoord_aan'] });
else {   // get_thread
  if (/because it's a draft/i.test(r.fout || '')) klaar({ draad: s.draad, fout: 'mail_gesprek mislukt: dit gesprek is alleen een concept; lees het met mail_lezen', melding: 'dit gesprek is alleen een concept' });
  else if (r.fout) klaar({ draad: s.draad, ...mis(r.fout) });
  else if (String(r.data.id || '') !== s.draad) klaar({ draad: s.draad, fout: 'ander gesprek' });
  else {
    const ms = r.data.messages || [], b = ms.slice(-30).map(m => { const t = String(m.plaintextBody || '').replace(/\r/g, ''); return { id: String(m.id || ''), van: adr(m, m.sender), aan: adr(m, m.toRecipients), cc: adr(m, m.ccRecipients), onderwerp: String(m.subject || ''), datum: dat(m).datum, labels: (m.labelIds || []).map(String),
      snippet: plat(m.snippet).slice(0, 250), tekst: t.slice(0, 20000), tekst_afgekapt: t.length > 20000, html: '', html_te_groot: false, tekst_elders: false, bijlagen: (m.attachments || []).slice(0, 40).map(a => ({ naam: String(a.filename || ''), mime: String(a.mimeType || ''), grootte: null, inline: null })) }; });
    klaar({ draad: s.draad, aantal: ms.length, getoond: b.length, berichten: b, niet_gegeven: ['html', 'bijlagen.grootte', 'bijlagen.inline', 'concepten in het gesprek'] });
  }
}
// Meeloopweek: vergelijk met de gewone weg. Alleen id's, aantallen en lengtes (art. 2f van het addendum: geen verzameling mails aanleggen).
if (s.antwoord && s.gewoon) {
  const g = s.gewoon, a = s.antwoord, m = s.meting; m.gewoon_ms = g.ms; m.google_ms = s.ms; m.google_fout = s.google_fout || undefined;
  if (s.actie === 'mail_lezen') { m.n_gewoon = g.lengte; m.n_google = String(a.tekst || '').trim().length; }
  else {
    const gi = (g.ids || []).map(String), mi = (a.mails || a.berichten || []).map(x => x.id), hg = new Set(gi), hm = new Set(mi), c = new Set(g.concepten || []), al = new Set(s.alle || []);
    const weg = gi.filter(i => !hm.has(i)); Object.assign(m, { n_gewoon: gi.length, n_google: mi.length, mist: weg.filter(i => !c.has(i)), mist_concept: weg.filter(i => c.has(i)).length, mist_filter: weg.filter(i => al.has(i)).length, extra: mi.filter(i => !hg.has(i)), zelfde_volgorde: gi.filter(i => hm.has(i)).join() === mi.filter(i => hg.has(i)).join() });
  }
}
delete s.alle; s.stap++;
return [{ json: s }];
