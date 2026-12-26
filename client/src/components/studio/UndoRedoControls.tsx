import { Undo2, Redo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface UndoRedoControlsProps {
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

/** Buttons for MIX's one undo history; the keys are handled in UnifiedStudioWorkspace. */
export default function UndoRedoControls({ onUndo, onRedo, canUndo, canRedo }: UndoRedoControlsProps) {
  const look = 'p-1.5 h-auto text-zinc-400 hover:text-white disabled:opacity-30';
  return (
    <div className="flex items-center gap-1">
      <Button size="sm" variant="ghost" onClick={onUndo} disabled={!canUndo} className={look} title="Undo (Ctrl+Z)" aria-label="Undo">
        <Undo2 className="w-4 h-4" />
      </Button>
      <Button size="sm" variant="ghost" onClick={onRedo} disabled={!canRedo} className={look} title="Redo (Ctrl+Y)" aria-label="Redo">
        <Redo2 className="w-4 h-4" />
      </Button>
    </div>
  );
}
