/**
 * Verifica ogni URN del catalogo delle leggi su Normattiva (tramite normattiva-gateway `/resolve`):
 * atto trovato, unico, vigente, con tipo, data e numero dell'URN. Si esegue a mano e prima di ogni
 * rilascio, non in CI (chiamate in rete, ~2 s per voce). Stampa il Markdown dell'esito; esce con 1 se
 * qualche voce non è conforme.
 *
 *   docker compose cp apps/backend/scripts backend:/app/apps/backend/
 *   docker compose exec -T backend sh -c 'cd /app/apps/backend && node scripts/verify-law-catalog.ts' > docs/catalogo-leggi-verifica.md
 */
import { LAW_CATALOG } from '../src/norme/law-catalog.ts';

interface Candidate {
  urn: string;
  estremi: string;
  vigente: boolean;
}

const base = (process.env['NORMATTIVA_GATEWAY_URL'] || 'http://normattiva-gateway:8000').replace(/\/+$/, '');

async function resolve(urn: string): Promise<Candidate[]> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${base}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urn }),
      signal: AbortSignal.timeout(180_000),
    });
    if (r.status === 503 && attempt < 3) continue;
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return ((await r.json()) as { candidati: Candidate[] }).candidati;
  }
}

const problems: string[] = [];
let ok = 0;
for (const e of LAW_CATALOG) {
  let issue: string | null = null;
  try {
    const found = await resolve(e.urn);
    const same = found.filter((c) => c.urn === e.urn);
    if (!same.length) issue = found.length ? `URN diverso: ${found.map((c) => c.urn).join(', ')}` : 'non trovato';
    else if (same.length > 1) issue = 'più atti con lo stesso URN';
    else if (!same[0]!.vigente) issue = 'abrogato';
  } catch (err) {
    issue = `errore: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (issue) problems.push(`| ${e.key} | ${e.estremi} | ${e.urn} | ${issue} |`);
  else ok++;
  process.stderr.write(`${issue ? '✗' : '✓'} ${e.key}${issue ? ` — ${issue}` : ''}\n`);
}

const today = new Date().toISOString().slice(0, 10);
const out = [
  '# Verifica del catalogo delle leggi',
  '',
  `Data: ${today}. Voci: ${LAW_CATALOG.length}, conformi: ${ok}, non conformi: ${problems.length}.`,
  'Controllo: URN trovato su Normattiva (`ricerca/avanzata` per tipo, data e numero), unico e vigente',
  '(non in `classeProvvedimento` 3). Script: `apps/backend/scripts/verify-law-catalog.ts`.',
  '',
];
if (problems.length) out.push('| Chiave | Estremi | URN | Esito |', '|---|---|---|---|', ...problems, '');
process.stdout.write(out.join('\n'));
process.exitCode = problems.length ? 1 : 0;
