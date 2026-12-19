import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from '@rstest/core';
import { App } from './App';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function packageVersion(): string {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  return pkg.version;
}

describe('app version', () => {
  beforeAll(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => {
          store.clear();
        },
      },
    });
  });

  it('shows the package.json version without taking space from the board', () => {
    const version = packageVersion();
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain(`class="menu-version"`);
    expect(html).toContain(`data-testid="app-version"`);
    expect(html).toContain(`>v${version}<`);
    expect(html).toContain('court-foot');
    expect(html).toContain('Please choose the serving team');
    expect(html).toContain('>Connect<');
    expect(html).not.toContain('>Connect players<');
    expect(html).not.toContain('>Join match<');
    expect(html).toContain('>Privacy<');
    expect(html).not.toContain('>Undo<');
    expect(html).toContain('Team A');
    expect(html).toContain('Team B');
    expect(html).toContain('aria-label="Set 1"');
    expect(html).not.toContain('lang-toggle');
    expect(html).not.toContain('Rückgängig');
    expect(import.meta.env.APP_VERSION).toBe(version);

    const rsbuild = readFileSync(join(root, 'rsbuild.config.ts'), 'utf8');
    expect(rsbuild).toContain('import.meta.env.APP_VERSION');
    expect(rsbuild).toContain("new URL('./package.json', import.meta.url)");

    const css = readFileSync(join(root, 'src/app.css'), 'utf8');
    const rule = css.slice(css.indexOf('.menu-version {'));
    expect(rule.startsWith('.menu-version {')).toBe(true);
    const block = rule.slice(0, rule.indexOf('}'));
    expect(block).toContain('font-size: 1.05rem');
    expect(block).not.toContain('position: absolute');
    expect(css).toContain('.court-foot:not(:has(.save-note))');
    expect(css).toContain('.phone-count');
    const phone = css.slice(css.indexOf('.phone-count {'), css.indexOf('.phone-icon'));
    const burger = css.slice(css.indexOf('.menu-toggle {'), css.indexOf('.burger-line'));
    expect(phone).toContain('border-radius: 0.7rem');
    expect(burger).toContain('border-radius: 0.7rem');
    expect(phone).not.toContain('999px');
  });
});
