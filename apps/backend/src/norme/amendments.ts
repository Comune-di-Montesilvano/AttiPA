/**
 * Testi che modificano altre norme e commi collegati: il modello deve leggere il testo vigente
 * dell'articolo modificato, non la novella, e i commi che derogano a quello letto. Funzioni pure.
 */

/** Estremi di un atto statale nel testo («decreto legislativo 7 marzo 2005, n. 82»). */
const ACT =
  "(?:decreto legislativo|decreto-legge|decreto legge|decreto del Presidente della Repubblica|regio decreto|legge costituzionale|legge)\\s+\\d{1,2}°?\\s+[a-zà-ù]+\\s+\\d{4},?\\s+n\\.\\s*\\d+";
/** Verbo della modifica, dopo il bersaglio: «è sostituito dal seguente», «sono aggiunti», «è abrogato»… */
const VERB = "(?:è|e'|sono)\\s+(?:sostituit|aggiunt|inserit|abrogat|soppress|modificat|apportat)";
/** Un carattere della stessa frase: niente «;» né fine frase («. » e maiuscola; «n. 82» resta). Maiuscole contano. */
const SAME_SENTENCE = '(?:(?!\\.\\s+[A-ZÀ-Ù])[^;])';
/**
 * «[Al comma 5 del]l'articolo 35 del decreto legislativo 7 marzo 2005, n. 82, … è aggiunto»: fra numero
 * dell'articolo ed estremi al più 120 caratteri della stessa frase (es. «del codice del consumo, di cui al»), fra
 * estremi e verbo al più 250 (conversione in legge, «dopo il comma 4»).
 */
const AMEND_RE = new RegExp(`\\b[Aa]rticol[oi]\\s+(\\d+(?:-[a-z]+)?)\\b${SAME_SENTENCE}{0,120}?\\b(${ACT})${SAME_SENTENCE}{0,250}?(?<!\\p{L})${VERB}`, 'gu');

/** Articoli di altri atti modificati dal testo, senza doppioni: «art. 5 del decreto legislativo 7 marzo 2005, n. 82». */
export function amendedTargets(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(AMEND_RE)) out.add(`art. ${m[1]} del ${m[2]!.replace(/\s+/g, ' ')}`);
  return [...out];
}

/** Nota per il modello su un testo che modifica altre norme. */
export function amendmentNote(targets: string[]): string {
  return (
    `Testo che modifica ${targets.join('; ')}: non è la regola vigente (la norma modificata può essere cambiata ancora dopo). ` +
    "Leggere il testo vigente dell'articolo modificato con norme_articolo (se la legge manca: normattiva_scarica)."
  );
}

/** Riferimento a un altro atto o articolo subito dopo «comma N»: non è un comma dello stesso articolo. */
const OTHER_ACT = /^\s*,?\s*(?:dell['’]\s*art|del(?:la|lo)?\s+(?:decreto|legge|regolamento|codice|testo|d\.\s*lgs|d\.\s*l\.|d\.p\.r))/i;
/** Comma abrogato nel testo Normattiva («2-bis. COMMA ABROGATO DAL …»): nulla da leggere. */
const ABROGATED = /^\S+\s+\(*COMMA ABROGATO/;
const COMMA_REF = /\bcomm[ai]\s+(\d+(?:-[a-z]+)?(?:\s*(?:,|e)\s*\d+(?:-[a-z]+)?)*)/gi;

/** Commi dello stesso articolo che il testo richiama («di cui al comma 1», «commi 1 e 3»). */
function referencedCommi(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(COMMA_REF)) {
    if (OTHER_ACT.test(text.slice(m.index + m[0].length, m.index + m[0].length + 40))) continue;
    for (const n of m[1]!.split(/\s*(?:,|\be\b)\s*/)) if (n) out.add(n.toLowerCase());
  }
  return out;
}

/**
 * Commi dello stesso articolo collegati a `want`: quelli che lo richiamano (spesso deroghe o importi
 * aggiornati, come «A decorrere dal… il divieto di cui al comma 1 è riferito a…») e quelli numerati
 * `want-bis`, `want-ter`…, aggiunti dopo.
 */
export function linkedCommi(commi: { comma: string; text: string }[], want: string): { comma: string; text: string }[] {
  return commi.filter(
    (c) => c.comma && c.comma !== want && !ABROGATED.test(c.text) && (c.comma.startsWith(`${want}-`) || referencedCommi(c.text).has(want)),
  );
}

/** Decorrenza («A decorrere dal 1° gennaio 2023», «dal 1° luglio 2020»). */
const FROM_DATE = /\b(?:[Aa] decorrere dal|[Aa] partire dal|[Dd]al)\s+(?:1°|\d{1,2})\s+[a-zà-ù]+\s+\d{4}\b/;
/** Verbo che cambia il contenuto di un altro comma: importo, soglia o testo. */
const UPDATE_VERB = /(?<!\p{L})(?:è|e'|sono)\s+(?:riferit|sostituit|elevat|ridott|aumentat|fissat|rideterminat)|\bsi applica/u;

/**
 * Commi che aggiornano altri commi dello stesso articolo da una data («A decorrere dal 1° gennaio 2023,
 * il divieto di cui al comma 1 è riferito alla cifra di 5.000 euro»): la disposizione più recente, che
 * prevale sul testo del comma richiamato. Solo i commi richiamati presenti nell'articolo.
 */
export function updatingCommi(commi: { comma: string; text: string }[]): { comma: string; aggiorna: string[] }[] {
  const names = new Set(commi.map((c) => c.comma).filter(Boolean));
  return commi.flatMap((c) => {
    if (!c.comma || ABROGATED.test(c.text) || !FROM_DATE.test(c.text) || !UPDATE_VERB.test(c.text)) return [];
    const aggiorna = [...referencedCommi(c.text)].filter((n) => n !== c.comma && names.has(n));
    return aggiorna.length ? [{ comma: c.comma, aggiorna }] : [];
  });
}

/** Nota per il modello sui commi aggiornati da altri commi. */
export function updatingNote(updates: { comma: string; aggiorna: string[] }[]): string {
  const list = updates.map((u) => `il comma ${u.comma} aggiorna ${u.aggiorna.length > 1 ? 'i commi' : 'il comma'} ${u.aggiorna.join(', ')}`).join('; ');
  return (
    `Nello stesso articolo ${list}, dalle date che indica: è la disposizione più recente e prevale sul testo dei commi richiamati ` +
    "(per le date già passate). «vigente_dal» è la data della versione dell'intero atto, non di un comma."
  );
}
