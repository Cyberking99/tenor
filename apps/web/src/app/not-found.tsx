import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-base px-4 text-center text-ink">
      <p className="font-mono text-xs uppercase tracking-widest text-muted">404</p>
      <h1 className="mt-2 font-serif text-4xl tracking-tight">Page not found</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">
        That route does not exist in Tenor. Return to your Treasury vault overview.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex min-h-[42px] items-center rounded-full bg-ink px-5 text-xs font-semibold text-base hover:opacity-90"
      >
        Back to Overview
      </Link>
    </div>
  );
}
