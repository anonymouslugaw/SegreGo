import { Route, Routes } from "react-router-dom";
import { Placeholder } from "../shared/Placeholder";

// Stub routes from ARCHITECTURE.md §10, lazy-loaded by App.tsx. Fiona replaces this file in F4.
const ADMIN_PAGES: { path: string; name: string }[] = [
  { path: "login", name: "Login" },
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
      <Route index element={<Placeholder path="/admin" name="Overview" />} />
      {ADMIN_PAGES.map((page) => (
        <Route
          key={page.path}
          path={page.path}
          element={<Placeholder path={`/admin/${page.path}`} name={page.name} />}
        />
      ))}
      <Route path="*" element={<Placeholder path="/admin/*" name="Not found" />} />
    </Routes>
  );
}
