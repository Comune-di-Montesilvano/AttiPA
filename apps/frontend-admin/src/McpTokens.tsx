import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Checkbox, Group, Modal } from '@mantine/core';
import { DEFAULT_CONTEXT_PROFILE, type ApiTokenInfo, type ApiTokensResponse, type ContextProfile, type CreatedApiToken } from '@attipa/shared-types';
import { useConfirm } from './components';
import { apiBase, createToken, formatDateTime, listTokens, revokeToken, setTokenContext } from './api';
import { profileLabel } from './context-format';
import { ContextProfileField } from './ContextProfileField';
import { claudeCodeCommand, mcpEndpoint, tokenState } from './mcp-format';

const code = { display: 'block', background: '#f6f6f6', padding: '0.5rem', overflowX: 'auto', whiteSpace: 'pre' } as const;

/** Token personali per usare gli strumenti di AttiPA da un client MCP (Claude Code, Claude Desktop…). */
export function McpTokens() {
  const [confirm, confirmModal] = useConfirm();
  const [data, setData] = useState<ApiTokensResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [days, setDays] = useState(30);
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const [busy, setBusy] = useState(false);
  /** null = profilo dell'assistente. */
  const [profile, setProfile] = useState<ContextProfile | null>(null);
  const [editing, setEditing] = useState<ApiTokenInfo | null>(null);

  const load = useCallback(() => {
    listTokens()
      .then((d) => {
        setData(d);
        setDays((cur) => Math.min(cur, d.maxDays));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(load, [load]);

  if (!data) return error ? <p role="alert">{error}</p> : null;
  if (!data.mcpEnabled) return null;

  const url = mcpEndpoint(data.mcpUrl, apiBase(window.__ATTIPA_CONFIG__), window.location.origin);

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setCreated(await createToken(name.trim(), days, profile));
      setName('');
      setProfile(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onRevoke = async (id: string) => {
    if (!(await confirm('Revocare il token? I client che lo usano smetteranno di funzionare.', 'Revoca'))) return;
    try {
      await revokeToken(id);
      if (created?.id === id) setCreated(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section>
      {confirmModal}
      <h2>Accesso da client MCP</h2>
      <p style={{ fontSize: '0.9rem' }}>
        Un token personale permette a un client MCP (Claude Code, Claude Desktop, altri) di leggere la contabilità Tinn con i tuoi
        permessi. <strong>I dati, anche personali, passano al modello del client</strong>: usalo solo con servizi autorizzati
        dall&apos;ente.
      </p>
      <p>
        Endpoint: <code>{url}</code>
      </p>
      {error && <p role="alert">{error}</p>}
      {created && (
        <div role="status" style={{ border: '1px solid #c90', padding: '0.5rem', margin: '0.5rem 0' }}>
          <p>
            <strong>Copia ora il token «{created.name}»: non sarà più mostrato.</strong>
          </p>
          <code style={code}>{created.token}</code>
          <p>Claude Code:</p>
          <code style={code}>{claudeCodeCommand(url, created.token)}</code>
          <button type="button" onClick={() => setCreated(null)}>
            Ho copiato il token
          </button>
        </div>
      )}
      <form onSubmit={onCreate} style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap' }}>
        <div style={{ flexBasis: '100%' }}>
          <ProfileChoice value={profile} onChange={setProfile} />
        </div>
        <label>
          Nome
          <br />
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="es. Claude Code portatile" required />
        </label>
        <label>
          Giorni
          <br />
          <input type="number" min={1} max={data.maxDays} value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: '5rem' }} />
        </label>
        <button type="submit" disabled={busy || !name.trim()}>
          Crea token
        </button>
      </form>
      {data.tokens.length > 0 && (
        <table style={{ width: '100%', marginTop: '0.75rem', fontSize: '0.9rem' }}>
          <thead>
            <tr>
              <th align="left">Nome</th>
              <th align="left">Token</th>
              <th align="left">Scade</th>
              <th align="left">Ultimo uso</th>
              <th align="left">Stato</th>
              <th align="left">Contesto</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.tokens.map((t) => {
              const state = tokenState(t);
              return (
                <tr key={t.id}>
                  <td>{t.name}</td>
                  <td>
                    <code>{t.prefix}…</code>
                  </td>
                  <td>{formatDateTime(t.expiresAt)}</td>
                  <td>{formatDateTime(t.lastUsedAt)}</td>
                  <td>{state}</td>
                  <td>{profileLabel(t.contextProfile)}</td>
                  <td>
                    {state === 'attivo' && (
                      <>
                        <button type="button" onClick={() => setEditing(t)}>
                          Profilo
                        </button>{' '}
                        <button type="button" onClick={() => void onRevoke(t.id)}>
                          Revoca
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {editing && (
        <ProfileModal
          token={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </section>
  );
}

/** Profilo di contesto di un token: quello dell'assistente (null) o uno proprio. */
function ProfileChoice({ value, onChange }: { value: ContextProfile | null; onChange: (p: ContextProfile | null) => void }) {
  return (
    <>
      <Checkbox
        label="Profilo di contesto proprio (altrimenti quello delle impostazioni dell'assistente)"
        checked={value !== null}
        onChange={(e) => onChange(e.currentTarget.checked ? { ...DEFAULT_CONTEXT_PROFILE } : null)}
        mb="xs"
      />
      {value && <ContextProfileField value={value} onChange={onChange} label="Profilo del token" />}
    </>
  );
}

function ProfileModal({ token, onClose, onSaved }: { token: ApiTokenInfo; onClose: () => void; onSaved: () => void }) {
  const [value, setValue] = useState<ContextProfile | null>(token.contextProfile);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await setTokenContext(token.id, value);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened onClose={onClose} title={`Contesto del token «${token.name}»`} size="lg">
      <ProfileChoice value={value} onChange={setValue} />
      {error && <p role="alert">{error}</p>}
      <Group justify="end" mt="md">
        <Button variant="default" onClick={onClose}>
          Annulla
        </Button>
        <Button onClick={() => void save()} loading={busy}>
          Salva
        </Button>
      </Group>
    </Modal>
  );
}
