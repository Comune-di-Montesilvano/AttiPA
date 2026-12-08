import { useCallback, useDeferredValue, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert, Anchor, Badge, Button, Group, List, Loader, Paper, Stack, Tabs, Text, TextInput, Textarea, Title } from '@mantine/core';
import type { NormaDraft } from '@attipa/shared-types';
import { deleteDraft, errorText, getDraft, publishDraft, updateDraft } from '../api';
import { DateField, ErrorAlert, useConfirm } from '../components';
import { itDate } from '../fonti-format';
import { Markdown } from '../Markdown';
import { KIND_LABELS, draftFormFrom, draftPatch, formAfterSave, publishBlockers, publishWarnings, type DraftForm } from '../norme-format';

/** Oltre questa lunghezza la textarea non si ridimensiona a ogni tasto (misura dell'intero testo). */
const AUTOSIZE_MAX = 50_000;

/** Revisione di una bozza (solo admin: il backend risponde 403 agli operatori). */
export function Bozza() {
  const [confirm, confirmModal] = useConfirm();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [d, setD] = useState<NormaDraft | null>(null);
  const [f, setF] = useState<DraftForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);
  const [tab, setTab] = useState<string | null>('testo');
  const preview = useDeferredValue(f?.markdown ?? '');

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await getDraft(id);
      setD(r);
      setF(draftFormFrom(r));
    } catch (e) {
      setError(errorText(e));
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!d || !f) {
    return (
      <Stack>
        <Anchor component={Link} to="/norme">
          ← Norme
        </Anchor>
        <ErrorAlert error={error} />
        {!error && <Loader size="sm" />}
      </Stack>
    );
  }

  const set = (p: Partial<DraftForm>) => setF({ ...f, ...p });
  const patch = draftPatch(d, f);
  const dirty = Object.keys(patch).length > 0;
  const blockers = publishBlockers(d, f, patch);
  const warnings = publishWarnings(d);
  const published = d.status === 'published';

  const save = async () => {
    setBusy('save');
    setError(null);
    const sent = f;
    try {
      const r = await updateDraft(id, patch);
      setD(r);
      setF((cur) => (cur ? formAfterSave(sent, cur, r) : draftFormFrom(r)));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const publish = async () => {
    if (!(await confirm(`Pubblicare il testo con vigenza dal ${itDate(d.validFrom)}? Da quella data lo usa l'assistente.`, 'Pubblica'))) return;
    setBusy('publish');
    setError(null);
    try {
      await publishDraft(id);
      // Testo di una fonte: si torna alla fonte, da cui era partito il caricamento.
      navigate(d.fonte ? `/fonti/${d.fonte.sourceId}` : `/norme/${d.documentId}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    const message = d.fonte
      ? `Eliminare la bozza? È il testo della versione ${d.fonte.organ} n. ${d.fonte.number} del ${itDate(d.fonte.actDate)} di «${d.fonte.name}»: la versione della fonte resta, senza testo collegato.`
      : 'Eliminare la bozza?';
    if (!(await confirm(message, 'Elimina'))) return;
    try {
      await deleteDraft(id);
      navigate(d.fonte ? `/fonti/${d.fonte.sourceId}` : '/norme');
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Stack>
      {confirmModal}
      <Group gap="md">
        <Anchor component={Link} to={`/norme/${d.documentId}`}>
          ← Documento
        </Anchor>
        {d.fonte && (
          <Anchor component={Link} to={`/fonti/${d.fonte.sourceId}`}>
            ← Fonte «{d.fonte.name}»
          </Anchor>
        )}
      </Group>
      <Group gap="xs">
        <Title order={2}>{published ? 'Versione pubblicata' : 'Revisione della bozza'}</Title>
        <Badge variant="light">{KIND_LABELS[d.kind]}</Badge>
      </Group>
      <TextInput label="Titolo" value={f.title} onChange={(e) => set({ title: e.currentTarget.value })} required disabled={published} />
      <TextInput
        label="Estremi"
        placeholder="deliberazione del Consiglio comunale n. 15 del 15/03/2020"
        value={f.reference}
        onChange={(e) => set({ reference: e.currentTarget.value })}
        disabled={published}
      />
      <DateField
        label="Vigente dal"
        description={
          d.fonte
            ? `Testo della fonte «${d.fonte.name}»: la data si cambia dalla versione della fonte.`
            : "Per il testo di una fonte dell'ente la data si cambia dalla versione della fonte."
        }
        value={f.validFrom}
        onChange={(v) => set({ validFrom: v })}
        disabled={published || !!d.fonte}
      />
      {warnings.length > 0 && (
        <Alert color="yellow" title="Da controllare">
          <List size="sm">
            {warnings.map((w) => (
              <List.Item key={w}>{w}</List.Item>
            ))}
          </List>
        </Alert>
      )}
      {d.articles.length > 0 && (
        <Text size="sm" c="dimmed">
          Articoli riconosciuti ({d.articles.length}): {d.articles.slice(0, 40).join(', ')}
          {d.articles.length > 40 ? '…' : ''}
        </Text>
      )}
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="testo">Testo (Markdown)</Tabs.Tab>
          <Tabs.Tab value="anteprima">Anteprima</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="testo" pt="sm">
          <Textarea
            aria-label="Testo in Markdown"
            value={f.markdown}
            onChange={(e) => set({ markdown: e.currentTarget.value })}
            autosize={f.markdown.length < AUTOSIZE_MAX}
            minRows={12}
            maxRows={30}
            rows={f.markdown.length < AUTOSIZE_MAX ? undefined : 30}
            styles={{ input: { fontFamily: 'monospace', fontSize: 13 } }}
            disabled={published}
          />
        </Tabs.Panel>
        <Tabs.Panel value="anteprima" pt="sm">
          {tab === 'anteprima' && (
            <Paper withBorder p="md">
              <Markdown text={preview} />
            </Paper>
          )}
        </Tabs.Panel>
      </Tabs>
      <ErrorAlert error={error} />
      {!published && (
        <Group>
          <Button onClick={() => void save()} loading={busy === 'save'} disabled={!dirty}>
            Salva
          </Button>
          <Button color="green" onClick={() => void publish()} loading={busy === 'publish'} disabled={blockers.length > 0}>
            Pubblica
          </Button>
          {blockers.length > 0 && (
            <Text size="sm" c="dimmed">
              {blockers.join('; ')}
            </Text>
          )}
          <Button color="red" variant="subtle" onClick={() => void remove()} ml="auto">
            Elimina bozza
          </Button>
        </Group>
      )}
    </Stack>
  );
}
