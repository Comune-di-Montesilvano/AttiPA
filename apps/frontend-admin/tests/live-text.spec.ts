import { createElement, type ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it } from 'vitest';
import { LiveText, Reasoning } from '../src/LiveText';

const html = (el: ReactElement) => renderToString(createElement(MantineProvider, null, el));

describe('testo in diretta e ragionamento formattati', () => {
  it('bozza in revisione: markdown, con il segno', () => {
    const out = html(createElement(LiveText, { text: '**Capitolo** idoneo\n\n- 10875/0', revisione: true }));
    expect(out).toContain('<strong>Capitolo</strong>');
    expect(out).toContain('<li>10875/0</li>');
    expect(out).toContain('Bozza: in revisione…');
  });

  it('risposta in arrivo: markdown, senza segno', () => {
    const out = html(createElement(LiveText, { text: '**ok**', revisione: false }));
    expect(out).toContain('<strong>ok</strong>');
    expect(out).not.toContain('Bozza');
  });

  it('ragionamento: markdown', () => {
    expect(html(createElement(Reasoning, { text: '1. primo\n2. **secondo**' }))).toContain('<strong>secondo</strong>');
  });
});
