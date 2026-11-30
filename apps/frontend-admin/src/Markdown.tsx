import { memo } from 'react';
import { Typography } from '@mantine/core';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Markdown dei testi caricati. react-markdown non interpreta l'HTML grezzo e filtra gli URL pericolosi
 * (javascript: e simili): i file degli utenti non eseguono codice nella pagina.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <Typography>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
          img: ({ alt }) => <span>[immagine{alt ? `: ${alt}` : ''}]</span>,
        }}
      >
        {text}
      </ReactMarkdown>
    </Typography>
  );
});
