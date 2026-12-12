// Dev-only stand-in for screens not built yet; each task card replaces its own.
export function Placeholder({ path, name }: { path: string; name: string }) {
  return (
    <main className="p-6 text-lg">
      <p className="font-mono text-gray-500">{path}</p>
      <h1 className="mt-2 text-2xl font-semibold">{name} (placeholder)</h1>
    </main>
  );
}
