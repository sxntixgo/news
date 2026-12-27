/**
 * How big the article titles in the list and the reader's text are: Smaller, Normal or
 * Larger. Per device, beside `theme`, `density` and `photos`, under the same key the phone
 * uses (`text-size`). Stamped on <html> as `data-text-size`; `news.css` scales the sizes.
 */
export type TextSize = 'small' | 'normal' | 'large';

const KEY = 'text-size';
const SIZES: readonly TextSize[] = ['small', 'normal', 'large'];

export function loadTextSize(): TextSize {
  try {
    const v = localStorage.getItem(KEY);
    return SIZES.includes(v as TextSize) ? (v as TextSize) : 'normal';
  } catch {
    return 'normal';
  }
}

export function setTextSize(value: TextSize): void {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    /* private mode: the choice holds until the page closes */
  }
}

export function applyTextSize(value: TextSize): void {
  document.documentElement.dataset.textSize = value;
}
