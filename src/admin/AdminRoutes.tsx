import { Route, Routes } from "react-router-dom";
import { Placeholder } from "../shared/Placeholder";
import AdminLayout from "./AdminLayout";
import AdminLogin from "./AdminLogin";

// Admin routes from ARCHITECTURE.md §10, lazy-loaded by App.tsx. Every page except login sits
// inside AdminLayout, which only lets a signed-in coordinator through.
// Placeholders are swapped for real screens in later phases (F4 p4–p6, F5, F6).
const PLACEHOLDER_PAGES: { path: string; name: string }[] = [
  { path: "disputes", name: "Disputes" },
  { path: "households", name: "Households" },
  { path: "sms", name: "SMS log" },
  { path: "settings", name: "Settings" },
  { path: "simulation", name: "Simulation" },
  { path: "print", name: "Weekly summary" },
];

export default function AdminRoutes() {
  return (
    <Routes>
      <Route path="login" element={<AdminLogin />} />
      <Route element={<AdminLayout />}>
        <Route index element={<Placeholder path="/admin" name="Overview" />} />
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
