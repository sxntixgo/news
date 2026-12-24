/**
 * The phone palette is a copy of the web design system, so it must be checked
 * against the original: every colour in `lightColors`/`darkColors` has to equal
 * the same-named `--color-*` token in `web/src/index.css`. A web colour change
 * fails this test until the phone follows — that is the point.
 */

// The mobile tsconfig deliberately types only `jest` (no @types/node), so this
// file declares the two Node pieces it needs and pulls fs through Jest itself.
declare const __dirname: string;

const fs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};

import { darkColors, lightColors } from './theme';

// Unnormalised is fine for readFile: this runs on a dev machine, not a device.
const css = fs.readFileSync(
  `${__dirname}/../../web/src/index.css`,
  'utf8',
);

/** The `--color-*` declarations of the first block whose selector matches. */
function paletteOf(selector: RegExp): Record<string, string> {
  const open = new RegExp(selector.source + '\\s*\\{([^}]*)\\}', 'm');
  const block = css.match(open);
  if (!block) throw new Error(`no ${selector} block in web/src/index.css`);
  const out: Record<string, string> = {};
  for (const [, name, value] of block[1].matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8});/g)) {
    // `--color-ink-secondary` → inkSecondary, `--color-surface-2` → surface2.
    const camel = name.replace(/-([a-z0-9])/g, (_all: string, ch: string) => ch.toUpperCase());
    out[camel] = value;
  }
  return out;
}

const webLight = paletteOf(/^:root/);
const webDark = paletteOf(/^\[data-theme='dark'\]/);

describe('phone colours mirror the web design system', () => {
  it('the light palette matches :root in index.css', () => {
    expect(webLight.bg).toBeDefined(); // guards the parser itself, not a token
    for (const [key, value] of Object.entries(lightColors)) {
      expect(`${key}=${value.toLowerCase()}`).toBe(
        `${key}=${String(webLight[key]).toLowerCase()}`,
      );
    }
  });

  it('the dark palette matches [data-theme=dark] in index.css', () => {
    expect(webDark.bg).toBeDefined();
    for (const [key, value] of Object.entries(darkColors)) {
      expect(`${key}=${value.toLowerCase()}`).toBe(
        `${key}=${String(webDark[key]).toLowerCase()}`,
      );
    }
  });

  it('the two palettes carry the same tokens', () => {
    expect(Object.keys(darkColors).sort()).toEqual(Object.keys(lightColors).sort());
  });
});
