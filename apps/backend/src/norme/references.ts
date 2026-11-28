/** Sigle dei tipi di atto più comuni negli URN NIR. */
const ABBREVIATIONS: Record<string, string> = {
  'legge': 'L.',
  'decreto.legislativo': 'D.Lgs.',
  'decreto.legge': 'D.L.',
  'decreto.del.presidente.della.repubblica': 'D.P.R.',
  'decreto.del.presidente.del.consiglio.dei.ministri': 'D.P.C.M.',
  'regio.decreto': 'R.D.',
  'legge.costituzionale': 'L. cost.',
};

const URN_RE = /^urn:nir:[^:]+:([^:]+):(\d{4})-(\d{2})-(\d{2})(?:;([0-9]+[a-z]*))?/;

/** Estremi brevi da un URN: «D.Lgs. 31/03/2023, n. 36». Admin può correggerli. */
export function referenceFromUrn(urn: string): string {
  const m = URN_RE.exec(urn);
  if (!m) return urn;
  const [, type, y, mo, d, num] = m;
  const label = ABBREVIATIONS[type!] ?? type!.replace(/\./g, ' ');
  return `${label} ${d}/${mo}/${y}${num ? `, n. ${num}` : ''}`;
}

/** dataVigenza di Normattiva (AAAAMMGG) in AAAA-MM-GG; null se assente o non valida. */
export function vigenzaDate(value: string | null | undefined): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(value ?? '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Data di oggi a Roma (AAAA-MM-GG): la vigenza si misura sul calendario dell'ente. */
export function todayRome(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
}

/** Titolo di Normattiva senza il codice redazionale della GU in coda («… (23G00044)»). */
export function lawTitle(title: string): string {
  return title.trim().replace(/ ?\(\d{2,3}[A-Z]\d{4,5}\)$/, '');
}
