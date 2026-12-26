#!/usr/bin/env python3
"""wv5171: bouwt AI - Gmail-MCP (proef) en past het lees-luik en de Inlogwachter aan (n8n). De code van de knopen staat in deze map.
  bouw.py mcp <uit.json>                          nieuwe stroom (body voor POST/PUT /workflows)
  bouw.py luik-basis <in.json> <uit.json>         alleen: het luik verstaat en logt de herkomst (veilige terugval, ook met de nieuwe pod)
  bouw.py luik <in.json> <uit.json> <mcp-id>      idem plus de weg langs Google
  bouw.py inlog <in.json> <uit.json>              de Google-toegang in AI - Inlogwachter (Google)
Schrijft niets naar n8n."""
import importlib.util, json, os, sys, uuid
H = os.path.dirname(os.path.abspath(__file__))
sp = importlib.util.spec_from_file_location('haalbouw', os.path.join(H, '..', 'gmail-haal', 'bouw.py')); G = importlib.util.module_from_spec(sp); sp.loader.exec_module(G)
nid = lambda s: str(uuid.uuid5(uuid.NAMESPACE_URL, 'wv5171/' + s)); G.nid = nid   # eigen knoop-id's
knoop, code, als, naar, SB = G.knoop, G.code, G.als, G.naar, G.SB
lees = lambda f: open(os.path.join(H, f), encoding='utf-8').read()
GOOGLE = {'googleOAuth2Api': {'id': 'NNbhuXdU5tQMk5UW', 'name': 'Google account'}}
def rpc(naam, pos, functie, body, **x):
    return knoop(naam, 'httpRequest', 4.2, pos, {'method': 'POST', 'url': 'https://claudebotdb.primumnonnocere.olares.com/rest/v1/rpc/' + functie, 'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'supabaseApi',
        'sendBody': True, 'specifyBody': 'json', 'jsonBody': body, 'options': {'timeout': 5000}}, onError='continueRegularOutput', alwaysOutputData=True, credentials=SB, **x)
def roep(naam, pos, wid, wacht=True, **x):
    return knoop(naam, 'executeWorkflow', 1.3, pos, {'workflowId': {'__rl': True, 'mode': 'id', 'value': wid, 'cachedResultName': 'AI - Gmail-MCP (proef)'}, 'mode': 'once', 'options': {'waitForSubWorkflow': wacht}}, onError='continueRegularOutput', **x)

