import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { isMockMode } from "./lib/api";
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
      <Route path="/crew" element={<Placeholder path="/crew" name="Today" />} />
      <Route path="/crew/login" element={<Placeholder path="/crew/login" name="Login" />} />
      <Route path="/crew/sync" element={<Placeholder path="/crew/sync" name="Sync log" />} />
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
