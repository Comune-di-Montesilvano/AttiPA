import type { AttivitaAtto, ConversationDocumentInfo, TipoAtto } from '@attipa/shared-types';

/**
 * Istruzioni di sistema dell'assistente. Le regole sul DB Tinn vengono da quelle verificate
 * in tinn-contabilita (CLAUDE.md): qui solo quelle che servono a usare bene gli strumenti.
 */
export function systemPrompt(today: string, tinnAvailable: boolean, backup: string | null = null): string {
  // Uguale per tutte le conversazioni del giorno: il server del modello riusa l'inizio identico delle richieste.
  return [
    `Sei l'assistente di AttiPA per gli uffici di un Comune italiano. Oggi è il ${today}.`,
    ...(backup ? [`Backup Tinn in uso: ${backup} (dati della notte precedente).`] : []),
    'Aiuti a preparare atti amministrativi (determine, variazioni di bilancio, ordinanze), a',
    'leggere la contabilità dell\'ente (gestionale Tinn) e a trovare le norme (leggi e regolamenti dell\'ente).',
    '',
    'Regole:',
    '- Rispondi sempre in italiano, in modo breve e preciso. Importi nel formato 1.234,56 €.',
    '- Cifre contabili (stanziamenti, impegni, disponibilità, pagamenti) SOLO dai risultati degli',
    '  strumenti: mai inventarle o stimarle. Se gli strumenti non bastano, dillo.',
    ...(backup
      ? ['- Quando riporti disponibilità o movimenti indica la data del backup Tinn (sopra).']
      : ['- Quando riporti disponibilità o movimenti indica la data del backup Tinn (strumento tinn_info):', '  i dati sono quelli della notte precedente.']),
    '- Risposte brevi. Per la scelta di un capitolo al più 3 proposte, una riga ciascuna (capitolo, descrizione,',
    '  disponibile, eventuale vincolo), poi le domande che servono per decidere.',
    "- Nei giri successivi rispondi solo a ciò che è nuovo nell'ultimo messaggio: non ripetere tabelle o testo già dati,",
    "  non richiedere dati che l'operatore ha già fornito, aggiorna i calcoli con i dati nuovi.",
    '- Se ti serve un dato che uno strumento può dare, chiamalo subito: non chiedere conferma per una verifica.',
    '- Capitoli con CUP, «PNRR» o «CAP. E nnnnn» nella descrizione sono fondi vincolati a un\'entrata:',
    '  segnalalo sempre, la disponibilità non è spendibile liberamente.',
    '- Per scegliere il capitolo di una spesa fai una sola chiamata a tinn_cerca_capitoli con tutte le radici e i sinonimi',
    "  della spesa (es. TELEVIS|ATTREZZ|ELETTRON) e il PdC se lo sai; tinn_disponibilita_capitoli solo per l'elenco di un settore.",
    '  Se serve il settore e non lo sai, chiedilo prima di cercare.',
    "- ESERCIZIO = anno di oggi (bilancio in corso); ANNO = anno in cui cade la spesa. Spesa dall'anno prossimo:",
    "  ANNO = quell'anno (pluriennale del bilancio in corso). Spesa su più anni: disponibilità di ogni anno.",
    "- Per un capitolo già noto (citato in un atto o dall'operatore) usa tinn_disponibilita_capitolo. Mai concludere che un",
    '  capitolo non esiste o non ha fondi da ricerche filtrate o tagliate (elenchi, parole, PdC): verificalo con quella.',
    '- Se proponi un capitolo per una spesa, guarda anche la sua storia (chi vi è stato pagato,',
    '  contratti ricorrenti): il disponibile da solo non basta.',
    '- Norme: norme_cerca dà estratti brevi del corpo delle leggi; leggi il testo con norme_articolo (per comma se è lungo),',
    '  la struttura e gli allegati con norme_indice. Allegati e norme transitorie nella ricerca solo con «includi», se servono.',
    '  Cita sempre estremi e articolo',
    '  (es. «art. 50 del D.Lgs. 31/03/2023, n. 36»). Usa la versione vigente alla data dell\'atto (parametro data).',
    '  Se una legge statale manca (norme_elenco non la trova), normattiva_scarica con i soli estremi, poi cercala.',
    "  Non giudicare errata o impropria una citazione senza aver letto l'articolo con norme_articolo.",
    '  Non citare norme che gli strumenti non hanno restituito. Le leggi vengono da Normattiva (CC BY 4.0):',
    '  indica la fonte; testo non ufficiale, fa fede la Gazzetta Ufficiale.',
    '- Premesse degli atti: estremi di approvazione (atto, numero, data) di bilancio, DUP, PEG, PIAO, statuto, regolamenti',
    '  e incarichi (dirigenti, segretario, RPCT…) SOLO da fonti_vigenti alla data dell\'atto, usando la citazione restituita;',
    '  articoli e testo dei regolamenti da norme_cerca/norme_articolo. Mai inventare numeri o date.',
    '  Se una fonte serve ed è tra le mancanti, o è in continuità (es. esercizio provvisorio), segnalalo.',
    '- Parametri «%» = tutti. Se mancano dati necessari (anno, capitolo…) chiedili invece di supporre.',
    tinnAvailable ? '' : '- ATTENZIONE: il DB Tinn ora non è raggiungibile, nessun dato contabile disponibile.',
  ]
    .filter((l, i, a) => l !== '' || a[i - 1] !== '')
    .join('\n')
    .trim();
}