def bouw_mcp():
    N = [knoop('Uitleg', 'stickyNote', 1, (-40, -280), {'width': 900, 'height': 220, 'content': '## AI - Gmail-MCP (proef) — wv5171\nVragen van Socev en agenten aan Davids privé-Gmail via Googles eigen MCP-ingang (alleen lezen, Workspace AI Tools Addendum, vanaf 1-2-2027). Alleen aangeroepen door het lees-luik.\nSchakelaar uit | mee | mcp en dagteller staan in de databank (`mk_gmail_mcp_*`); omzetten: `gmail-mcp.py zet`. Code: claudebot-pod `tools/n8n/gmail-mcp/`.'}),
         knoop('Aanroep', 'executeWorkflowTrigger', 1.1, (0, 0), {'inputSource': 'passthrough'}), code('Plan', (200, 0), lees('plan.js')), code('Stap', (400, 0), lees('stap.js')),
         rpc('Neem', (600, 0), 'mk_gmail_mcp_neem', "={{ JSON.stringify({ p_actie: $json.actie + ($json.kan_niet ? ' spam' : '') + ($json.stap ? ' stap ' + ($json.stap + 1) : ''), p_herkomst: $json.herkomst, p_verzoeken: $json.verzoeken, p_eenheden: $json.eenheden, p_max_wacht_ms: $json.rest_ms, p_stand: $json.stand }) }}"),
         code('Weeg', (800, 0), lees('weeg.js')), als('Mag?', (1000, 0), '$json.mag === true'), als('Wachten?', (1200, -100), '$json.wacht_s > 0'),
         knoop('Wacht', 'wait', 1.1, (1400, -200), {'resume': 'timeInterval', 'amount': '={{ Math.min(62, $json.wacht_s) }}', 'unit': 'seconds'}, webhookId=nid('Wacht/webhook')),
         code('Vragen', (1600, -100), lees('vragen.js')),
         knoop('Google MCP', 'httpRequest', 4.2, (1800, -100), {'method': 'POST', 'url': 'https://gmailmcp.googleapis.com/mcp/v1self', 'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'googleOAuth2Api',
             'sendHeaders': True, 'headerParameters': {'parameters': [{'name': 'Accept', 'value': 'application/json, text/event-stream'}]}, 'sendBody': True, 'specifyBody': 'json', 'jsonBody': '={{ JSON.stringify($json.rpc) }}',
             'options': {'timeout': 30000, 'response': {'response': {'fullResponse': True, 'neverError': True, 'responseFormat': 'text'}}}}, onError='continueRegularOutput', credentials=GOOGLE),
         code('Vertaal', (2000, -100), lees('vertaal.js')),
         rpc('Klaar melden', (2200, -100), 'mk_gmail_mcp_klaar', '={{ JSON.stringify({ p_id: $json.rij, p_uitkomst: $json.uitkomst, p_terug: $json.terug, p_http: $json.http, p_ms: $json.ms, p_meting: $json.antwoord && $json.gewoon ? $json.meting : null }) }}'),
         code('Weer door', (2400, -100), "return [{ json: $('Vertaal').first(0, $runIndex).json }];"),
         als('Nog een stap?', (2600, -100), '$json.antwoord === null && $json.vragen.length > 0 && $json.stap < 4'), code('Uit', (2800, 0), lees('uit.js'))]
    C = {'Aanroep': [['Plan']], 'Plan': [['Stap']], 'Stap': [['Neem']], 'Neem': [['Weeg']], 'Weeg': [['Mag?']], 'Mag?': [['Wachten?'], ['Uit']], 'Wachten?': [['Wacht'], ['Vragen']], 'Wacht': [['Vragen']], 'Vragen': [['Google MCP']],
         'Google MCP': [['Vertaal']], 'Vertaal': [['Klaar melden']], 'Klaar melden': [['Weer door']], 'Weer door': [['Nog een stap?']], 'Nog een stap?': [['Stap'], ['Uit']]}
    return {'name': 'AI - Gmail-MCP (proef)', 'nodes': N, 'connections': {k: {'main': [naar(*o) for o in v]} for k, v in C.items()},
            'settings': {'executionOrder': 'v1', 'timezone': 'Europe/Amsterdam', 'saveDataSuccessExecution': 'none', 'saveDataErrorExecution': 'none', 'saveManualExecutions': False, 'callerPolicy': 'workflowsFromSameOwner', 'errorWorkflow': '3KSm6ON7lQFxdBve'}}

HERKOMST = """
// wv5171 (26-12-2026): wie vraagt het? De pod zet herkomst 'pod' of 'pod:<onderdeel>'; in een gesprek met David hangt de pod '~gesprek' achter het geheim in de
// omgeving van die beurt, zodat geen enkele skill iets hoeft mee te geven. Al het andere is een agent. Alleen voor verdeling en log, geen beveiliging.
const geheim_ = String(body.secret ?? '').split('~');
const herkomst = /^pod(:[a-z0-9-]{1,50})?$/.test(String(body.herkomst || '')) ? String(body.herkomst) : (geheim_[1] === 'gesprek' ? 'gesprek' : 'agent');
const t0 = Date.now();
"""
def luik_basis(w):
    L = G.W(w); v = 'Valideer verzoek'
    L.js(v, ('const ok = VINGERAFDRUKKEN.includes(vingerafdruk(body.secret));\n', HERKOMST.lstrip('\n') + 'const ok = VINGERAFDRUKKEN.includes(vingerafdruk(geheim_[0]));\n'),
         ('return [{ json: { ok: ok, actie: actie,', "// Socev of een agent, privé-Gmail, zoeken of lezen: mag langs Googles eigen toegang. Doktersmaten kan daar niet (de toegang geldt alleen voor het account dat hem maakte).\n"
          "const mcp_kan = ok && !gm_dm && !herkomst.startsWith('pod') && ['mail_zoeken', 'mail_lezen', 'mail_gesprek'].includes(actie);\nreturn [{ json: { herkomst: herkomst, mcp_kan: mcp_kan, t0: t0, ok: ok, actie: actie,"))
    n = 0
    for x in w['nodes']:
        if x['name'].startswith('Log ') and 'mk_luik_log' in json.dumps(x['parameters']):
            b = x['parameters']['jsonBody']; assert b.rstrip().endswith('}) }}'), x['name']; i = b.rindex('}) }}')
            x['parameters']['jsonBody'] = b[:i].rstrip() + ", p_herkomst: $('Valideer verzoek').first().json.herkomst }) }}"; n += 1
    assert n == 15, n
    L.heel(); return w
