import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Placeholder } from "../shared/Placeholder";
import AdminLayout from "./AdminLayout";
import AdminLogin from "./AdminLogin";
import Disputes from "./Disputes";
import Households from "./Households";
import PrintSummary from "./PrintSummary";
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
        <Route path="print" element={<PrintSummary />} />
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
        <Route path="*" element={<Placeholder path="/admin/*" name="Not found" />} />
      </Route>
    </Routes>
  );
}
