/** Solo l'ultima richiesta conta: le risposte arrivate dopo una più recente sono marcate stale. */
export function latestOnly() {
  let seq = 0;
  return async <T>(p: Promise<T>): Promise<{ stale: boolean; value: T }> => {
    const mine = ++seq;
    const value = await p;
    return { stale: mine !== seq, value };
  };
}
