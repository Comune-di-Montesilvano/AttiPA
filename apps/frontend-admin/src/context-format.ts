import { CONTEXT_LIMITS, CONTEXT_PRESETS, type ContextPreset, type ContextProfile, type ContextValues, type NormaScope, type NormaSearchResult } from '@attipa/shared-types';

/** Scelte del profilo di contesto: quanto testo delle norme arriva al modello. */
export const PRESET_OPTIONS: { value: ContextPreset; label: string; description: string }[] = [
  { value: 'piccolo', label: 'Piccolo', description: 'Modelli locali con finestra di circa 8k token: pochi risultati, estratti brevi.' },
  { value: 'medio', label: 'Medio', description: 'Modelli con finestra di circa 32k token. Predefinito.' },
  { value: 'grande', label: 'Grande', description: 'Modelli con finestra di 128k token o più: più risultati, estratti lunghi.' },
  { value: 'personalizzato', label: 'Personalizzato', description: 'Valori scelti a mano, entro i limiti.' },
];

const FIELD_LABELS: Record<keyof ContextValues, string> = {
  maxChars: 'Caratteri massimi per risposta',
  results: 'Risultati della ricerca',
  excerptChars: 'Caratteri per estratto',
  perDocument: 'Risultati massimi per documento',
  meaningOnly: 'Risultati «solo significato»',
  historyChars: 'Caratteri di conversazione',
};

/** Campi numerici del profilo personalizzato, con i limiti accettati dal backend. */
export const CONTEXT_FIELDS: { key: keyof ContextValues; label: string; min: number; max: number }[] = (
  Object.keys(CONTEXT_LIMITS) as (keyof ContextValues)[]
).map((key) => ({ key, label: FIELD_LABELS[key], min: CONTEXT_LIMITS[key][0], max: CONTEXT_LIMITS[key][1] }));

/** Profilo dopo la scelta di un preset: i valori del preset, o i correnti per «personalizzato». */
export function profileForPreset(preset: ContextPreset, current: ContextProfile): ContextProfile {
  return preset === 'personalizzato' ? { ...current, preset } : { ...CONTEXT_PRESETS[preset] };
}

/** Descrizione breve del profilo di un token (null = quello dell'assistente). */
export function profileLabel(p: ContextProfile | null): string {
  if (!p) return "dell'assistente";
  if (p.preset !== 'personalizzato') return p.preset;
  // Separatore esplicito: per l'italiano CLDR non raggruppa i numeri di 4 cifre (6000).
  const chars = String(p.maxChars).replace(/\B(?=(\d{3})+$)/g, '.');
  return `personalizzato (${p.results} risultati, ${chars} caratteri)`;
}

/** Etichetta della parte del testo di un risultato; null per il corpo. */
export function scopeLabel(scope: NormaScope, annex: string | null): string | null {
  if (scope === 'allegato') return annex ? `allegato ${annex}` : 'allegato';
  if (scope === 'transitorie') return 'norme transitorie';
  if (scope === 'abrogato') return 'abrogato';
  return null;
}

/** Riga con i passaggi pertinenti lasciati fuori dalla ricerca; null se nessuno. */
export function excludedLine(excluded: NormaSearchResult['excluded']): string | null {
  const parts: string[] = [];
  if (excluded.allegato) parts.push(`${excluded.allegato} passaggi negli allegati`);
  if (excluded.transitorie) parts.push(`${excluded.transitorie}${parts.length ? '' : ' passaggi'} nelle norme transitorie`);
  return parts.length ? `Esclusi dalla ricerca: ${parts.join(', ')}.` : null;
}
