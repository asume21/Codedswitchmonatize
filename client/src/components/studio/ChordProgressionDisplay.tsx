import React from 'react';
import { DEFAULT_customKeys } from './types/pianoRollTypes';
import { chordPitches } from '@/lib/chordSymbols';

interface ChordProgressionDisplayProps {
  progression: {
    id: string;
    name: string;
    chords: string[];
    key: string;
  };
  currentKey: string;
  currentChordIndex: number;
  onChordClick: (chordSymbol: string) => void;
  chordInversion?: number; // 0 = root, 1 = 1st inversion, 2 = 2nd inversion
}

export const ChordProgressionDisplay: React.FC<ChordProgressionDisplayProps> = ({
  progression,
  currentKey,
  currentChordIndex,
  onChordClick,
  chordInversion = 0
}) => {
  return (
    <div className="mt-4">
      <h3 className="text-sm font-medium text-gray-400 mb-2">
        {progression.name} in {DEFAULT_customKeys[currentKey as keyof typeof DEFAULT_customKeys]?.name || currentKey}:
      </h3>
      <div className="flex flex-wrap gap-2">
        {progression.chords.map((chord, index) => {
          const isCurrent = currentChordIndex === index;
          const displayNotes = chordPitches(currentKey, chord, chordInversion).map((p) => p.note);
          const inversionLabel = chordInversion === 0 ? '' : chordInversion === 1 ? '¹' : '²';
          
          return (
            <button
              key={`${chord}-${index}`}
              onClick={() => onChordClick(chord)}
              className={`px-3 py-2 rounded transition-colors flex flex-col items-center min-w-[60px] ${
                isCurrent 
                  ? 'bg-purple-600 text-white' 
                  : 'bg-gray-700 hover:bg-gray-600 text-gray-300'
              }`}
              aria-label={`Play ${chord} chord${inversionLabel ? ` (${chordInversion === 1 ? '1st' : '2nd'} inversion)` : ''}`}
              aria-pressed={isCurrent}
            >
              <span className="font-medium">{chord}{inversionLabel}</span>
              {displayNotes.length > 0 && (
                <span className="text-xs opacity-75">
                  {displayNotes.join('-')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default ChordProgressionDisplay;
