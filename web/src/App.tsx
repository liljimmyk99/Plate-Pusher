import { BrowserRouter, Route, Routes } from "react-router";
import type { ReactNode } from "react";
import { AdminOnly } from "./pages/AdminOnly";
import { AdminPage } from "./pages/admin/AdminPage";
import { AnalyticsPage } from "./pages/analytics/AnalyticsPage";
import { ExercisePage } from "./pages/exercises/ExercisePage";
import { ExercisesPage } from "./pages/exercises/ExercisesPage";
import { RoutineEditor } from "./pages/routines/RoutineEditor";
import { RoutinesPage } from "./pages/routines/RoutinesPage";
import { SearchPage } from "./pages/search/SearchPage";
import { TodayPage } from "./pages/today/TodayPage";
import { HistoryDetailPage, HistoryPage } from "./pages/history/HistoryPage";
import { ImportPage } from "./pages/import/ImportPage";
import { ImportReviewPage } from "./pages/import/ImportReviewPage";
import { ShareReviewPage } from "./pages/import/ShareReviewPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { MorePage } from "./pages/more/MorePage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { SummaryPage } from "./pages/workout/SummaryPage";
import { WorkoutPage } from "./pages/workout/WorkoutPage";
import { AppShell } from "./shell/AppShell";
import { ADMIN_PATH, MORE_PATH, SETTINGS_PATH } from "./shell/navigation";

/**
 * The signed-in app (AuthGate has already loaded `/v1/me`).
 *
 * @returns The router with every route in it.
 */
export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AppRoutes />
    </BrowserRouter>
  );
}

/** The screens reached from the navigation. */
const SCREENS: Record<string, ReactNode> = {
  "/": <TodayPage />,
  "/routines": <RoutinesPage />,
  "/exercises": <ExercisesPage />,
  "/history": <HistoryPage />,
  "/search": <SearchPage />,
  "/analytics": <AnalyticsPage />,
  "/import": <ImportPage />,
  [MORE_PATH]: <MorePage />,
};

/**
 * Every route, inside the app shell. Tests render this in a MemoryRouter.
 *
 * @returns The route table.
 */
export function AppRoutes() {
  return (
    <Routes>
      {/* The workout screen is full-screen, without the dock or tab bar (web/AGENTS.md). */}
      <Route path="/workout" element={<WorkoutPage />} />
      <Route path="/workout/:id/summary" element={<SummaryPage />} />
      <Route element={<AppShell />}>
        {Object.entries(SCREENS).map(([path, element]) => (
          <Route key={path} path={path} element={element} />
        ))}
        <Route path="/exercises/:id" element={<ExercisePage />} />
        <Route path="/exercises/:id/variants/:variantId" element={<ExercisePage />} />
        <Route path="/history/:id" element={<HistoryDetailPage />} />
        <Route path="/import/share" element={<ShareReviewPage />} />
        <Route path="/import/:id" element={<ImportReviewPage />} />
        <Route path="/routines/new" element={<RoutineEditor />} />
        <Route path="/routines/:id" element={<RoutineEditor />} />
        <Route path={`${SETTINGS_PATH}/:section?`} element={<SettingsPage />} />
        <Route
          path={ADMIN_PATH}
          element={
            <AdminOnly>
              <AdminPage />
            </AdminOnly>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
