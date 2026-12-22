/** Short status line pinned above the bottom edge. Always mounted so screen readers hear it change; empty hides it. */
export function Toast({ message }: { message: string | null }) {
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center px-4">
      {message !== null ? (
        <span className="rounded-part border-2 border-ink bg-board px-5 py-3 font-semibold text-ink shadow-pop">{message}</span>
      ) : null}
    </div>
  );
}
