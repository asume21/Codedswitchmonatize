import { Fragment, type ReactNode } from "react";
import { Redirect } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { usePerson } from "@/hooks/usePerson";

interface ProtectedRouteProps {
  children: ReactNode;
  /** Making music needs no account: guests come in too (lib/accountGate.ts). */
  guests?: boolean;
}

/**
 * Route-level auth guard. Redirects unauthenticated users to /login.
 */
export function ProtectedRoute({ children, guests }: ProtectedRouteProps) {
  const { status, isAuthenticated, expired, subscription, unreachable, refresh } = useAuth();
  const person = usePerson(isAuthenticated ? subscription?.userId ?? null : null);

  if (status === "loading" && unreachable) {
    return (
      <div className="flex items-center justify-center h-screen bg-black/95 text-cyan-100">
        <div role="alert" className="text-center px-6">
          <p className="text-lg font-bold">Can't reach CodedSwitch</p>
          <p className="mt-2 text-sm text-cyan-200/70">Check your internet connection. We keep trying.</p>
          <button type="button" onClick={() => void refresh()} className="mt-5 h-10 rounded border border-cyan-500/40 px-5 text-sm font-bold hover:bg-cyan-500/20">
            Try again
          </button>
        </div>
      </div>
    );
  }

  // Still checking auth — show loading spinner
  if (status === "loading") {
    return (
      <div className="flex items-center justify-center h-screen bg-black/95 text-cyan-100">
        <div className="text-center">
          <div className="relative mx-auto mb-4 h-12 w-12">
            <div className="absolute inset-0 rounded-full border-2 border-cyan-500/20 shadow-[0_0_25px_rgba(6,182,212,0.25)]" />
            <div className="absolute inset-0 animate-spin rounded-full border-2 border-cyan-300/10 border-t-cyan-300 border-r-cyan-300/40" />
          </div>
          <p className="text-cyan-200/70 font-bold tracking-widest uppercase text-xs">
            Checking access…
          </p>
        </div>
      </div>
    );
  }

  // Keyed: a different account starts fresh. An expired login is not a guest: its
  // tracks are still in memory, so it goes to the login page and comes back to them.
  if (isAuthenticated || (guests && !expired)) {
    return <Fragment key={person}>{children}</Fragment>;
  }

  // Not authenticated — redirect to login
  // Come back here after signing in (validated by safeNextPath on the login page).
  const here = `${window.location.pathname}${window.location.search}`;
  return <Redirect to={`/login?next=${encodeURIComponent(here)}`} />;
}
