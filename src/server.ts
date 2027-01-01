/** Puts all routes together: webhooks, admin API, health check and the built admin page. */
import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { secureHeaders } from 'hono/secure-headers';
import { adminRoutes } from './http/admin.js';
import { notifyNewAccount } from './accounts/notify.js';
import { telegramRoutes } from './telegram/webhook.js';
import { whatsappRoutes } from './whatsapp/webhook.js';
import { elevenLabsRoutes } from './elevenlabs/webhook.js';
import type { Deps } from './types.js';

export interface AppHooks {
  onScheduleChanged(scheduleId: string): Promise<void>;
}

export function buildApp(deps: Deps, hooks: AppHooks, opts: { webRoot?: string } = {}): Hono {
  const webRoot = opts.webRoot ?? './dist/web';
  const app = new Hono();

  app.use('*', secureHeaders());

  app.get('/health', (c) =>
    c.json({
      ok: true,
      devMode: deps.config.devMode,
      commit: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
    }),
  );

  app.route('/', telegramRoutes(deps));
  app.route('/', whatsappRoutes(deps));
  app.route('/', elevenLabsRoutes(deps));
  app.route('/api', adminRoutes(deps, { ...hooks, onNewAccount: (account, carer, provider) => notifyNewAccount(account, carer, provider, deps) }));
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  // Admin page (built by `npm run build:web`). Hash routing, so only index.html is needed for pages.
  // The page must be checked on every visit (else the browser keeps old code after a deploy);
  // files in /assets have a hash in their name, so they never change and may be kept.
  app.use('/*', async (c, next) => {
    await next();
    if (c.req.path.startsWith('/api/') || !c.res.ok) return;
    c.res.headers.set('Cache-Control', c.req.path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  });
  app.use('/*', serveStatic({ root: webRoot }));
  app.get('*', serveStatic({ path: `${webRoot}/index.html` }));

  return app;
}
