// @vitest-environment jsdom
/** With no answer from the server: say so, keep asking, and go in as soon as it answers. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/contexts/AuthContext';
import { apiRequest } from '@/lib/queryClient';
import { ProtectedRoute } from '../ProtectedRoute';

vi.mock('@/lib/queryClient', async () => ({
  ...(await vi.importActual<typeof import('@/lib/queryClient')>('@/lib/queryClient')),
  apiRequest: vi.fn(),
}));
const ask = vi.mocked(apiRequest);
const answer = () => new Response(JSON.stringify({ isAuthenticated: true, userId: 'u1' }));

beforeEach(async () => {
  vi.useFakeTimers();
  ask.mockRejectedValue(new Error('Failed to fetch'));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider><ProtectedRoute><p>the studio</p></ProtectedRoute></AuthProvider>
    </QueryClientProvider>,
  );
  await act(() => vi.advanceTimersByTimeAsync(20_000));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

it('gets in on its own once the server answers', async () => {
  expect(screen.getByRole('alert').textContent).toContain("Can't reach CodedSwitch");
  ask.mockImplementation(async () => answer());
  await act(() => vi.advanceTimersByTimeAsync(6_000));
  expect(screen.getByText('the studio')).toBeTruthy();
});

it('Try again asks right away', async () => {
  ask.mockImplementation(async () => answer());
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await act(() => vi.advanceTimersByTimeAsync(50));
  expect(screen.getByText('the studio')).toBeTruthy();
});
