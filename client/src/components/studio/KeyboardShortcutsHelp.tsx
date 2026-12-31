import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface Shortcut {
  keys: string;
  desc: string;
}

interface ShortcutGroup {
  title: string;
  shortcuts: Shortcut[];
}

/** Only what is really handled somewhere: check the handler before adding a line. */
const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "Anywhere in the studio",
    shortcuts: [
      { keys: "Space", desc: "Play / pause" },
      { keys: "Home", desc: "Back to the start" },
      { keys: "Ctrl / ⌘ + K", desc: "Find anything" },
      { keys: "Ctrl + Shift + K", desc: "Stop all sound at once" },
      { keys: "?", desc: "Show this list" },
    ],
  },
  {
    title: "MIX",
    shortcuts: [
      { keys: "1", desc: "Beats" },
      { keys: "2", desc: "Piano" },
      { keys: "3", desc: "Mixer" },
      { keys: "4", desc: "Timeline" },
      { keys: "Ctrl / ⌘ + S", desc: "Save project" },
      { keys: "Ctrl / ⌘ + O", desc: "Open project" },
      { keys: "Ctrl / ⌘ + Z", desc: "Undo" },
      { keys: "Ctrl / ⌘ + Y", desc: "Redo" },
    ],
  },
  {
    title: "Timeline, on the selected clip",
    shortcuts: [
      { keys: "S", desc: "Cut at the playhead" },
      { keys: "Ctrl / ⌘ + C", desc: "Copy" },
      { keys: "Ctrl / ⌘ + V", desc: "Paste at the playhead" },
      { keys: "Ctrl / ⌘ + D", desc: "Duplicate" },
      { keys: "Delete", desc: "Delete" },
      { keys: "Alt + drag", desc: "Move without snapping" },
      { keys: "Ctrl + wheel", desc: "Zoom where you point" },
    ],
  },
  {
    title: "Piano",
    shortcuts: [
      { keys: "Letter keys", desc: "Play notes" },
      { keys: "1 to 7", desc: "Play the progression's chords" },
      { keys: "Arrows", desc: "Move the selected notes" },
      { keys: "Shift + ↑ / ↓", desc: "Move them an octave" },
      { keys: "Ctrl / ⌘ + A, C, X, V, D", desc: "Select all, copy, cut, paste, duplicate" },
      { keys: "Shift + U / J", desc: "Key up / down" },
    ],
  },
  {
    title: "Organism",
    shortcuts: [{ keys: "O", desc: "Wake / sleep" }],
  },
];

const OPEN_EVENT = "studio:keyboard-shortcuts";
export const showKeyboardShortcuts = () => window.dispatchEvent(new Event(OPEN_EVENT));

export function KeyboardShortcutsHelp() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (target?.isContentEditable) return;

      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape" && open) {
        setOpen(false);
      }
    };

    const show = () => setOpen(true);
    window.addEventListener("keydown", handler);
    window.addEventListener(OPEN_EVENT, show);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener(OPEN_EVENT, show);
    };
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto bg-gray-900 border-gray-700 text-gray-100">
        <DialogHeader>
          <DialogTitle className="text-2xl font-bold flex items-center gap-2">
            <span className="text-cyan-400">⌨</span> Keyboard Shortcuts
          </DialogTitle>
          <p className="text-sm text-gray-400 mt-1">
            Press <Kbd>?</Kbd> any time to open this. Shortcuts are ignored while typing in inputs.
          </p>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-cyan-400 mb-2">
                {group.title}
              </h3>
              <ul className="space-y-1.5">
                {group.shortcuts.map((s) => (
                  <li
                    key={s.keys}
                    className="flex items-center justify-between gap-3 text-sm"
                  >
                    <span className="text-gray-300">{s.desc}</span>
                    <Kbd>{s.keys}</Kbd>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="px-2 py-0.5 rounded border border-gray-600 bg-gray-800 text-gray-200 text-xs font-mono whitespace-nowrap">
      {children}
    </kbd>
  );
}

export default KeyboardShortcutsHelp;
