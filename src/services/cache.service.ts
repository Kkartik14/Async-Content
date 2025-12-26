import crypto from 'crypto';
import { redisClient } from '../lib/redis';
import { config } from '../config';

interface CachedSummary {
  summary: string;
  jobId: string;
  processingTimeMs: number;
}

const CACHE_PREFIX = 'summary:';

export class CacheService {
  generateContentHash(content: string): string {
    const normalized = this.normalizeContent(content);
    return crypto.createHash('sha256').update(normalized).digest('hex');
  }

  /**
   * Get cached summary
   */
  async getCachedSummary(contentHash: string): Promise<CachedSummary | null> {
    try {
      const redis = await redisClient.getClient();
      const cached = await redis.get(`${CACHE_PREFIX}${contentHash}`);
      
      if (cached) {
        console.log(`[CACHE] Hit: ${contentHash.substring(0, 8)}...`);
        return JSON.parse(cached);
      }
      
      return null;
    } catch (error) {
      console.error('[CACHE] Get error:', error);
      return null;
    }
  }

  /**
   * Cache a summary
   */
  async cacheSummary(
    contentHash: string,
    summary: string,
    jobId: string,
    processingTimeMs: number
  ): Promise<void> {
    try {
      const redis = await redisClient.getClient();
      const data: CachedSummary = { summary, jobId, processingTimeMs };
      
      await redis.setex(
        `${CACHE_PREFIX}${contentHash}`,
        config.redis.cacheTtl,
        JSON.stringify(data)
      );
      
      console.log(`[CACHE] Stored: ${contentHash.substring(0, 8)}...`);
    } catch (error) {
      console.error('[CACHE] Set error:', error);
    }
  }

  /**
   * Normalize content for consistent hashing
   */
  private normalizeContent(content: string): string {
    return content
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }
}

export const cacheService = new CacheService();
