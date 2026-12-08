import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Checkbox, Group, List, Modal, Select, Stack, Table, Tabs, Text, TextInput, Textarea, Title } from '@mantine/core';
import { RUOLI_PER_STRUTTURA, type AppointmentRole, type ChecklistItem, type Incarico, type OrgUnitInfo } from '@attipa/shared-types';
import { createAppointment, createUnit, deleteUnit, errorText, getChecklist, listAppointments, listUnits, updateAppointment, updateUnit } from '../api';
import { useIsAdmin } from '../admin';
import { DateField, ErrorAlert, useConfirm } from '../components';
import { ROLE_LABELS_UI, appointmentFormFrom, appointmentFormToDto, emptyAppointmentForm, itDate, todayIso, type AppointmentForm, dateOrToday } from '../fonti-format';
import { latestOnly } from '../latest';

const ROLES = Object.keys(ROLE_LABELS_UI) as AppointmentRole[];
const roleText = (a: Incarico) => (a.role === 'altro' ? (a.roleLabel ?? 'Altro') : ROLE_LABELS_UI[a.role]);

export function Incarichi() {
  const [confirm, confirmModal] = useConfirm();
  const admin = useIsAdmin();
  const [data, setData] = useState(todayIso);
  const take = useMemo(() => latestOnly(), []);
  const [attivi, setAttivi] = useState<Incarico[]>([]);
  const [tutti, setTutti] = useState<Incarico[]>([]);
  const [units, setUnits] = useState<OrgUnitInfo[]>([]);
  const [voci, setVoci] = useState<ChecklistItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Incarico | 'new' | null>(null);
  const [unitEditing, setUnitEditing] = useState<OrgUnitInfo | 'new' | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const d = dateOrToday(data);
      const r = await take(Promise.all([listAppointments({ data: d }), listAppointments(), listUnits(), getChecklist(d)]));
      if (r.stale) return;
      const [a, t, u, c] = r.value;
      setAttivi(a);
      setTutti(t);
      setUnits(u);
      setVoci(c.items.filter((i) => i.area === 'incarichi'));
    } catch (e) {
      setError(errorText(e));
    }
  }, [data, take]);
  useEffect(() => {
    void load();
  }, [load]);

  const unitName = useMemo(() => new Map(units.map((u) => [u.id, `${u.code} ${u.name}`])), [units]);
  const avvisi = voci.flatMap((v) => v.avvisi.map((a) => `${v.nome}: ${a}`));
  const mancanti = voci.filter((v) => v.stato === 'mancante' || v.stato === 'scaduta');

  const removeUnit = async (u: OrgUnitInfo) => {
    if (!(await confirm(`Cancellare la struttura ${u.name}?`, 'Cancella'))) return;
    try {
      await deleteUnit(u.id);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const tabella = (rows: Incarico[], storico: boolean) => (
    <Table striped>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Ruolo</Table.Th>
          <Table.Th>Persona</Table.Th>
          <Table.Th>Struttura</Table.Th>
          <Table.Th>Atto</Table.Th>
          <Table.Th>Periodo</Table.Th>
          {admin && <Table.Th />}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.length === 0 && (
          <Table.Tr>
            <Table.Td colSpan={admin ? 6 : 5}>Nessun incarico.</Table.Td>
          </Table.Tr>
        )}
        {rows.map((a) => (
          <Table.Tr key={a.id}>
            <Table.Td>
              {roleText(a)}{' '}
              {a.interim && (
                <Badge size="xs" variant="outline">
                  interim
                </Badge>
              )}
            </Table.Td>
            <Table.Td>{a.person}</Table.Td>
            <Table.Td>{a.orgUnitId ? (unitName.get(a.orgUnitId) ?? '—') : '—'}</Table.Td>
            <Table.Td>
              {a.actType} n. {a.actNumber} del {itDate(a.actDate)}
            </Table.Td>
            <Table.Td>
              dal {itDate(a.validFrom)}
              {a.validTo ? ` al ${itDate(a.validTo)}` : ''}
              {a.revokedOn && (
                <Text size="xs" c="red">
                  revocato dal {itDate(a.revokedOn)}
                  {a.revokedByAct ? ` (${a.revokedByAct})` : ''}
                </Text>
              )}
              {storico && a.tiedToMandate && (
                <Text size="xs" c="dimmed">
                  legato al mandato
                </Text>
              )}
            </Table.Td>
            {admin && (
              <Table.Td>
                <Button size="compact-xs" variant="subtle" onClick={() => setEditing(a)} aria-label={`Modifica incarico di ${a.person}`}>
                  Modifica
                </Button>
              </Table.Td>
            )}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );

  return (
    <Stack>
      {confirmModal}
      <Title order={2}>Incarichi e strutture</Title>
      <Group align="end">
        <DateField label="Alla data" value={data} onChange={setData} />
        {admin && <Button onClick={() => setEditing('new')}>Nuovo incarico</Button>}
      </Group>
      <ErrorAlert error={error} />
      {(mancanti.length > 0 || avvisi.length > 0) && (
        <Alert color="yellow" title="Da sistemare">
          <List size="sm">
            {mancanti.map((v) => (
              <List.Item key={v.key}>{v.nome}: nessun incarico in vigore</List.Item>
            ))}
            {avvisi.map((a) => (
              <List.Item key={a}>{a}</List.Item>
            ))}
          </List>
        </Alert>
      )}
      <Tabs defaultValue="attivi">
        <Tabs.List>
          <Tabs.Tab value="attivi">In vigore ({attivi.length})</Tabs.Tab>
          <Tabs.Tab value="storico">Storico ({tutti.length})</Tabs.Tab>
          <Tabs.Tab value="strutture">Strutture ({units.length})</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="attivi" pt="sm">
          {tabella(attivi, false)}
        </Tabs.Panel>
        <Tabs.Panel value="storico" pt="sm">
          {tabella(tutti, true)}
        </Tabs.Panel>
        <Tabs.Panel value="strutture" pt="sm">
          <Stack>
            {admin && (
              <Group>
                <Button variant="light" onClick={() => setUnitEditing('new')}>
                  Nuova struttura
                </Button>
              </Group>
            )}
            <Table striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Codice</Table.Th>
                  <Table.Th>Nome</Table.Th>
                  <Table.Th>Dal</Table.Th>
                  <Table.Th>Al</Table.Th>
                  {admin && <Table.Th />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {units.map((u) => (
                  <Table.Tr key={u.id}>
                    <Table.Td>{u.code}</Table.Td>
                    <Table.Td>{u.name}</Table.Td>
                    <Table.Td>{itDate(u.validFrom)}</Table.Td>
                    <Table.Td>{itDate(u.validTo)}</Table.Td>
                    {admin && (
                      <Table.Td>
                        <Group gap={4}>
                          <Button size="compact-xs" variant="subtle" onClick={() => setUnitEditing(u)} aria-label={`Modifica struttura ${u.name}`}>
                            Modifica
                          </Button>
                          <Button size="compact-xs" variant="subtle" color="red" onClick={() => void removeUnit(u)} aria-label={`Cancella struttura ${u.name}`}>
                            Cancella
                          </Button>
                        </Group>
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Stack>
        </Tabs.Panel>
      </Tabs>
      {editing && (
        <AppointmentModal
          incarico={editing === 'new' ? null : editing}
          units={units}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
      {unitEditing && (
        <UnitModal
          unit={unitEditing === 'new' ? null : unitEditing}
          onClose={() => setUnitEditing(null)}
          onSaved={async () => {
            setUnitEditing(null);
            await load();
          }}
        />
      )}
    </Stack>
  );
}

function AppointmentModal(props: { incarico: Incarico | null; units: OrgUnitInfo[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const [f, setF] = useState<AppointmentForm>(() => (props.incarico ? appointmentFormFrom(props.incarico) : emptyAppointmentForm()));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<AppointmentForm>) => setF((cur) => ({ ...cur, ...p }));
  const perStruttura = RUOLI_PER_STRUTTURA.includes(f.role);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const dto = appointmentFormToDto(f);
      if (props.incarico) await updateAppointment(props.incarico.id, dto);
      else await createAppointment(dto);
      await props.onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const ready = f.person.trim() && f.actType.trim() && f.actNumber.trim() && f.actDate && f.validFrom && (!perStruttura || f.orgUnitId) && (f.role !== 'altro' || f.roleLabel.trim());

  return (
    <Modal opened onClose={props.onClose} title={props.incarico ? 'Modifica incarico' : 'Nuovo incarico'} size="lg">
      <Stack>
        <Group grow>
          <Select label="Ruolo" data={ROLES.map((r) => ({ value: r, label: ROLE_LABELS_UI[r] }))} value={f.role} onChange={(v) => v && set({ role: v as AppointmentRole })} allowDeselect={false} searchable />
          {f.role === 'altro' && <TextInput label="Quale ruolo" value={f.roleLabel} onChange={(e) => set({ roleLabel: e.currentTarget.value })} required />}
        </Group>
        <TextInput label="Persona (nome e cognome)" value={f.person} onChange={(e) => set({ person: e.currentTarget.value })} required />
        <Select
          label="Struttura"
          placeholder={perStruttura ? 'obbligatoria' : 'facoltativa'}
          clearable={!perStruttura}
          required={perStruttura}
          data={props.units
            .filter((u) => u.id === f.orgUnitId || !u.validTo || u.validTo >= (f.validFrom || todayIso()))
            .map((u) => ({ value: u.id, label: `${u.code} ${u.name}` }))}
          value={f.orgUnitId || null}
          onChange={(v) => set({ orgUnitId: v ?? '' })}
        />
        <Group grow>
          <TextInput label="Atto di nomina" placeholder="decreto del Sindaco" value={f.actType} onChange={(e) => set({ actType: e.currentTarget.value })} required />
          <TextInput label="Numero" value={f.actNumber} onChange={(e) => set({ actNumber: e.currentTarget.value })} required />
          <DateField label="Data" value={f.actDate} onChange={(v) => set({ actDate: v })} required />
        </Group>
        <Group grow>
          <DateField label="Dal" value={f.validFrom} onChange={(v) => set({ validFrom: v })} required />
          <DateField label="Al" description="vuoto = senza scadenza" value={f.validTo} onChange={(v) => set({ validTo: v })} />
        </Group>
        <Group>
          <Checkbox label="Ad interim" checked={f.interim} onChange={(e) => set({ interim: e.currentTarget.checked })} />
          <Checkbox label="Legato al mandato" checked={f.tiedToMandate} onChange={(e) => set({ tiedToMandate: e.currentTarget.checked })} />
        </Group>
        <Group grow>
          <DateField label="Revocato dal" description="primo giorno senza effetto" value={f.revokedOn} onChange={(v) => set({ revokedOn: v })} />
          <TextInput label="Atto di revoca" value={f.revokedByAct} onChange={(e) => set({ revokedByAct: e.currentTarget.value })} />
        </Group>
        <Textarea label="Note" value={f.notes} onChange={(e) => set({ notes: e.currentTarget.value })} autosize minRows={2} />
        <ErrorAlert error={error} />
        <Group justify="end">
          <Button variant="default" onClick={props.onClose}>
            Annulla
          </Button>
          <Button onClick={save} loading={busy} disabled={!ready}>
            Salva
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function UnitModal(props: { unit: OrgUnitInfo | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const [code, setCode] = useState(props.unit?.code ?? '');
  const [name, setName] = useState(props.unit?.name ?? '');
  const [validFrom, setValidFrom] = useState(props.unit?.validFrom ?? '');
  const [validTo, setValidTo] = useState(props.unit?.validTo ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { code: code.trim(), name: name.trim(), validFrom, validTo: validTo || null };
      if (props.unit) await updateUnit(props.unit.id, body);
      else await createUnit(body);
      await props.onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={props.onClose} title={props.unit ? 'Modifica struttura' : 'Nuova struttura'}>
      <Stack>
        <Group grow>
          <TextInput label="Codice" value={code} onChange={(e) => setCode(e.currentTarget.value)} required />
          <TextInput label="Nome" value={name} onChange={(e) => setName(e.currentTarget.value)} required />
        </Group>
        <Group grow>
          <DateField label="Dal" value={validFrom} onChange={setValidFrom} required />
          <DateField label="Al" description="vuoto = attiva" value={validTo} onChange={setValidTo} />
        </Group>
        <ErrorAlert error={error} />
        <Group justify="end">
          <Button variant="default" onClick={props.onClose}>
            Annulla
          </Button>
          <Button onClick={save} loading={busy} disabled={!code.trim() || !name.trim() || !validFrom}>
            Salva
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
