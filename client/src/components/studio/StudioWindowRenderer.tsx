import React from 'react';
import { createPortal } from 'react-dom';
import { useWindowManager, STUDIO_WINDOWS } from '@/contexts/WindowManagerContext';
import FloatingWindow from '@/components/studio/FloatingWindow';
import type { StudioTrack } from '@/hooks/useTracks';

const ProjectManagerPanel = React.lazy(() => import('@/components/studio/ProjectManagerPanel'));
const ProfessionalMixer = React.lazy(() => import('@/components/studio/ProfessionalMixer'));
const SampleSlicerPanel = React.lazy(() => import('@/components/studio/SampleSlicerPanel'));
const FreezeBounceControls = React.lazy(() => import('@/components/studio/FreezeBounceControls'));
const SampleLibrary = React.lazy(() => import('@/components/studio/SampleLibrary'));
const AIStemSeparation = React.lazy(() => import('@/components/studio/AIStemSeparation'));

interface StudioWindowRendererProps {
  // Project
  onProjectLoaded?: (projectData: unknown) => void;
  getProjectData?: () => unknown;

  // Sample Slicer
  slicerBpm?: number;

  // Freeze/Bounce
  freezeTracks: StudioTrack[];
  freezeBusy: boolean;
  onFreezeTrack: (trackId: string) => void;
  onBounceTrack: (trackId: string) => void;
}

export default function StudioWindowRenderer(props: StudioWindowRendererProps) {
  const { windows, closeWindow, focusWindow, minimizeWindow, isOpen, isMinimized, getZIndex, getConfig } = useWindowManager();
  const deferredFallback = <div className="p-4 text-cyan-300/60 text-sm">Loading window…</div>;

  const renderDeferred = (node: React.ReactNode) => (
    <React.Suspense fallback={deferredFallback}>
      {node}
    </React.Suspense>
  );

  const renderWindowContent = (windowId: string) => {
    switch (windowId) {
      case 'project-manager':
        return renderDeferred(
          <ProjectManagerPanel
            onProjectLoaded={props.onProjectLoaded}
            getProjectData={props.getProjectData}
            onClose={() => closeWindow('project-manager')}
          />
        );

      case 'mixer':
        return renderDeferred(
          <ProfessionalMixer />
        );

      case 'sample-slicer':
        return renderDeferred(<SampleSlicerPanel bpm={props.slicerBpm} />);

      case 'freeze-bounce':
        return renderDeferred(
          <FreezeBounceControls
            tracks={props.freezeTracks}
            busy={props.freezeBusy}
            onFreeze={props.onFreezeTrack}
            onBounce={props.onBounceTrack}
          />
        );

      case 'sample-library':
        return renderDeferred(<SampleLibrary />);

      case 'stem-generator':
        return renderDeferred(<AIStemSeparation />);

      default:
        return <div className="p-4 text-zinc-500 text-sm">Window not configured</div>;
    }
  };

  // Above the studio's bars, or a window's own title bar opens underneath them; below dialogs (z-50).
  return createPortal(
    <div className="relative z-[45]">
      {windows.filter(w => w.open).map(w => {
        const config = getConfig(w.id);
        if (!config) return null;
        const Icon = config.icon;

        return (
          <FloatingWindow
            key={w.id}
            id={w.id}
            title={config.title}
            icon={<Icon className="w-3.5 h-3.5" />}
            defaultX={w.x}
            defaultY={w.y}
            defaultWidth={config.defaultWidth}
            defaultHeight={config.defaultHeight}
            minWidth={config.minWidth}
            minHeight={config.minHeight}
            resizable={config.resizable}
            zIndex={getZIndex(w.id)}
            minimized={isMinimized(w.id)}
            onClose={() => closeWindow(w.id)}
            onFocus={() => focusWindow(w.id)}
            onMinimize={() => minimizeWindow(w.id)}
          >
            {renderWindowContent(w.id)}
          </FloatingWindow>
        );
      })}
    </div>,
    document.body,
  );
}
