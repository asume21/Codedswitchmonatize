/**
 * One bad socket must not take the site down for everybody. Used by both
 * entry points: production used to have no guard at all.
 */
export function guardProcess(log: (info: Record<string, unknown>, message: string) => void): void {
  process.on("unhandledRejection", (reason) => {
    log({ err: reason }, "Unhandled promise rejection (server kept alive)");
  });
  process.on("uncaughtException", (err) => {
    const code = (err as NodeJS.ErrnoException).code;
    // Noise from clients that hung up is survivable. Anything else is a real
    // bug: exit so the platform restarts us rather than run in an unknown state.
    if (code === "ECONNRESET" || code === "EPIPE" || code === "ECONNABORTED") {
      log({ code, err }, "Client socket error (server kept alive)");
      return;
    }
    log({ err }, "Uncaught exception, exiting");
    process.exit(1);
  });
}
