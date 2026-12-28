// Add or edit a saved server. The password or private key goes into the helper hook's secrets:
// Rossum never returns it, so an edit leaves the field empty and keeps the saved one unless
// something is typed.
//
// The Host field also takes a whole address (`sftp://user@host:port/path`): on paste, and when
// the user leaves the field, it is split into Host, Port and User (`parseAddress`), and a notice
// says what moved. Typing never changes a field.
import { h, Fragment, type ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { errorText } from '../../net/rateLimit.js';
import {
  addressOf,
  parseAddress,
  type AuthKind,
  type Server,
  type ServerInput,
} from '../servers.js';
import styles from './ServerForm.module.css';
import ctl from '../../ui/controls.module.css';
import inp from '../../ui/Input.module.css';
import seg from '../../ui/Segmented.module.css';
import eb from '../../ui/ErrorBanner.module.css';

type Notice = { kind: 'info' | 'error'; body: ComponentChildren };
type Filled = 'host' | 'port' | 'user' | 'secret';

const DEFAULT_PORT = '22';

type Props = {
  editing: Server | null;
  onSave: (input: ServerInput) => Promise<void>;
  onCancel: () => void;
};

export default function ServerForm({ editing, onSave, onCancel }: Props) {
  const [host, setHost] = useState(editing?.host ?? '');
  const [port, setPort] = useState(String(editing?.port ?? 22));
  const [user, setUser] = useState(editing?.user ?? '');
  const [auth, setAuth] = useState<AuthKind>(editing?.auth ?? 'password');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  // The fields a split just filled: tinted for one frame, then faded back by the CSS transition.
  const [filled, setFilled] = useState<Filled[]>([]);

  useEffect(() => {
    if (filled.length === 0) return;
    const t = setTimeout(() => setFilled([]), 60);
    return () => clearTimeout(t);
  }, [filled]);

  // Switching the sign-in method needs the new secret; the saved one is of the other kind.
  const secretRequired = !editing || auth !== editing.auth;
  const portNumber = Number(port);
  const hostReady = host.trim() !== '' && parseAddress(host) === null;
  const portReady = Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536;
  const addressReady = hostReady && portReady && user.trim() !== '';
  const valid = addressReady && (!secretRequired || secret !== '');
  const what = auth === 'key' ? 'private key' : 'password';

  // Splits an address typed or pasted into Host. Returns false for a plain host.
  const split = (text: string): boolean => {
    const parsed = parseAddress(text);
    if (!parsed) return false;
    if (parsed.kind === 'refused') {
      setNotice({
        kind: 'error',
        body: (
          <>
            <code>{parsed.scheme}://</code> is not SFTP. This app connects over SFTP only; ask for
            the server's SFTP address.
          </>
        ),
      });
      return true;
    }
    if (parsed.kind === 'badPort') {
      setNotice({
        kind: 'error',
        body: (
          <>
            The port <code>{parsed.port}</code> in the address is not a number from 1 to 65535. Fix
            it in Host, or type the port in Port.
          </>
        ),
      });
      return true;
    }
    const lines: ComponentChildren[] = [];
    const moved: Filled[] = ['host'];
    setHost(parsed.host);
    if (parsed.port !== undefined) {
      const next = String(parsed.port);
      if (next !== port) {
        lines.push(
          <>
            Port <code>{next}</code>
            {port && port !== DEFAULT_PORT && (
              <>
                , replacing <code>{port}</code>
              </>
            )}
          </>,
        );
      }
      setPort(next);
      moved.push('port');
    }
    if (parsed.user !== undefined) {
      const before = user.trim();
      lines.push(
        <>
          User <code>{parsed.user}</code>
          {before && before !== parsed.user && (
            <>
              , replacing <code>{before}</code>
            </>
          )}
        </>,
      );
      setUser(parsed.user);
      moved.push('user');
    }
    if (parsed.password !== undefined) {
      setAuth('password');
      setSecret(parsed.password);
      moved.push('secret');
      lines.push(<>The password, moved to the Password field</>);
    }
    if (parsed.path !== undefined) {
      lines.push(
        <>
          The folder <code>{parsed.path}</code> is not saved; open it after the server is added
        </>,
      );
    }
    setFilled(moved);
    setNotice({
      kind: 'info',
      body: (
        <>
          Split <code>{parsed.shown}</code> into the fields.
          {lines.length > 0 && (
            <ul>
              {lines.map((line) => (
                <li>{line}</li>
              ))}
            </ul>
          )}
        </>
      ),
    });
    return true;
  };

  const fieldClass = (k: Filled) =>
    `${inp.input} ${styles.fades}` + (filled.includes(k) ? ` ${styles.filled}` : '');

  const submit = async (e: Event) => {
    e.preventDefault();
    // Enter in Host never fires blur: split there instead of saving what cannot connect.
    if (split(host) || !valid || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSave({ host: host.trim(), port: portNumber, user: user.trim(), auth, secret });
    } catch (err) {
      setError(errorText(err, 'The server could not be saved.'));
      setBusy(false);
    }
  };

  return (
    <form class={styles.card} onSubmit={submit} autoComplete="off">
      <div class={styles.title}>
        {editing ? `Edit ${editing.user}@${editing.host}:${editing.port}` : 'Add server'}
      </div>
      <div class={styles.body}>
        <div class={styles.row}>
          <label class={styles.field}>
            <span class={styles.label}>Host</span>
            <input
              class={
                `${fieldClass('host')} ${styles.mono}` +
                (notice?.kind === 'error' ? ` ${styles.bad}` : '')
              }
              value={host}
              onInput={(e) => {
                setHost((e.target as HTMLInputElement).value);
                setNotice(null);
              }}
              onPaste={(e) => {
                const input = e.currentTarget as HTMLInputElement;
                setTimeout(() => split(input.value));
              }}
              onBlur={(e) => {
                if (!notice) split((e.currentTarget as HTMLInputElement).value);
              }}
              placeholder="sftp.example.com"
              spellcheck={false}
              required
            />
          </label>
          <label class={styles.field}>
            <span class={styles.label}>Port</span>
            <input
              class={`${fieldClass('port')} ${styles.mono}`}
              value={port}
              inputMode="numeric"
              onInput={(e) => setPort((e.target as HTMLInputElement).value)}
              required
            />
          </label>
        </div>
        {notice && (
          <div
            class={`${styles.split} ${notice.kind === 'error' ? styles.splitError : ''}`}
            role="status"
          >
            {notice.kind === 'error' ? (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M8 2 14.5 13.5h-13z"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linejoin="round"
                />
                <path
                  d="M8 6.5v3.2M8 11.6v.1"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.6" />
                <path
                  d="M8 7.2v4M8 4.8v.1"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                />
              </svg>
            )}
            <div>{notice.body}</div>
          </div>
        )}
        <label class={styles.field}>
          <span class={styles.label}>User</span>
          <input
            class={`${fieldClass('user')} ${styles.mono}`}
            value={user}
            onInput={(e) => setUser((e.target as HTMLInputElement).value)}
            required
          />
        </label>
        <div class={seg.root} role="group" aria-label="Sign-in method">
          {(['password', 'key'] as const).map((k) => (
            <button
              type="button"
              class={seg.opt + (auth === k ? ' ' + seg.on : '')}
              aria-pressed={auth === k}
              onClick={() => setAuth(k)}
            >
              {k === 'password' ? 'Password' : 'Private key'}
            </button>
          ))}
        </div>
        <label class={styles.field}>
          <span class={styles.label}>{auth === 'key' ? 'Private key' : 'Password'}</span>
          {auth === 'key' ? (
            <textarea
              class={`${inp.input} ${styles.key}`}
              value={secret}
              onInput={(e) => setSecret((e.target as HTMLTextAreaElement).value)}
              placeholder={
                secretRequired
                  ? '-----BEGIN OPENSSH PRIVATE KEY-----'
                  : 'Saved. Paste a new key to replace it.'
              }
              spellcheck={false}
            />
          ) : (
            <input
              class={fieldClass('secret')}
              type="password"
              value={secret}
              onInput={(e) => setSecret((e.target as HTMLInputElement).value)}
              placeholder={secretRequired ? '' : 'Saved. Type a new password to replace it.'}
            />
          )}
        </label>
        <p class={styles.note}>
          The {what} is saved as a secret of this server's helper hook in the org. Nobody can read
          it back, not even an admin, but anyone who can open the Console for this org can use the
          server.
        </p>
        {error && <div class={eb.root}>{error}</div>}
      </div>
      <div class={styles.foot}>
        <div class={styles.savedAs}>
          {addressReady && (
            <>
              Saved as{' '}
              <span class={styles.mono}>
                {addressOf({ user: user.trim(), host: host.trim(), port: portNumber })}
              </span>
            </>
          )}
        </div>
        <button type="button" class={`${ctl.btn} ${ctl.btnSecondary}`} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" class={`${ctl.btn} ${ctl.btnPrimary}`} disabled={!valid || busy}>
          {busy ? 'Saving…' : editing ? 'Save changes' : 'Save and open'}
        </button>
      </div>
    </form>
  );
}
