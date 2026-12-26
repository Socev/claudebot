const s = $('Weeg').first(0, $runIndex).json;
return s.vragen.map((v, i) => ({ json: { nr: i, begin: Date.now(), rpc: { jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: v.naam, arguments: v.args } } } }));
