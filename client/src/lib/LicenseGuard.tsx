import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/queryClient";

type LicenseStatus = "unknown" | "checking" | "active" | "inactive" | "error";

interface LicenseCheckResponse {
  isPro: boolean;
  status?: string;
  currentPeriodEnd?: string | null;
}

class LicenseGuard {
  private initializing: Promise<boolean> | null = null;
  private listeners: Array<(isPro: boolean, status: LicenseStatus) => void> = [];
  public isPro = false;
  public status: LicenseStatus = "unknown";
  public currentPeriodEnd: string | null = null;

  initialize(): Promise<boolean> {
    if (this.initializing) return this.initializing;
    this.initializing = this.refresh();
    return this.initializing;
  }

  async refresh(): Promise<boolean> {
    this.setStatus(this.isPro, "checking");
    try {
      const res = await apiRequest("GET", "/api/check-license");
      const data = (await res.json()) as LicenseCheckResponse;
      const nextStatus: LicenseStatus = data.isPro
        ? "active"
        : data.status === "error"
          ? "error"
          : "inactive";
      this.currentPeriodEnd = data.currentPeriodEnd ?? null;
      this.setStatus(Boolean(data.isPro), nextStatus);
      return Boolean(data.isPro);
    } catch (error) {
      console.error("License validation failed:", error);
      this.setStatus(false, "error");
      return false;
    } finally {
      this.initializing = null;
    }
  }

  private setStatus(valid: boolean, status: LicenseStatus) {
    this.isPro = valid;
    this.status = status;
    this.listeners.forEach((listener) => listener(this.isPro, this.status));
  }

  onChange(listener: (isPro: boolean, status: LicenseStatus) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  // One way to buy: the pricing page, where the tier is chosen and the
  // validated membership checkout runs. This used to call a separate legacy
  // checkout (Pro price only, no tier metadata or price validation) — review F6.
  async startCheckout(): Promise<void> {
    window.location.href = '/pricing';
  }
}

export const licenseGuard = new LicenseGuard();

export function useLicenseGate() {
  const [isPro, setIsPro] = useState<boolean>(licenseGuard.isPro);
  const [status, setStatus] = useState<LicenseStatus>(licenseGuard.status);

  useEffect(() => {
    let mounted = true;
    licenseGuard.initialize().then((valid) => {
      if (mounted) {
        setIsPro(valid);
        setStatus(licenseGuard.status);
      }
    });
    const unsubscribe = licenseGuard.onChange((next, nextStatus) => {
      setIsPro(next);
      setStatus(nextStatus);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const startUpgrade = () => licenseGuard.startCheckout();
  const refresh = () => licenseGuard.refresh();

  return {
    isPro,
    status,
    isChecking: status === "checking",
    startUpgrade,
    refresh,
  };
}
