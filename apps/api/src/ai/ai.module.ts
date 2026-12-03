import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiRouter, FALLBACK_LLM, PRIMARY_LLM } from './ai-router';
import type { LlmProvider } from './llm-provider';
import { MockLlmProvider } from './mock-provider';
import { OpenAiProvider } from './openai-provider';

/**
 * LLM_PROVIDER chooses the primary provider: `auto` (OpenAI when OPENAI_API_KEY is set),
 * `openai`, or `mock` (offline only). The offline stand-in is always available as the
 * fallback, so AI features keep working when OpenAI fails.
 */
@Global()
@Module({
  providers: [
    {
      provide: PRIMARY_LLM,
      inject: [ConfigService],
      useFactory: (config: ConfigService): LlmProvider | null => {
        const choice = config.get<string>('LLM_PROVIDER') ?? 'auto';
        const key = config.get<string>('OPENAI_API_KEY');
        if (choice === 'openai' && !key) throw new Error('LLM_PROVIDER=openai needs OPENAI_API_KEY');
        if (choice === 'mock' || !key) {
          Logger.log('LLM provider: offline stand-in only (no OpenAI key)', 'AiModule');
          return null;
        }
        const provider = new OpenAiProvider(
          key,
          config.getOrThrow<string>('OPENAI_EMBEDDING_MODEL'),
          config.getOrThrow<string>('OPENAI_CHAT_MODEL'),
        );
        Logger.log(
          `LLM provider: openai (${provider.embeddingModel}, ${provider.chatModel}) with offline fallback`,
          'AiModule',
        );
        return provider;
      },
    },
    { provide: FALLBACK_LLM, useValue: new MockLlmProvider() },
    AiRouter,
  ],
  exports: [AiRouter],
})
export class AiModule {}
