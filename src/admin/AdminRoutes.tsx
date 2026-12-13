import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Placeholder } from "../shared/Placeholder";
import AdminLayout from "./AdminLayout";
import AdminLogin from "./AdminLogin";
import Disputes from "./Disputes";
import Households from "./Households";
import Settings from "./Settings";
import SmsLog from "./SmsLog";

// Charts pull in Recharts (large), so chart pages load only when opened
const Overview = lazy(() => import("./Overview"));
const SimulationPage = lazy(() => import("./simulation/SimulationPage"));

function Loading() {
  return (
    <p role="status" className="p-8 text-gray-700">
      Loading…
    </p>
  );
}

// Admin routes from ARCHITECTURE.md §10, lazy-loaded by App.tsx. Every page except login sits
// inside AdminLayout, which only lets a signed-in coordinator through.
// Placeholders are swapped for real screens in later phases (F4 p4–p6, F5, F6).
const PLACEHOLDER_PAGES: { path: string; name: string }[] = [
  { path: "print", name: "Weekly summary" },
];

export default function AdminRoutes() {
  return (
    <Routes>
      <Route path="login" element={<AdminLogin />} />
      <Route element={<AdminLayout />}>
        <Route
          index
          element={
            <Suspense fallback={<Loading />}>
              <Overview />
            </Suspense>
          }
        />
        <Route path="disputes" element={<Disputes />} />
        <Route path="households" element={<Households />} />
        <Route path="sms" element={<SmsLog />} />
        <Route path="settings" element={<Settings />} />
        <Route
          path="simulation"
          element={
            <Suspense fallback={<Loading />}>
              <SimulationPage />
            </Suspense>
          }
        />
        {PLACEHOLDER_PAGES.map((page) => (
          <Route
            key={page.path}
            path={page.path}
            element={<Placeholder path={`/admin/${page.path}`} name={page.name} />}
          />
        ))}
        <Route path="*" element={<Placeholder path="/admin/*" name="Not found" />} />
      </Route>
    </Routes>
  );
}
