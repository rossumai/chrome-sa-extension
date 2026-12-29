// The toolbar's name field with where it looks: "This folder" filters the listing as you type,
// with no call; "+ Subfolders" searches the open folder and every folder below it, one call on
// Enter. The switch is joined to the left of the field, so the two read as one control.
import { h } from 'preact';
import FilterInput from '../../ui/FilterInput.jsx';
import styles from './SearchField.module.css';

export type Scope = 'here' | 'below';

export default function SearchField({
  value,
  onInput,
  onClear,
  scope,
  onScope,
  dir,
  onSubmit,
}: {
  value: string;
  onInput: (v: string) => void;
  onClear: () => void;
  scope: Scope;
  onScope: (s: Scope) => void;
  // The open folder as the tooltips name it.
  dir: string;
  onSubmit: () => void;
}) {
  const option = (s: Scope, label: string, title: string) => (
    <button
      type="button"
      class={styles.option}
      aria-pressed={scope === s}
      title={title}
      onClick={() => onScope(s)}
    >
      {label}
    </button>
  );
  const label = scope === 'here' ? 'Filter by name' : 'Search by name, then press Enter';
  return (
    <div class={styles.combo}>
      <div class={styles.switch} role="group" aria-label="Where to search">
        {option('here', 'This folder', `Only ${dir}`)}
        {option('below', '+ Subfolders', `${dir} and every folder below it`)}
      </div>
      <FilterInput
        value={value}
        onInput={onInput}
        onClear={onClear}
        placeholder={scope === 'here' ? 'Filter by name' : 'Search, then Enter'}
        ariaLabel={label}
        className={styles.field}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmit();
        }}
      />
    </div>
  );
}
