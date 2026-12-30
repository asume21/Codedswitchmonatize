import { setHasAccount } from "@/lib/accountGate";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "@/lib/queryClient";
import { bindClientStateToUser, onOwnerChangedElsewhere } from "@/lib/clientStateOwner";

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

export interface SubscriptionStatus {
  hasActiveSubscription: boolean;
  tier: string;
  monthlyUploads: number;
  monthlyGenerations: number;
  lastUsageReset?: string;
  isAuthenticated?: boolean;
  userId?: string;
}

interface AuthContextValue {
  status: AuthStatus;
  subscription?: SubscriptionStatus;
  isAuthenticated: boolean;
  /** Someone was signed in on this page and no longer is: their work is still in memory. */
  expired: boolean;
  isPro: boolean;
  /** The server has not answered yet, and at least one full try has failed. */
  unreachable: boolean;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const SUBSCRIPTION_QUERY_KEY = ["/api/subscription-status"] as const;
const AUTH_CHECK_TIMEOUT_MS = 5_000;

const UNAUTHENTICATED_FALLBACK: SubscriptionStatus = {
  hasActiveSubscription: false,
  tier: "free",
  monthlyUploads: 0,
  monthlyGenerations: 0,
  isAuthenticated: false,
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const { data, isLoading, errorUpdateCount } = useQuery<SubscriptionStatus>({
    queryKey: SUBSCRIPTION_QUERY_KEY,
    queryFn: async ({ signal }) => {
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        // Keep each auth check bounded so transient failures can retry.
        const timeout = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new ApiError(0, "Auth check timed out")),
            AUTH_CHECK_TIMEOUT_MS,
          );
        });
        const response = await Promise.race([
          apiRequest("GET", "/api/subscription-status", undefined, { signal }),
          timeout,
        ]);
        return (await response.json()) as SubscriptionStatus;
      } catch (error) {
        if (error instanceof ApiError && error.isAuthError) {
          return UNAUTHENTICATED_FALLBACK;
        }
        throw error;
      } finally {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
        }
      }
    },
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    // Without a first answer nobody gets in: keep asking.
    refetchInterval: (query) => (query.state.status === "error" && !query.state.data ? 5_000 : false),
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.isAuthError) return false;
      return failureCount < 2;
    },
  });

  const subscription = data;

  const checked: AuthStatus = isLoading
    ? "loading"
    : subscription?.isAuthenticated === true
      ? "authenticated"
      : subscription?.isAuthenticated === false
        ? "unauthenticated"
        : "loading";

  // Studio state kept in this browser belongs to one account. It is handed over
  // (lib/clientStateOwner) BEFORE anyone is told who is signed in: until then the
  // status is "loading", so no page can read or show the last person's work.
  const signedInUserId = subscription?.userId ?? null;
  const owner = checked === "loading" ? undefined : checked === "authenticated" ? signedInUserId : null;
  const [boundOwner, setBoundOwner] = useState<string | null | undefined>(undefined);
  const lastUserRef = useRef<string | null>(null);
  const everSignedInRef = useRef(false);
  useLayoutEffect(() => {
    if (owner === undefined || (owner === null && checked === "authenticated")) return;
    bindClientStateToUser(owner);
    // Server answers are cached for the whole page session: not across accounts.
    if (lastUserRef.current !== null && lastUserRef.current !== owner) {
      const mine = (query: { queryKey: readonly unknown[] }) => query.queryKey[0] !== SUBSCRIPTION_QUERY_KEY[0];
      queryClient.removeQueries({ predicate: mine, type: "inactive" });
      void queryClient.resetQueries({ predicate: mine, type: "active" });
    }
    lastUserRef.current = owner;
    if (owner !== null) everSignedInRef.current = true;
    setBoundOwner(owner);
  }, [owner, checked, queryClient]);
  // Another tab changed accounts: ask the server who we are now.
  useEffect(
    () => onOwnerChangedElsewhere(() => void queryClient.invalidateQueries({ queryKey: SUBSCRIPTION_QUERY_KEY })),
    [queryClient],
  );
  const settled = owner !== undefined && boundOwner === owner;
  // A guest who just made an account: nothing on screen belongs to anyone else, so
  // they stay a guest for this one render instead of losing the studio to a spinner.
  const joining = boundOwner === null && typeof owner === "string";
  const status: AuthStatus = settled ? checked : joining ? "unauthenticated" : "loading";
  const expired = status === "unauthenticated" && everSignedInRef.current;
  useEffect(() => { if (status !== "loading") setHasAccount(status === "authenticated"); }, [status]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      subscription,
      isAuthenticated: status === "authenticated",
      expired,
      isPro:
        subscription?.tier === "pro" || subscription?.hasActiveSubscription === true,
      unreachable: !subscription && errorUpdateCount > 0,
      refresh: async () => {
        await queryClient.invalidateQueries({ queryKey: SUBSCRIPTION_QUERY_KEY });
      },
    }),
    [queryClient, status, subscription, expired, errorUpdateCount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
