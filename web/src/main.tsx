import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiProvider, createApiClient } from "./api";
import { App } from "./App";
import { AuthGate, createApiAuth, createSession, SessionProvider } from "./auth";
import { applyAccent, savedAccent } from "./theme/accent";
// Tailwind (preflight, theme, utilities) and the fonts, then the token values it reads.
import "./index.css";
import "./styles/tokens.css";

// The per-device accent colour, before first render (dark only: no theme to pick).
applyAccent(savedAccent());

const auth = createApiAuth();
const session = createSession(auth);
const api = createApiClient({ getToken: auth.getToken, onSessionError: session.end });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SessionProvider session={session}>
      <ApiProvider client={api}>
        <AuthGate>
          <App />
        </AuthGate>
      </ApiProvider>
    </SessionProvider>
  </StrictMode>,
);
