import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { cx } from '../lib/cx';
import { InfoTip } from './InfoTip';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary';
  /** `icon` is a square for a lone icon, which then needs an aria-label. */
  size?: 'regular' | 'small' | 'icon';
};

// Sizes are set here rather than overridden through className: two utilities for the
// same property (px-4 and px-0) don't cancel out, the one later in the stylesheet wins.
const BUTTON_SIZES = {
  regular: 'h-9 px-4',
  small: 'h-8 px-3',
  icon: 'size-9 shrink-0',
};

export function Button({
  variant = 'secondary',
  size = 'regular',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors',
        BUTTON_SIZES[size],
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        'disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary'
          ? 'bg-accent text-white hover:enabled:bg-accent-hover'
          : 'border border-line-strong bg-surface text-ink hover:enabled:bg-ink/5',
        className,
      )}
      {...props}
    />
  );
}

export function Card({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 rounded-xl border border-line bg-surface p-4 sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 id={headingId} className="text-sm font-semibold">
            {title}
          </h2>
          {description && <InfoTip topic={title}>{description}</InfoTip>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

const inputClass = cx(
  'block w-full rounded-md border bg-surface px-3 py-2 text-sm text-ink',
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
  'disabled:opacity-60',
);

export function TextField({
  label,
  error,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cx(inputClass, error ? 'border-critical' : 'border-line-strong')}
        {...props}
      />
      {error && (
        <p id={`${id}-error`} className="text-xs text-critical-ink">
          {error}
        </p>
      )}
    </div>
  );
}

interface NumberFieldProps {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Called with a valid new value when the user leaves the field or presses Enter. */
  onCommit: (value: number) => void;
}

/**
 * A number that is saved once it's typed, not at every keystroke. A value outside the
 * limits is put back to the saved one.
 */
export function NumberField(props: NumberFieldProps) {
  // Starting again from the saved value whenever it changes.
  return <NumberInput key={props.value} {...props} />;
}

function NumberInput({ label, hint, value, min, max, step = 1, onCommit }: NumberFieldProps) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const commit = () => {
    const typed = Number(text.replace(',', '.'));
    if (text.trim() !== '' && Number.isFinite(typed) && typed >= min && typed <= max) {
      if (typed !== value) onCommit(typed);
    } else {
      setText(String(value));
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <label htmlFor={id} className="block text-sm">
          {label}
        </label>
        {hint && (
          <InfoTip topic={label} id={`${id}-hint`}>
            {hint}
          </InfoTip>
        )}
      </div>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={cx(inputClass, 'border-line-strong tabular-nums')}
      />
    </div>
  );
}

interface CountFieldProps {
  /** Its name for screen readers; a table's header shows it to everyone else. */
  label: string;
  value: number;
  max: number;
  /** Called with a new number once typed: on Enter, or when the user leaves the field. */
  onCommit: (value: number) => void;
}

/**
 * A whole number from 0 to `max`. While not being typed in it shows `value`, as it
 * changes; anything typed that isn't such a number is put back.
 */
export function CountField({ label, value, max, onCommit }: CountFieldProps) {
  const [text, setText] = useState(String(value));
  const [typing, setTyping] = useState(false);
  const commit = () => {
    const typed = text.trim();
    const number = Number(typed);
    if (typed !== '' && Number.isInteger(number) && number >= 0 && number <= max) {
      if (number !== value) onCommit(number);
    } else {
      setText(String(value));
    }
  };
  return (
    <input
      aria-label={label}
      type="text"
      inputMode="numeric"
      value={typing ? text : String(value)}
      onFocus={() => {
        setText(String(value));
        setTyping(true);
      }}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        commit();
        setTyping(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
      className={cx(
        'w-16 shrink-0 rounded-md border border-line-strong bg-surface px-2 py-1 text-right text-sm',
        'text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1',
        'focus-visible:outline-focus',
      )}
    />
  );
}

export function Checkbox({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-2">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="mt-0.5 size-4 shrink-0 accent-accent"
        />
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        {hint && (
          <InfoTip topic={label} id={`${id}-hint`}>
            {hint}
          </InfoTip>
        )}
      </div>
    </div>
  );
}

export function Select({
  label,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <select id={id} className={cx(inputClass, 'border-line-strong')} {...props}>
        {children}
      </select>
    </div>
  );
}
