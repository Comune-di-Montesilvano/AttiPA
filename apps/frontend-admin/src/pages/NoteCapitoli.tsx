import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Group, Modal, NumberInput, SegmentedControl, Stack, Table, Text, Textarea, TextInput, Title } from '@mantine/core';
import type { NotaCapitolo } from '@attipa/shared-types';
import { createChapterNote, deleteChapterNote, errorText, listChapterNotes, updateChapterNote } from '../api';
import { useIsAdmin } from '../admin';
import { DateField, ErrorAlert, useConfirm } from '../components';
import { itDate, todayIso } from '../fonti-format';

const MAX_TESTO = 1000;
const capLabel = (n: NotaCapitolo) => `${n.tipo === 'S' ? 'Spesa' : 'Entrata'} ${n.capitolo}${n.articolo === null ? ' (tutti gli articoli)' : `/${n.articolo}`}`;

/** Indicazioni dell'ente sui capitoli Tinn: l'assistente le trova in testa ai risultati che citano il capitolo. */
export function NoteCapitoli() {
  const [confirm, confirmModal] = useConfirm();
  const admin = useIsAdmin();
  const [notes, setNotes] = useState<NotaCapitolo[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<NotaCapitolo | 'new' | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setNotes(await listChapterNotes());
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const today = todayIso();
  const shown = useMemo(() => {
    const f = filter.trim();
    return f ? notes.filter((n) => String(n.capitolo).startsWith(f) || n.testo.toLowerCase().includes(f.toLowerCase())) : notes;
  }, [notes, filter]);

  const remove = async (n: NotaCapitolo) => {
    if (!(await confirm(`Cancellare la nota su ${capLabel(n)}? Per una nota superata meglio chiuderla con una data di fine.`, 'Cancella'))) return;
    try {
      await deleteChapterNote(n.id);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Stack>
      <Title order={2}>Note sui capitoli</Title>
      <Text c="dimmed" size="sm">
        Indicazioni dell&apos;ente su singoli capitoli (vincoli, prassi, incassi attesi). L&apos;assistente le riceve insieme ai dati Tinn
        del capitolo, anche quando il capitolo di spesa cita l&apos;entrata collegata («CAP. E nnnnn»), e le antepone alle regole generali.
        Una nota nuova sullo stesso capitolo chiude la precedente.
      </Text>
      <ErrorAlert error={error} />
      <Group>
        <TextInput placeholder="Cerca capitolo o testo" value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />
        {admin && (
          <Button variant="light" onClick={() => setEditing('new')}>
            Nuova nota
          </Button>
        )}
      </Group>
      <Table striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Capitolo</Table.Th>
            <Table.Th>Nota</Table.Th>
            <Table.Th>Dal</Table.Th>
            <Table.Th>Al</Table.Th>
            {admin && <Table.Th />}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {shown.map((n) => {
            const vigente = n.validFrom <= today && (!n.validTo || n.validTo >= today);
            return (
              <Table.Tr key={n.id}>
                <Table.Td>
                  {capLabel(n)} {!vigente && <Badge color="gray">non vigente</Badge>}
                </Table.Td>
                <Table.Td style={{ whiteSpace: 'pre-wrap' }}>{n.testo}</Table.Td>
                <Table.Td>{itDate(n.validFrom)}</Table.Td>
                <Table.Td>{itDate(n.validTo)}</Table.Td>
                {admin && (
                  <Table.Td>
                    <Group gap={4}>
                      <Button size="compact-xs" variant="subtle" onClick={() => setEditing(n)} aria-label={`Modifica nota ${capLabel(n)}`}>
                        Modifica
                      </Button>
                      <Button size="compact-xs" variant="subtle" color="red" onClick={() => void remove(n)} aria-label={`Cancella nota ${capLabel(n)}`}>
                        Cancella
                      </Button>
                    </Group>
                  </Table.Td>
                )}
              </Table.Tr>
            );
          })}
          {!shown.length && (
            <Table.Tr>
              <Table.Td colSpan={admin ? 5 : 4}>
                <Text c="dimmed">Nessuna nota.</Text>
              </Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
      {editing && (
        <NoteModal
          note={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
      {confirmModal}
    </Stack>
  );
}

function NoteModal(props: { note: NotaCapitolo | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const n = props.note;
  const [tipo, setTipo] = useState<'S' | 'E'>(n?.tipo ?? 'S');
  const [capitolo, setCapitolo] = useState<number | ''>(n?.capitolo ?? '');
  const [articolo, setArticolo] = useState<number | ''>(n?.articolo ?? '');
  const [testo, setTesto] = useState(n?.testo ?? '');
  const [validFrom, setValidFrom] = useState(n?.validFrom ?? todayIso());
  const [validTo, setValidTo] = useState(n?.validTo ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (capitolo === '') return;
    setBusy(true);
    setError(null);
    try {
      const body = { tipo, capitolo, articolo: articolo === '' ? null : articolo, testo: testo.trim(), validFrom, validTo: validTo || null };
      if (n) await updateChapterNote(n.id, body);
      else await createChapterNote(body);
      await props.onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const num = (v: string | number) => (typeof v === 'number' ? v : '');
  return (
    <Modal opened onClose={props.onClose} title={n ? 'Modifica nota' : 'Nuova nota'} size="lg">
      <Stack>
        <SegmentedControl
          value={tipo}
          onChange={(v) => setTipo(v as 'S' | 'E')}
          data={[
            { value: 'S', label: 'Spesa' },
            { value: 'E', label: 'Entrata' },
          ]}
        />
        <Group grow>
          <NumberInput label="Capitolo" value={capitolo} onChange={(v) => setCapitolo(num(v))} min={1} allowDecimal={false} required />
          <NumberInput label="Articolo" description="vuoto = tutti" value={articolo} onChange={(v) => setArticolo(num(v))} min={0} allowDecimal={false} />
        </Group>
        <Textarea
          label="Nota"
          description={`${testo.trim().length}/${MAX_TESTO}`}
          value={testo}
          onChange={(e) => setTesto(e.currentTarget.value)}
          autosize
          minRows={3}
          maxLength={MAX_TESTO}
          required
        />
        <Group grow>
          <DateField label="Dal" value={validFrom} onChange={setValidFrom} required />
          <DateField label="Al" description="vuoto = vigente" value={validTo} onChange={setValidTo} />
        </Group>
        <ErrorAlert error={error} />
        <Group justify="end">
          <Button variant="default" onClick={props.onClose}>
            Annulla
          </Button>
          <Button onClick={save} loading={busy} disabled={capitolo === '' || !testo.trim() || !validFrom}>
            Salva
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
