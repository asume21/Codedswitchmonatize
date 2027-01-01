import { useCallback } from 'react'
import { useOrganismSafe } from '../GlobalOrganismWrapper'
import type { BandOrder } from './bandOrders'
import { STYLE_OPTIONS } from './liveModel'
import {
  changeLive, chooseKey, endBeat, setLiveLevel, setLiveMute, setLivePartMix, setLiveSolo, startNewTake, useLiveWake, useReplayBeat,
} from './liveSession'

/** Carry out Astutely's orders with the same controls the MAKE screen uses. False when there is no band. */
export function useBandOrders(): (orders: BandOrder[]) => Promise<boolean> {
  const organism = useOrganismSafe()
  const wake = useLiveWake()
  const { replay } = useReplayBeat()
  return useCallback(async (orders) => {
    if (!organism) return false
    const wasRunning = organism.isRunning
    for (const o of orders) {
      switch (o.do) {
        case 'start': await wake(); break
        case 'stop': if (wasRunning) organism.stop(); break
        case 'end': if (wasRunning) endBeat(organism); break
        // Asleep, waking up is what rolls a new beat.
        case 'new_take': if (wasRunning) startNewTake(organism); else await wake(); break
        case 'from_top': organism.orchestrator?.fromTheTop?.(); break
        case 'last_beat': await replay(); break
        case 'level': setLiveLevel(organism, o.part, o.value); break
        case 'mute': setLiveMute(organism, o.part, o.on); break
        case 'solo': setLiveSolo(organism, o.part); break
        case 'instrument': organism.setOrganismInstrument?.(o.part === 'melody' ? 'lead' : o.part, o.id); break
        case 'pan': case 'low': case 'high': case 'hall': case 'echo':
          setLivePartMix(organism, o.part, { [o.do]: o.value }); break
        case 'bpm': changeLive(organism, { bpm: Math.round(o.value) }); break
        case 'density': case 'swing': case 'mutation': changeLive(organism, { [o.do]: o.value }); break
        case 'reverb': case 'delay': changeLive(organism, { fx: { [o.do]: o.value } }); break
        case 'key':
          chooseKey('player')
          changeLive(organism, { root: o.root, ...(o.scale ? { scale: o.scale } : {}) })
          break
        case 'style': {
          const style = STYLE_OPTIONS.find((s) => s.id === o.id)
          if (style) changeLive(organism, { style: style.id, bpm: style.defaultBpm, scale: style.scale, swing: style.swing })
        }
      }
    }
    return true
  }, [organism, replay, wake])
}
