// server/services/localAI.ts
// Local AI service using Ollama for free, fast, private AI generation

interface OllamaRequest {
  model: string;
  prompt: string;
  format?: string;
  stream?: boolean;
  options?: {
    temperature?: number;
    top_p?: number;
    top_k?: number;
  };
}

interface OllamaResponse {
  model: string;
  created_at: string;
  response: string;
  done: boolean;
}

/**
 * THE default Ollama model. Every caller must resolve OLLAMA_MODEL through this —
 * it was previously guessed independently in three places (localAI 'llama3.2:3b',
 * grok.ts 'llama3.1:8b', docker-entrypoint.sh 'llama3.1:8b') plus a hand-edited
 * 'codellama:7b' in the Railway start command. Whenever OLLAMA_MODEL was unset the
 * server pulled one model and the app asked for another, so Ollama answered "model
 * not found" even when the service was healthy and reachable.
 *
 * 3b, not 7b/8b, is a deliberate choice recorded in Dockerfile.ollama: "llama3.2:3b
 * (2GB Q4) — safe within 8GB RAM". It also has to answer a JSON consult inside
 * conductorBrain's shared 12s deadline (client aborts at 15s), and the 8B measured
 * 9.7s cold on the Railway CPU service — slow enough that hanging up made Ollama
 * abort its own model load, so it could never warm up. codellama is tuned for
 * source code, not musical decisions.
 * (This comment previously cited a 6s budget and an 8s client abort. Both were
 * raised; a stale number here is how the next person mis-sizes a model.)
 */
export const OLLAMA_DEFAULT_MODEL = process.env.OLLAMA_MODEL?.trim() || 'llama3.2:3b';

export class LocalAIService {
  private baseUrl: string;
  private defaultModel: string;
  private isAvailable: boolean | null = null;
  private lastAvailabilityCheckAt = 0;
  private readonly availabilityRetryMs = 10_000;

  constructor(
    baseUrl: string = process.env.OLLAMA_BASE_URL?.trim() || '',
    defaultModel: string = OLLAMA_DEFAULT_MODEL,
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.defaultModel = defaultModel;
  }

