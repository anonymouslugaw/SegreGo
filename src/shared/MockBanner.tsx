// Shown on every page while VITE_USE_MOCKS=true, so mock screens can't pass for real data
// (ARCHITECTURE.md §11.3, RULES.md §7.4). Not translated: it is for the team, not the crew.
export function MockBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div
      role="status"
      className="sticky top-0 z-50 bg-red-600 px-4 py-2 text-center text-lg font-bold tracking-widest text-white"
    >
      MOCK DATA
    </div>
  );
}
