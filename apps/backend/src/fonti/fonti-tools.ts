import { FONTE_AREE, type ChecklistResponse, type VigentiResponse } from '@attipa/shared-types';
import type { ToolDefinition } from '../llm/llm.types.js';
import { MAX_CHARS_TO_MODEL } from '../tools/tinn-tools.js';

export const FONTI_VIGENTI = 'fonti_vigenti';
export const FONTI_PREFIX = 'fonti_';

export const FONTI_TOOLS: ToolDefinition[] = [
  {
    name: FONTI_VIGENTI,
    description:
      "Estremi degli atti dell'ente in vigore a una data (bilancio, DUP, PEG, PIAO, statuto, regolamenti…) con la citazione " +
      'pronta per le premesse di un atto, incarichi attivi (dirigenti, responsabili, segretario, RPCT…) con l\'atto di nomina, ' +
      'e voci obbligatorie mancanti o scadute.',
    parameters: {
      type: 'object',
      properties: {
        data: { type: 'string', description: "Data dell'atto (GG/MM/AAAA o AAAA-MM-GG). Assente = oggi." },
        area: { type: 'string', description: 'Solo un\'area. Assente = tutte.', enum: [...FONTE_AREE] },
      },
      required: [],
    },
  },
];

const CUT_NOTE = "Elenco tagliato per lunghezza: richiamare fonti_vigenti con il parametro area per vedere il resto.";

/** Risultato di fonti_vigenti per il modello, in JSON entro MAX_CHARS_TO_MODEL (taglia dalla coda). */
export function vigentiForModel(v: VigentiResponse, c: ChecklistResponse): string {
  const fonti = v.fonti.map((f) => ({
    nome: f.nome,
    area: f.area,
    stato: f.stato,
    citazione: f.citazione,
    vigente_dal: f.versione.validFrom,
    vigente_al: f.versione.validTo,
    ...(f.avvisi.length ? { avvisi: f.avvisi } : {}),
  }));
  const incarichi = v.incarichi.map((a) => ({
    ruolo: a.role === 'altro' ? (a.roleLabel ?? 'altro') : a.role,
    persona: a.person,
    struttura: a.struttura,
    interim: a.interim,
    citazione: a.citazione,
    scadenza: a.validTo,
  }));
  const mancanti = c.items.filter((i) => i.stato === 'mancante' || i.stato === 'scaduta').map((i) => `${i.nome} (${i.stato})`);
  const body = (f: typeof fonti, a: typeof incarichi, cut: boolean) =>
    JSON.stringify({
      data: v.data,
      fonti: f,
      incarichi: a,
      mancanti,
      ...(c.avvisi.length ? { avvisi: c.avvisi } : {}),
      ...(cut ? { nota: CUT_NOTE } : {}),
    });
  let f = fonti;
  let a = incarichi;
  let text = body(f, a, false);
  while (text.length > MAX_CHARS_TO_MODEL && (f.length > 0 || a.length > 0)) {
    if (f.length >= a.length) f = f.slice(0, -1);
    else a = a.slice(0, -1);
    text = body(f, a, true);
  }
  return text;
}
