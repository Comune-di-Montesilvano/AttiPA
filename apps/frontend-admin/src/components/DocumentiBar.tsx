import { useRef, useState } from 'react';
import { Button, FileInput, Group, Paper, Select, Stack, Text, TextInput } from '@mantine/core';
import type { AttivitaAtto, ConversationDocumentInfo, TipoAtto } from '@attipa/shared-types';
import { FILE_ACCEPT, MAX_DOCUMENTI, MAX_FILE_BYTES, TIPI_ATTO, attachmentLabel, documentLabel } from '../conversation-format';

export interface DocumentActions {
  download(numero: number): Promise<void>;
  replace(numero: number, file: File): Promise<void>;
  undo(numero: number): Promise<void>;
  remove(numero: number): Promise<void>;
  approve(numero: number): Promise<void>;
  add(d: { tipo: TipoAtto; tipoLibero?: string; azione: AttivitaAtto; file: File | null }): Promise<void>;
}

/** Documenti della conversazione con le azioni dell'operatore. Ogni azione gestisce da sé errori e attesa. */
export function DocumentiBar({
  documenti,
  azione,
  busy,
  actions,
  chat = false,
}: {
  documenti: ConversationDocumentInfo[];
  azione: AttivitaAtto;
  busy: boolean;
  actions: DocumentActions;
  /** Allegati di una chat: solo scaricare e togliere. */
  chat?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [tipo, setTipo] = useState<TipoAtto | null>(null);
  const [tipoLibero, setTipoLibero] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const [replacing, setReplacing] = useState<number | null>(null);

  const addOk = tipo && (tipo !== 'altro' || tipoLibero.trim()) && (azione === 'scrivere' || file) && (!file || file.size <= MAX_FILE_BYTES);

  return (
    <Paper withBorder p="sm">
      <Stack gap="xs">
        <Text fw={600} size="sm">
          {chat ? 'Allegati (sola lettura)' : 'Documenti'}
        </Text>
        {documenti.length === 0 && (
          <Text size="sm" c="dimmed">
            Nessun documento.
          </Text>
        )}
        {documenti.map((d) => (
          <Group key={d.numero} justify="space-between" wrap="wrap" gap="xs">
            <Text size="sm">{chat ? attachmentLabel(d) : documentLabel(d)}</Text>
            <Group gap={4}>
              <Button size="compact-xs" variant="light" disabled={busy} onClick={() => void actions.download(d.numero)}>
                Scarica RTF
              </Button>
              {d.azione === 'revisionare' && (
                <Button
                  size="compact-xs"
                  color={d.revisioneApprovata ? 'green' : 'blue'}
                  disabled={busy || d.revisioneApprovata}
                  onClick={() => void actions.approve(d.numero)}
                >
                  {d.revisioneApprovata ? 'Correzioni approvate' : 'Applica le correzioni'}
                </Button>
              )}
              {d.azione !== 'parere' && (
                <Button size="compact-xs" variant="default" disabled={busy || d.modifiche === 0} onClick={() => void actions.undo(d.numero)}>
                  Annulla ultima modifica
                </Button>
              )}
              {!chat && (
                <Button
                  size="compact-xs"
                  variant="default"
                  disabled={busy}
                  onClick={() => {
                    setReplacing(d.numero);
                    replaceInput.current?.click();
                  }}
                >
                  Sostituisci
                </Button>
              )}
              {confirm === d.numero ? (
                <Button
                  size="compact-xs"
                  color="red"
                  disabled={busy}
                  onClick={() => {
                    setConfirm(null);
                    void actions.remove(d.numero);
                  }}
                >
                  Conferma
                </Button>
              ) : (
                <Button size="compact-xs" variant="subtle" color="red" disabled={busy} onClick={() => setConfirm(d.numero)}>
                  Togli
                </Button>
              )}
            </Group>
          </Group>
        ))}
        <input
          ref={replaceInput}
          type="file"
          accept={FILE_ACCEPT}
          hidden
          aria-label="File sostitutivo"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (f && replacing !== null) void actions.replace(replacing, f);
          }}
        />
        {chat ? null : adding ? (
          <Group align="flex-end" gap="xs">
            <Select size="xs" label="Tipo" data={TIPI_ATTO} value={tipo} onChange={(v) => setTipo((v as TipoAtto | null) ?? null)} w={180} />
            {tipo === 'altro' && <TextInput size="xs" label="Che documento è?" maxLength={80} value={tipoLibero} onChange={(e) => setTipoLibero(e.currentTarget.value)} />}
            <FileInput size="xs" label="Modello" placeholder="facoltativo per scrivere" accept={FILE_ACCEPT} clearable value={file} onChange={setFile} w={220} />
            <Button
              size="xs"
              disabled={busy || !addOk}
              onClick={() =>
                void actions.add({ tipo: tipo!, tipoLibero: tipoLibero.trim(), azione, file }).then(() => {
                  setAdding(false);
                  setTipo(null);
                  setTipoLibero('');
                  setFile(null);
                })
              }
            >
              Aggiungi
            </Button>
            <Button size="xs" variant="default" onClick={() => setAdding(false)}>
              Annulla
            </Button>
          </Group>
        ) : (
          <Group>
            <Button size="compact-sm" variant="light" disabled={busy || documenti.length >= MAX_DOCUMENTI} onClick={() => setAdding(true)}>
              + Documento
            </Button>
          </Group>
        )}
      </Stack>
    </Paper>
  );
}
