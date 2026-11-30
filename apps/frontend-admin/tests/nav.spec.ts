import { describe, expect, it } from 'vitest';
import { navItems } from '../src/nav';

describe('navItems', () => {
  it('stesse pagine per operatori e admin, nell\'ordine del menu', () => {
    const paths = ['/', '/assistente', '/fonti', '/norme', '/incarichi', '/ente', '/token'];
    expect(navItems('user').map((i) => i.path)).toEqual(paths);
    expect(navItems('admin').map((i) => i.path)).toEqual(paths);
  });

  it('etichette in italiano', () => {
    expect(navItems('admin').map((i) => i.label)).toEqual(['Home', 'Assistente', "Fonti dell'ente", 'Norme', 'Incarichi e strutture', 'Ente', 'Token MCP']);
  });
});
