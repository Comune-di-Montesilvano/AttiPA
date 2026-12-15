import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert, Anchor, Badge, Button, Group, Loader, Modal, NumberInput, Paper, Select, SimpleGrid, Stack, Text, TextInput, Textarea, Timeline, Title } from '@mantine/core';
import type { CatalogoItem, EnteTipo, Fonte, FonteVersione } from '@attipa/shared-types';
import { createVersion, deleteSource, deleteVersion, errorText, getCatalogo, getEnte, listSources, listVersions, patchSource, updateVersion } from '../api';
import { useIsAdmin } from '../admin';
import { DateField, ErrorAlert, useConfirm } from '../components';
import { DocumentoFonte, TestoModal } from './TestoFonte';
import { AREA_LABELS, VALIDITA_LABELS, emptyVersionForm, itDate, replacesField, versionFormFrom, versionFormToDto, versioneLabel, type VersionForm } from '../fonti-format';

const testoBadge = (v: FonteVersione) =>
  v.documentVersionStatus === 'published' ? (
    <Badge size="xs" color="green">
      testo pubblicato
    </Badge>
  ) : v.documentVersionStatus ? (
    <Badge size="xs" color="yellow">
      testo in bozza
    </Badge>
  ) : (
    <Badge size="xs" color="red" variant="outline">
      testo non collegato
    </Badge>
  );

