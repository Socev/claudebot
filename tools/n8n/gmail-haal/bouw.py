#!/usr/bin/env python3
"""wv5161: bouwt AI - Gmail-haal en past het lees-luik, de Mail Processor en MailMan aan (n8n). De code van de knopen staat in deze map.
  bouw.py haal <uit.json>                          nieuwe stroom (body voor POST/PUT /workflows)
  bouw.py luik|mp|mailman <in.json> <uit.json> <haal-id>   past een vers opgehaalde stroom aan; stopt als de bron anders is dan verwacht
Schrijft niets naar n8n."""
import json, os, sys, uuid
H = os.path.dirname(os.path.abspath(__file__))
lees = lambda f: open(os.path.join(H, f), encoding='utf-8').read()
nid = lambda s: str(uuid.uuid5(uuid.NAMESPACE_URL, 'wv5161/' + s))
SB = {'supabaseApi': {'id': '7v0bJcsm5kydygBe', 'name': 'Supabase account'}}
PRIVE = {'gmailOAuth2': {'id': 'wEoQcScgvhdO6MoT', 'name': 'Gmail account'}}
DM = {'gmailOAuth2': {'id': 'MqF80rnRDO8kKeOE', 'name': 'Gmail - Doktersmaten@hapleusden.nl'}}
def knoop(naam, soort, versie, pos, par, **extra):
    return dict({'id': nid(naam), 'name': naam, 'type': 'n8n-nodes-base.' + soort, 'typeVersion': versie, 'position': list(pos), 'parameters': par}, **extra)
