import { useCallback, useEffect, useState } from 'react';
import { ActionIcon, Anchor, Button, Group, Loader, NumberInput, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { ENTE_TIPI, type EnteResponse, type EnteSettings, type EnteTipo } from '@attipa/shared-types';
import { addEnteFact, deleteEnteFact, errorText, getCatalogo, getEnte, putEnte } from '../api';
import { useIsAdmin } from '../admin';
import { DateField, ErrorAlert, useConfirm } from '../components';
import { ENTE_TIPO_LABELS, itDate, factFormToDto, ramiDelCatalogo, ramiToDto } from '../fonti-format';

const EMPTY: EnteSettings = { tipo: 'comune', nome: '', atUrl: null, fineMandato: null };
const num = (n: number | null) => (n === null ? '—' : n.toLocaleString('it-IT'));

export function Ente() {
  const [confirm, confirmModal] = useConfirm();
  const admin = useIsAdmin();
  const [data, setData] = useState<EnteResponse | null>(null);
  const [form, setForm] = useState<EnteSettings>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rami, setRami] = useState<string[]>([]);
  const [fact, setFact] = useState({ asOf: '', population: '' as number | string, employees: '' as number | string, source: '' });

  const load = useCallback(async () => {
    try {
      const [r, catalogo] = await Promise.all([getEnte(), getCatalogo()]);
      setData(r);
      setForm(r.ente ?? EMPTY);
      setRami(ramiDelCatalogo(catalogo));
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await putEnte({
        tipo: form.tipo,
        nome: form.nome.trim(),
        atUrl: form.atUrl?.trim() || null,
        fineMandato: form.fineMandato || null,
        atRami: ramiToDto(form.atRami ?? {}),
      });
      setSaved(true);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const addFact = async () => {
    setError(null);
    try {
      await addEnteFact(factFormToDto(fact));
      setFact({ asOf: '', population: '', employees: '', source: '' });
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const removeFact = async (id: string) => {
    if (!(await confirm('Cancellare questi dati?', 'Cancella'))) return;
    try {
      await deleteEnteFact(id);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  if (!data && !error) return <Loader size="sm" />;

  return (
    <Stack maw={760}>
      {confirmModal}
      <Title order={2}>Ente</Title>
      {!admin && <Text c="dimmed">Solo gli amministratori possono modificare questi dati.</Text>}
      <ErrorAlert error={error} />
      <Select
        label="Tipo di ente"
        data={ENTE_TIPI.map((t) => ({ value: t, label: ENTE_TIPO_LABELS[t] }))}
        value={form.tipo}
        onChange={(v) => {
          if (v) {
            setForm({ ...form, tipo: v as EnteTipo });
            setSaved(false);
          }
        }}
        allowDeselect={false}
        disabled={!admin}
        description="Cambia l'elenco delle fonti attese."
      />
      <TextInput label="Nome" value={form.nome} onChange={(e) => {
          setForm({ ...form, nome: e.currentTarget.value });
          setSaved(false);
        }} required disabled={!admin} />
      <TextInput
        label="Amministrazione Trasparente"
        description="Indirizzo della home della sezione, usato per «dove cercarlo»."
        value={form.atUrl ?? ''}
        onChange={(e) => {
          setForm({ ...form, atUrl: e.currentTarget.value });
          setSaved(false);
        }}
        disabled={!admin}
      />
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          Pagine dei rami di Amministrazione Trasparente
        </Text>
        <Text size="xs" c="dimmed">
          Per «dove cercarlo» delle fonti senza link proprio, anche quando l'atto manca. Vuoto = la home qui sopra.
        </Text>
        <Table>
          <Table.Tbody>
            {rami.map((r) => (
              <Table.Tr key={r}>
                <Table.Td w="40%">
                  <Text size="sm">{r}</Text>
                </Table.Td>
                <Table.Td>
                  {admin ? (
                    <TextInput
                      size="xs"
                      placeholder="https://…"
                      aria-label={`Pagina del ramo ${r}`}
                      value={form.atRami?.[r] ?? ''}
                      onChange={(e) => {
                        setForm({ ...form, atRami: { ...form.atRami, [r]: e.currentTarget.value } });
                        setSaved(false);
                      }}
                    />
                  ) : form.atRami?.[r] ? (
                    <Anchor href={form.atRami[r]} target="_blank" rel="noreferrer" size="sm">
                      apri
                    </Anchor>
                  ) : (
                    <Text size="sm" c="dimmed">
                      —
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Stack>
      <DateField
        label="Fine del mandato degli organi"
        description="Per gli incarichi legati al mandato."
        value={form.fineMandato ?? ''}
        onChange={(v) => {
          setForm({ ...form, fineMandato: v || null });
          setSaved(false);
        }}
        disabled={!admin}
      />
      {admin && (
        <Group>
          <Button onClick={save} loading={busy} disabled={!form.nome.trim()}>
            Salva
          </Button>
          {saved && <Text c="green">Salvato.</Text>}
        </Group>
      )}

      <Title order={3} mt="lg">
        Popolazione e dipendenti
      </Title>
      <Text size="sm" c="dimmed">
        Valgono dalla data indicata: decidono le soglie (PEG, PIAO semplificato, revisore unico…).
      </Text>
      <Table striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Al</Table.Th>
            <Table.Th>Popolazione</Table.Th>
            <Table.Th>Dipendenti</Table.Th>
            <Table.Th>Fonte</Table.Th>
            {admin && <Table.Th />}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data?.dati.length === 0 && (
            <Table.Tr>
              <Table.Td colSpan={5}>Nessun dato inserito.</Table.Td>
            </Table.Tr>
          )}
          {data?.dati.map((f) => (
            <Table.Tr key={f.id}>
              <Table.Td>{itDate(f.asOf)}</Table.Td>
              <Table.Td>{num(f.population)}</Table.Td>
              <Table.Td>{num(f.employees)}</Table.Td>
              <Table.Td>{f.source}</Table.Td>
              {admin && (
                <Table.Td>
                  <ActionIcon variant="subtle" color="red" onClick={() => void removeFact(f.id)} aria-label={`Cancella i dati al ${itDate(f.asOf)}`}>
                    ✕
                  </ActionIcon>
                </Table.Td>
              )}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {admin && (
        <Group align="end">
          <DateField label="Al" value={fact.asOf} onChange={(v) => setFact({ ...fact, asOf: v })} required />
          <NumberInput label="Popolazione" value={fact.population} onChange={(v) => setFact({ ...fact, population: v })} min={0} allowNegative={false} thousandSeparator="." decimalSeparator="," allowDecimal={false} w={130} />
          <NumberInput label="Dipendenti" value={fact.employees} onChange={(v) => setFact({ ...fact, employees: v })} min={0} allowNegative={false} allowDecimal={false} w={110} />
          <TextInput label="Fonte" value={fact.source} onChange={(e) => setFact({ ...fact, source: e.currentTarget.value })} placeholder="ISTAT, conto annuale…" />
          <Button onClick={addFact} disabled={!fact.asOf || (fact.population === '' && fact.employees === '')}>
            Aggiungi
          </Button>
        </Group>
      )}
    </Stack>
  );
}
