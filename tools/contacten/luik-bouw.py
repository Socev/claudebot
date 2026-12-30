#!/usr/bin/env python3
"""wv5409: bouwt AI - Contacten-luik voor n8n. Runs worden niet bewaard (er gaan hele kaarten door).
  luik-bouw.py lezen <uit.json>                       alleen GET; zelfde geheim als de contacten-zoekroute
  luik-bouw.py schrijven <uit.json> <sha256-geheim>   tweede stroom, alleen na Davids Ja; eigen geheim dat alleen claude heeft
Schrijft niets naar n8n."""
import json, os, sys, uuid
H = os.path.dirname(os.path.abspath(__file__)); soort = sys.argv[1]; S = soort == 'schrijven'; assert soort in ('lezen', 'schrijven')
nid = lambda s: str(uuid.uuid5(uuid.NAMESPACE_URL, 'wv5409/' + ('schrijf/' if S else '') + s))
HASH = sys.argv[3] if S else '84370ab20995a58bfdb289a153b30e780dd4ce53be756164c65209c7093dade7'; assert len(HASH) == 64
js = open(os.path.join(H, 'luik-verzoek.js'), encoding='utf-8').read(); assert js.count('const SCHRIJVEN = false;') == 1
if S: js = js.replace('const SCHRIJVEN = false;', 'const SCHRIJVEN = true;')
js += "\nreturn [{ json: verzoek($json.body || {}, SCHRIJVEN) }];\n"
def k(naam, typ, ver, pos, par, **x): return dict(id=nid(naam), name=naam, type='n8n-nodes-base.' + typ, typeVersion=ver, position=pos, parameters=par, **x)
G = {'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'googleContactsOAuth2Api', 'url': '={{ $json.url }}'}
OPT = {'timeout': 120000, 'response': {'response': {'fullResponse': True, 'neverError': True, 'responseFormat': 'text'}}}
C = {'googleContactsOAuth2Api': {'id': 'iaYGJdXo7xkosg4g', 'name': 'Google Contacts account'}}
als = lambda naam, pos, links, rechts: k(naam, 'if', 2.3, pos, {'conditions': {'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'loose', 'version': 2}, 'conditions': [{'id': 's', 'leftValue': links, 'rightValue': rechts, 'operator': {'type': 'string', 'operation': 'equals'}}], 'combinator': 'and'}, 'options': {}})
N = [k('Uitleg', 'stickyNote', 1, [-40, -260], {'width': 760, 'height': 180, 'content': '## AI - Contacten-luik (' + soort + ') — wv5409\n' + ('Werkt Davids Google-contacten bij: samenvoegen en terugzetten. Alleen na Davids Ja, eigen geheim; staat uit als er niets loopt.' if S else 'Leest Davids Google-contacten met alle velden, voor de kopie en de droge stand van het samenvoegen. Alleen GET. Staat uit als hij niet nodig is.') + '\nCode: claudebot-pod `tools/contacten/`.'}),
     k('Vraag', 'webhook', 2.1, [0, 0], {'httpMethod': 'POST', 'path': 'contacten-luik-' + soort + '-5409', 'responseMode': 'responseNode', 'options': {}}, webhookId=nid('hook')),
     als('Sleutel geldig?', [200, 0], '={{ String($json.body?.secret ?? "").hash("sha256") }}', HASH),
     k('Bouw verzoek', 'code', 2, [420, -80], {'jsCode': js}),
     k('Google', 'httpRequest', 4.4, [860, -160], dict(G, method='GET', options=OPT), credentials=C),
     k('Antwoord', 'respondToWebhook', 1.5, [1100, -80], {'respondWith': 'json', 'responseBody': '={{ $json.data || "{}" }}', 'options': {'responseCode': '={{ $json.statusCode }}'}}),
     k('Geweigerd', 'respondToWebhook', 1.5, [420, 140], {'respondWith': 'json', 'responseBody': '{"fout":"ongeldige sleutel"}', 'options': {'responseCode': 401}})]
n = lambda *a: {'main': [[{'node': x, 'type': 'main', 'index': 0}] for x in a]}
V = {'Vraag': n('Sleutel geldig?'), 'Sleutel geldig?': n('Bouw verzoek', 'Geweigerd'), 'Bouw verzoek': n('Google'), 'Google': n('Antwoord')}
if S:   # per werkwoord een eigen knoop: het werkwoord staat vast in de knoop, niet in de invoer
    vorige = 'Bouw verzoek'
    for i, (m, body) in enumerate((('PATCH', True), ('POST', True), ('DELETE', False))):
        N += [als(m + '?', [640, 60 + 160 * i], '={{ $json.method }}', m), k('Google ' + m, 'httpRequest', 4.4, [860, 60 + 160 * i], dict(G, method=m, options=OPT, **({'sendBody': True, 'contentType': 'raw', 'rawContentType': 'application/json', 'body': '={{ $json.body }}'} if body else {})), credentials=C)]
        V['Google ' + m] = n('Antwoord'); V[vorige] = n(m + '?') if vorige == 'Bouw verzoek' else n(V[vorige]['main'][0][0]['node'], m + '?'); V[m + '?'] = n('Google ' + m); vorige = m + '?'
    V[vorige] = n(V[vorige]['main'][0][0]['node'], 'Google')
W = {'name': 'AI - Contacten-luik (' + soort + ')', 'nodes': N, 'connections': V, 'settings': {'executionOrder': 'v1', 'timezone': 'Europe/Amsterdam', 'saveDataSuccessExecution': 'none', 'saveDataErrorExecution': 'none', 'saveManualExecutions': False, 'saveExecutionProgress': False, 'callerPolicy': 'none'}}
json.dump(W, open(sys.argv[2], 'w'), ensure_ascii=False, indent=1); print(sys.argv[2], len(N), 'knopen')
