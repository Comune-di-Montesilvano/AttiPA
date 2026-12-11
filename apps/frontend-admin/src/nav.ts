import type { OperatorRole } from '@attipa/shared-types';

export interface NavItem {
  path: string;
  label: string;
}

/** Voci del menu. Pagine uguali per tutti (agli operatori mancano i pulsanti di modifica), più le impostazioni dell'assistente per gli admin. */
export function navItems(role: OperatorRole): NavItem[] {
  const items = [
    { path: '/', label: 'Home' },
    { path: '/assistente', label: 'Conversazioni' },
    { path: '/atti', label: 'I tuoi atti' },
    { path: '/fonti', label: "Fonti dell'ente" },
    { path: '/norme', label: 'Norme' },
    { path: '/catalogo-leggi', label: 'Catalogo leggi' },
    { path: '/note-capitoli', label: 'Note sui capitoli' },
    { path: '/incarichi', label: 'Incarichi e strutture' },
    { path: '/ente', label: 'Ente' },
    { path: '/token', label: 'Token MCP' },
  ];
  return role === 'admin' ? [...items, { path: '/impostazioni-assistente', label: 'Impostazioni assistente' }] : items;
}
