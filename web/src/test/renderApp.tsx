import { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { ApiProvider, createApiClient, meQueryKey, type Schemas } from "../api";
import { AppRoutes } from "../App";
import { createSession } from "../auth";
import { SessionProvider } from "../auth/SessionProvider";
import { fakeAuth, testMe } from "./fakeAuth";
import { fakeApi, type FakeHandler } from "./fakeApi";

/**
 * Renders the signed-in app over a fake API.
 * @param props - `path`, the path to open; `routes`, the fake API's routes; `me`, the signed-in
 *   user; and `ui`, shown in place of the app's routes.
 * @returns The fake API (for `called`), a userEvent instance, the query client and Testing
 *   Library's result.
 */
export function renderApp({
  path = "/",
  routes = {},
  me = { ...testMe, onboarded: true },
  ui,
}: {
  path?: string | { pathname: string; state?: unknown };
  routes?: Record<string, FakeHandler | unknown>;
  me?: Schemas["Me"];
  ui?: ReactNode;
} = {}) {
  const auth = fakeAuth("test-token");
  const session = createSession(auth);
  const api = fakeApi({ "GET /v1/me": me, ...routes });
  const client = createApiClient({ baseUrl: "http://api.test", getToken: auth.getToken, onSessionError: session.end, fetch: api.fetch });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  queryClient.setQueryData(meQueryKey, me);
  const result = render(
    <SessionProvider session={session}>
      <ApiProvider client={client} queryClient={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          {ui ? (
            <Routes>
              <Route path="*" element={ui} />
            </Routes>
          ) : (
            <AppRoutes />
          )}
        </MemoryRouter>
      </ApiProvider>
    </SessionProvider>,
  );
  return { api, user: userEvent.setup(), queryClient, ...result };
}
