'use client';

import { useState, type ReactNode } from 'react';
import type { Explanation } from '../api/errors';
import type { Tone } from '../run/status';

const PATHS = {
  check: 'M4 12.5l5 5L20 6.5',
  alert: 'M12 3.5L22 20.5H2zM12 10v5M12 17.6v.4',
  cross: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 7v5.5l3.5 2M12 21a9 9 0 100-18 9 9 0 000 18z',
  info: 'M12 11v6M12 7.4v.2M12 21a9 9 0 100-18 9 9 0 000 18z',
  dot: 'M12 15a3 3 0 100-6 3 3 0 000 6z',
  active: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 15a3 3 0 100-6 3 3 0 000 6z',
  circle: 'M12 19a7 7 0 100-14 7 7 0 000 14z',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  repeat: 'M17 3l3 3-3 3M20 6H8a4 4 0 00-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 004-4v-1',
} as const;

export type IconName = keyof typeof PATHS;

/** Decorative: every use sits next to text that says the same. */
export function Icon({ name }: Readonly<{ name: IconName }>) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="wordmark-mark">
        <path d="M6 12h5M11 12l6-6M11 12l6 6" />
        <circle cx="5" cy="12" r="2.6" />
        <circle cx="19" cy="5" r="2.2" />
        <circle cx="19" cy="19" r="2.2" />
      </svg>
      RuleZero
    </span>
  );
}

const TONE_ICONS: Readonly<Record<Tone, IconName>> = {
  neutral: 'dot',
  info: 'active',
  success: 'check',
  warning: 'alert',
  danger: 'cross',
};

export function Chip({ tone = 'neutral', icon, children }: Readonly<{ tone?: Tone; icon?: IconName; children: ReactNode }>) {
  return (
    <span className={`chip tone-${tone}`}>
      <Icon name={icon ?? TONE_ICONS[tone]} />
      {children}
    </span>
  );
}

export function Notice({
  tone,
  title,
  children,
  role,
}: Readonly<{ tone: Tone; title: string; children?: ReactNode; role?: 'alert' | 'status' }>) {
  return (
    <div className={`notice tone-${tone}`} role={role}>
      <Icon name={TONE_ICONS[tone]} />
      <div>
        <p className="notice-title">{title}</p>
        {children}
      </div>
    </div>
  );
}

/** A failure with its code kept visible for support, and an action only where one exists. */
export function Problem({
  explanation,
  tone = 'danger',
  children,
}: Readonly<{ explanation: Explanation; tone?: Tone; children?: ReactNode }>) {
  return (
    <Notice tone={tone} title={explanation.title} role="alert">
      <p>{explanation.detail}</p>
      <p className="support">
        Code <code>{explanation.code}</code>
        {explanation.requestId === null ? null : (
          <>
            {' '}
            · request <code>{explanation.requestId}</code>
          </>
        )}
      </p>
      {children}
    </Notice>
  );
}

export function CopyButton({ text, label }: Readonly<{ text: string; label: string }>) {
  const [result, setResult] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('Copied');
    } catch {
      setResult('Copy failed: select the text instead');
    }
  };
  return (
    <span className="copy">
      <button type="button" className="button quiet" onClick={() => void copy()}>
        <Icon name="copy" />
        {label}
      </button>
      <span role="status" className="copy-result">
        {result}
      </span>
    </span>
  );
}

export function ExternalLink({ href, children }: Readonly<{ href: string; children: ReactNode }>) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <Icon name="external" />
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}

/** A wide table scrolls inside its own region, which the keyboard can reach. */
export function TableRegion({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="table-region" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

export function Empty({ title, children }: Readonly<{ title: string; children?: ReactNode }>) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}
