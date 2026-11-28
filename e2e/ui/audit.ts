// TEST ONLY. Checks made in the page: horizontal overflow, clipped text, small text, small touch
// targets and text contrast (WCAG 2.x relative luminance). Each returns a description of every
// failure, so that an empty list is the pass.
import type { Page } from '@playwright/test';

export interface Findings {
  readonly pageOverflowPx: number;
  readonly clipped: readonly string[];
  readonly smallText: readonly string[];
  readonly smallTargets: readonly string[];
  readonly lowContrast: readonly string[];
}

export function auditPage(page: Page): Promise<Findings> {
  return page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    const scope = document.querySelector('dialog[open]') ?? document.body;
    const elements = [...scope.querySelectorAll<HTMLElement>('*')];

    const visible = (element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        box.width > 1 &&
        box.height > 1 &&
        style.visibility !== 'hidden' &&
        style.display !== 'none' &&
        element.closest('.visually-hidden, .skip-link, [hidden]') === null &&
        element.checkVisibility()
      );
    };
    const label = (element: Element) =>
      `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''} "${element.textContent.trim().slice(0, 40)}"`;
    const ownText = (element: HTMLElement) =>
      [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '');

    /** Content wider than its box that neither wraps nor can be scrolled to. */
    const clipped = elements.filter((element) => {
      if (!visible(element) || element.clientWidth === 0) return false;
      const style = getComputedStyle(element);
      if (!['hidden', 'clip'].includes(style.overflowX)) return false;
      return element.scrollWidth > element.clientWidth + 1;
    });
    // Anything sticking out of the viewport that is not inside its own scrolling region.
    const outside = elements.filter((element) => {
      if (!visible(element)) return false;
      if (element.parentElement?.closest('.table-region, .code, .timeline-scroll')) return false;
      const box = element.getBoundingClientRect();
      return box.right > root.clientWidth + 1 || box.left < -1;
    });

    const smallText = elements.filter(
      (element) => visible(element) && ownText(element) && parseFloat(getComputedStyle(element).fontSize) < 11,
    );

    const targets = [
      ...scope.querySelectorAll<HTMLElement>(
        'button, .button, [role="tab"], summary, input:not([type="checkbox"]):not([type="radio"]), select, .filter > span, .checkbox',
      ),
    ].filter((element) => visible(element) && element.getBoundingClientRect().height < 43.5);

    type Rgb = [number, number, number, number];
    const parse = (value: string): Rgb => {
      const parts = (/rgba?\(([^)]+)\)/.exec(value)?.[1] ?? '0,0,0,0').split(/[,\s/]+/).map(Number);
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    };
    const background = (element: Element): Rgb => {
      for (let current: Element | null = element; current; current = current.parentElement) {
        const color = parse(getComputedStyle(current).backgroundColor);
        if (color[3] > 0.99) return color;
      }
      return parse(getComputedStyle(document.body).backgroundColor);
    };
    const luminance = ([r, g, b]: Rgb) => {
      const channel = (value: number) => {
        const unit = value / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const lowContrast: string[] = [];
    for (const element of elements) {
      if (!visible(element) || !ownText(element) || element.closest(':disabled')) continue;
      const style = getComputedStyle(element);
      const a = luminance(parse(style.color));
      const b = luminance(background(element));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) lowContrast.push(`${ratio.toFixed(2)} ${label(element)}`);
    }

    return {
      pageOverflowPx: Math.max(0, root.scrollWidth - root.clientWidth),
      clipped: [...clipped, ...outside].slice(0, 8).map(label),
      smallText: smallText.slice(0, 8).map(label),
      smallTargets: targets.slice(0, 8).map((element) => `${Math.round(element.getBoundingClientRect().height)}px ${label(element)}`),
      lowContrast: lowContrast.slice(0, 8),
    };
  });
}

export const CLEAN: Findings = { pageOverflowPx: 0, clipped: [], smallText: [], smallTargets: [], lowContrast: [] };
