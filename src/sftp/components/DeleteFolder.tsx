// The "Are you sure" before a folder is deleted with everything in it. It opens at once while
// the helper counts what is inside, then names the folder, the server and the totals. Cancel has
// the focus, so Enter never deletes, and an answer that arrives after the dialog closed is
// dropped. Resolves to the count on confirm, null on Cancel, Esc or the close button.
import { h, Fragment } from 'preact';
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import {
  ModalActions,
  ModalBody,
  ModalLoading,
  closeModal,
  modalContent,
} from '../../ui/Modal.jsx';
import { errorText } from '../../net/rateLimit.js';
import type { OpResult } from '../api.js';
import { countFacts, deleteButtonLabel, itemCount } from '../folders.js';
import { formatSize } from '../format.js';
import styles from './DeleteFolder.module.css';
import ctl from '../../ui/controls.module.css';

type State =
  | { phase: 'counting' }
  | { phase: 'ready'; count: OpResult }
  | { phase: 'failed'; message: string };

export function confirmFolderDelete(opts: {
  path: string;
  name: string;
  host: string;
  count: () => Promise<OpResult>;
}): Promise<OpResult | null> {
  const { path, host } = opts;
  const state = signal<State>({ phase: 'counting' });
  let open = true;
  let confirmed: OpResult | null = null;

  const Body = () => {
    const cancel = useRef<HTMLButtonElement | null>(null);
    // After the modal's own focus on the card, so the snapshot it restores on close is the
    // row's Delete button, not this one.
    useEffect(() => cancel.current?.focus(), []);
    const s = state.value;
    const c = s.phase === 'ready' ? s.count : null;
    const facts = c && countFacts(c);
    const top = c?.top ?? [];
    const more = c ? itemCount(c) - top.length : 0;
    return (
      <ModalBody>
        {s.phase === 'counting' ? (
          <ModalLoading>
            Counting what is inside <span class={styles.mono}>{path}</span>
            {'…'}
          </ModalLoading>
        ) : s.phase === 'failed' ? (
          <div class={styles.problem} role="alert">
            {s.message}
          </div>
        ) : facts || !c?.complete ? (
          <div class={styles.message}>
            Are you sure? This deletes <span class={styles.mono}>{path}</span> from {host}, with
            everything inside it. The server keeps no copy, and this cannot be undone.
          </div>
        ) : (
          <div class={styles.message}>
            Are you sure? This deletes the empty folder <span class={styles.mono}>{path}</span> from{' '}
            {host}.
          </div>
        )}
        {facts && (
          <dl class={styles.facts}>
            <dt>Files</dt>
            <dd>{facts.files}</dd>
            {(c!.folders ?? 0) > 0 && (
              <Fragment>
                <dt>Folders</dt>
                <dd>{facts.folders}</dd>
              </Fragment>
            )}
          </dl>
        )}
        {facts && top.length > 0 && (
          <ul class={styles.peek} aria-label="What is inside">
            {top.map((t) => (
              <li>
                <span class={styles.mono}>{t.dir ? `${t.name}/` : t.name}</span>
                <span class={styles.size}>
                  {t.dir
                    ? `${t.files.toLocaleString('en-US')} file${t.files === 1 ? '' : 's'}`
                    : formatSize(t.size)}
                </span>
              </li>
            ))}
            {more > 0 && (
              <li class={styles.more}>
                {`and ${more.toLocaleString('en-US')} more item${more === 1 ? '' : 's'}`}
              </li>
            )}
          </ul>
        )}
        <ModalActions>
          <button
            ref={cancel}
            type="button"
            class={`${ctl.btn} ${ctl.btnSecondary}`}
            onClick={closeModal}
          >
            Cancel
          </button>
          {s.phase !== 'failed' && (
            <button
              type="button"
              class={`${ctl.btn} ${ctl.btnDanger}`}
              disabled={!c}
              onClick={() => {
                if (!c) return;
                confirmed = c;
                closeModal();
              }}
            >
              {c ? deleteButtonLabel(c) : 'Delete folder'}
            </button>
          )}
        </ModalActions>
      </ModalBody>
    );
  };

  return new Promise((resolve) => {
    modalContent.value = {
      title: `Delete folder "${opts.name}"?`,
      role: 'alertdialog',
      render: Body,
      onClose: () => {
        open = false;
        resolve(confirmed);
      },
    };
    opts.count().then(
      (r) => {
        if (!open) return;
        state.value = r.ok
          ? { phase: 'ready', count: r }
          : { phase: 'failed', message: r.error || 'The folder could not be counted.' };
      },
      (e) => {
        if (open)
          state.value = {
            phase: 'failed',
            message: errorText(e, 'The folder could not be counted.'),
          };
      },
    );
  });
}