export function FonteDettaglio() {
  const [confirm, confirmModal] = useConfirm();
  const { id = '' } = useParams();
  const admin = useIsAdmin();
  const navigate = useNavigate();
  const [fonte, setFonte] = useState<Fonte | null>(null);
  const [versions, setVersions] = useState<FonteVersione[]>([]);
  const [entry, setEntry] = useState<CatalogoItem | null>(null);
  const [tipo, setTipo] = useState<EnteTipo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<FonteVersione | 'new' | null>(null);
  const [testo, setTesto] = useState<FonteVersione | null>(null);
  const [reason, setReason] = useState('');
  const [atUrl, setAtUrl] = useState('');

  const load = useCallback(async (first = false) => {
    setError(null);
    try {
      const [sources, vs, catalogo, ente] = await Promise.all([listSources(), listVersions(id), getCatalogo(), getEnte()]);
      const f = sources.find((s) => s.id === id) ?? null;
      setFonte(f);
      setVersions(vs);
      setEntry(catalogo.find((c) => c.key === f?.catalogKey) ?? null);
      setTipo(ente.ente?.tipo ?? null);
      if (first) {
        setReason(f?.notApplicableReason ?? '');
        setAtUrl(f?.atUrl ?? '');
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoaded(true);
    }
  }, [id]);
  useEffect(() => {
    void load(true);
  }, [load]);

  const patch = async (p: { notApplicableReason?: string | null; atUrl?: string | null }) => {
    setError(null);
    try {
      await patchSource(id, p);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const remove = async (v: FonteVersione) => {
    if (!(await confirm(`Cancellare la versione ${versioneLabel(v)}?`, 'Cancella'))) return;
    try {
      await deleteVersion(v.id);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const removeFonte = async () => {
    if (!(await confirm('Cancellare la fonte?', 'Cancella'))) return;
    try {
      await deleteSource(id);
      navigate('/fonti');
    } catch (e) {
      setError(errorText(e));
    }
  };

  if (!fonte) {
    if (!loaded) return <Loader size="sm" />;
    // Errore o fonte non trovata (cancellata, link vecchio): sempre una via d'uscita.
    return (
      <Stack maw={900}>
        <Anchor component={Link} to="/fonti" size="sm">
          ← Fonti dell'ente
        </Anchor>
        {error ? <ErrorAlert error={error} /> : <Alert color="yellow">Fonte non trovata: forse è stata cancellata.</Alert>}
        {error && (
          <Group>
            <Button variant="default" onClick={() => void load(true)}>
              Riprova
            </Button>
          </Group>
        )}
      </Stack>
    );
  }

  return (
    <Stack maw={900}>
      {confirmModal}
      <Anchor component={Link} to="/fonti" size="sm">
        ← Fonti dell'ente
      </Anchor>
      <Title order={2}>{fonte.name}</Title>
      <Group gap="xs">
        <Badge variant="light">{AREA_LABELS[fonte.area]}</Badge>
        <Badge variant="outline">{VALIDITA_LABELS[fonte.validity]}</Badge>
        {fonte.textRequired && <Badge variant="outline">con testo</Badge>}
        {!fonte.catalogKey && (
          <Badge variant="outline" color="grape">
            propria
          </Badge>
        )}
      </Group>
      {entry && !tipo && (
        <Alert color="yellow">
          Tipo di ente non impostato: atto competente e obbligatorietà non si possono indicare.{' '}
          <Anchor component={Link} to="/ente">
            Imposta l'ente
          </Anchor>
        </Alert>
      )}
      {entry && (
        <Paper withBorder p="sm">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
            <Text size="sm">
              <b>Atto:</b> {tipo ? entry.organo[tipo] : '—'}
            </Text>
            <Text size="sm">
              <b>Scadenza:</b> {entry.scadenza?.testo ?? '—'}
            </Text>
            <Text size="sm">
              <b>Base normativa:</b> {entry.base}
            </Text>
            <Text size="sm">
              <b>Amministrazione Trasparente:</b> {entry.at.ramo}
              {entry.at.nota ? ` (${entry.at.nota})` : ''}
            </Text>
            {entry.varianteApplicata && (
              <Text size="sm">
                <b>Forma per l'ente:</b> {entry.varianteApplicata}
              </Text>
            )}
            {entry.daVerificare && (
              <Text size="sm" c="orange.8">
                <b>Da verificare:</b> {entry.daVerificare}
              </Text>
            )}
          </SimpleGrid>
        </Paper>
      )}
      <ErrorAlert error={error} />

      {admin && (
        <Paper withBorder p="sm">
          <Stack gap="xs">
            <Group align="end">
              <TextInput
                label="Non applicabile all'ente: motivo"
                placeholder="vuoto = applicabile"
                value={reason}
                onChange={(e) => setReason(e.currentTarget.value)}
                style={{ flex: 1 }}
              />
              <Button variant="light" onClick={() => patch({ notApplicableReason: reason.trim() || null })}>
                Salva
              </Button>
            </Group>
            <Group align="end">
              <TextInput
                label="Pagina di Amministrazione Trasparente"
                placeholder="vuoto = home indicata in Ente"
                value={atUrl}
                onChange={(e) => setAtUrl(e.currentTarget.value)}
                style={{ flex: 1 }}
              />
              <Button variant="light" onClick={() => patch({ atUrl: atUrl.trim() || null })}>
                Salva
              </Button>
            </Group>
          </Stack>
        </Paper>
      )}

      {fonte.textRequired && <DocumentoFonte fonte={fonte} versions={versions} admin={admin} onChanged={() => load()} />}

      <Group justify="space-between" mt="md">
        <Title order={3}>Versioni</Title>
        {admin && <Button onClick={() => setEditing('new')}>Aggiungi versione</Button>}
      </Group>
      {versions.length === 0 ? (
        <Text c="dimmed">Nessuna versione caricata.</Text>
      ) : (
        <Timeline bulletSize={14} lineWidth={2}>
          {versions.map((v) => (
            <Timeline.Item key={v.id} title={versioneLabel(v)}>
              <Text size="sm">
                In vigore dal {itDate(v.validFrom)}
                {v.validTo ? ` al ${itDate(v.validTo)}` : ''}
                {v.executiveDate ? ` · esecutiva dal ${itDate(v.executiveDate)}` : ''}
                {v.register === 'settore' && v.registerUnit ? ` · registro di settore ${v.registerUnit}` : ''}
              </Text>
              {v.subject && <Text size="sm">{v.subject}</Text>}
              <Group gap="xs" mt={4}>
                {fonte.textRequired && testoBadge(v)}
                {v.documentVersionId && v.documentVersionStatus === 'published' && (
                  <Button component={Link} to={`/testi/${v.documentVersionId}`} size="compact-xs" variant="light" aria-label={`Leggi ${versioneLabel(v)}`}>
                    Leggi
                  </Button>
                )}
                {admin && fonte.textRequired && (
                  <Button size="compact-xs" variant="subtle" onClick={() => setTesto(v)} aria-label={`Gestisci il testo di ${versioneLabel(v)}`}>
                    Gestisci testo
                  </Button>
                )}
                {v.replacesId && (
                  <Badge size="xs" variant="outline">
                    aggiorna una versione precedente
                  </Badge>
                )}
                {v.atUrl && (
                  <Anchor href={v.atUrl} target="_blank" rel="noreferrer" size="xs">
                    pubblicazione
                  </Anchor>
                )}
                {admin && (
                  <>
                    <Button size="compact-xs" variant="subtle" onClick={() => setEditing(v)} aria-label={`Modifica ${versioneLabel(v)}`}>
                      Modifica
                    </Button>
                    <Button size="compact-xs" variant="subtle" color="red" onClick={() => void remove(v)} aria-label={`Cancella ${versioneLabel(v)}`}>
                      Cancella
                    </Button>
                  </>
                )}
              </Group>
              {v.notes && (
                <Text size="xs" c="dimmed">
                  {v.notes}
                </Text>
              )}
            </Timeline.Item>
          ))}
        </Timeline>
      )}
      {admin && fonte.versionCount === 0 && (
        <Group>
          <Button variant="subtle" color="red" onClick={removeFonte}>
            Cancella la fonte
          </Button>
        </Group>
      )}
      {testo && (
        <TestoModal fonte={fonte} version={versions.find((x) => x.id === testo.id) ?? testo} versions={versions} onClose={() => setTesto(null)} onChanged={() => load()} />
      )}
      {editing && (
        <VersionModal
          fonte={fonte}
          version={editing === 'new' ? null : editing}
          others={versions.filter((v) => editing === 'new' || v.id !== editing.id)}
          defaultOrgan={entry && tipo ? entry.organo[tipo] : ''}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
    </Stack>
  );
}

function VersionModal(props: {
  fonte: Fonte;
  version: FonteVersione | null;
  others: FonteVersione[];
  defaultOrgan: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { fonte, version } = props;
  const [f, setF] = useState<VersionForm>(() => (version ? versionFormFrom(version) : emptyVersionForm(props.defaultOrgan)));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<VersionForm>) => setF((cur) => ({ ...cur, ...p }));
  const periodo = fonte.validity === 'periodo';
  const esercizio = fonte.validity === 'atto_annuale' || fonte.validity === 'atto';
  const replaces = replacesField(fonte.validity);

  // Data di effetto proposta: esecutività se presente, altrimenti data dell'atto (atti immediatamente eseguibili).
  const proponi = (actDate: string, executiveDate: string) => {
    if (!f.validFrom || f.validFrom === f.executiveDate || f.validFrom === f.actDate) set({ validFrom: executiveDate || actDate });
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const dto = versionFormToDto(f);
      if (version) await updateVersion(version.id, dto);
      else await createVersion(fonte.id, dto);
      await props.onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={props.onClose} title={version ? 'Modifica versione' : 'Nuova versione'} size="lg">
      <Stack>
        {(periodo || esercizio) && (
          <Group grow>
            <NumberInput label={periodo ? 'Primo anno del periodo' : 'Esercizio'} value={f.periodFrom} onChange={(v) => set({ periodFrom: String(v) })} allowDecimal={false} allowNegative={false} min={1900} max={2200} required />
            {periodo && (
              <NumberInput label="Ultimo anno" description="vuoto = durata tipica" value={f.periodTo} onChange={(v) => set({ periodTo: String(v) })} allowDecimal={false} allowNegative={false} min={1900} max={2200} />
            )}
          </Group>
        )}
        <TextInput label="Atto" placeholder="deliberazione del Consiglio comunale" value={f.organ} onChange={(e) => set({ organ: e.currentTarget.value })} required />
        <Group grow>
          <TextInput label="Numero" value={f.number} onChange={(e) => set({ number: e.currentTarget.value })} required />
          <Select
            label="Registro"
            data={[
              { value: 'generale', label: 'generale' },
              { value: 'settore', label: 'di settore' },
            ]}
            value={f.register}
            onChange={(v) => v && set({ register: v as VersionForm['register'] })}
            allowDeselect={false}
          />
          {f.register === 'settore' && <TextInput label="Settore" value={f.registerUnit} onChange={(e) => set({ registerUnit: e.currentTarget.value })} />}
        </Group>
        <Group grow>
          <DateField
            label="Data dell'atto"
            value={f.actDate}
            onChange={(v) => {
              set({ actDate: v });
              proponi(v, f.executiveDate);
            }}
            required
          />
          <DateField
            label="Esecutiva dal"
            value={f.executiveDate}
            onChange={(v) => {
              set({ executiveDate: v });
              proponi(f.actDate, v);
            }}
          />
        </Group>
        <Group grow>
          <DateField label="In vigore dal" description="Proposta: esecutività o data dell'atto" value={f.validFrom} onChange={(v) => set({ validFrom: v })} required />
          <DateField label="In vigore fino al" description="vuoto = fino alla successiva" value={f.validTo} onChange={(v) => set({ validTo: v })} />
        </Group>
        {replaces && props.others.length > 0 && (
          <Select
            label={replaces.label}
            description={replaces.description}
            placeholder="nessuna"
            clearable
            data={props.others.map((o) => ({ value: o.id, label: versioneLabel(o) }))}
            value={f.replacesId || null}
            onChange={(v) => set({ replacesId: v ?? '' })}
          />
        )}
        <TextInput label="Oggetto" value={f.subject} onChange={(e) => set({ subject: e.currentTarget.value })} />
        <TextInput label="Link alla pubblicazione" value={f.atUrl} onChange={(e) => set({ atUrl: e.currentTarget.value })} />
        <Textarea label="Note" value={f.notes} onChange={(e) => set({ notes: e.currentTarget.value })} autosize minRows={2} />
        {fonte.textRequired && (
          <Text size="xs" c="dimmed">
            Il testo si carica o collega dopo il salvataggio, con «Testo» sulla versione.
          </Text>
        )}
        <ErrorAlert error={error} />
        <Group justify="end">
          <Button variant="default" onClick={props.onClose}>
            Annulla
          </Button>
          <Button onClick={save} loading={busy} disabled={!f.organ.trim() || !f.number.trim() || !f.actDate || !f.validFrom || ((periodo || esercizio) && !f.periodFrom.trim())}>
            Salva
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
