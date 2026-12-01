import { describe, expect, it } from 'vitest';
import { navItems } from '../src/nav';

describe('navItems', () => {
  it('stesse pagine per operatori e admin; impostazioni dell\'assistente solo per admin', () => {
    const paths = ['/', '/assistente', '/fonti', '/norme', '/catalogo-leggi', '/incarichi', '/ente', '/token'];
    expect(navItems('user').map((i) => i.path)).toEqual(paths);
    expect(navItems('admin').map((i) => i.path)).toEqual([...paths, '/impostazioni-assistente']);
  });

  it('etichette in italiano', () => {
    expect(navItems('admin').map((i) => i.label)).toEqual([
      'Home',
      'Assistente',
      "Fonti dell'ente",
      'Norme',
      'Catalogo leggi',
      'Incarichi e strutture',
      'Ente',
      'Token MCP',
      'Impostazioni assistente',
    ]);
  });
});
