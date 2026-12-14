import {
  FONTE_AREE,
  RUOLI_PER_STRUTTURA,
  RUOLI_UNICI,
  type AppointmentRole,
  type ChecklistResponse,
  type FonteArea,
  type VigentiResponse,
} from '@attipa/shared-types';
import type { ToolDefinition } from '../llm/llm.types.js';
/** Caratteri massimi di fonti_vigenti per il modello (propri: i risultati Tinn hanno un limite più basso). */
export const FONTI_MAX_CHARS = 15_000;
import { ROLE_LABELS, UNLINKED_PREFIX } from './checklist.js';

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

const CUT_NOTE = 'Elenco tagliato per lunghezza: richiamare fonti_vigenti con il parametro area per vedere il resto.';
const CUT_NOTE_AREA = "Elenco tagliato per lunghezza: non tutti i dati sono mostrati, dirlo all'operatore.";

/** Ordine degli incarichi per le premesse: ruoli unici (segretario, RPCT…), poi titolari delle strutture, poi gli altri. */
const roleRank = (role: AppointmentRole): number => {
  const u = RUOLI_UNICI.indexOf(role);
  if (u >= 0) return u;
  return RUOLI_PER_STRUTTURA.includes(role) ? 100 : 200;
};

/** Risultato di fonti_vigenti per il modello, in JSON entro FONTI_MAX_CHARS (taglia dalla coda). */
export function vigentiForModel(v: VigentiResponse, c: ChecklistResponse, area?: FonteArea): string {
  let fonti = v.fonti.map((f) => ({
    nome: f.nome,
    area: f.area,
    stato: f.stato,
    citazione: f.citazione,
    vigente_dal: f.versione.validFrom,
    vigente_al: f.versione.validTo,
    ...(f.avvisi.length ? { avvisi: f.avvisi } : {}),
  }));
  // Persona e struttura sono già nella citazione.
  let incarichi = [...v.incarichi]
    .sort((a, b) => roleRank(a.role) - roleRank(b.role))
    .map((a) => ({
      ruolo: a.role === 'altro' ? (a.roleLabel ?? 'altro') : ROLE_LABELS[a.role],
      citazione: a.citazione,
      scadenza: a.validTo,
      ...(a.interim ? { interim: true } : {}),
    }));
  const items = area ? c.items.filter((i) => i.area === area) : c.items;
  // Voci senza testo ma con estremi verificati sono già tra le fonti (con il loro avviso).
  const inFonti = new Set(v.fonti.map((f) => f.key));
  let mancanti = items
    .filter((i) => (i.stato === 'mancante' || i.stato === 'scaduta') && !inFonti.has(i.key))
    .map((i) => ({
      nome: i.nome,
      stato: i.stato,
      ...(i.avvisi.length ? { avvisi: i.avvisi } : {}),
      ...(i.scoperte?.length ? { strutture_scoperte: i.scoperte.map((u) => u.name) } : {}),
    }));
  // Avvisi generali senza quelli amministrativi, più gli avvisi delle voci incarico presenti (scadenze, mandato).
  let avvisi = [
    ...c.avvisi.filter((a) => !a.startsWith(UNLINKED_PREFIX)),
    ...items.filter((i) => i.area === 'incarichi' && (i.stato === 'presente' || i.stato === 'continuita')).flatMap((i) => i.avvisi.map((a) => `${i.nome}: ${a}`)),
  ];
  let cut = false;
  const body = () =>
    JSON.stringify({
      data: v.data,
      fonti,
      incarichi,
      mancanti,
      ...(avvisi.length ? { avvisi } : {}),
      ...(cut ? { nota: area ? CUT_NOTE_AREA : CUT_NOTE } : {}),
    });
  let text = body();
  while (text.length > FONTI_MAX_CHARS) {
    cut = true;
    if (fonti.length || incarichi.length) {
      if (fonti.length >= incarichi.length) fonti = fonti.slice(0, -1);
      else incarichi = incarichi.slice(0, -1);
    } else if (mancanti.length) mancanti = mancanti.slice(0, -1);
    else if (avvisi.length) avvisi = avvisi.slice(0, -1);
    else break;
    text = body();
  }
  return text;
}
