import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, Anchor, Button, FileInput, Group, Modal, Paper, Select, Stack, Text, Title } from '@mantine/core';
import type { Fonte, FonteVersione, NormaSummary, NormaVersionInfo } from '@attipa/shared-types';
import { deleteDraft, errorText, getNorma, listNorme, patchSource, updateDraft, updateVersion, uploadNorma } from '../api';
import { DraftNotLinkedError, uploadSourceText, type TextApi } from '../testo-flow';
import { ErrorAlert } from '../components';
import { itDate, linkTextDto, versioneLabel } from '../fonti-format';
import { KIND_LABELS, NORMA_FILE_ACCEPT } from '../norme-format';

const TEXT_API: TextApi = { upload: uploadNorma, patchSource, updateDraft, updateVersion, deleteDraft };

/** Documento del modulo norme collegato a una fonte con testo: link, collegamento di uno esistente, scollegamento. */
export function DocumentoFonte(props: { fonte: Fonte; versions: FonteVersione[]; admin: boolean; onChanged: () => Promise<void> }) {
  const { fonte, admin } = props;
  const [docs, setDocs] = useState<NormaSummary[] | null>(null);
  const [scelto, setScelto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!admin || fonte.documentId) return;
    listNorme()
      .then((r) => setDocs(r.filter((n) => n.kind === 'regolamento' || n.kind === 'piano')))
      .catch((e: unknown) => setError(errorText(e)));
  }, [admin, fonte.documentId]);

  const collega = async (documentId: string | null) => {
    setError(null);
    try {
      await patchSource(fonte.id, { documentId });
      setScelto(null);
      await props.onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const linked = props.versions.some((v) => v.documentVersionId);
  return (
    <Paper withBorder p="sm">
      <Stack gap="xs">
        <Title order={4}>Testo</Title>
        {fonte.documentId && fonte.documentArchived ? (
          <Alert color="yellow">
            Il documento collegato è stato archiviato: il suo testo non è più usato dall'assistente.
            {admin && (
              <Button ml="sm" size="compact-xs" variant="light" color="red" onClick={() => void collega(null)}>
                Scollega documento e testi
              </Button>
            )}
          </Alert>
        ) : fonte.documentId ? (
          <Group gap="xs">
            <Text size="sm">Documento collegato:</Text>
            <Anchor component={Link} to={`/norme/${fonte.documentId}`} size="sm">
              apri nelle Norme
            </Anchor>
            {admin && !linked && (
              <Button size="compact-xs" variant="subtle" color="red" onClick={() => void collega(null)}>
                Scollega documento
              </Button>
            )}
          </Group>
        ) : (
          <Text size="sm" c="dimmed">
            Nessun documento collegato. Il testo si carica da ogni versione («Testo»); in alternativa si collega un regolamento o
            piano già presente nelle Norme.
          </Text>
        )}
        {admin && !fonte.documentId && docs && docs.length > 0 && (
          <Group align="end">
            <Select
              label="Collega un documento esistente"
              placeholder="Scegli"
              data={docs.map((n) => ({ value: n.id, label: `${n.title} (${KIND_LABELS[n.kind]})` }))}
              value={scelto}
              onChange={setScelto}
              searchable
              w={480}
            />
            <Button variant="light" disabled={!scelto} onClick={() => scelto && void collega(scelto)}>
              Collega
            </Button>
          </Group>
        )}
        <ErrorAlert error={error} />
      </Stack>
    </Paper>
  );
}

/** Collegamento del testo a una versione della fonte: carica un file (nuova bozza) o scegli una versione del documento. */
export function TestoModal(props: { fonte: Fonte; version: FonteVersione; versions: FonteVersione[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const { fonte, version: v } = props;
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [docVersions, setDocVersions] = useState<NormaVersionInfo[]>([]);
  const [scelta, setScelta] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [orphan, setOrphan] = useState<string | null>(null);

  useEffect(() => {
    if (!fonte.documentId) return;
    getNorma(fonte.documentId)
      .then((n) => setDocVersions(n.versions))
      .catch((e: unknown) => setError(errorText(e)));
  }, [fonte.documentId]);

  const usate = new Set(props.versions.filter((o) => o.id !== v.id).map((o) => o.documentVersionId).filter((x): x is string => !!x));
  const libere = docVersions.filter((d) => !usate.has(d.id) && d.id !== v.documentVersionId);

  const link = async (documentVersionId: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await updateVersion(v.id, linkTextDto(v, documentVersionId));
      await props.onChanged();
      props.onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const carica = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setOrphan(null);
    try {
      const draftId = await uploadSourceText(TEXT_API, fonte, v, file);
      navigate(`/norme/bozze/${draftId}`);
    } catch (e) {
      setError(errorText(e));
      if (e instanceof DraftNotLinkedError) {
        setOrphan(e.draftId);
        await props.onChanged().catch(() => undefined);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={props.onClose} title="Testo della versione" size="lg">
      <Stack>
        <Text size="sm">{versioneLabel(v)}</Text>
        {v.documentVersionId && (
          <Group gap="xs">
            <Text size="sm">Testo collegato ({v.documentVersionStatus === 'published' ? 'pubblicato' : 'in bozza'}):</Text>
            <Anchor component={Link} to={`/norme/bozze/${v.documentVersionId}`} size="sm">
              {v.documentVersionStatus === 'published' ? 'apri' : 'rivedi e pubblica'}
            </Anchor>
            <Button size="compact-xs" variant="subtle" color="red" loading={busy} onClick={() => void link(null)}>
              Scollega
            </Button>
          </Group>
        )}
        <Text size="sm" c="dimmed">
          La data di vigenza del testo è quella della versione (dal {itDate(v.validFrom)}).
        </Text>
        <Group align="end">
          <FileInput label="Carica il testo" placeholder="PDF, DOCX, ODT, RTF…" accept={NORMA_FILE_ACCEPT} value={file} onChange={setFile} clearable w={320} />
          <Button onClick={() => void carica()} loading={busy} disabled={!file}>
            Carica
          </Button>
        </Group>
        {libere.length > 0 && (
          <Group align="end">
            <Select
              label="Oppure collega un testo già caricato"
              placeholder="Scegli"
              data={libere.map((d) => ({
                value: d.id,
                label: `${d.status === 'draft' ? 'bozza' : 'pubblicato'} · caricato il ${itDate(d.createdAt.slice(0, 10))}${d.validFrom ? ` · vigente dal ${itDate(d.validFrom)}` : ''}`,
              }))}
              value={scelta}
              onChange={setScelta}
              w={420}
            />
            <Button variant="light" disabled={!scelta} loading={busy} onClick={() => scelta && void link(scelta)}>
              Collega
            </Button>
          </Group>
        )}
        <ErrorAlert error={error} />
        {orphan && (
          <Anchor component={Link} to={`/norme/bozze/${orphan}`} size="sm">
            Apri la bozza caricata
          </Anchor>
        )}
      </Stack>
    </Modal>
  );
}
