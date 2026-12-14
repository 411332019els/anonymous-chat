// 決定用哪一種通訊。階段一：只有本機版。
import { createLocalTransport } from './local.js';

export async function createTransport(handlers) {
  return createLocalTransport(handlers);
}
