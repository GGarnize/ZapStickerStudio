import { configure } from 'quasar/wrappers';
import { DEV_HOST, DEV_PORT } from './dev-port.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const mobile = process.env.ZSS_MOBILE_BUILD === '1';

export default configure((ctx) => {
  const productionWeb = ctx.prod && ctx.mode.spa && !mobile;
  const deliveryBase = productionWeb ? '' : '/api/delivery';
  return {
  css: ['app.css'],
  boot: [],
  extras: ['material-icons'],
  build: {
    ...(mobile ? { distDir: 'dist/mobile' } : productionWeb ? { distDir: 'dist/web-production' } : {}),
    target: { browser: ['es2022'], node: 'node22' }, vueRouterMode: 'hash',
    extendViteConf(config) {
      config.define = { ...config.define, __ZSS_ELECTRON__: JSON.stringify(Boolean(ctx.mode.electron)),
        __ZSS_MOBILE__: JSON.stringify(mobile), __ZSS_WEB_DELIVERY_BASE__: JSON.stringify(deliveryBase) };
      config.optimizeDeps ??= {};
      config.optimizeDeps.exclude = [...(config.optimizeDeps.exclude ?? []), '@ffmpeg/ffmpeg'];
      if (ctx.mode.electron) return;
      config.plugins ??= [];
      config.plugins.push({
        name: 'zapsticker-web-local-previews',
        transformIndexHtml(html) {
          const web = html.replace("img-src 'self' data: zap-media:", "img-src 'self' data: blob:");
          if (productionWeb) {
            return web.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'")
              .replace("media-src 'self' blob: zap-media:", "media-src 'self' blob: data:")
              .replace("connect-src 'self' http://localhost:* ws://localhost:*", "connect-src 'self' blob:");
          }
          return mobile ? web.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'")
            .replace("media-src 'self' blob: zap-media:", "media-src 'self' blob: data:")
            .replace("connect-src 'self' http://localhost:* ws://localhost:*", "connect-src 'self' blob: https://localhost:49253")
            : web.replace("connect-src 'self'", "connect-src 'self' blob:");
        },
      });
      config.server ??= {};
      config.server.fs = {
        allow: ['.', '../src/media', '../web-companion'].map((path) => fileURLToPath(new URL(path + '/', import.meta.url))),
        deny: ['.env', '.env.*', '*.{crt,pem,key,pfx,p12,dpapi,password}', '**/.git/**', '**/.backups/**',
          '**/credentials/**', '**/sessions/**', '**/auth_info_baileys/**', '**/.zapsticker-session/**', '**/src-electron/**'],
      };
    },
  },
  devServer: {
    ...(!ctx.mode.electron && !mobile && ['localhost', '127.0.0.1'].includes(process.env.ZSS_WEB_HOST || DEV_HOST) && {
      proxy: {
        '/api/delivery': { target: 'http://127.0.0.1:' + (process.env.ZSS_DELIVERY_PORT || '49251'), changeOrigin: true, xfwd: false },
      },
    }),
    host: ctx.mode.electron ? DEV_HOST : process.env.ZSS_WEB_HOST || DEV_HOST,
    port: ctx.mode.electron ? DEV_PORT : 49220, strictPort: true, open: false,
    ...(ctx.mode.electron || !process.env.ZSS_WEB_TLS_CERT || !process.env.ZSS_WEB_TLS_KEY ? {} : {
      https: { cert: readFileSync(process.env.ZSS_WEB_TLS_CERT), key: readFileSync(process.env.ZSS_WEB_TLS_KEY) },
    }),
  },
  framework: { iconSet: 'material-icons', config: { dark: true }, plugins: ['Dialog', 'Notify'] },
  animations: [],
  electron: {
    preloadScripts: ['electron-preload'],
    bundler: 'packager',
    packager: { appBundleId: 'local.zapsticker.studio', win32metadata: { ProductName: 'ZapSticker Studio' } }
  }
};
});