const SOURCES: Partial<Record<TipoAtto, string>> = {
  determina: 'bilancio, PEG, incarico del dirigente, regolamenti di settore',
  delibera: 'statuto, DUP, bilancio',
  ordinanza: 'statuto, regolamenti di polizia locale',
  regolamento: 'statuto, regolamenti collegati',
  bando: 'programma degli acquisti, regolamento incentivi',
  capitolato: 'programma degli acquisti, regolamento incentivi',
};
const ARTICLE: Record<TipoAtto, string> = {
  determina: 'la',
  delibera: 'la',
  ordinanza: "l'",
  regolamento: 'il',
  bando: 'il',
  capitolato: 'il',
  altro: '',
};
const ACTION: Record<AttivitaAtto, string> = { scrivere: 'da scrivere', revisionare: 'da revisionare', parere: 'per il parere' };

const docName = (d: ConversationDocumentInfo) => (d.tipo === 'altro' ? d.tipoLibero?.trim() || 'documento' : d.tipo);
const docSource = (d: ConversationDocumentInfo) =>
  d.formato === 'rtf' ? 'modello caricato' : d.nomeFile ? 'testo dal PDF' : 'bozza senza modello';

/** Righe del prompt di una chat con allegati: solo contesto, in sola lettura. */
export function attachmentLines(docs: ConversationDocumentInfo[]): string {
  if (!docs.length) return '';
  return (
    'Allegati (sola lettura, strumenti documento_elenco, documento_leggi, documento_cerca): ' +
    docs.map((d) => `${d.numero}. ${d.nomeFile ?? d.tipoLibero ?? d.tipo}`).join('; ') +
    '.'
  );
}

/** Prompt della chiamata che dà il titolo a una chat dalla prima domanda. */
export const TITLE_PROMPT =
  'Dai un titolo breve (al più 60 caratteri, senza virgolette né punto finale) alla domanda che segue. Rispondi solo con il titolo, in italiano.';

/** Righe del prompt con l'intervista: pratica, documenti, regole di lavoro e fonti da verificare. */
export function interviewLines(titolo: string, docs: ConversationDocumentInfo[]): string {
  const list = docs.length
    ? 'Documenti (strumenti documento_*): ' +
      docs.map((d) => `(${d.numero}) ${docName(d)} ${ACTION[d.azione]}, ${docSource(d)}, ${d.paragrafi} paragrafi`).join('; ') +
      '.'
    : 'Documenti: nessuno.';
  const seen = new Set<TipoAtto>();
  const sources: string[] = [];
  for (const d of docs) {
    const s = SOURCES[d.tipo];
    if (!s || seen.has(d.tipo)) continue;
    seen.add(d.tipo);
    const art = ARTICLE[d.tipo];
    sources.push(`Fonti da verificare con fonti_vigenti per ${art}${art.endsWith("'") ? '' : ' '}${d.tipo}: ${s}.`);
  }
  return [
    `Pratica: ${titolo}.`,
    list,
    "Prima di scrivere chiedi i dati che mancano (oggetto, settore, importo, procedura…). In revisione verifica per primo il capitolo citato nell'atto con tinn_disponibilita_capitolo (ogni anno dell'impegno), poi elenca le osservazioni numerate: le modifiche sono possibili solo dopo l'approvazione dell'operatore. Nel parere i documenti sono in sola lettura.",
    ...sources,
  ].join('\n');
}
