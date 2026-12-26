// wv5171: hoe staat de schakelaar (uit | mee | mcp)? Is de teller even weg, dan geldt de laatst bekende stand. Daarna gaat de vraag van Valideer verzoek door.
const v = $('Valideer verzoek').first().json, r = $input.first().json || {}, g = $getWorkflowStaticData('global');
const goed = ['uit', 'mee', 'mcp'].includes(r.stand);
if (goed && g.mcp_stand !== r.stand) g.mcp_stand = r.stand;
return [{ json: { ...v, mcp_stand: goed ? r.stand : (g.mcp_stand || 'uit') } }];
