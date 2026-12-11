/**
 * Messaggio in scrittura salvato sul server man mano: dopo una pausa di scrittura, oppure subito con `flush`
 * (cambio di conversazione, pagina chiusa). Un testo uguale all'ultimo salvato non si rimanda.
 */
export function createDraftSaver(save: (convId: string, testo: string) => Promise<void>, delayMs: number, saved: Record<string, string> = {}) {
  let pending: { convId: string; testo: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const last = { ...saved };
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const p = pending;
    pending = null;
    if (!p || last[p.convId] === p.testo) return;
    last[p.convId] = p.testo;
    // Non riuscito: si ritenta al prossimo cambiamento (la pagina non si blocca).
    save(p.convId, p.testo).catch(() => {
      if (last[p.convId] === p.testo) delete last[p.convId];
    });
  };
  return {
    /** Testo cambiato; `saved` noto dal server (conversazione appena aperta) evita un salvataggio inutile. */
    change(convId: string, testo: string) {
      if (pending && pending.convId !== convId) flush();
      pending = { convId, testo };
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    known(convId: string, testo: string) {
      last[convId] = testo;
    },
    flush,
  };
}

/**
 * Testo della casella all'apertura di una conversazione. Aperta dall'elenco: il suo testo salvato. Chat nata dal
 * testo che si sta scrivendo (nessuna conversazione aperta): resta quello scritto e si salva lì.
 */
export function draftOnOpen(o: { adopted: boolean; server: string; typed: string }): { text: string; save: boolean } {
  if (o.adopted && o.typed) return { text: o.typed, save: true };
  return { text: o.server, save: false };
}
