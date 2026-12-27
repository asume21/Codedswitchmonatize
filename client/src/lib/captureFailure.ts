type Sense = 'webear' | 'webeye' | 'websense' | 'webnerve' | 'webshield' | 'weblog'

/** Tells whoever asked for a capture why there is none, so they do not wait for a timeout. */
export async function reportCaptureFailure(sense: Sense, captureId: string, reason: unknown): Promise<void> {
  const text = (reason instanceof Error ? reason.message : String(reason)).slice(0, 200)
  try {
    await fetch(`/api/${sense}/capture-failed/${encodeURIComponent(captureId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: text }),
    })
  } catch {
    // The connection is gone too; the server's own time limit answers instead.
  }
}
