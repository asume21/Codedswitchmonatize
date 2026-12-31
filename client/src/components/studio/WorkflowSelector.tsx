import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Sliders, Brain, Piano, Maximize2, GraduationCap, Upload, BookOpen, Drum, Wand2 } from 'lucide-react';

export interface WorkflowPreset {
  id: 'song-analyzer' | 'beginner' | 'mixing' | 'ai' | 'composition' | 'immersive' | 'lyrics-focus' | 'pro-beatmaker' | 'ai-song-production' | 'hybrid-workflow';
  name: string;
  description: string;
  icon: typeof Sliders;
  color: string;
  preview: string;
}

const workflows: WorkflowPreset[] = [
  {
    id: 'song-analyzer',
    name: '🎵 Song Uploader & Analyzer',
    description: 'Upload a song you already have and see how it is built',
    icon: Upload,
    color: 'text-cyan-500',
    preview: 'BPM, key and structure'
  },
  {
    id: 'beginner',
    name: 'New Here',
    description: 'The timeline, with Astutely open to answer questions',
    icon: GraduationCap,
    color: 'text-green-500',
    preview: 'Timeline + Astutely chat'
  },
  {
    id: 'mixing',
    name: 'Mixing Console',
    description: 'Levels, effects and master for every track',
    icon: Sliders,
    color: 'text-blue-500',
    preview: 'Mixer'
  },
  {
    id: 'ai',
    name: 'AI-Assisted',
    description: 'The AI tools, all in one place',
    icon: Brain,
    color: 'text-purple-500',
    preview: 'Some of these use credits'
  },
  {
    id: 'composition',
    name: 'Composition',
    description: 'Write melodies in the piano roll',
    icon: Piano,
    color: 'text-orange-500',
    preview: 'Piano roll + instruments'
  },
  {
    id: 'pro-beatmaker',
    name: '🥁 Pro Beatmaker',
    description: 'Program drums, basslines and loops',
    icon: Drum,
    color: 'text-yellow-500',
    preview: 'Beat Lab'
  },
  {
    id: 'ai-song-production',
    name: '🎛️ Start From an AI Beat',
    description: 'Describe a beat, then build your song on it',
    icon: Wand2,
    color: 'text-indigo-500',
    preview: 'The AI beat uses credits'
  },
  {
    id: 'hybrid-workflow',
    name: '🧠 Hybrid Workflow',
    description: 'Build by hand, with Astutely beside you',
    icon: Brain,
    color: 'text-teal-500',
    preview: 'Timeline + instruments + Astutely chat'
  },
  {
    id: 'immersive',
    name: 'Immersive Mode',
    description: 'The timeline, full screen',
    icon: Maximize2,
    color: 'text-red-500',
    preview: 'Press F11 to leave'
  },
  {
    id: 'lyrics-focus',
    name: 'Lyrics Focus',
    description: 'Just the words, on a page of their own',
    icon: BookOpen,
    color: 'text-pink-500',
    preview: 'Lyrics'
  }
];

interface WorkflowSelectorProps {
  onSelectWorkflow: (workflowId: WorkflowPreset['id']) => void;
  onSkip?: () => void;
}

export default function WorkflowSelector({ onSelectWorkflow, onSkip }: WorkflowSelectorProps) {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-background">
      <div className="max-w-5xl w-full space-y-8">
        {/* Header */}
        <div className="text-center space-y-3">
          <h1 className="text-4xl font-bold" data-testid="text-workflow-title">
            What are you working on today?
          </h1>
          <p className="text-lg text-muted-foreground" data-testid="text-workflow-subtitle">
            Choose a workflow optimized for your task
          </p>
        </div>

        {/* Workflow Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {workflows.map((workflow) => {
            const Icon = workflow.icon;
            return (
              <Card
                key={workflow.id}
                className="hover-elevate cursor-pointer transition-all"
                onClick={() => onSelectWorkflow(workflow.id)}
                data-testid={`card-workflow-${workflow.id}`}
              >
                <CardHeader className="space-y-3">
                  <div className="flex items-center gap-3">
                    <div className={`${workflow.color}`}>
                      <Icon className="w-6 h-6" />
                    </div>
                    <CardTitle className="text-lg">{workflow.name}</CardTitle>
                  </div>
                  <CardDescription>{workflow.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="text-xs text-muted-foreground">{workflow.preview}</p>
                </CardContent>
              </Card>
            );
          })}

          {/* Custom Layout Option */}
          <Card
            className="hover-elevate cursor-pointer transition-all border-dashed"
            onClick={() => onSkip?.()}
            data-testid="card-workflow-custom"
          >
            <CardHeader className="space-y-3">
              <CardTitle className="text-lg">Custom Layout</CardTitle>
              <CardDescription>
                Start with the default layout and customize later
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">
                Access Design Playground anytime
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Skip Button */}
        {onSkip && (
          <div className="flex justify-center">
            <Button
              variant="ghost"
              onClick={onSkip}
              data-testid="button-skip-workflow"
            >
              Skip for now
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
