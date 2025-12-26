import OpenAI from 'openai';
import { config } from '../config';

const MIN_SUMMARY_LENGTH = 50;
const MAX_RETRIES = 2;

export class LLMService {
  private client: OpenAI;

  constructor() {
    if (!config.groq.apiKey) {
      throw new Error('GROQ_API_KEY is required');
    }
    
    this.client = new OpenAI({
      apiKey: config.groq.apiKey,
      baseURL: 'https://api.groq.com/openai/v1',
    });
  }

  /**
   * Generate summary using Groq LLM
   */
  async summarize(content: string): Promise<string> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const summary = await this.callLLM(content);
        
        if (!summary || summary.length < MIN_SUMMARY_LENGTH) {
          throw new Error('LLM returned insufficient summary');
        }

        return summary.trim();
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        console.log(`[LLM] Attempt ${attempt}/${MAX_RETRIES} failed`);

        if (attempt < MAX_RETRIES) {
          await this.delay(1000 * attempt);
        }
      }
    }

    throw lastError || new Error('LLM summarization failed');
  }

  /**
   * Call Groq LLM API
   */
  private async callLLM(content: string): Promise<string> {
    const response = await this.client.chat.completions.create({
      model: config.groq.model,
      messages: [
        {
          role: 'system',
          content: `Summarize the content concisely in 100-200 words. Focus on key points.`,
        },
        {
          role: 'user',
          content: `Summarize:\n\n${content}`,
        },
      ],
      temperature: 0.3,
      max_tokens: 400,
    });

    const summary = response.choices[0]?.message?.content;
    if (!summary) {
      throw new Error('Empty LLM response');
    }

    return summary;
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export const llmService = new LLMService();
