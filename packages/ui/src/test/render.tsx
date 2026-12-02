import type { AccountInWorld } from '@druid/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { vi } from 'vitest';
import { I18nProvider } from '../i18n';

/** The account and world chosen above the tabs, as the cards get them: Gracz_1 in Świat 236. */
export const SHOWN: AccountInWorld = {
  account: {
    username: 'Gracz_1',
    addedAt: '2026-11-26T10:00:00.000Z',
    worlds: [{ id: 'pl236', name: 'Świat 236' }],
    profile: '0b7c5a1e-2f4d-4c1a-9e3b-6d8f0a2b4c6e',
  },
  world: { id: 'pl236', name: 'Świat 236' },
};

/** Renders with the providers the app has: React Query (without retries) and Polish texts. */
export function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <I18nProvider language="pl">{children}</I18nProvider>
    </QueryClientProvider>
  );
  return { queryClient, ...render(ui, { wrapper }) };
}

/**
 * For getByText: the innermost element whose text, across its children, is `text`, such
 * as a sentence with an amount and the game's resources icon in it. Plain text only matches
 * within one element.
 */
export function wholeText(text: string | RegExp) {
  const matches = (content: string | null) =>
    typeof text === 'string' ? content === text : text.test(content ?? '');
  return (_: string, element: Element | null) =>
    element !== null &&
    matches(element.textContent) &&
    ![...element.children].some((child) => matches(child.textContent));
}

/** The explanation behind the (i) icon about `topic` ("Więcej informacji: <topic>"). */
export function infoAbout(topic: string): HTMLElement {
  const icon = screen.getByRole('button', { name: `Więcej informacji: ${topic}` });
  const tip = document.getElementById(icon.getAttribute('aria-describedby') ?? '');
  if (!tip) throw new Error(`No explanation for ${topic}`);
  return tip;
}

interface Reply {
  status?: number;
  body: unknown;
}

export interface ApiCall {
  method: string;
  path: string;
  body: unknown;
}

/**
 * Answers the UI's requests from a table such as `{ 'GET /api/settings': { body } }` and
 * records them. Anything not in the table gets a 404.
 */
export function mockApi(routes: Record<string, Reply | ((body: unknown) => Reply)>): ApiCall[] {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = input instanceof Request ? input.url : String(input);
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, path, body });
      const route = routes[`${method} ${path}`];
      const reply = typeof route === 'function' ? route(body) : route;
      return Promise.resolve(
        new Response(JSON.stringify(reply ? reply.body : { error: { key: 'api.notFound' } }), {
          status: reply ? (reply.status ?? 200) : 404,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
  return calls;
}
