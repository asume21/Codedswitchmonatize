import { useRef } from 'react';

/**
 * A key that changes when a different person is here. A guest who makes an account
 * is still the same person, so what is playing and on screen carries on.
 */
export function usePerson(userId: string | null): string {
  const held = useRef({ userId, key: userId ?? 'guest', turn: 0 });
  const now = held.current;
  if (userId !== now.userId) {
    if (now.userId !== null) {
      now.turn += 1;
      now.key = `${userId ?? 'guest'}#${now.turn}`;
    }
    now.userId = userId;
  }
  return now.key;
}
