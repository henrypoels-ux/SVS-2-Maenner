// @ts-nocheck
// Mannschaftskasse 2. Herren – MCP-Server (Streamable HTTP, JSON-RPC 2.0), Supabase Edge Function "kasse-mcp".
// Zugriff nur mit ?key=<Schlüssel> (siehe supabase/02_mcp.sql und 03_uebertraege.sql). "Verify JWT" muss aus sein.
const RPC = 'https://tihbucyrlmjvsqsognid.supabase.co/rest/v1/rpc/';
const APIKEY = 'sb_publishable_VjS9AAzqtdrLYzJRP1GoTQ_Gm4n6La3';
const SAISON = ['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12','2027-01','2027-02','2027-03','2027-04','2027-05'];

async function rpc(fn, body) {
  const r = await fetch(RPC + fn, { method: 'POST', headers: { apikey: APIKEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message === 'token' ? 'Zugangsschlüssel ungültig' : 'Datenbankfehler: ' + (j.message || r.status));
  return j;
}
const heute = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
const r2 = x => Math.round(x * 100) / 100;
const norm = s => String(s || '').toLowerCase().replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss').replace(/[^a-z0-9]+/g,' ').trim();
function datumOk(d) { if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0,10) !== d) throw new Error('Datum ungültig (JJJJ-MM-TT): ' + d); return d; }
function betragOk(b) { if (typeof b !== 'number' || !(b > 0) || b > 5000) throw new Error('Betrag ungültig: ' + b); return r2(b); }

// Name -> Spieler. Nur eindeutige Treffer, sonst Fehler mit Kandidaten (nie raten)
function finde(players, name) {
  const n = norm(name);
  let t = players.filter(p => norm(p.name) === n);
  if (!t.length) { const w = n.split(' '); t = players.filter(p => w.every(x => norm(p.name).split(' ').includes(x))); }
  if (t.length !== 1) throw new Error(t.length ? `"${name}" ist nicht eindeutig: ${t.map(p => p.name).join(', ')}` : `Spieler "${name}" nicht gefunden`);
  return t[0];
}
// gleiche Rechnung wie in index.html (playerSaldo)
function saldo(d, p) {
  const bis = heute().slice(0, 7), cfg = d.config || {};
  const mb = Number(cfg.monatsbeitrag ?? 15), mmb = Number(cfg.mannschaftsbeitrag ?? 10);
  const months = p.months && Object.keys(p.months).length ? p.months : Object.fromEntries(SAISON.map(k => [k, true]));
  const beitrag = p.status !== 'aktiv' ? 0 : SAISON.filter(k => months[k] && k <= bis).length * ((p.art !== 'mannschaft' ? mb : 0) + (p.art !== 'monat' ? mmb : 0));
  const strafen = d.strafen.filter(s => s.player_id === p.id && String(s.datum).slice(0,7) <= bis).reduce((a, x) => a + (x.typ === 'gutschrift' ? -1 : 1) * Number(x.betrag), 0);
  const ein = d.einnahmen.filter(e => e.player_id === p.id && e.monat <= bis).reduce((a, e) => a + Number(e.bank || 0) + Number(e.paypal || 0), 0);
  return r2(beitrag + strafen - ein);
}