def bouw_luik(w, wid):
    luik_basis(w); L = G.W(w); x, y = L.pos('Secret OK?')
    assert L.c['Secret OK?']['main'][0] == naar('Route actie')
    L.bij(als('Langs Google?', (x + 60, y + 260), '$json.mcp_kan === true'), rpc('Schakelaar', (x + 60, y + 420), 'mk_gmail_mcp_stand', '={{ JSON.stringify({}) }}'), code('Stand', (x + 60, y + 580), lees('luik-stand.js')),
          als('Google antwoordt?', (x + 60, y + 740), "$json.mcp_stand === 'mcp'"),
          code('Vraag aan Google', (x + 260, y + 820), "const v = $input.first().json;\nreturn [{ json: { mcp: { stand: 'mcp', actie: v.actie, herkomst: v.herkomst, query: v.query, max: v.max, id: v.mail_id, draad: v.ml_draad, max_ms: v.gm_tot - Date.now() } } }];"),
          roep('Google halen', (x + 440, y + 820), wid),
          code('Antwoord Google', (x + 620, y + 820), "const j = $input.first().json || {};\n// de stroom zelf viel om: zeg dat, geen stille terugval op de gewone weg\nreturn [{ json: j.error ? { fout: $('Stand').first().json.actie + ' mislukt: Googles mailtoegang gaf geen antwoord', melding: 'Googles mailtoegang gaf geen antwoord', weg: 'google' } : j }];"),
          knoop('Stuur Google', 'respondToWebhook', L.n['Stuur mails']['typeVersion'], (x + 800, y + 820), {'respondWith': 'firstIncomingItem', 'options': {'responseCode': '={{ $json.druk === true ? 429 : 200 }}'}}),
          rpc('Log Google', (x + 980, y + 820), 'mk_luik_log', "={{ JSON.stringify({ p_actie: $('Stand').first().json.actie === 'mail_zoeken' ? 'mails' : $('Stand').first().json.actie, p_aantal: $('Antwoord Google').first().json.aantal ?? String($('Antwoord Google').first().json.tekst || '').length, p_fout: $('Antwoord Google').first().json.fout ? 'google: ' + String($('Antwoord Google').first().json.fout).slice(0, 120) : null, p_herkomst: $('Stand').first().json.herkomst }) }}"),
          code('Mee', (x + 980, y + 1000), lees('luik-mee.js')), roep('Google mee', (x + 1160, y + 1000), wid, wacht=False))
    L.c['Secret OK?']['main'][0] = naar('Langs Google?'); L.zet('Langs Google?', ['Schakelaar'], ['Route actie']); L.zet('Schakelaar', ['Stand']); L.zet('Stand', ['Google antwoordt?']); L.zet('Google antwoordt?', ['Vraag aan Google'], ['Route actie'])
    L.zet('Vraag aan Google', ['Google halen']); L.zet('Google halen', ['Antwoord Google']); L.zet('Antwoord Google', ['Stuur Google']); L.zet('Stuur Google', ['Log Google']); L.zet('Mee', ['Google mee'])
    for a, b in (('Log mails', 'mails'), ('Log mail', 'mail'), ('Log gesprek', 'gesprek')):   # ná het antwoord en het log, dus David merkt er niets van
        assert a not in L.c, a; L.zet(a, ['Mee'])
    L.heel(); return w
def inlog(w):
    L = G.W(w); nieuw = 'Google account'; x, y = L.pos('Google Contacts account'); k = json.loads(json.dumps(L.n['Google Contacts account'])); k.update(id=nid(nieuw), name=nieuw, position=[x + 110, y + 160], credentials=GOOGLE)
    k['parameters'].update(url='https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=historyId', nodeCredentialType='googleOAuth2Api')
    assert L.c['Google Contacts account'] == {'main': [naar('Metingen')]}; L.bij(k); L.zet('Google Contacts account', [nieuw]); L.zet(nieuw, ['Metingen'])
    L.js('Metingen', ('"Google Contacts account"];', '"Google Contacts account", "Google account"];')); L.heel(); return w
if __name__ == '__main__':
    s = sys.argv[1]; laad = lambda: json.load(open(sys.argv[2]))
    w, uit = (bouw_mcp(), sys.argv[2]) if s == 'mcp' else (luik_basis(laad()), sys.argv[3]) if s == 'luik-basis' else (bouw_luik(laad(), sys.argv[4]), sys.argv[3]) if s == 'luik' else (inlog(laad()), sys.argv[3]) if s == 'inlog' else sys.exit(__doc__)
    json.dump(w, open(uit, 'w'), ensure_ascii=False, indent=1); print(uit, len(w['nodes']), 'knopen')
