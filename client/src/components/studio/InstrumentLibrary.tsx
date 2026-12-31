/**
 * Instrument Library Component
 * Browse and select virtual instruments for MIDI tracks
 */

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Search, Piano, X } from 'lucide-react';
import { AVAILABLE_INSTRUMENTS } from './types/pianoRollTypes';

/** The sounds the piano roll plays, so everything listed here is one you can hear. */
type Instrument = (typeof AVAILABLE_INSTRUMENTS)[number];

interface InstrumentLibraryProps {
  onClose: () => void;
  /** What the selected track plays now. */
  current?: string;
  onInstrumentSelect: (instrument: Instrument) => void;
}

export default function InstrumentLibrary({ onClose, current, onInstrumentSelect }: InstrumentLibraryProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<string>('all');

  const query = searchQuery.trim().toLowerCase();
  const filteredInstruments = AVAILABLE_INSTRUMENTS.filter((inst) =>
    (activeTab === 'all' || inst.category === activeTab) && `${inst.label} ${inst.category}`.toLowerCase().includes(query));
  const categories = ['all', ...new Set(AVAILABLE_INSTRUMENTS.map((inst) => inst.category))];

  return (
    <div className="w-72 h-full bg-black/95 border-l border-cyan-500/40 flex flex-col">
      {/* Header */}
      <div className="p-3 border-b border-cyan-500/40 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-cyan-100 flex items-center gap-2">
          <Piano className="w-4 h-4 text-cyan-400" />
          Instrument Library
        </h3>
        <Button variant="ghost" size="sm" onClick={onClose} className="h-6 w-6 p-0">
          <X className="w-4 h-4 text-cyan-400" />
        </Button>
      </div>

      {/* Search */}
      <div className="p-3 border-b border-cyan-500/40">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-cyan-400" />
          <Input
            placeholder="Search instruments..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-8 bg-black/60 border-cyan-500/40 text-cyan-100 placeholder:text-cyan-400/50 h-8 text-sm"
          />
        </div>
      </div>

      {/* Category Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 min-h-0 flex flex-col">
        <TabsList className="mx-3 mt-2 bg-black/60 border border-cyan-500/40 h-auto flex-wrap">
          {categories.map(cat => (
            <TabsTrigger
              key={cat}
              value={cat}
              className="text-xs px-2 py-1 data-[state=active]:bg-cyan-500/30 data-[state=active]:text-cyan-100"
            >
              {cat.charAt(0).toUpperCase() + cat.slice(1)}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value={activeTab} className="flex-1 min-h-0 mt-0 p-0">
          <ScrollArea className="h-full">
            <div className="p-3 space-y-1">
              {filteredInstruments.length === 0 ? (
                <div className="text-center py-8">
                  <Search className="w-8 h-8 text-cyan-400/30 mx-auto mb-2" />
                  <p className="text-sm text-cyan-400/70">No instruments found</p>
                </div>
              ) : (
                filteredInstruments.map(instrument => (
                  <button
                    key={instrument.value}
                    type="button"
                    aria-pressed={instrument.value === current}
                    onClick={() => onInstrumentSelect(instrument)}
                    className={`w-full text-left p-2 rounded-lg border text-sm text-cyan-100 hover:border-cyan-500/40 hover:bg-cyan-500/10 transition-all ${
                      instrument.value === current ? 'bg-cyan-500/20 border-cyan-400/60' : 'bg-black/40 border-cyan-500/20'
                    }`}
                  >
                    {instrument.label}
                  </button>
                ))
              )}
            </div>
          </ScrollArea>
        </TabsContent>
      </Tabs>

      {/* Footer */}
      <div className="p-3 border-t border-cyan-500/40 text-center">
        <p className="text-xs text-cyan-400/70">
          Click one to put it on the selected track
        </p>
      </div>
    </div>
  );
}
