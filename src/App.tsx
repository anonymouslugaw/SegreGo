import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import CrewLogin from "./crew/CrewLogin";
import CrewToday from "./crew/CrewToday";
import { isMockMode } from "./lib/api";
import { useProfile } from "./lib/auth";
import { MockBanner } from "./shared/MockBanner";
import { Placeholder } from "./shared/Placeholder";

// Admin is its own chunk so the crew bundle on cheap phones stays small (ARCHITECTURE.md §2)
const AdminRoutes = lazy(() => import("./admin/AdminRoutes"));

export default function App() {
  return (
    <>
      <MockBanner show={isMockMode} />
      <AppRoutes />
    </>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/crew" replace />} />
      <Route
        path="/crew"
        element={
          <RequireCrew>
            <CrewToday />
          </RequireCrew>
        }
      />
      <Route path="/crew/login" element={<CrewLogin />} />
      <Route
        path="/crew/sync"
        element={
          <RequireCrew>
            <Placeholder path="/crew/sync" name="Sync log" />
          </RequireCrew>
        }
      />
      <Route
        path="/admin/*"
        element={
          <Suspense fallback={null}>
            <AdminRoutes />
          </Suspense>
        }
      />
      <Route path="*" element={<Navigate to="/crew" replace />} />
    </Routes>
  );
}

// Reads the signed-in crew from Dexie, so it works with no signal (ARCHITECTURE.md §8.1)
function RequireCrew({ children }: { children: ReactNode }) {
  const profile = useProfile();
  if (profile === undefined) return null;
  if (profile === null) return <Navigate to="/crew/login" replace />;
  return children;
}
