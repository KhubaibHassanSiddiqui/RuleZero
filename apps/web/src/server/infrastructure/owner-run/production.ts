// TEMPORARY: the real dependencies of the owner entry point. There is no other selection of them:
// nothing in a request or in configuration can substitute a test double.
import 'server-only';
import { PlaywrightBrowser } from '../browser/playwright-browser';
import { createLiteLlmGateway, listModelIds } from '../model/litellm-gateway';
import { createUpstash } from '../redis/upstash';
import type { OwnerRunDependencies } from './handler';

export const productionDependencies: OwnerRunDependencies = {
  storage: (env) => createUpstash(env),
  model: (env, permits) => createLiteLlmGateway(env, { permits }),
  listModels: (env, signal) => listModelIds(env, signal),
  browser: (target, phase) => new PlaywrightBrowser({ target, phase }),
  log: (line) => {
    console.log(line);
  },
};
