import { describe, expect, it } from 'vitest';
import { navItems } from '../src/nav';

describe('navItems', () => {
  it('stesse pagine per operatori e admin; impostazioni dell\'assistente solo per admin', () => {
    const paths = ['/', '/assistente', '/atti', '/fonti', '/norme', '/catalogo-leggi', '/note-capitoli', '/incarichi', '/ente', '/token'];
    expect(navItems('user').map((i) => i.path)).toEqual(paths);
    expect(navItems('admin').map((i) => i.path)).toEqual([...paths, '/impostazioni-assistente']);
  });

  it('etichette in italiano', () => {
    expect(navItems('admin').map((i) => i.label)).toEqual([
      'Home',
      'Conversazioni',
      'I tuoi atti',
      "Fonti dell'ente",
      'Norme',
      'Catalogo leggi',
      'Note sui capitoli',
      'Incarichi e strutture',
      'Ente',
      'Token MCP',
      'Impostazioni assistente',
    ]);
  });
});