async function callTool(name, a, key) {
  const d = await rpc('kasse_mcp_lesen', { p_token: key });
  const nameVon = id => d.players.find(p => p.id === id)?.name || '?';

  if (name === 'kasse_uebersicht') return {
    heute: heute(),
    spieler: d.players.map(p => ({ name: p.name, status: p.status, offen: saldo(d, p) })).sort((x, y) => x.name.localeCompare(y.name, 'de')),
    hinweis: 'offen > 0 = schuldet, < 0 = Guthaben',
    paypal_saldo: r2(d.einnahmen.reduce((s, e) => s + Number(e.paypal || 0), 0) + d.sonstige.filter(x => x.quelle === 'paypal').reduce((s, x) => s + Number(x.betrag), 0) - d.transfers.reduce((s, t) => s + Number(t.betrag), 0)),
    katalog: d.katalog.map(k => ({ name: k.name, betrag: Number(k.betrag) })),
  };

  if (name === 'buchungen_liste') {
    const p = a.spieler ? finde(d.players, a.spieler) : null;
    const f = x => !p || x.player_id === p.id;
    const neu = (l) => l.sort((x, y) => String(y.datum || y.monat).localeCompare(String(x.datum || x.monat))).slice(0, a.limit || 30);
    return {
      strafen_und_gutschriften: neu(d.strafen.filter(f)).map(s => ({ id: s.id, spieler: nameVon(s.player_id), typ: s.typ, grund: s.grund, betrag: Number(s.betrag), datum: s.datum })),
      einzahlungen: neu(d.einnahmen.filter(e => f(e) && (Number(e.bank) || Number(e.paypal)))).map(e => ({ id: e.id, spieler: nameVon(e.player_id), monat: e.monat, datum: e.datum, bank: Number(e.bank), paypal: Number(e.paypal) })),
      sonstige: p ? [] : neu(d.sonstige.slice()),
      ausgaben: neu(d.ausgaben.filter(x => !p || x.player_id === p.id)).map(x => ({ id: x.id, kategorie: x.kategorie, betrag: Number(x.betrag), quelle: x.quelle, datum: x.datum, art: x.art || undefined, bezahlt_von: x.bezahlt_von || undefined })),
      uebertraege_paypal_bank: p ? [] : neu(d.transfers.slice()).map(t => ({ id: t.id, datum: t.datum, monat: t.monat, betrag: Number(t.betrag) })),
    };
  }

  if (name === 'einzahlungen_eintragen') {
    const rows = [], namen = [], doppelt = [];
    for (const z of a.einzahlungen || []) {
      const p = finde(d.players, z.spieler), betrag = betragOk(z.betrag), datum = datumOk(z.datum || heute());
      if (!['bank','paypal'].includes(z.konto)) throw new Error('konto muss "bank" oder "paypal" sein');
      const monat = z.monat || datum.slice(0, 7);
      if (!SAISON.includes(monat)) throw new Error('Monat außerhalb der Saison: ' + monat);
      // bereits in der Datenbank? (Altbuchungen ohne Datum zählen über den Monat)
      const da = d.einnahmen.some(e => e.player_id === p.id && Number(e[z.konto]) === betrag && (e.datum ? e.datum === datum : e.monat === monat));
      const info = { spieler: p.name, betrag, konto: z.konto, datum, monat };
      if (da && !z.trotz_dublette) { doppelt.push(info); continue; }
      rows.push({ player_id: p.id, monat, datum, bank: z.konto === 'bank' ? betrag : 0, paypal: z.konto === 'paypal' ? betrag : 0 });
      namen.push(info);
    }
    if (rows.length) await rpc('kasse_mcp_buchen', { p_token: key, p_einzahlungen: rows });
    return { eingetragen: namen, summe: r2(namen.reduce((s, x) => s + x.betrag, 0)), uebersprungen_weil_schon_vorhanden: doppelt };
  }

  if (name === 'strafen_eintragen') {
    const typ = a.typ || 'strafe';
    if (!['strafe','gutschrift'].includes(typ)) throw new Error('typ muss "strafe" oder "gutschrift" sein');
    const gruppen = { aktive: ['aktiv'], aktive_und_ajugend: ['aktiv','ajugend'], ajugend: ['ajugend'], coaches: ['coach'] };
    let ziel = a.gruppe ? d.players.filter(p => (gruppen[a.gruppe] || []).includes(p.status)) : [];
    ziel = ziel.concat((a.spieler || []).map(n => finde(d.players, n)));
    const ohne = (a.ohne || []).map(n => finde(d.players, n).id);
    ziel = [...new Map(ziel.map(p => [p.id, p])).values()].filter(p => !ohne.includes(p.id));
    if (!ziel.length) throw new Error('Keine Empfänger (gruppe oder spieler angeben)');
    const k = d.katalog.find(x => norm(x.name) === norm(a.grund));
    const betrag = betragOk(a.betrag ?? (k ? Number(k.betrag) : undefined));
    const grund = k ? k.name : String(a.grund || '').trim();
    if (!grund) throw new Error('grund fehlt');
    const datum = datumOk(a.datum || heute());
    const schon = ziel.filter(p => d.strafen.some(s => s.player_id === p.id && s.typ === typ && s.grund === grund && s.datum === datum));
    if (schon.length && !a.trotz_dublette) return { nichts_gebucht: true, schon_vorhanden_fuer: schon.map(p => p.name), grund, datum };
    await rpc('kasse_mcp_buchen', { p_token: key, p_strafen: ziel.map(p => ({ player_id: p.id, typ, grund, betrag, datum, anmerkung: a.anmerkung || null })) });
    return { eingetragen: ziel.map(p => p.name), anzahl: ziel.length, typ, grund, betrag_je_spieler: betrag, summe: r2(betrag * ziel.length), datum };
  }

  if (name === 'sonstige_einnahme_eintragen') {
    if (!['bank','paypal'].includes(a.konto)) throw new Error('konto muss "bank" oder "paypal" sein');
    const row = { text: String(a.text || 'Sonstige Einnahme'), betrag: betragOk(a.betrag), quelle: a.konto, datum: datumOk(a.datum || heute()) };
    await rpc('kasse_mcp_buchen', { p_token: key, p_sonstige: [row] });
    return { eingetragen: row };
  }

  if (name === 'ausgabe_eintragen') {
    const betrag = betragOk(a.betrag), datum = datumOk(a.datum || heute()), schiri = !!a.schiedsrichter;
    const p = a.bezahlt_von_spieler ? finde(d.players, a.bezahlt_von_spieler) : null;
    if (p && !schiri) throw new Error('bezahlt_von_spieler geht nur bei Schiedsrichter');
    if (!p && !['bar','bank'].includes(a.quelle)) throw new Error('quelle muss "bar" oder "bank" sein');
    if (schiri && !p && a.quelle !== 'bar') throw new Error('Schiedsrichter wird aus der Barkasse oder von einem Spieler bezahlt');
    const row = { kategorie: schiri ? 'Schiedsrichterabrechnung' : String(a.zweck || '').trim(), betrag, quelle: p ? 'spieler' : a.quelle, datum };
    if (!row.kategorie) throw new Error('zweck fehlt');
    if (schiri) { row.art = 'schiri'; row.bezahlt_von = p ? p.name : 'Barkasse'; if (p) row.player_id = p.id; }
    const da = d.ausgaben.filter(x => Number(x.betrag) === betrag && x.datum === datum);
    if (da.length && !a.trotz_dublette) return { nichts_gebucht: true, schon_vorhanden: da.map(x => ({ id: x.id, kategorie: x.kategorie, betrag, datum, quelle: x.quelle })) };
    await rpc('kasse_mcp_ausgabe', { p_token: key, p: row });
    return { eingetragen: row, gutschrift_fuer: p ? p.name : undefined };
  }

  if (name === 'uebertrag_eintragen') {
    // eigener Grenzwert: Überträge sind Sammelbeträge
    if (typeof a.betrag !== 'number' || !(a.betrag > 0) || a.betrag > 100000) throw new Error('Betrag ungültig: ' + a.betrag);
    const betrag = r2(a.betrag), datum = datumOk(a.datum || heute()), monat = datum.slice(0, 7);
    const da = d.transfers.some(t => Number(t.betrag) === betrag && (t.datum ? t.datum === datum : t.monat === monat));
    if (da && !a.trotz_dublette) return { nichts_gebucht: true, schon_vorhanden: { betrag, datum } };
    await rpc('kasse_mcp_buchen', { p_token: key, p_uebertraege: [{ betrag, datum, monat }] });
    return { eingetragen: { uebertrag_paypal_an_bank: betrag, datum } };
  }

  if (name === 'eintrag_loeschen') {
    const n = await rpc('kasse_mcp_loeschen', { p_token: key, p_art: a.art, p_ids: (a.ids || []).map(String) });
    return { geloescht: n };
  }
  throw new Error('Unbekanntes Werkzeug');
}

