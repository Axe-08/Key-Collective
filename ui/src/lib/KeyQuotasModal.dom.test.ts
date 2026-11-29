import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import KeysView from './KeysView.svelte';
import type { APIKey } from './types';

const sampleKeys: APIKey[] = [
  {
    id: 'key_google_1',
    key_prefix: 'AIzaSy',
    key_suffix: '1234',
    provider: 'gemini',
    label: 'Primary Google Key',
    rpm_limit: 15,
    rpd_limit: null,
    priority: 0,
    status: 'healthy',
    pool_type: 'COMMUNITY',
    community_routing_status: 'ACTIVE',
    dispatches_today: 42,
    cu_today: '120',
    cu_budget_today: '65000',
  },
];

const mockQuotasResponse = {
  key_id: 'key_google_1',
  provider: 'gemini',
  rpd_limit: null,
  dispatches_today: 42,
  cu_today: '120',
  cu_budget_today: '65000',
  models: [
      {
        model: 'gemma-4-26b-a4b-it',
        modality: 'chat',
        dispatches_today: 40,
        cu_served: '80',
        catalog_rpm_limit: 30,
        custom_rpm_limit: null,
        effective_rpm_limit: 30,
        catalog_rpd_limit: 14400,
        custom_rpd_limit: null,
        effective_rpd_limit: 14400,
        cu_base: '2',
        cu_budget: '28800',
        cooldown_until: null,
        rpd_exhausted_until: null,
      },
  ],
};

const patchBodies: Array<Record<string, unknown>> = [];

const server = setupServer(
  http.get('http://localhost/api/keys/key_google_1/quotas', () => {
    return HttpResponse.json(mockQuotasResponse, { status: 200 });
  }),
  http.patch('http://localhost/api/keys/key_google_1/quotas', async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    patchBodies.push(body);
    return HttpResponse.json({ ...mockQuotasResponse, rpd_limit: 2000 }, { status: 200 });
  })
);

let host: HTMLDivElement;
let instance: Record<string, unknown> | null = null;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  patchBodies.length = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  if (instance) {
    unmount(instance);
    instance = null;
  }
  host.remove();
  server.resetHandlers();
});
afterAll(() => server.close());

describe('KeysView + KeyQuotasModal (v4.6)', () => {
  it('opens a single KeyQuotasModal pop-up when clicking the 24h Dispatch CU cell and saves limits', async () => {
    instance = mount(KeysView, { target: host, props: { keys: sampleKeys } });
    flushSync();

    const trigger = host.querySelector('[data-testid="key-quotas-trigger"]') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    expect(trigger.textContent).toContain('120');
    expect(trigger.textContent).toContain('65,000 CU');

    trigger.click();
    flushSync();
    await tick();
    await new Promise((r) => setTimeout(r, 30));

    const dialog = host.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('gemma-4-26b-a4b-it');

    const globalInput = dialog.querySelector('#global-rpd-cap') as HTMLInputElement;
    globalInput.value = '2000';
    globalInput.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();

    const form = dialog.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    await new Promise((r) => setTimeout(r, 30));

    expect(patchBodies.length).toBe(1);
    expect(patchBodies[0]).toMatchObject({ rpd_limit: 2000 });
  });
});
