import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { describeProject, type SavedVersion } from '@/lib/projectRecovery';

export interface RecoveryChoice extends SavedVersion {
  /** e.g. `"My song" in your account`. Missing: a backup in this browser. */
  label?: string;
}

interface RecoveryDialogProps {
  /** Best guess first. */
  versions: RecoveryChoice[];
  /** The button that restores nothing: "Start fresh" as MIX opens, "Cancel" from the menu. */
  dismissLabel: string;
  onOpen: (version: RecoveryChoice) => void;
  onDismiss: () => void;
}

/** Pick a version of the project, seeing what is in each one. */
export default function RecoveryDialog({ versions, dismissLabel, onOpen, onDismiss }: RecoveryDialogProps) {
  const [picked, setPicked] = useState(0);
  return (
    <AlertDialog open>
      <AlertDialogContent className="max-w-lg" onEscapeKeyDown={(e) => e.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Pick up where you left off?</AlertDialogTitle>
          <AlertDialogDescription>Choose the version of your project to open.</AlertDialogDescription>
        </AlertDialogHeader>
        <div role="radiogroup" aria-label="Saved versions" className="max-h-72 space-y-2 overflow-y-auto">
          {versions.map((version, i) => (
            <label key={i} className="flex cursor-pointer items-start gap-3 rounded border border-cyan-500/30 p-3 text-sm">
              <input type="radio" name="recovery-version" className="mt-1" checked={picked === i} onChange={() => setPicked(i)} />
              <span className="min-w-0">
                <span className="block font-medium">
                  {version.label ?? (version.cloudProject ? `"${version.cloudProject.name}", kept in this browser` : 'Kept in this browser')}
                </span>
                <span className="block text-xs opacity-70">{new Date(version.savedAt).toLocaleString()}</span>
                <span className="block truncate text-xs opacity-70">{describeProject(version.projectData)}</span>
              </span>
            </label>
          ))}
        </div>
        <AlertDialogFooter>
          <Button variant="outline" onClick={onDismiss}>{dismissLabel}</Button>
          <Button onClick={() => onOpen(versions[picked])}>Open this version</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
