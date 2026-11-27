// Builds the compact snapshot of visible, accessible controls. The page script below is fixed;
// nothing from a caller or an agent is ever executed. Locators stay in this process.
import 'server-only';
import type { Locator, Page } from 'playwright-core';
import { BrowserFailure } from '../../domain/experiment/failures';
import { uiSnapshotSchema, type UiSnapshot } from '../../domain/experiment/ui';

export const MAX_FIELDS = 5;
const CANDIDATES = 'input, select, textarea, button, output, iframe, [role], [contenteditable]';
const MAX_CONTROLS = 40;

type Role = 'spinbutton' | 'combobox' | 'checkbox' | 'button' | 'status' | 'log';

interface FoundControl {
  /** Position among the candidate elements, used to confirm what a locator resolved to. */
  index: number;
  kind: 'field' | 'action' | 'output' | 'unsupported' | 'blocked';
  role: Role | null;
  type: 'number' | 'select' | 'checkbox' | null;
  label: string;
  min: number | null;
  max: number | null;
  step: number | null;
  options: string[];
  disabled: boolean;
}

/** Runs inside the page, so it must not use anything from this module's scope. */
function scanDocument({ selector, limit }: { selector: string; limit: number }): FoundControl[] {
  const WIDGET_ROLES = [
    'textbox',
    'searchbox',
    'combobox',
    'listbox',
    'spinbutton',
    'checkbox',
    'radio',
    'switch',
    'slider',
  ];
  const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
  const found: FoundControl[] = [];

  const labelOf = (element: Element): string => {
    const references = clean(element.getAttribute('aria-labelledby'));
    if (references) {
      return clean(
        references
          .split(' ')
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' '),
      );
    }
    const ariaLabel = clean(element.getAttribute('aria-label'));
    if (ariaLabel) return ariaLabel;
    if (element instanceof HTMLInputElement && (element.type === 'submit' || element.type === 'button')) {
      return clean(element.value);
    }
    if (element instanceof HTMLButtonElement || element.getAttribute('role') === 'button') {
      return clean(element.textContent);
    }
    const labels = 'labels' in element ? (element.labels as NodeListOf<HTMLLabelElement> | null) : null;
    return clean(
      [...(labels ?? [])]
        .map((label) => {
          // A wrapping label's text must not include the control's own options or value.
          const copy = label.cloneNode(true) as HTMLElement;
          for (const nested of copy.querySelectorAll('input, select, textarea, button, output')) nested.remove();
          return copy.textContent;
        })
        .join(' '),
    );
  };

  const numberAttribute = (element: Element, name: string): number | null => {
    const raw = element.getAttribute(name);
    const value = raw === null || raw.trim() === '' ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  };

  document.querySelectorAll(selector).forEach((element, index) => {
    if (found.length > limit) return;
    const role = clean(element.getAttribute('role')).toLowerCase();
    const tag = element.tagName.toLowerCase();
    const control: FoundControl = {
      index,
      kind: 'unsupported',
      role: null,
      type: null,
      label: '',
      min: null,
      max: null,
      step: null,
      options: [],
      disabled: element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true',
    };

    if (element instanceof HTMLInputElement) {
      if (element.type === 'hidden') return;
      if (element.type === 'password') control.kind = 'blocked';
      else if (element.type === 'number') {
        Object.assign(control, { kind: 'field', role: 'spinbutton', type: 'number' });
        control.min = numberAttribute(element, 'min');
        control.max = numberAttribute(element, 'max');
        control.step = numberAttribute(element, 'step');
      } else if (element.type === 'checkbox' && role === '') {
        Object.assign(control, { kind: 'field', role: 'checkbox', type: 'checkbox' });
      } else if (['submit', 'button', 'reset', 'image'].includes(element.type)) {
        Object.assign(control, { kind: 'action', role: 'button' });
      }
    } else if (element instanceof HTMLSelectElement) {
      if (!element.multiple && element.size <= 1 && role === '') {
        Object.assign(control, { kind: 'field', role: 'combobox', type: 'select' });
        control.options = [...element.options]
          .filter((option) => !option.disabled)
          .slice(0, limit)
          .map((option) => option.value.slice(0, 101));
      }
    } else if (tag === 'button' || role === 'button') {
      Object.assign(control, { kind: 'action', role: 'button' });
    } else if (role === 'log') {
      Object.assign(control, { kind: 'output', role: 'log' });
    } else if (role === 'status' || (tag === 'output' && role === '')) {
      Object.assign(control, { kind: 'output', role: 'status' });
    } else if (tag === 'iframe') {
      // Embedded frames carry login and bot-check widgets; they are never entered.
    } else if (tag !== 'textarea' && !WIDGET_ROLES.includes(role)) {
      const editable = element.getAttribute('contenteditable');
      if (editable === null || editable === 'false') return;
    }

    if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return;
    if (element.closest('[aria-hidden="true"], [inert]') !== null) return;
    if (control.kind !== 'output') {
      // An empty output has no size until it has a result; a control must have one to be used.
      const box = element.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) return;
    }
    control.label = labelOf(element).slice(0, 101);
    found.push(control);
  });
  return found;
}

