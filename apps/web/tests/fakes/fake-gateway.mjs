// Preloaded into the gateway-info script by its test. Replaces fetch, so nothing leaves the machine.
// Responses deliberately include sensitive fields that must never be printed.
const SENSITIVE = 'MUST-NOT-APPEAR';

const pricing = { input_cost_per_token: 0.000002, output_cost_per_token: 0.00001, max_output_tokens: 8192, api_key_note: SENSITIVE };

const routes = {
  '/litellm/key/info': {
    key: SENSITIVE,
    info: {
      token: SENSITIVE,
      key_name: SENSITIVE,
      user_id: SENSITIVE,
      team_id: SENSITIVE,
      metadata: { note: SENSITIVE },
      spend: 1.5,
      max_budget: 25,
      expires: '2030-01-02T03:04:05Z',
      rpm_limit: 60,
      tpm_limit: null,
      budget_duration: SENSITIVE,
      models: ['claude-haiku', SENSITIVE],
    },
  },
  '/litellm/v1/model/info': {
    data: [
      { model_name: 'claude-haiku', litellm_params: { api_key: SENSITIVE, api_base: SENSITIVE }, model_info: { ...pricing, id: SENSITIVE } },
      { model_name: SENSITIVE, model_info: pricing },
    ],
  },
};

globalThis.fetch = async (url, init) => {
  const { pathname, search, origin } = new URL(url);
  const safeHeaders = Object.keys(init.headers).join();
  process.stderr.write(`REQUEST ${init.method} ${origin}${pathname}${search} headers=${safeHeaders} body=${init.body ?? 'none'}\n`);
  const body = routes[pathname];
  return body
    ? new Response(JSON.stringify(body), { status: 200 })
    : new Response(JSON.stringify({ error: SENSITIVE }), { status: 403 });
};
