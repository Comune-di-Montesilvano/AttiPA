export type Latest<T> = { stale: false; value: T } | { stale: true; value?: T };

/**
 * Solo l'ultima richiesta conta: le risposte arrivate dopo una più recente sono marcate stale, e gli errori di una
 * richiesta superata non vengono propagati (non coprono il risultato di quella nuova).
 */
export function latestOnly() {
  let seq = 0;
  return async <T>(p: Promise<T>): Promise<Latest<T>> => {
    const mine = ++seq;
    try {
      const value = await p;
      return mine === seq ? { stale: false, value } : { stale: true, value };
    } catch (e) {
      if (mine !== seq) return { stale: true };
      throw e;
    }
  };
}
