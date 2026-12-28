// Global Navigation Component - Appears on ALL views
import React, { useState } from 'react';
import { useLocation } from 'wouter';
import {
  Home, LayoutDashboard, Mic2, Shield, MessageSquare,
  ChevronDown, Menu, LogIn, Coins, X, BookOpen, VolumeX, Music2, Users, Key
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { globalAudioKillSwitch } from '@/lib/globalAudioKillSwitch';
import { cn } from '@/lib/utils';
import { LogoMark } from '@/components/brand/Logo';

// Primary items: always visible in all nav variants
const PRIMARY_NAV = [
  { icon: Home, label: 'Home', path: '/', featured: false },
  { icon: LayoutDashboard, label: 'Studio', path: '/studio/make', featured: false },
  { icon: Users, label: 'Social Hub', path: '/social-hub', featured: true },
  { icon: MessageSquare, label: 'Astutely', path: '/studio/mix?modal=assistant', featured: false },
];

// Secondary items: shown in "More" overflow menu
const MORE_NAV = [
  { icon: Mic2, label: 'Lyric Lab', path: '/lyric-lab', featured: false },
  { icon: Music2, label: 'Samples', path: '/sample-library', featured: false },
  { icon: Mic2, label: 'Voice Convert', path: '/voice-convert', featured: false },
  { icon: Shield, label: 'Security', path: '/vulnerability-scanner', featured: false },
  { icon: BookOpen, label: 'Blog', path: '/blog', featured: false },
  { icon: Key, label: 'Developer API', path: '/developer', featured: true },
];

// Combined list for full menus (dropdown, floating)
const NAV_ITEMS = [...PRIMARY_NAV, ...MORE_NAV];

interface GlobalNavProps {
  variant?: 'dropdown' | 'sidebar' | 'topbar';
  className?: string;
}

export function GlobalNav({ variant = 'dropdown', className = '' }: GlobalNavProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [location, navigate] = useLocation();
  const { isAuthenticated } = useAuth();

  const { data: creditData } = useQuery({
    queryKey: ['/api/credits/balance'],
    queryFn: () => apiRequest('GET', '/api/credits/balance').then((res) => res.json()),
    enabled: isAuthenticated,
    refetchInterval: isAuthenticated ? 15000 : false,
    refetchOnWindowFocus: true,
  });

  // The owner/infinite plan reports Number.MAX_SAFE_INTEGER as its balance, which
  // rendered literally as "9007199254740991 Credits" in the top bar. The API
  // already flags the case — honour it, and group the digits for real balances
  // so five- and six-figure numbers stay readable.
  const isInfiniteCredits = Boolean(creditData?.creditInfinite);
  const rawCredits: number | null =
    typeof creditData?.balance === 'number' ? creditData.balance : null;
  const creditsLabel = isInfiniteCredits
    ? '∞'
    : rawCredits === null
      ? null
      : rawCredits.toLocaleString();

  const currentPage = NAV_ITEMS.find(item => item.path === location)?.label || 'CodedSwitch';

  if (variant === 'topbar') {
    return (
      <nav className={`flex items-center gap-1 overflow-x-auto ${className}`}>
        {PRIMARY_NAV.map(item => (
          <button
            key={item.path}
            onClick={() => navigate(item.path)}
            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm whitespace-nowrap transition-all ${
              item.featured
                ? location === item.path
                  ? 'bg-gradient-to-r from-pink-600/30 to-cyan-600/30 border border-pink-500/50 text-white shadow-[0_0_12px_rgba(236,72,153,0.3)]'
                  : 'bg-gradient-to-r from-pink-500/10 to-cyan-500/10 border border-pink-500/25 text-pink-200 hover:text-white hover:border-pink-400/50 hover:shadow-[0_0_16px_rgba(236,72,153,0.25)]'
                : location === item.path
                  ? 'bg-cyan-600/25 border border-cyan-500/40 text-white'
                  : 'text-cyan-100/70 hover:text-white hover:bg-cyan-500/10 border border-transparent'
            }`}
          >
            <item.icon className={`w-4 h-4 ${item.featured ? 'text-pink-300' : 'text-cyan-300'}`} />
            <span className="hidden md:inline">{item.label}</span>
          </button>
        ))}

        {isAuthenticated && (
          <button
            onClick={() => navigate('/pricing')}
            className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm whitespace-nowrap transition-all text-cyan-100/80 hover:text-white hover:bg-cyan-500/10 border border-transparent"
            title="View credits"
          >
            <Coins className="w-4 h-4 text-cyan-300" />
            <span className="hidden md:inline">
              {creditsLabel === null ? 'Credits' : `${creditsLabel} Credits`}
            </span>
          </button>
        )}

        <button
          onClick={() => setIsOpen(!isOpen)}
          aria-label="More pages"
          aria-expanded={isOpen}
          className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-cyan-100/70 hover:text-white hover:bg-cyan-500/10 border border-transparent"
        >
          <Menu className="w-4 h-4" />
          <span className="hidden md:inline">More</span>
        </button>

        {isOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
            <div className="absolute top-full right-0 mt-2 w-56 max-w-[calc(100vw-2rem)] bg-black/90 border border-cyan-500/40 rounded-xl py-2 z-50 shadow-[0_0_30px_rgba(6,182,212,0.25)] backdrop-blur-md astutely-panel">
              {MORE_NAV.map(item => (
                <button
                  key={item.path}
                  onClick={() => { navigate(item.path); setIsOpen(false); }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-left text-cyan-100/80 hover:bg-cyan-500/10 hover:text-white transition-all"
                >
                  <item.icon className="w-4 h-4 text-cyan-300" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </nav>
    );
  }

  // Default: Dropdown variant
  return (
    // cn() runs tailwind-merge, so a caller passing `fixed top-4 left-4`
    // actually overrides the default `relative` here. With plain string
    // concatenation both position utilities survived and CSS source order
    // decided: `relative` won, the nav never left the flow, it stretched to
    // full width, and the surface nav below painted over its bottom edge.
    <div className={cn('relative flex items-center gap-2', className)}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-black/80 border border-cyan-500/40 hover:border-cyan-400/70 shadow-[0_0_20px_rgba(6,182,212,0.2)] backdrop-blur-md transition-all astutely-panel"
      >
        <div className="w-8 h-8 rounded-lg bg-black/80 border border-cyan-500/40 flex items-center justify-center shadow-[0_0_18px_rgba(6,182,212,0.25)]">
          <LogoMark className="w-5 h-5 text-cyan-300" />
        </div>
        <span className="text-cyan-100 font-black tracking-widest">{currentPage}</span>
        <ChevronDown className={`w-4 h-4 text-cyan-300 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isAuthenticated && (
        <Button
          variant="outline"
          size="sm"
          className="gap-2 border-cyan-500/40 text-cyan-100 hover:bg-cyan-500/15 hover:text-white"
          onClick={() => navigate('/pricing')}
        >
          <Coins className="w-4 h-4 text-cyan-300" />
          {creditsLabel === null ? 'Credits' : creditsLabel}
        </Button>
      )}

      <Button
        variant="outline"
        size="sm"
        className="gap-2 border-red-500/40 text-red-100 hover:bg-red-500/20 hover:text-white"
        onClick={() => globalAudioKillSwitch.killAllAudio()}
        title="Stop all audio (Ctrl+Shift+K)"
      >
        <VolumeX className="w-4 h-4 text-red-400" />
      </Button>

      {isAuthenticated ? (
        <Button
          variant="outline"
          size="sm"
          className="border-cyan-500/40 text-cyan-100 hover:bg-cyan-500/15 hover:text-white"
          onClick={() => navigate('/settings')}
        >
          Account
        </Button>
      ) : (
        <Button
          variant="default"
          size="sm"
          className="gap-1 bg-cyan-600/20 hover:bg-cyan-500/25 border border-cyan-500/40"
          onClick={() => navigate('/login')}
        >
          <LogIn className="w-4 h-4" />
          Sign In
        </Button>
      )}

      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <div
            className="absolute top-full left-0 mt-2 w-64 max-w-[calc(100vw-2rem)] bg-black/90 border border-cyan-500/40 rounded-xl py-2 z-50 shadow-[0_0_40px_rgba(6,182,212,0.25)] backdrop-blur-md astutely-panel"
            style={{ backdropFilter: 'blur(20px)' }}
          >
            <div className="px-4 py-2 text-xs font-black uppercase tracking-widest text-cyan-400/80">
              Navigate
            </div>

            {PRIMARY_NAV.map(item => (
              <button
                key={item.path}
                onClick={() => { navigate(item.path); setIsOpen(false); }}
                className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-all ${
                  item.featured
                    ? location === item.path
                      ? 'bg-gradient-to-r from-pink-500/20 to-cyan-500/20 text-white'
                      : 'text-pink-200/80 hover:bg-gradient-to-r hover:from-pink-500/10 hover:to-cyan-500/10 hover:text-white'
                    : location === item.path
                      ? 'bg-cyan-500/20 text-white'
                      : 'text-cyan-100/80 hover:bg-cyan-500/10 hover:text-white'
                }`}
              >
                <item.icon className={`w-4 h-4 ${item.featured ? 'text-pink-400' : location === item.path ? 'text-cyan-300' : 'text-cyan-500/60'}`} />
                <span>{item.label}</span>
                {item.featured && <span className="ml-auto text-[9px] font-black uppercase tracking-widest text-pink-400/70 bg-pink-500/10 px-1.5 py-0.5 rounded">New</span>}
                {!item.featured && location === item.path && (
                  <span className="ml-auto text-xs text-cyan-400">●</span>
                )}
              </button>
            ))}

            <div className="mx-4 my-2 h-px bg-cyan-500/20" />
            <div className="px-4 py-1.5 text-xs font-black uppercase tracking-widest text-cyan-500/50">
              More Tools
            </div>

            {MORE_NAV.map(item => (
              <button
                key={item.path}
                onClick={() => { navigate(item.path); setIsOpen(false); }}
                className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-all ${
                  location === item.path
                    ? 'bg-cyan-500/20 text-white'
                    : 'text-cyan-100/60 hover:bg-cyan-500/10 hover:text-white'
                }`}
              >
                <item.icon className={`w-4 h-4 ${location === item.path ? 'text-cyan-300' : 'text-cyan-500/40'}`} />
                <span>{item.label}</span>
                {location === item.path && (
                  <span className="ml-auto text-xs text-cyan-400">●</span>
                )}
              </button>
            ))}

            <div className="mx-4 my-2 h-px bg-cyan-500/30" />
            
            <div className="px-4 py-2 text-xs text-cyan-500/60">
              Press <kbd className="px-1.5 py-0.5 bg-cyan-500/10 rounded text-cyan-300">Esc</kbd> to close
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Floating nav button for views that don't have space for a full nav
export function FloatingNavButton() {
  const [isOpen, setIsOpen] = useState(false);
  const [, navigate] = useLocation();

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="fixed top-4 left-4 z-50 w-12 h-12 rounded-xl bg-black/80 border border-cyan-500/40 flex items-center justify-center shadow-[0_0_24px_rgba(6,182,212,0.25)] hover:scale-110 transition-transform backdrop-blur-md"
        title="Navigation Menu"
      >
        <Menu className="w-6 h-6 text-cyan-200" />
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-start justify-start p-4 bg-black/60 backdrop-blur-sm">
          <div 
            className="w-72 bg-black/90 border border-cyan-500/40 rounded-2xl py-4 shadow-[0_0_40px_rgba(6,182,212,0.25)] backdrop-blur-md astutely-panel"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-black/80 border border-cyan-500/40 flex items-center justify-center shadow-[0_0_18px_rgba(6,182,212,0.25)]">
                  <LogoMark className="w-6 h-6 text-cyan-300" />
                </div>
                <span className="text-lg font-black text-cyan-100 tracking-widest">
                  CodedSwitch
                </span>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="p-2 rounded-lg hover:bg-cyan-500/10 transition-all"
              >
                <X className="w-5 h-5 text-cyan-200/80" />
              </button>
            </div>

            <div className="px-4 py-2 text-xs font-black uppercase tracking-widest text-cyan-400/80">
              Navigate To
            </div>

            <div className="max-h-[60vh] overflow-y-auto">
              {NAV_ITEMS.map(item => (
                <button
                  key={item.path}
                  onClick={() => { navigate(item.path); setIsOpen(false); }}
                  className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-all ${
                    item.featured
                      ? 'text-pink-200 hover:bg-gradient-to-r hover:from-pink-500/10 hover:to-cyan-500/10 hover:text-white'
                      : 'text-cyan-100/80 hover:bg-cyan-500/10 hover:text-white'
                  }`}
                >
                  <item.icon className={`w-5 h-5 ${item.featured ? 'text-pink-400' : 'text-cyan-300'}`} />
                  <span>{item.label}</span>
                  {item.featured && <span className="ml-auto text-[9px] font-black uppercase tracking-widest text-pink-400/70 bg-pink-500/10 px-1.5 py-0.5 rounded">New</span>}
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1 h-full" onClick={() => setIsOpen(false)} />
        </div>
      )}
    </>
  );
}

export default GlobalNav;
