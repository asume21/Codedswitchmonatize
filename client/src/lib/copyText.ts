import { toast } from '@/hooks/use-toast';

/** The older way: still works where the clipboard is blocked (embedded pages, plain http). */
function copyBySelecting(text: string): boolean {
  const box = document.createElement('textarea');
  box.value = text;
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.appendChild(box);
  box.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    box.remove();
  }
}

/** Copy, and say truthfully whether it worked. */
export async function copyText(text: string, done: string): Promise<boolean> {
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = copyBySelecting(text);
  }
  if (copied) toast({ title: done });
  else toast({ title: 'Could not copy', description: 'Your browser blocked it. Select the text and copy it by hand.', variant: 'destructive' });
  return copied;
}
