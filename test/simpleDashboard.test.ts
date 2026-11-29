import { afterEach, describe, expect, it } from 'vitest';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

async function boot() {
  const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
  srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
  return { svc, srv, base: srv.url.replace(/\/$/, '') };
}

describe('Görev 08 Sade Bugün dashboard', () => {
  it('retains all key UI elements on the full "/" dashboard', async () => {
    const { base } = await boot();
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    const html = await res.text();

    expect(html).toContain('id="sidebar"');
    expect(html).toContain('id="btn-new-chat"');
    expect(html).toContain('data-view="agents"');
    expect(html).toContain('data-toggle-customization="1"');
    expect(html).toContain('id="customization-submenu"');
    expect(html).toContain('data-view="canvas"');
    expect(html).toContain('id="btn-simple-view"');
  });

  it('serves GET /simple and GET /today with CSRF token and simple dashboard elements', async () => {
    const { base, srv } = await boot();

    for (const route of ['/simple', '/today']) {
      const res = await fetch(`${base}${route}`);
      expect(res.status).toBe(200);
      const html = await res.text();

      expect(html).toContain(`<meta name="masivalabs-token" content="${srv.token}"`);
      expect(html).not.toContain('__MASIVALABS_TOKEN__');
      expect(html).toContain('id="btn-full-view"');
      expect(html).toContain('href="/"');
      expect(html).toContain('id="btn-skip-splash"');
      expect(html).toContain('id="approvals-bar"');
      expect(html).toContain('id="simple-agents"');
      expect(html).toContain('id="simple-feed"');
      expect(html).toContain('id="simple-composer"');
    }
  });

  it('serves /styles/simple.css with reduced-motion and focus-visible rules, and /app/simple.js', async () => {
    const { base } = await boot();

    const cssRes = await fetch(`${base}/styles/simple.css`);
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get('content-type')).toContain('text/css');
    const css = await cssRes.text();
    expect(css).toContain('prefers-reduced-motion');
    expect(css).toContain(':focus-visible');

    const jsRes = await fetch(`${base}/app/simple.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('javascript');
  });
});
