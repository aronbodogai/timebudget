import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig(({ command, isPreview }) => {
  process.env.WRANGLER_LOG_PATH ??= '.wrangler/vite.log';
  const e2e = process.env.CLOUDFLARE_ENV === 'e2e';
  const dev = command === 'serve' && !isPreview;
  return { publicDir: dev ? 'local-preview' : 'public', plugins: [cloudflare({
    configPath: dev ? 'wrangler.dev.jsonc' : 'wrangler.jsonc',
    ...(e2e ? { persistState: false, inspectorPort: false } : {}),
  })] };
});
