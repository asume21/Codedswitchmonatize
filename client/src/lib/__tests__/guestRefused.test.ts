// @vitest-environment jsdom
/** A guest who presses something that needs an account sees the account box, and only that. */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isAbortError } from '@/hooks/use-abortable-request';
import { useToast } from '@/hooks/use-toast';
import { closeAccountGate, setHasAccount, useAccountGate } from '../accountGate';
import { copyText } from '../copyText';
import { apiRequest } from '../queryClient';

const titles = (result: { current: ReturnType<typeof useToast> }) => result.current.toasts.map((t) => t.title);

describe('a guest is refused', () => {
  beforeEach(() => { closeAccountGate(); setHasAccount(false); localStorage.clear(); });

  it('opens the box and no failure message follows', async () => {
    const { result } = renderHook(() => useToast());
    const err = await apiRequest('POST', '/api/melody/generate', {}).catch((e) => e);
    expect(useAccountGate.getState().wanted).not.toBeNull();
    expect(isAbortError(err)).toBe(true);
    act(() => { result.current.toast({ title: 'Generation Failed', variant: 'destructive' }); });
    expect(titles(result)).not.toContain('Generation Failed');
  });

  it('still reports real failures', async () => {
    const { result } = renderHook(() => useToast());
    await apiRequest('POST', '/api/melody/generate', {}).catch(() => {});
    closeAccountGate();
    act(() => { result.current.toast({ title: 'Take was not saved', variant: 'destructive' }); });
    expect(titles(result)).toContain('Take was not saved');
    expect(isAbortError(new Error('x'))).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });
});

describe('copyText', () => {
  it('never claims a copy that was blocked', async () => {
    const { result } = renderHook(() => useToast());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('blocked')) } });
    document.execCommand = () => false;
    await act(async () => { expect(await copyText('k', 'Copied')).toBe(false); });
    expect(titles(result)).toContain('Could not copy');
    document.execCommand = () => true;
    await act(async () => { expect(await copyText('k', 'Copied')).toBe(true); });
    expect(titles(result)).toContain('Copied');
    expect(document.querySelector('textarea')).toBeNull();
  });
});
