import type { OperatorRole } from '@attipa/shared-types';

export interface NavItem {
  path: string;
  label: string;
}

/** Voci del menu. Le pagine sono le stesse per tutti: agli operatori mancano solo i pulsanti di modifica. */
export function navItems(_role: OperatorRole): NavItem[] {
  return [
    { path: '/', label: 'Home' },
    { path: '/assistente', label: 'Assistente' },
    { path: '/fonti', label: "Fonti dell'ente" },
    { path: '/norme', label: 'Norme' },
    { path: '/incarichi', label: 'Incarichi e strutture' },
    { path: '/ente', label: 'Ente' },
    { path: '/token', label: 'Token MCP' },
  ];
}