export interface Inspection {
  snapshot: UiSnapshot;
  /** Server-side registry from synthetic IDs to elements. Never serialised. */
  locators: ReadonlyMap<string, Locator>;
}

const unsupported = (stage: string): BrowserFailure => new BrowserFailure('TARGET_UNSUPPORTED', stage);

/** True once the page shows at least one control and no input or action is still disabled. */
export async function isFormSettled(page: Page): Promise<boolean> {
  const controls = await page.evaluate(scanDocument, { selector: CANDIDATES, limit: MAX_CONTROLS });
  const interactive = controls.filter((control) => control.kind === 'field' || control.kind === 'action');
  if (controls.some((control) => control.kind === 'blocked')) return true;
  return interactive.length > 0 && interactive.every((control) => !control.disabled);
}

export async function inspectPage(page: Page): Promise<Inspection> {
  const controls = await page.evaluate(scanDocument, { selector: CANDIDATES, limit: MAX_CONTROLS });
  // A visible password field means a login wall: stop, never fill it.
  if (controls.some((control) => control.kind === 'blocked')) {
    throw new BrowserFailure('TARGET_BLOCKED', 'login-wall');
  }
  if (controls.length > MAX_CONTROLS) throw unsupported('too-many-controls');
  if (controls.some((control) => control.kind === 'unsupported')) throw unsupported('unsupported-control');

  const fields = controls.filter((control) => control.kind === 'field');
  const actions = controls.filter((control) => control.kind === 'action');
  const outputs = controls.filter((control) => control.kind === 'output');
  if (fields.length < 1 || fields.length > MAX_FIELDS) throw unsupported('field-count');
  if (actions.length !== 1) throw unsupported('action-count');
  if (outputs.length !== 1) throw unsupported('output-count');
  if (controls.some((control) => control.label === '' || Array.from(control.label).length > 100)) {
    throw unsupported('unlabeled-control');
  }
  const labels = controls.map((control) => control.label.toLowerCase());
  if (new Set(labels).size !== labels.length) throw unsupported('duplicate-label');

  const locators = new Map<string, Locator>();
  const register = async (control: FoundControl, id: string): Promise<{ id: string; label: string }> => {
    if (control.role === null) throw unsupported('unsupported-control');
    const locator = page.getByRole(control.role, { name: control.label, exact: true });
    // The role and label must lead back to exactly the element that was described.
    if ((await locator.count()) !== 1) throw unsupported('ambiguous-control');
    const same = await locator.evaluate(
      (element, { selector, index }) => document.querySelectorAll(selector).item(index) === element,
      { selector: CANDIDATES, index: control.index },
    );
    if (!same) throw unsupported('ambiguous-control');
    locators.set(id, locator);
    return { id, label: control.label };
  };

  const described = {
    fields: [] as UiSnapshot['fields'],
    actions: [] as UiSnapshot['actions'],
    outputs: [] as UiSnapshot['outputs'],
  };
  for (const [position, control] of fields.entries()) {
    const named = await register(control, `F${position + 1}`);
    if (control.type === null) throw unsupported('unsupported-control');
    const { type, min, max, step, options } = control;
    if (options.some((option) => option === '' || Array.from(option).length > 100) || options.length > 10) {
      throw unsupported('select-options');
    }
    described.fields.push({ ...named, type, min, max, step, options });
  }
  for (const [position, control] of actions.entries()) {
    described.actions.push(await register(control, `A${position + 1}`));
  }
  for (const [position, control] of outputs.entries()) {
    described.outputs.push(await register(control, `O${position + 1}`));
  }

  const parsed = uiSnapshotSchema.safeParse(described);
  if (!parsed.success) throw unsupported('snapshot-contract');
  return { snapshot: parsed.data, locators };
}
