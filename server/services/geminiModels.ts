/**
 * Which Gemini models to ask, in order, and when a failure on one is worth
 * trying on the next. The `-latest` names follow Google's current models; a
 * pinned version stops answering the day Google retires it.
 */
export function geminiTextModels(): string[] {
  return [...new Set([
    process.env.GEMINI_MODEL?.trim() || 'gemini-flash-latest',
    'gemini-flash-lite-latest',
  ])];
}

/** Writing music gets Gemini Pro; Flash steps in when Pro is busy or slow. */
export function geminiMusicModels(): string[] {
  return [...new Set([
    process.env.GEMINI_PRO_MODEL?.trim() || 'gemini-pro-latest',
    ...geminiTextModels(),
  ])];
}

/**
 * Busy (429, 500, 503), slow, or retired (404): another model may still answer.
 * A bad key, an empty balance (402) or a rejected request fails on all of them.
 */
export function anotherGeminiModelMayAnswer(error: unknown): boolean {
  const e = error as { status?: number; name?: string; message?: string } | undefined;
  if (typeof e?.status === 'number') return [404, 408, 429, 500, 502, 503, 504].includes(e.status);
  const text = `${e?.name ?? ''} ${e?.message ?? String(error)}`;
  if (/\b(400|401|402|403)\b/.test(text)) return false;
  return /\b(404|408|429|500|502|503|504)\b|not found|no longer available|not supported|overloaded|high demand|timed? ?out|abort/i.test(text);
}

/**
 * Think briefly: these calls have a deadline, and thinking spends the same
 * tokens the answer needs. Gemini 2.x and older refuse the setting.
 */
export function geminiThinking(model: string): { thinkingConfig?: { thinkingLevel: 'low' } } {
  return /^gemini-[12]\b/.test(model) ? {} : { thinkingConfig: { thinkingLevel: 'low' } };
}
