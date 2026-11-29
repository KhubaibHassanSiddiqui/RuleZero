// The real external boundaries of the API. There is no other selection of them: nothing in a request
// or in configuration can substitute a test double.
import 'server-only';
import { registeredTargetRef } from '../../config/registered-targets';
import { PlaywrightBrowser } from '../browser/playwright-browser';
import { RegisteredFormBrowser } from '../browser/registered-form-browser';
import { createLiteLlmGateway } from '../model/litellm-gateway';
import { createUpstash } from '../redis/upstash';
import type { ApiDependencies } from './api';

export const productionDependencies: ApiDependencies = {
  storage: (env) => createUpstash(env).runner,
  model: (env, permits) => createLiteLlmGateway(env, { permits }),
  browser: (target, phase) => new PlaywrightBrowser({ target, phase }),
  quoteBrowser: (entry, hosted, phase) =>
    new RegisteredFormBrowser({ entry, ref: registeredTargetRef(entry, hosted), phase }),
  fetch: (input, init) => globalThis.fetch(input, init),
  now: Date.now,
  log: (line) => {
    console.log(line);
  },
};