def code(naam, pos, js, **extra): return knoop(naam, 'code', 2, pos, {'mode': 'runOnceForAllItems', 'language': 'javaScript', 'jsCode': js}, **extra)
def als(naam, pos, uitdr):
    return knoop(naam, 'if', 2.2, pos, {'conditions': {'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'strict', 'version': 2}, 'combinator': 'and', 'conditions': [
        {'id': nid(naam + '/c'), 'leftValue': '={{ ' + uitdr + ' }}', 'rightValue': '', 'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True}}]}, 'options': {}})
def haal(naam, pos, wid):   # één opdracht erin, één item per verzoek eruit
    return knoop(naam, 'executeWorkflow', 1.3, pos, {'workflowId': {'__rl': True, 'mode': 'id', 'value': wid, 'cachedResultName': 'AI - Gmail-haal (teller)'}, 'mode': 'once', 'options': {'waitForSubWorkflow': True}},
                 onError='continueRegularOutput', alwaysOutputData=True)
naar = lambda *x: [{'node': n, 'type': 'main', 'index': 0} for n in x]
def sub(s, a, b, n=1):
    assert s.count(a) == n, (s.count(a), a[:120]); return s.replace(a, b)

def bouw_haal():
    gmail = lambda naam, pos, cred: knoop(naam, 'httpRequest', 4.2, pos, {'method': 'GET', 'url': '={{ $json.url }}', 'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'gmailOAuth2',
        'options': {'timeout': 20000, 'response': {'response': {'fullResponse': True, 'neverError': True}}, 'batching': {'batch': {'batchSize': 10, 'batchInterval': 100}}}}, onError='continueRegularOutput', credentials=cred)
    N = [knoop('Uitleg', 'stickyNote', 1, (-40, -260), {'width': 900, 'height': 200, 'content': '## AI - Gmail-haal (teller) — wv5161\nEnige weg waarlangs het lees-luik en de draadscan van de Mail Processor Gmail lezen. Eén teller per postvak per minuut in de databank (`mk_gmail_budget`): 3.000 eenheden voor het luik (500 daarvan alleen voor Davids scherm), 2.500 voor vaste stromen; Google staat er 6.000 toe. Vol = wachten; Google weigert (403/429 met limietreden) = wachten en opnieuw; duurt het te lang = `error.druk`, nooit een lege lijst. Code: claudebot-pod `tools/n8n/gmail-haal/`.'}),
         knoop('Aanroep', 'executeWorkflowTrigger', 1.1, (0, 0), {'inputSource': 'passthrough'}),
         code('Plan', (200, 0), lees('plan.js')), code('Portie', (420, 0), lees('portie.js')),
         knoop('Reserveer', 'httpRequest', 4.2, (640, 0), {'method': 'POST', 'url': 'https://claudebotdb.primumnonnocere.olares.com/rest/v1/rpc/mk_gmail_budget', 'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'supabaseApi',
             'sendBody': True, 'specifyBody': 'json', 'jsonBody': '={{ JSON.stringify({ p_postvak: $json.postvak, p_deel: $json.deel, p_eenheden: $json.kost, p_max_wacht_ms: $json.rest_ms, p_voorrang: $json.voorrang, p_wie: $json.wie, p_weigering: $json.weigering || null, p_pauze_ms: $json.pauze_ms }) }}',
             'options': {'timeout': 8000}}, onError='continueRegularOutput', alwaysOutputData=True, credentials=SB),
         code('Weeg', (860, 0), lees('weeg.js')), als('Druk?', (1080, 0), '$json.druk === true'), als('Wachten?', (1300, 100), '$json.wacht_s > 0'),
         knoop('Wacht', 'wait', 1.1, (1520, 0), {'resume': 'timeInterval', 'amount': '={{ Math.min(60, $json.wacht_s) }}', 'unit': 'seconds'}, webhookId=nid('Wacht/webhook')),   # langer dan 65 s zou n8n de run wegzetten, dus in stukken
         code('Nog te wachten', (1520, 200), "const s = $input.first().json;\nreturn [{ json: { ...s, wacht_s: s.wacht_s > 60 ? s.wacht_s - 60 : 0 } }];"),
         als('Alleen tellen?', (1740, 100), '$json.alleen_tellen === true'), code('Vragen', (1960, 200), lees('vragen.js')), als('Privé?', (2180, 200), "$json.postvak === 'prive'"),
         gmail('Gmail privé', (2400, 100), PRIVE), gmail('Gmail Doktersmaten', (2400, 300), DM), code('Beoordeel', (2620, 200), lees('beoordeel.js')),
         als('Nog meer?', (2840, 200), '$json.open.length > 0 && $json.op !== true'), code('Uit', (3060, 0), lees('uit.js'))]
    C = {'Aanroep': [['Plan']], 'Plan': [['Portie']], 'Portie': [['Reserveer']], 'Reserveer': [['Weeg']], 'Weeg': [['Druk?']], 'Druk?': [['Uit'], ['Wachten?']], 'Wachten?': [['Wacht'], ['Alleen tellen?']],
         'Wacht': [['Nog te wachten']], 'Nog te wachten': [['Wachten?']], 'Alleen tellen?': [['Nog meer?'], ['Vragen']], 'Vragen': [['Privé?']], 'Privé?': [['Gmail privé'], ['Gmail Doktersmaten']], 'Gmail privé': [['Beoordeel']], 'Gmail Doktersmaten': [['Beoordeel']],
         'Beoordeel': [['Nog meer?']], 'Nog meer?': [['Portie'], ['Uit']]}
    return {'name': 'AI - Gmail-haal (teller)', 'nodes': N, 'connections': {k: {'main': [naar(*o) for o in v]} for k, v in C.items()},
            'settings': {'executionOrder': 'v1', 'timezone': 'Europe/Amsterdam', 'saveDataSuccessExecution': 'none', 'saveDataErrorExecution': 'none', 'saveManualExecutions': False, 'callerPolicy': 'workflowsFromSameOwner', 'errorWorkflow': '3KSm6ON7lQFxdBve'}}

class W:
    def __init__(s, w): s.w = w; s.n = {n['name']: n for n in w['nodes']}; s.c = w['connections']; s.namen = set(s.n)
    def weg(s, *namen):
        for x in namen: assert x in s.n, x; s.w['nodes'].remove(s.n.pop(x)); s.c.pop(x, None)
    def bij(s, *kn):
        for k in kn: assert k['name'] not in s.n, k['name']; s.w['nodes'].append(k); s.n[k['name']] = k
    def pos(s, naam): return s.n[naam]['position']
    def zet(s, van, *uit): s.c[van] = {'main': [naar(*u) for u in uit]}
    def js(s, naam, *paren, alles=None):
        p = s.n[naam]['parameters']
        if alles is not None: p['jsCode'] = alles; return
        for a, b in paren: p['jsCode'] = sub(p['jsCode'], a, b)
    def par(s, naam, veld, a, b): s.n[naam]['parameters'][veld] = sub(s.n[naam]['parameters'][veld], a, b)
    def heel(s):   # elke verbinding wijst naar een bestaande knoop; geen verwijzing naar een weggehaalde knoop
        import re
        for v, c in s.c.items():
            assert v in s.n, v
            for o in c['main']:
                for d in o or []: assert d['node'] in s.n, (v, d['node'])
        for n in s.w['nodes']:
            for m in re.findall(r"\$\('([^']+)'\)", json.dumps(n['parameters'], ensure_ascii=False).replace("\\'", "'")): assert m in s.n or m not in s.namen, (n['name'], m)   # een dode verwijzing die er al stond blijft staan

def bouw_luik(w, wid):
    L = W(w); v = 'Valideer verzoek'
    L.js(v, ('return [{ json: { ok: ok, actie: actie,', lees('luik-valideer-staart.js') + 'return [{ json: { ok: ok, actie: actie, gm: gm, gm_tot: gm_tot,'))
    # Wat er bij een limiet teruggaat: HTTP 429 met wacht_s (nooit een lege lijst)
    for x in ('Stuur mails', 'Stuur mail', 'Stuur lijst', 'Stuur gesprek', 'Stuur dag', 'Stuur wijzig'):
        L.n[x]['parameters']['options'] = {'responseCode': '={{ $json.druk === true ? 429 : 200 }}'}
    L.n['Stuur bijlagelijst']['parameters']['options'] = {'responseCode': '={{ $json.druk === true ? 429 : ($json.mislukt === true ? 500 : 200) }}'}
    # mail_zoeken
    x, y = L.pos('Kies postvak zoek')
    L.weg('Kies postvak zoek', 'Zoek mails', 'Zoek mails DM', 'Verrijk mails', 'Verrijk mails DM')
    L.bij(haal('Zoeklijst', (x, y), wid), code('Zoekkoppen', (x + 160, y), lees('luik-zoekkoppen.js')), als('Treffers?', (x + 300, y), '!!$json.gm'), haal('Koppen halen', (x + 430, y - 60), wid))
    L.zet('Zoeklijst', ['Zoekkoppen']); L.zet('Zoekkoppen', ['Treffers?']); L.zet('Treffers?', ['Koppen halen'], ['Formatteer mails']); L.zet('Koppen halen', ['Formatteer mails'])
    L.js('Formatteer mails', alles=lees('luik-formatteer-mails.js'))
    # mail_lijst
    p1, p2 = L.pos('Lijst gesprekken'), L.pos('Gesprek koppen'); na = L.c['Inbox teller']; assert na == {'main': [naar('Formatteer lijst')]}, na
    L.weg('Lijst gesprekken', 'Gesprek koppen', 'Labels', 'Inbox teller')
    L.bij(haal('Lijst gesprekken', p1, wid), haal('Gesprek koppen', p2, wid))
    L.zet('Lijst gesprekken', ['Splits gesprekken']); L.zet('Gesprek koppen', ['Formatteer lijst'])
    L.js('Splits gesprekken', alles=lees('luik-splits-gesprekken.js'))
    DRUK = "const druk_ = %s.map(x => (x || {}).error).find(e => e && e.druk);   // wv5161: limiet = geen halve of lege lijst, maar HTTP 429\nif (druk_) return [{ json: { druk: true, wacht_s: druk_.wacht_s, fout: druk_.message, melding: druk_.message } }];\n"
    L.js('Formatteer lijst', ("const det = $('Gesprek koppen').all().map(i => i.json || {});\nconst lab = $('Labels').first().json || {};\nconst inb = $('Inbox teller').first().json || {};\n",
        "const alles_ = $('Gesprek koppen').all().map(i => i.json || {});   // wv5161: labelnamen, INBOX-teller, daarna de gesprekken\nconst lab = alles_[0] || {}, inb = alles_[1] || {}, det = alles_.slice(2);\n" + DRUK % '[lijst, ...alles_]'))
    # mail_gesprek
    p = L.pos('Lees gesprek'); L.weg('Lees gesprek'); L.bij(haal('Lees gesprek', p, wid)); L.zet('Lees gesprek', ['Formatteer gesprek'])
    L.js('Formatteer gesprek', ("const d = $input.first().json || {};\n", "const d = $input.first().json || {};\n" + DRUK % '[d]'))
    # mail_dag
    p1, p2 = L.pos('Dag lijst'), L.pos('Dag koppen'); assert L.c['Dag labels'] == {'main': [naar('Formatteer dag')]}
    L.weg('Dag lijst', 'Dag koppen', 'Dag filters', 'Dag labels'); L.bij(haal('Dag lijst', p1, wid), haal('Dag koppen', p2, wid))
    L.zet('Dag lijst', ['Splits dag']); L.zet('Dag koppen', ['Formatteer dag'])
    L.js('Splits dag', alles=lees('luik-splits-dag.js'))
    L.js('Formatteer dag', ("const lijst = $('Dag lijst').first().json || {};\n", "const lijst = $('Dag lijst').first().json || {};\nconst alles_ = $('Dag koppen').all().map(i => i.json || {});   // wv5161: filters, labelnamen, daarna de berichten\n" + DRUK % '[lijst, ...alles_]'),
         ("for (const m of $('Dag koppen').all().map(i => i.json || {})) {", "for (const m of alles_.slice(2)) {"), ("const fl = $('Dag filters').first().json || {};", "const fl = alles_[0] || {};"), ("const lab = $('Dag labels').first().json || {};", "const lab = alles_[1] || {};"))
    # mail_lezen en mail_bijlage: één keten (volle mail via de Gmail-knoop, want die leest de mail uit en haalt de bijlagen)
    x, y = L.pos('Kies postvak lezen')
    L.weg('Kies postvak bijlage', 'Lees bijlage', 'Lees bijlage DM')
    for k in ('Lees mail', 'Lees mail DM'): L.n[k]['parameters']['options'] = {'downloadAttachments': "={{ $('Valideer verzoek').first().json.actie === 'mail_bijlage' }}"}
    L.bij(haal('Tel mail', (x - 180, y + 120), wid), als('Mag lezen?', (x - 60, y + 120), '!($json.error && $json.error.druk)'), code('Weeg mail', (x + 330, y), lees('luik-weeg-mail.js')), als('Proef?', (x + 440, y), '$json.proef === true'),
          haal('Proef mail', (x + 330, y + 160), wid), code('Na proef', (x + 440, y + 160), lees('luik-na-proef.js')), als('Nog eens?', (x + 540, y + 160), '$json.nogeens === true'),
          als('Bijlage gewenst?', (x + 560, y), "$('Valideer verzoek').first().json.actie === 'mail_bijlage'"))
    L.zet('Tel mail', ['Mag lezen?']); L.zet('Mag lezen?', ['Kies postvak lezen'], ['Bijlage gewenst?'])
    L.zet('Lees mail', ['Weeg mail']); L.zet('Lees mail DM', ['Weeg mail']); L.zet('Weeg mail', ['Proef?']); L.zet('Proef?', ['Proef mail'], ['Bijlage gewenst?'])
    L.zet('Proef mail', ['Na proef']); L.zet('Na proef', ['Nog eens?']); L.zet('Nog eens?', ['Kies postvak lezen'], ['Bijlage gewenst?']); L.zet('Bijlage gewenst?', ['Formatteer bijlage'], ['Formatteer mail'])
    L.js('Formatteer mail', ("if (m.error) { return [{ json: { fout: String((m.error && m.error.message) || m.error) } }]; }",
        "if (m.error) { const t = String((m.error && m.error.message) || m.error); return [{ json: m.error.druk ? { fout: t, melding: t, druk: true, wacht_s: m.error.wacht_s } : { fout: t } }]; }   // wv5161: druk = HTTP 429"))
    L.js('Formatteer bijlage', ("const j = item.json || {};\n", "const j = item.json || {};\nif (j.error) { const t = String((j.error && j.error.message) || j.error); return [{ json: { modus: 'lijst', fout: t, mail_id: String(v.mail_id || ''), mislukt: true, druk: j.error.druk === true, wacht_s: j.error.wacht_s } }]; }   // wv5161: mislukt = HTTP 500 zoals voorheen, druk = 429\n"))
    # mail_wijzig telt mee
    assert L.c['Tik echt?']['main'][0] == naar('Wijzig gesprek'), L.c['Tik echt?']
    a, b = L.pos('Wijzig gesprek'); L.bij(code('Wijzig telt', (a - 140, b - 120), "return [{ json: { gm: $('Valideer verzoek').first().json.gm } }];"), haal('Tel wijzig', (a - 40, b - 120), wid))
    L.bij(als('Mag wijzigen?', (a - 40, b - 260), '!($json.error && $json.error.druk)'), code('Wijzig wacht', (a + 100, b - 260), "// wv5161: Gmail is even druk: niets gewijzigd\nconst e = $input.first().json.error;\nreturn [{ json: { ok: false, draad: $('Valideer verzoek').first().json.ml_draad, fout: e.message, druk: true, wacht_s: e.wacht_s } }];"))
    L.c['Tik echt?']['main'][0] = naar('Wijzig telt'); L.zet('Wijzig telt', ['Tel wijzig']); L.zet('Tel wijzig', ['Mag wijzigen?']); L.zet('Mag wijzigen?', ['Wijzig gesprek'], ['Wijzig wacht']); L.zet('Wijzig wacht', ['Stuur wijzig'])
    # route
    r = L.c['Route actie']['main']; idx = [q['outputKey'] for q in L.n['Route actie']['parameters']['rules']['values']]
    for actie, oud, nieuw in (('mail_zoeken', 'Kies postvak zoek', 'Zoeklijst'), ('mail_lezen', 'Kies postvak lezen', 'Tel mail'), ('mail_bijlage', 'Kies postvak bijlage', 'Tel mail')):
        assert r[idx.index(actie)] == naar(oud), actie; r[idx.index(actie)] = naar(nieuw)
    # log: de reden van een limiet erbij
    L.par('Log mail', 'jsonBody', "($('Formatteer mail').first().json.fout ? 'leesfout'", "($('Formatteer mail').first().json.druk ? 'druk: ' + String($('Formatteer mail').first().json.fout).slice(0, 80) : $('Formatteer mail').first().json.fout ? 'leesfout'")
    L.par('Log gesprek', 'jsonBody', "($('Formatteer gesprek').first().json.fout ? 'leesfout' : null)", "($('Formatteer gesprek').first().json.druk ? 'druk: ' + String($('Formatteer gesprek').first().json.fout).slice(0, 80) : $('Formatteer gesprek').first().json.fout ? 'leesfout' : null)")
    L.heel(); return L.w

def tel(M, van, naar_, voor, js, wid, uitweg=None, terug=None):
    """Zet tussen van → naar_ een reservering in de teller: opdracht(en) uit js, dan de oorspronkelijke items door. Druk (langer dan het geduld): naar uitweg, anders stopt de tak."""
    c = M.c[van]['main']; assert len(c) == 1 and c[0] == naar(naar_), (van, c)
    x, y = M.pos(naar_); n = [voor + s for s in (' tel', ' geteld', ' past?', ' door')]
    terug = terug or "return $('" + van + "').all();\n"
    M.bij(code(n[0], (x - 200, y + 180), js), haal(n[1], (x - 80, y + 180), wid), als(n[2], (x + 40, y + 180), "!$('" + n[1] + "').all().some(i => i.json && i.json.error && i.json.error.druk)"),
          code(n[3], (x + 160, y + 180), "// wv5161: de teller zei ja; door met de items van vóór de telling\n" + terug))
    M.n[n[1]]['parameters']['mode'] = 'each'; M.n[n[2]]['executeOnce'] = True
    M.zet(van, [n[0]]); M.zet(n[0], [n[1]]); M.zet(n[1], [n[2]]); M.zet(n[2], [n[3]], [uitweg] if uitweg else []); M.zet(n[3], [naar_])

# Hooguit 17 nieuwe mails per postvak per ronde (17 x 140 = 2.380 eenheden), altijd hele gesprekken; de rest houdt zijn wachtrijlabel en komt de volgende ronde
KIES = ("// Hooguit 17 nieuwe mails per postvak per ronde (2.380 eenheden), altijd hele gesprekken; de rest houdt zijn wachtrijlabel en gaat de volgende ronde mee\n"
        "const per = {}, wacht = new Set();\nconst ds = {}; for (const i of alle) { const k = i.json.account + '|' + (i.json.threadId || i.json.id); ds[k] = (ds[k] || 0) + 1; }\n"
        "for (const k of Object.keys(ds)) { const a = k.split('|')[0]; if (per[a] && per[a] + ds[k] > 17) wacht.add(k); else per[a] = (per[a] || 0) + ds[k]; }\n"
        "const nu = alle.filter(i => !wacht.has(i.json.account + '|' + (i.json.threadId || i.json.id)));\nif (nu.length < alle.length) console.log('Mail Processor: ' + (alle.length - nu.length) + ' mails wachten op de volgende ronde');\n")

def bouw_mp(w, wid):
    M = W(w)
    # de wachtrij (volle mails, meestal 0 tot 5) en daarna per nieuwe mail: nog eens vol, het origineel en de labels (2 x 60 + 20)
    tel(M, 'Pod-poort', 'Get many messages', 'Wachtrij:', "// wv5161: ruimte voor de wachtrij van beide postvakken (hooguit ± 12 volle mails) in de teller van Gmail\nreturn ['prive', 'doktersmaten'].map(postvak => ({ json: { gm: { postvak, deel: 'vast', wie: 'mail-processor', max_ms: 150000, verzoeken: [{ pad: '', kost: 750 }] } } }));\n", wid)
    tel(M, 'Alleen Nieuwe Mails', 'Config', 'Nieuw:', "// wv5161: per nieuwe mail twee keer vol ophalen en de labels: 140 eenheden\nconst alle = $input.all();\n" + KIES + "const n = { prive: 0, doktersmaten: 0 };\nfor (const i of nu) n[i.json.account === 'groenhouten' ? 'doktersmaten' : 'prive']++;\nreturn Object.keys(n).filter(k => n[k]).map(postvak => ({ json: { gm: { postvak, deel: 'vast', wie: 'mail-processor', max_ms: 150000, verzoeken: Array.from({ length: Math.min(200, n[postvak]) }, () => ({ pad: '', kost: 140 })) } } }));\n", wid, None, "const alle = $('Alleen Nieuwe Mails').all();\n" + KIES + "return nu;\n")
    t = M.n['Schedule Trigger']['parameters']; assert t == {'rule': {'interval': [{'field': 'hours', 'hoursInterval': 3}]}}, t
    M.n['Schedule Trigger']['parameters'] = {'rule': {'interval': [{'field': 'cronExpression', 'expression': '5 0-21/3 * * *'}]}}
    for wie, pv in (('david', 'prive'), ('GH', 'doktersmaten')):
        get, lijst, nieuw = 'Scan: Berichten in Thread (%s)' % wie, 'Scan: Threads Processed (%s)' % wie, 'Scan: Nieuwe Berichten (%s)' % wie
        x, y = M.pos(get); assert M.c[get] == {'main': [naar(nieuw)]}
        M.weg(get)
        js = ("// wv5161: de gesprekken van de laatste week in één opdracht aan AI - Gmail-haal: alleen id's, labels en datum (40 eenheden per gesprek in plaats van 120),\n"
              "// hooguit 2.500 per minuut. Een fout in de lijst gaat ongewijzigd door (de volgende ronde kijkt opnieuw, venster 7 dagen).\n"
              "const t = $input.all().map(i => String((i.json || {}).id || '')).filter(x => /^[0-9a-f]{10,24}$/.test(x)).slice(0, 200);\n"
              "return [{ json: { gm: { postvak: '" + pv + "', deel: 'vast', wie: 'mail-processor', max_ms: 180000, verzoeken: t.length ? t.map(id => ({ pad: 'threads/' + id + '?format=minimal', kost: 40 })) : [{ pad: '', kost: 5 }] } } }];\n")
        M.bij(code('Scan: opdracht (%s)' % wie, (x - 100, y + 160), js), haal(get, (x, y), wid))
        M.zet(lijst, ['Scan: opdracht (%s)' % wie]); M.zet('Scan: opdracht (%s)' % wie, [get]); M.zet(get, [nieuw])
        M.js(nieuw, ("for (const i of $input.all()) {\n  const j = i.json || {};\n", "// wv5161: één item per gesprek, met de berichten erin (AI - Gmail-haal, format=minimal)\nconst ber = $input.all().flatMap(i => Array.isArray((i.json || {}).messages) ? i.json.messages : []);\nfor (const j of ber) {\n"))
    M.heel(); return M.w

def bouw_mailman(w, wid):
    M = W(w)
    R = ("// wv5161: reden van een weigering door Google erbij (403/429), alleen Googles vaste redencode\n"
         "const waarom = (r) => { const e = ((r || {}).body || {}).error || {}; const l = Array.isArray(e.errors) ? e.errors[0] || {} : {}; const t = String(l.reason || e.status || '').replace(/[^A-Za-z_]/g, '').slice(0, 40); return t ? ' ' + t : ''; };\n")
    for p in ('D', 'GH'):
        M.js(p + ' ids', ("const ids = []; let fout = '';\n", R + "const ids = []; let fout = '';\n"), ("fout = 'lijst HTTP ' + (p.statusCode || '?');", "fout = 'lijst HTTP ' + (p.statusCode || '?') + waarom(p);"))
        M.js(p + ' samenvatten', ("const mails = []; let fouten = 0;\n", R + "const mails = []; let fouten = 0, reden = '';\n"),
             ("{ fouten++; continue; }", "{ fouten++; if (r.statusCode !== 200) reden = 'bericht HTTP ' + (r.statusCode || '?') + waarom(r); continue; }"), ("mails, gevolgd, fouten, fout: '' } }];", "mails, gevolgd, fouten, reden, fout: '' } }];"))
        M.js(p + ' afronden', ("f.push(s.fouten + ' berichten niet gelezen');", "f.push(s.fouten + ' berichten niet gelezen' + (s.reden ? ' (' + s.reden + ')' : ''));"))
        # de teller van Gmail: 60 per nieuwe mail (de pod geeft er hooguit 40 per ronde), en 65 per mail die een label krijgt (kop, draad, label)
        pv = 'prive' if p == 'D' else 'doktersmaten'
        opdr = lambda kost: ("// wv5161: ruimte in de teller van Gmail, samen met de Mail Processor en naast het lees-luik\nconst n = $input.all().length;\nif (!n) return [];\nreturn [{ json: { gm: { postvak: '" + pv
            + "', deel: 'vast', wie: 'mailman', max_ms: 150000, verzoeken: Array.from({ length: Math.min(200, n) }, () => ({ pad: '', kost: " + str(kost) + " })) } } }];\n")
        tel(M, p + ' per mail', p + ' bericht', p + ' nieuw', opdr(60), wid, p + ' afronden')
        tel(M, p + ' labelplan', p + ' labelcheck', p + ' labels', opdr(65), wid)
        M.js(p + ' afronden', ("const f = [];\n", "const f = [];\ntry { const e = ($('" + p + " nieuw geteld').first().json || {}).error; if (e && e.druk) f.push('berichten wachten: ' + String(e.message).slice(0, 90)); } catch (e) {}   // wv5161: volgende ronde opnieuw\n"))
    M.heel(); return M.w

if __name__ == '__main__':
    s = sys.argv[1]
    if s == 'haal': uit, w = sys.argv[2], bouw_haal()
    else: uit, w = sys.argv[3], {'luik': bouw_luik, 'mp': bouw_mp, 'mailman': bouw_mailman}[s](json.load(open(sys.argv[2])), sys.argv[4])
    json.dump(w, open(uit, 'w'), indent=1, ensure_ascii=False); print(s, 'knopen', len(w['nodes']))
