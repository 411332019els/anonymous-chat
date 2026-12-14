// 決定用哪一種通訊。
// 有 js/config.js（本機自己建立，或部署時由 GitHub Actions 產生）→ Supabase；沒有 → 本機示範模式。
import { createLocalTransport } from './local.js';

export async function createTransport(handlers) {
  try {
    const { default: config } = await import('../config.js');
    if (config?.url && config?.key) {
      const { createSupabaseTransport } = await import('./supabase.js');
      return createSupabaseTransport(config, handlers);
    }
  } catch (e) {
    console.info('沒有 Supabase 設定，使用本機示範模式。', e?.message ?? '');
  }
  return createLocalTransport(handlers);
}