const S = { type: 'string' }, B = { type: 'boolean' }, Z = { type: 'number' }, L = { type: 'array', items: S };
const KONTO = { type: 'string', enum: ['bank','paypal'] };
const tool = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required } });
const TOOLS = [
  tool('kasse_uebersicht', 'Alle Spieler mit offenem Betrag und der Strafenkatalog. Vor dem ersten Buchen aufrufen.'),
  tool('buchungen_liste', 'Letzte Strafen, Gutschriften, Einzahlungen, Ausgaben und Überträge, optional je Spieler.', { spieler: S, limit: Z }),
  tool('einzahlungen_eintragen', 'Einzahlungen buchen. datum = Eingang laut Kontoauszug (Standard heute), monat = Zuordnung JJJJ-MM (Standard: Monat des Datums). Bereits vorhandene werden übersprungen.',
    { einzahlungen: { type: 'array', items: { type: 'object', properties: { spieler: S, betrag: Z, konto: KONTO, datum: S, monat: S, trotz_dublette: B }, required: ['spieler','betrag','konto'] } } }, ['einzahlungen']),
  tool('strafen_eintragen', 'Strafe oder Gutschrift für einzelne Spieler oder eine Gruppe (Sammelstrafe). Ohne betrag gilt der Katalogbetrag.',
    { grund: S, betrag: Z, typ: { type: 'string', enum: ['strafe','gutschrift'] }, gruppe: { type: 'string', enum: ['aktive','aktive_und_ajugend','ajugend','coaches'] }, spieler: L, ohne: L, datum: S, anmerkung: S, trotz_dublette: B }, ['grund']),
  tool('sonstige_einnahme_eintragen', 'Einnahme ohne Spielerbezug.', { text: S, betrag: Z, konto: KONTO, datum: S }, ['text','betrag','konto']),
  tool('uebertrag_eintragen', 'Übertrag von PayPal auf das Bankkonto buchen (keine Einnahme eines Spielers, z. B. "Instant Transfer" von PayPal im Kontoauszug). Jeder Übertrag einzeln mit Datum.', { betrag: Z, datum: S, trotz_dublette: B }, ['betrag']),
  tool('ausgabe_eintragen', 'Ausgabe der Mannschaftskasse buchen. quelle = bar oder bank (auch PayPal-Abbuchung vom Bankkonto). Schiedsrichter: schiedsrichter=true; hat ein Spieler ihn bezahlt, bezahlt_von_spieler angeben (er bekommt automatisch eine Gutschrift). Private Fehlbuchungen nicht eintragen.',
    { zweck: S, betrag: Z, quelle: { type: 'string', enum: ['bar','bank'] }, datum: S, schiedsrichter: B, bezahlt_von_spieler: S, trotz_dublette: B }, ['betrag']),
  tool('eintrag_loeschen', 'Falsche Buchungen löschen (ids aus buchungen_liste).', { art: { type: 'string', enum: ['strafe','einzahlung','sonstige','uebertrag','ausgabe'] }, ids: L }, ['art','ids']),
];

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS, DELETE' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...CORS } });
async function handle(msg, key) {
  const { id, method, params } = msg || {};
  if (id === undefined) return null;
  if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'mannschaftskasse', version: '1.0.0' }, instructions: 'Mannschaftskasse 2. Herren SV Straelen. Unklare oder nicht zuordenbare Namen nachfragen, nie raten. Vor Sammelstrafen und vor dem Buchen aus Kontoauszügen kurz die Liste bestätigen lassen.' } };
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    try { const out = await callTool(params?.name, params?.arguments || {}, key); return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] } }; }
    catch (e) { return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Fehler: ' + e.message }], isError: true } }; }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unbekannte Methode' } };
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: CORS });
  const key = new URL(req.url).searchParams.get('key') || '';
  if (key.length < 20) return json({ error: 'key fehlt' }, 401);
  let body; try { body = await req.json(); } catch { return json({ error: 'kein JSON' }, 400); }
  if (Array.isArray(body)) { const res = (await Promise.all(body.map(m => handle(m, key)))).filter(Boolean); return res.length ? json(res) : new Response(null, { status: 202, headers: CORS }); }
  const res = await handle(body, key);
  return res ? json(res) : new Response(null, { status: 202, headers: CORS });
});
