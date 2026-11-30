import { createContext, useContext } from 'react';

/** Vero se l'operatore è amministratore: mostra i comandi di modifica (il backend resta l'autorità). */
export const AdminContext = createContext(false);

export const useIsAdmin = (): boolean => useContext(AdminContext);
