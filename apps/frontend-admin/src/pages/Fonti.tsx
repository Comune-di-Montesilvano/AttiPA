import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, Anchor, Badge, Button, Checkbox, FileInput, Group, List, Loader, Modal, Select, Stack, Table, Text, TextInput, Title, Tooltip } from '@mantine/core';
import { FONTE_AREE, type ChecklistItem, type ConfigurazioneRiepilogo, type ChecklistResponse, type FonteArea, type FonteValidita } from '@attipa/shared-types';
import { createSource, downloadConfigurazione, errorText, getChecklist, importConfigurazione, patchSource } from '../api';
import { useIsAdmin } from '../admin';
import { DateField, ErrorAlert } from '../components';
import { AREA_LABELS, STATO_COLORS, STATO_LABELS, VALIDITA_LABELS, groupByArea, todayIso, versioneLabel } from '../fonti-format';
import { latestOnly } from '../latest';

export function Fonti() {
  const admin = useIsAdmin();
  const navigate = useNavigate();
  const [data, setData] = useState(todayIso);
  const [area, setArea] = useState<string | null>(null);
  const [res, setRes] = useState<ChecklistResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nuova, setNuova] = useState(false);
  const [importa, setImporta] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [link, setLink] = useState<ChecklistItem | null>(null);
  const take = useMemo(() => latestOnly(), []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await take(getChecklist(data || undefined));
      if (!r.stale) setRes(r.value);
    } catch (e) {
      setError(errorText(e));
    }
  }, [data, take]);
  useEffect(() => {
    void load();
  }, [load]);

  const apri = async (item: ChecklistItem) => {
    if (item.sourceId) return navigate(`/fonti/${item.sourceId}`);
    if (adding) return;
    setAdding(item.key);
    try {
      const f = await createSource({ catalogKey: item.key });
      navigate(`/fonti/${f.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(null);
    }
  };

  const items = (res?.items ?? []).filter((i) => !area || i.area === area);

  return (
    <Stack>
      <Title order={2}>Fonti dell'ente</Title>
      <Text c="dimmed" size="sm">
        Atti da citare nelle premesse: cosa c'è, cosa manca e dove cercarlo, alla data indicata.
      </Text>
      <Group align="end">
        <DateField label="Alla data" value={data} onChange={setData} />
        <Select
          label="Area"
          placeholder="Tutte"
          clearable
          data={FONTE_AREE.map((a) => ({ value: a, label: AREA_LABELS[a] }))}
          value={area}
          onChange={setArea}
        />
        {admin && (
          <Button variant="light" onClick={() => setNuova(true)}>
            Nuova fonte propria
          </Button>
        )}
        {admin && (
          <Button variant="default" onClick={() => void downloadConfigurazione().catch((e: unknown) => setError(errorText(e)))}>
            Esporta configurazione
          </Button>
        )}
        {admin && (
          <Button variant="default" onClick={() => setImporta(true)}>
            Importa configurazione
          </Button>
        )}
      </Group>
      <ErrorAlert error={error} />
      {!res && !error && <Loader size="sm" />}
      {res && !res.ente && (
        <Alert color="yellow">
          Ente non configurato: <Anchor component={Link} to="/ente">impostare tipo e nome</Anchor> per vedere le fonti attese.
        </Alert>
      )}
      {res?.ente && res.avvisi.length > 0 && (
        <Alert color="yellow" title="Avvisi">
          <List size="sm">
            {res.avvisi.map((a) => (
              <List.Item key={a}>{a}</List.Item>
            ))}
          </List>
        </Alert>
      )}
      {groupByArea(items).map((g) => (
        <Stack key={g.area} gap="xs">
          <Title order={3}>{g.label}</Title>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Fonte</Table.Th>
                <Table.Th>Stato</Table.Th>
                <Table.Th>In vigore</Table.Th>
                <Table.Th>Dove cercarlo</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {g.items.map((i) => (
                <Riga key={i.key} item={i} admin={admin} busy={adding === i.key} onApri={() => void apri(i)} onLink={() => setLink(i)} />
              ))}
            </Table.Tbody>
          </Table>
        </Stack>
      ))}
      {link && (
        <LinkDove
          item={link}
          onClose={() => setLink(null)}
          onSaved={() => {
            setLink(null);
            void load();
          }}
        />
      )}
      {nuova && <NuovaFonte onClose={() => setNuova(false)} onCreated={(id) => navigate(`/fonti/${id}`)} />}
      {importa && (
        <ImportaConfigurazione
          onClose={() => setImporta(false)}
          onDone={() => {
            setImporta(false);
            void load();
          }}
        />
      )}
    </Stack>
  );
}

function Riga({ item: i, admin, busy, onApri, onLink }: { item: ChecklistItem; admin: boolean; busy: boolean; onApri: () => void; onLink: () => void }) {
  const incarico = i.area === 'incarichi';
  return (
    <Table.Tr>
      <Table.Td>
        <Text fw={500}>{i.nome}</Text>
        <Group gap={4}>
          {i.livello !== 'obbligatorio' && (
            <Badge size="xs" variant="outline" color="gray">
              {i.livello.replace('_', ' ')}
            </Badge>
          )}
          {i.variante && (
            <Badge size="xs" variant="outline">
              {i.variante}
            </Badge>
          )}
          {i.propria && (
            <Badge size="xs" variant="outline" color="grape">
              propria
            </Badge>
          )}
          {i.fuoriCatalogo && (
            <Badge size="xs" variant="outline" color="orange">
              fuori catalogo
            </Badge>
          )}
          {i.daVerificare && (
            <Tooltip label={i.daVerificare} multiline w={320}>
              <Badge size="xs" variant="outline" color="yellow">
                da verificare
              </Badge>
            </Tooltip>
          )}
        </Group>
      </Table.Td>
      <Table.Td style={{ whiteSpace: 'nowrap' }}>
        <Badge color={STATO_COLORS[i.stato]} tt="none" styles={{ root: { overflow: 'visible' }, label: { overflow: 'visible' } }}>
          {STATO_LABELS[i.stato]}
        </Badge>
      </Table.Td>
      <Table.Td>
        {i.versione ? <Text size="sm">{versioneLabel(i.versione)}</Text> : <Text size="sm">—</Text>}
        {i.testoId && (
          <Anchor component={Link} to={`/testi/${i.testoId}`} size="xs">
            leggi il testo
          </Anchor>
        )}
        {i.avvisi.length > 0 && (
          <List size="xs" c="orange.8">
            {i.avvisi.map((a) => (
              <List.Item key={a}>{a}</List.Item>
            ))}
          </List>
        )}
      </Table.Td>
      <Table.Td>
        <Text size="xs">{i.dove.ramo}</Text>
        <Group gap={6}>
          {i.dove.url && (
            <Anchor href={i.dove.url} target="_blank" rel="noreferrer" size="xs">
              apri
            </Anchor>
          )}
          {admin &&
            (incarico ? (
              <Anchor component={Link} to="/ente" size="xs" c="dimmed">
                link del ramo
              </Anchor>
            ) : (
              <Anchor component="button" type="button" size="xs" c="dimmed" onClick={onLink} aria-label={`Link di ${i.nome}`}>
                modifica link
              </Anchor>
            ))}
        </Group>
      </Table.Td>
      <Table.Td>
        {incarico ? (
          <Anchor component={Link} to="/incarichi" size="sm">
            Incarichi
          </Anchor>
        ) : i.sourceId ? (
          <Button size="xs" variant="light" onClick={onApri}>
            Apri
          </Button>
        ) : (
          admin && (
            <Button size="xs" onClick={onApri} loading={busy} aria-label={`Aggiungi ${i.nome}`}>
              Aggiungi
            </Button>
          )
        )}
      </Table.Td>
    </Table.Tr>
  );
}

/** Link della voce: salvato sulla fonte, creata dal catalogo se non c'è ancora (anche senza alcun atto). */
function LinkDove({ item, onClose, onSaved }: { item: ChecklistItem; onClose: () => void; onSaved: () => void }) {
  const [url, setUrl] = useState(item.dove.fonte ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = item.sourceId ?? (await createSource({ catalogKey: item.key })).id;
      await patchSource(id, { atUrl: url.trim() || null });
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened onClose={onClose} title={`Dove cercare: ${item.nome}`}>
      <Stack>
        <Text size="sm" c="dimmed">
          Pagina di Amministrazione Trasparente dove l'atto è (o dovrebbe essere) pubblicato. Vuoto = automatico: link della versione, poi
          pagina del ramo «{item.dove.ramo}» impostata in Ente, poi la home.
        </Text>
        <TextInput label="Indirizzo" placeholder="https://…" value={url} onChange={(e) => setUrl(e.currentTarget.value)} data-autofocus />
        <ErrorAlert error={error} />
        <Group justify="end">
          <Button variant="default" onClick={onClose}>
            Annulla
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            Salva
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const VALIDITA_PROPRIE: FonteValidita[] = ['continua', 'periodo', 'atto_annuale', 'atto'];

function NuovaFonte({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [area, setArea] = useState<FonteArea>('statuto_regolamenti');
  const [validity, setValidity] = useState<FonteValidita>('continua');
  const [textRequired, setTextRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const f = await createSource({ name: name.trim(), area, validity, textRequired });
      onCreated(f.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title="Nuova fonte propria">
      <Stack>
        <Text size="sm" c="dimmed">
          Per atti dell'ente non previsti dal catalogo (es. un regolamento specifico).
        </Text>
        <TextInput label="Nome" value={name} onChange={(e) => setName(e.currentTarget.value)} required />
        <Select label="Area" data={FONTE_AREE.filter((a) => a !== 'incarichi').map((a) => ({ value: a, label: AREA_LABELS[a] }))} value={area} onChange={(v) => v && setArea(v as FonteArea)} allowDeselect={false} />
        <Select label="Validità" data={VALIDITA_PROPRIE.map((v) => ({ value: v, label: VALIDITA_LABELS[v] }))} value={validity} onChange={(v) => v && setValidity(v as FonteValidita)} allowDeselect={false} />
        <Checkbox label="Serve il testo (caricato nelle norme)" checked={textRequired} onChange={(e) => setTextRequired(e.currentTarget.checked)} />
        <ErrorAlert error={error} />
        <Group justify="end">
          <Button variant="default" onClick={onClose}>
            Annulla
          </Button>
          <Button onClick={save} loading={busy} disabled={!name.trim()}>
            Crea
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const CONTEGGI: Record<string, string> = {
  settings: "impostazioni dell'ente",
  entityFacts: "dati dell'ente (popolazione, dipendenti)",
  orgUnits: 'strutture',
  appointments: 'incarichi',
  chapterNotes: 'note sui capitoli',
  documents: "testi dell'ente",
  documentVersions: 'versioni dei testi',
  sources: 'fonti',
  sourceVersions: 'versioni delle fonti',
};

/** Import su un'istanza vuota: prima l'anteprima del file, poi l'import con conferma. */
function ImportaConfigurazione({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ConfigurazioneRiepilogo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (anteprima: boolean) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const r = await importConfigurazione(file, anteprima);
      if (anteprima) setPreview(r);
      else onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened onClose={onClose} title="Importa configurazione" size="lg">
      <Stack>
        <Text size="sm">
          File .json.gz esportato da un'altra istanza di AttiPA. L'import si fa solo su un'istanza senza fonti, incarichi e strutture; le leggi
          aggiunte a mano vengono riscaricate da Normattiva.
        </Text>
        <FileInput
          label="File"
          accept=".gz,application/gzip"
          value={file}
          onChange={(f) => {
            setFile(f);
            setPreview(null);
          }}
        />
        <ErrorAlert error={error} />
        {preview && (
          <Alert color="blue" title={`Esportato il ${new Date(preview.esportato).toLocaleString('it-IT')}`}>
            <List size="sm">
              {Object.entries(preview.conteggi).map(([k, n]) => (
                <List.Item key={k}>
                  {CONTEGGI[k] ?? k}: {n}
                </List.Item>
              ))}
              <List.Item>leggi da riscaricare: {preview.leggi}</List.Item>
            </List>
            {preview.avvisi.map((a) => (
              <Text key={a} size="sm" mt="xs">
                {a}
              </Text>
            ))}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Annulla
          </Button>
          {!preview ? (
            <Button disabled={!file} loading={busy} onClick={() => void run(true)}>
              Anteprima
            </Button>
          ) : (
            <Button color="red" loading={busy} onClick={() => void run(false)}>
              Importa
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
