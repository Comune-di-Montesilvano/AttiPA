import { useState } from 'react';
import { ActionIcon, Alert, Button, FileInput, Group, Radio, Select, Stack, Stepper, Text, TextInput, Title } from '@mantine/core';
import type { AttivitaAtto, TipoAtto } from '@attipa/shared-types';
import {
  ATTIVITA,
  FILE_ACCEPT,
  MAX_DOCUMENTI,
  TIPI_ATTO,
  interviewErrors,
  tipoLabel,
  type InterviewState,
} from '../conversation-format';

export interface InterviewDocumentInput {
  tipo: TipoAtto;
  tipoLibero: string;
  file: File | null;
  /** Già caricato: niente da caricare. */
  uploaded: boolean;
}

export interface InterviewResult {
  azione: AttivitaAtto;
  documenti: InterviewDocumentInput[];
}

interface Draft {
  tipo: TipoAtto | null;
  tipoLibero: string;
  file: File | null;
  /** Già caricato (chat da trasformare in atto): tipo modificabile, non si toglie, niente file. */
  uploaded?: boolean;
}

/**
 * Intervista: cosa fare, su quali documenti, con quale modello. Con `existing` (chat da trasformare in atto) i
 * documenti già caricati compaiono per primi, già compilati.
 */
export function Intervista({
  busy,
  onStart,
  existing,
  title = 'Nuova conversazione',
  onCancel,
}: {
  busy: boolean;
  onStart: (r: InterviewResult) => void;
  existing?: { tipo: TipoAtto; tipoLibero: string }[];
  title?: string;
  onCancel?: () => void;
}) {
  const [step, setStep] = useState(0);
  const [azione, setAzione] = useState<AttivitaAtto | null>(null);
  const [docs, setDocs] = useState<Draft[]>(
    existing?.length ? existing.map((e) => ({ ...e, file: null, uploaded: true })) : [{ tipo: null, tipoLibero: '', file: null }],
  );

  const state: InterviewState = { azione, documenti: docs };
  const errors = interviewErrors(state);
  const typeErrors = interviewErrors({ azione, documenti: docs.map((d) => ({ ...d, file: null })) }).filter((e) => !e.includes('carica il file'));
  const setDoc = (i: number, p: Partial<Draft>) => setDocs(docs.map((d, j) => (j === i ? { ...d, ...p } : d)));

  const start = () => {
    if (!azione || errors.length) return;
    onStart({ azione, documenti: docs.map((d) => ({ tipo: d.tipo!, tipoLibero: d.tipoLibero.trim(), file: d.file, uploaded: !!d.uploaded })) });
  };

  return (
    <Stack maw={760}>
      <Group justify="space-between">
        <Title order={3}>{title}</Title>
        {onCancel && (
          <Button variant="subtle" size="xs" onClick={onCancel}>
            Annulla
          </Button>
        )}
      </Group>
      <Stepper active={step} onStepClick={(s) => s < step && setStep(s)} size="sm">
        <Stepper.Step label="Attività" description="Cosa vuoi fare">
          <Radio.Group value={azione ?? ''} onChange={(v) => setAzione(v as AttivitaAtto)} label="Cosa vuoi fare?">
            <Stack mt="xs">
              {ATTIVITA.map((a) => (
                <Radio key={a.value} value={a.value} label={a.label} description={a.description} />
              ))}
            </Stack>
          </Radio.Group>
          <Group mt="md">
            <Button disabled={!azione} onClick={() => setStep(1)}>
              Avanti
            </Button>
          </Group>
        </Stepper.Step>

        <Stepper.Step label="Documenti" description="Su quali atti">
          <Stack>
            {azione === 'parere' && <Text size="sm">Per un parere su una domanda puoi anche non indicare documenti.</Text>}
            {docs.map((d, i) => (
              <Group key={i} align="flex-end">
                <Select
                  label={`Documento ${i + 1}`}
                  placeholder="Tipo di atto"
                  data={TIPI_ATTO}
                  value={d.tipo}
                  onChange={(v) => setDoc(i, { tipo: (v as TipoAtto | null) ?? null })}
                  w={220}
                />
                {d.tipo === 'altro' && (
                  <TextInput
                    label="Che documento è?"
                    maxLength={80}
                    value={d.tipoLibero}
                    onChange={(e) => setDoc(i, { tipoLibero: e.currentTarget.value })}
                  />
                )}
                {d.uploaded ? (
                  <Text size="xs" c="dimmed">
                    già caricato
                  </Text>
                ) : (
                  <ActionIcon variant="subtle" color="red" aria-label={`Togli documento ${i + 1}`} onClick={() => setDocs(docs.filter((_, j) => j !== i))}>
                    ✕
                  </ActionIcon>
                )}
              </Group>
            ))}
            <Group>
              <Button
                variant="light"
                disabled={docs.length >= MAX_DOCUMENTI}
                onClick={() => setDocs([...docs, { tipo: null, tipoLibero: '', file: null }])}
              >
                + Documento
              </Button>
            </Group>
            {typeErrors.length > 0 && (
              <Text size="sm" c="dimmed">
                {typeErrors.join(' ')}
              </Text>
            )}
            <Group>
              <Button variant="default" onClick={() => setStep(0)}>
                Indietro
              </Button>
              <Button disabled={typeErrors.length > 0} onClick={() => setStep(2)}>
                Avanti
              </Button>
            </Group>
          </Stack>
        </Stepper.Step>

        <Stepper.Step label="Modelli" description="Hai un modello?">
          <Stack>
            {docs.length === 0 && <Text size="sm">Nessun documento: l&apos;assistente risponde alla domanda.</Text>}
            {docs.map((d, i) =>
              d.uploaded ? (
                <Text key={i} size="sm">
                  {i + 1}. {d.tipo ? tipoLabel(d.tipo, d.tipoLibero) : 'Documento'}: già caricato.
                </Text>
              ) : (
              <FileInput
                key={i}
                label={`${i + 1}. ${d.tipo ? tipoLabel(d.tipo, d.tipoLibero) : 'Documento'}: hai un modello?`}
                description={
                  azione === 'scrivere'
                    ? 'Il tuo modello RTF (o DOCX, PDF). Senza modello l’assistente prepara una bozza.'
                    : 'Il documento da esaminare (RTF, DOCX o PDF).'
                }
                placeholder="Scegli il file"
                accept={FILE_ACCEPT}
                clearable
                value={d.file}
                onChange={(f) => setDoc(i, { file: f })}
              />
              ),
            )}
            {errors.length > 0 && (
              <Alert color="yellow" title="Da completare">
                {errors.map((e) => (
                  <div key={e}>{e}</div>
                ))}
              </Alert>
            )}
            <Group>
              <Button variant="default" onClick={() => setStep(1)}>
                Indietro
              </Button>
              <Button onClick={start} loading={busy} disabled={errors.length > 0}>
                Inizia
              </Button>
            </Group>
          </Stack>
        </Stepper.Step>
      </Stepper>
    </Stack>
  );
}
