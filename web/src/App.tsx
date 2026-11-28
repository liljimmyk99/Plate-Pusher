import { BrowserRouter, Route, Routes } from "react-router";
import { AdminOnly } from "./pages/AdminOnly";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { AppShell } from "./shell/AppShell";
import { ADMIN_PATH, NAV_ITEMS, SETTINGS_PATH } from "./shell/navigation";

/** The signed-in app (AuthGate has already loaded `/v1/me`). */
export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}

/** Every route, inside the app shell. Tests render this in a MemoryRouter. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        {NAV_ITEMS.map(({ path, label, description }) =>
          path === "/" ? (
            <Route key={path} index element={<PlaceholderPage title={label} description={description} />} />
          ) : (
            <Route key={path} path={path} element={<PlaceholderPage title={label} description={description} />} />
          ),
        )}
        <Route path={SETTINGS_PATH} element={<SettingsPage />} />
        <Route
          path={ADMIN_PATH}
          element={
            <AdminOnly>
              <PlaceholderPage
                title="Admin"
                description="Add users, reset passwords, and see the server's status. Coming in M4."
              />
            </AdminOnly>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