  /**
   * Check if Ollama is running and available
   */
  async checkAvailability(): Promise<boolean> {
    this.lastAvailabilityCheckAt = Date.now();
    // Nobody set one up, so there is nothing to look for (it left Railway in December 2026).
    if (!this.baseUrl) {
      this.isAvailable = false;
      return false;
    }
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(2000) // 2 second timeout
      });
      
      if (response.ok) {
        const data = await response.json();
        this.isAvailable = true;
        console.log('═══════════════════════════════════════════════════════');
        console.log('✅ Local AI (Ollama) is available');
        console.log(`📦 Models: ${data.models?.map((m: any) => m.name).join(', ') || 'none'}`);
        console.log(`🔗 URL: ${this.baseUrl}`);
        console.log(`🎯 Astutely will use ${this.defaultModel} (Local) first, Grok-3 (Cloud) as fallback`);
        console.log('═══════════════════════════════════════════════════════');
        return true;
      }
      
      this.isAvailable = false;
      return false;
    } catch (error) {
      this.isAvailable = false;
      console.log('═══════════════════════════════════════════════════════');
      console.log(`⚠️ Local AI model ${this.defaultModel} not available`);
      console.log('🔄 Astutely will use Grok-3 (Cloud) only');
      console.log('═══════════════════════════════════════════════════════');
      return false;
    }
  }

  /**
   * Generate completion using local model
   */
  async generate(
    prompt: string,
    options: {
      model?: string;
      format?: 'json';
      temperature?: number;
      maxRetries?: number;
    } = {}
  ): Promise<string> {
    const model = options.model || this.defaultModel;
    const maxRetries = options.maxRetries || 2;

    // Recovery-aware availability gate: if previously marked unavailable but the
    // 10s retry window has elapsed, re-check before giving up. Mirrors chat().
    const stale = Date.now() - this.lastAvailabilityCheckAt > this.availabilityRetryMs;
    if (this.isAvailable === null || (this.isAvailable === false && stale)) {
      await this.checkAvailability();
    }

    if (this.isAvailable === false) {
      throw new Error('Local AI not available');
    }

    let lastError: Error | null = null;
    
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(`🖥️ Local AI: Generating with ${model} (attempt ${attempt}/${maxRetries})`);
        
        const requestBody: OllamaRequest = {
          model,
          prompt,
          stream: false,
          options: {
            temperature: options.temperature || 0.8,
          }
        };

        if (options.format === 'json') {
          requestBody.format = 'json';
        }

        const response = await fetch(`${this.baseUrl}/api/generate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(30000) // 30 second timeout
        });

        if (!response.ok) {
          throw new Error(`Ollama API error: ${response.status} ${response.statusText}`);
        }

        const data: OllamaResponse = await response.json();
        
        if (!data.response) {
          throw new Error('Empty response from Ollama');
        }

        console.log(`✅ Local AI: Generated ${data.response.length} characters`);
        return data.response;

      } catch (error) {
        lastError = error as Error;
        console.warn(`⚠️ Local AI attempt ${attempt} failed:`, error);
        
        if (attempt < maxRetries) {
          // Wait before retry (exponential backoff)
          await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
        }
      }
    }

    // All retries failed
    this.isAvailable = false;
    throw new Error(`Local AI failed after ${maxRetries} attempts: ${lastError?.message}`);
  }

  /**
   * Generate with chat format using Ollama's native chat API
   */
  async chat(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    options: {
      model?: string;
      format?: 'json';
      temperature?: number;
      /** Per-call abort budget. The 45s default fits offline seats (Composer);
       *  live seats (Conductor consult) must pass something the client-side
       *  section-boundary window can absorb. */
      timeoutMs?: number;
    } = {}
  ): Promise<string> {
    const model = options.model || this.defaultModel;
    
    // Check availability if not already checked
    if (this.isAvailable === null) {
      await this.checkAvailability();
    }
    
    if (this.isAvailable === false) {
      const staleCheck = Date.now() - this.lastAvailabilityCheckAt > this.availabilityRetryMs;
      if (!staleCheck || !(await this.checkAvailability())) {
        throw new Error(`Local AI not available at ${this.baseUrl}`);
      }
    }

    try {
      console.log(`🖥️ Local AI: Chat with ${model}`);
      
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages,
          stream: false,
          // `format: 'json'` makes Ollama enforce JSON output at the
          // sampler level — eliminates markdown fences and stray prose.
          // Composer (server/services/composer.ts) relies on this for
          // ArrangementPlan generation.
          ...(options.format ? { format: options.format } : {}),
          options: {
            temperature: options.temperature || 0.7,
          }
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 45000)
      });

      if (!response.ok) {
        throw new Error(`Ollama chat API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      const content = data.message?.content || '';
      
      if (!content) {
        throw new Error('Empty response from Ollama chat');
      }

      console.log(`✅ Local AI: Chat response ${content.length} characters`);
      return content;

    } catch (error) {
      console.warn('⚠️ Local AI chat failed:', error);
      this.isAvailable = false;
      this.lastAvailabilityCheckAt = Date.now();
      throw error;
    }
  }

  /**
   * List available models
   */
  async listModels(): Promise<string[]> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`);
      if (!response.ok) {
        return [];
      }
      
      const data = await response.json();
      return data.models?.map((m: any) => m.name) || [];
    } catch (error) {
      console.error('Failed to list models:', error);
      return [];
    }
  }

  /**
   * Pull/download a model
   */
  async pullModel(modelName: string): Promise<void> {
    console.log(`📦 Downloading model: ${modelName}`);
    
    const response = await fetch(`${this.baseUrl}/api/pull`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: modelName })
    });

    if (!response.ok) {
      throw new Error(`Failed to pull model: ${response.statusText}`);
    }

    console.log(`✅ Model ${modelName} downloaded`);
  }

  /**
   * Get model info
   */
  async getModelInfo(modelName: string): Promise<any> {
    try {
      const response = await fetch(`${this.baseUrl}/api/show`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: modelName })
      });

      if (!response.ok) {
        return null;
      }

      return await response.json();
    } catch (error) {
      return null;
    }
  }
}

// Export singleton instance
export const localAI = new LocalAIService();

// Export helper function for easy integration
export async function makeLocalAICall(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  options: {
    format?: 'json';
    temperature?: number;
  } = {}
): Promise<{ choices: Array<{ message: { content: string } }> }> {
  const content = await localAI.chat(messages, {
    format: options.format === 'json' ? 'json' : undefined,
    temperature: options.temperature
  });

  // Return in OpenAI-compatible format
  return {
    choices: [
      {
        message: {
          content
        }
      }
    ]
  };
}
