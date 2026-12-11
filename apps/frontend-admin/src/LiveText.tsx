import { Text } from '@mantine/core';
import { Markdown } from './Markdown';

/** Testo che arriva dal modello, formattato. Bozza in revisione: attenuata, con il segno. */
export function LiveText({ text, revisione }: { text: string; revisione: boolean }) {
  return (
    <>
      {revisione && (
        <Text size="sm" c="dimmed" fs="italic">
          Bozza: in revisione…
        </Text>
      )}
      <div style={{ opacity: revisione ? 0.6 : 1 }}>
        <Markdown text={text} />
      </div>
    </>
  );
}

/** Ragionamento di una chiamata, formattato, in un riquadro scorrevole. */
export function Reasoning({ text }: { text: string }) {
  return (
    <div style={{ maxHeight: '16rem', overflowY: 'auto', background: '#fafafa', padding: '0.25rem', fontSize: '0.875rem' }}>
      <Markdown text={text} />
    </div>
  );
}
