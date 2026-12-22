import { render, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { ApiProvider } from "./ApiProvider";
import { createApiClient } from "./client";
import { errorMessage } from "./errors";
import { useMe } from "./me";

/**
 * Shows the state of `useMe`: loading, the error's message, or the role.
 * @returns The state as a paragraph.
 */
function Who() {
  const me = useMe();
  if (me.isPending) return <p>Loading…</p>;
  if (me.isError) return <p role="alert">{errorMessage(me.error)}</p>;
  return <p>Role: {me.data.role}</p>;
}

/**
 * Renders `Who` over a fake API.
 * @param response - Makes the answer to each request.
 * @returns The fetch spy.
 */
function renderWith(response: () => Response) {
  const fetchMock = vi.fn(async () => response());
  const client = createApiClient({
    baseUrl: "http://api.test",
    getToken: () => "tok",
    fetch: fetchMock as unknown as typeof fetch,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ApiProvider client={client} queryClient={queryClient}>
      <Who />
    </ApiProvider>,
  );
  return fetchMock;
}

describe("useMe", () => {
  it("loads the signed-in user through the query layer", async () => {
    const fetchMock = renderWith(() => Response.json({ id: "1", role: "admin" }));
    expect(await screen.findByText("Role: admin")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows a user-facing error when the call fails", async () => {
    renderWith(() =>
      Response.json({ error: { code: "password_change_required", message: "choose one" } }, { status: 403 }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/new password/i);
  });
});
