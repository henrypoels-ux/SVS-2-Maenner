# SVS-2-Maenner — Mannschaftskasse

Web-App zur Verwaltung der Mannschaftskasse der 2. Herren des SV Straelen.

## Funktionen
- Spielerverwaltung mit individuellem Saldo
- Strafenkatalog, Strafen & Gutschriften
- Theke-Saldo, Bargeld-Bewegungen und Ausgaben
- PayPal-→-Bank-Übertragung und sonstige Einnahmen
- Sammelstrafen / Sonderbeiträge
- PDF-Export (Spieler- und Monatsabrechnung)
- Passwortschutz

## Technik
Statische Single-Page-App (`index.html`, HTML/CSS/JS in einer Datei) mit **Supabase** als Backend. Deployment über **GitHub Pages**.

## Entwicklung
Änderungen an `index.html` vornehmen — GitHub Pages veröffentlicht den `main`-Branch automatisch.

## Claude-Connector (MCP)
1. `supabase/01_einzahlungen.sql` im Supabase SQL-Editor ausführen, direkt danach diesen Stand auf `main` bringen.
2. `supabase/02_mcp.sql` ausführen, dann `select kasse_mcp_neuer_schluessel();` (Schlüssel nirgends ins Repo schreiben).
3. `mcp/index.ts` als Edge Function `kasse-mcp` deployen, „Verify JWT" ausschalten.
4. In Claude als eigenen Connector hinzufügen: `https://tihbucyrlmjvsqsognid.supabase.co/functions/v1/kasse-mcp?key=<Schlüssel>`
