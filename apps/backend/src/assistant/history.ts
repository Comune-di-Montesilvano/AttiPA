interface HistoryMessage {
  ordine: number;
  ruolo: 'user' | 'assistant';
  contenuto: string;
}

const size = (ms: HistoryMessage[]) => ms.reduce((s, m) => s + m.contenuto.length, 0);

/**
 * Quali messaggi non ancora riassunti mandare al modello. Oltre `historyChars` caratteri i più vecchi vanno
 * nel riassunto, finché il resto scende a metà soglia (così il riassunto non si rifà a ogni messaggio);
 * l'ultimo messaggio dell'utente resta sempre tra i recenti.
 */
export function historyWindow<T extends HistoryMessage>(
  messages: T[],
  summarizedUpTo: number,
  historyChars: number,
): { toSummarize: T[]; recent: T[] } {
  const open = messages.filter((m) => m.ordine > summarizedUpTo);
  if (size(open) <= historyChars) return { toSummarize: [], recent: open };
  const lastUser = open.map((m) => m.ruolo).lastIndexOf('user');
  const limit = lastUser < 0 ? open.length - 1 : lastUser;
  let cut = 0;
  let rest = size(open);
  while (cut < limit && rest > historyChars / 2) {
    rest -= open[cut]!.contenuto.length;
    cut++;
  }
  return { toSummarize: open.slice(0, cut), recent: open.slice(cut) };
}
