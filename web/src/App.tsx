import { NavLink, Outlet } from "react-router-dom";

export default function App() {
  return (
    <div className="relative flex min-h-full flex-col bg-gradient-to-br from-slate-50 via-white to-amber-50/60">
      <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
          <div className="flex items-baseline gap-2.5">
            <div className="text-lg font-bold tracking-tight text-slate-900">
              LLM <span className="text-slate-400">×</span>{" "}
              <span className="rounded-md bg-amber-500 px-1.5 py-0.5 text-white shadow-sm shadow-amber-500/30">
                2048
              </span>
            </div>
            <div className="hidden text-xs font-medium text-slate-500 sm:block">
              benchmark
            </div>
          </div>
          <nav className="flex flex-wrap items-center gap-1">
            <Tab to="/" label="Configure" />
            <Tab to="/runs" label="Runs" />
            <Tab to="/leaderboard" label="Leaderboard" />
          </nav>
          <div className="ml-auto">
            <a
              href="/README.md"
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-50"
              title="Open the project README"
            >
              <span aria-hidden="true">ⓘ</span>
              <span>About</span>
            </a>
          </div>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}

function Tab({ to, label }: { to: string; label: string }) {
  return (
    <NavLink
      to={to}
      end={to === "/"}
      className={({ isActive }) =>
        [
          "relative rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
          isActive
            ? "bg-slate-900 text-white shadow-sm"
            : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
        ].join(" ")
      }
    >
      {({ isActive }) => (
        <>
          {label}
          {isActive && (
            <span
              aria-hidden="true"
              className="absolute -bottom-1 left-1/2 h-0.5 w-6 -translate-x-1/2 rounded bg-amber-500"
            />
          )}
        </>
      )}
    </NavLink>
  );
}
