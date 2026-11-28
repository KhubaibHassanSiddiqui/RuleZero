// Deterministic display formatting. Money stays integer cents: it is split with integer arithmetic
// and never passes through a floating-point division. UTC is used so that output does not depend on
// the viewer's settings.

const grouped = (digits: string): string => digits.replace(/\B(?=(\d{3})+$)/g, ',');

const wholeAndCents = (cents: number): string => {
  const magnitude = Math.abs(cents);
  const rest = magnitude % 100;
  const whole = (magnitude - rest) / 100;
  return `${grouped(String(whole))}.${String(rest).padStart(2, '0')}`;
};

export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) return 'invalid amount';
  return `${cents < 0 ? '-' : ''}$${wholeAndCents(cents)}`;
}

/** A difference always carries its sign, except zero. */
export const formatDifference = (cents: number): string => `${cents > 0 ? '+' : ''}${formatCents(cents)}`;

/** Basis points as a percentage, without floating-point arithmetic. */
export function formatBps(bps: number): string {
  const rest = bps % 100;
  const whole = (bps - rest) / 100;
  const fraction = rest === 0 ? '' : `.${String(rest).padStart(2, '0').replace(/0$/, '')}`;
  return `${whole}${fraction}%`;
}

/** Rounded down to one decimal, so that anything short of every comparison never reads as 100%. */
export function formatShare(part: number, total: number): string {
  if (total <= 0) return 'not measured';
  const tenths = Math.floor((part * 1_000) / total);
  const rest = tenths % 10;
  return `${(tenths - rest) / 10}${rest === 0 ? '' : `.${rest}`}%`;
}

/** The mean absolute error is a statistic in cents and may be fractional. */
export const formatMeanCents = (cents: number): string =>
  Number.isInteger(cents) ? formatCents(cents) : `${cents.toFixed(2)} cents`;

export const formatCount = (value: number): string => grouped(String(value));

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

export function formatDurationMs(ms: number): string {
  if (ms < 1_000) return `${ms} ms`;
  return `${(ms / 1_000).toFixed(1)} s`;
}

const parsed = (iso: string): Date | null => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const formatTime = (iso: string): string => parsed(iso)?.toISOString().slice(11, 19) ?? 'unknown time';

export function formatDateTime(iso: string): string {
  const date = parsed(iso);
  return date ? `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'unknown time';
}

export const shortId = (id: string): string => id.slice(0, 8);
