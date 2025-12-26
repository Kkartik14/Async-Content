import Redis from 'ioredis';
import { config } from '../config';

class RedisClient {
  private client: Redis | null = null;
  private isConnecting = false;

  async getClient(): Promise<Redis> {
    if (this.client) {
      return this.client;
    }

    if (this.isConnecting) {
      await new Promise(resolve => setTimeout(resolve, 100));
      return this.getClient();
    }

    this.isConnecting = true;

    try {
      this.client = new Redis(config.redis.url, {
        maxRetriesPerRequest: 3,
        lazyConnect: true,
      });

      await this.client.connect();
      console.log('[REDIS] Connected');
      
      this.client.on('error', (err) => {
        console.error('[REDIS] Error:', err);
      });

      return this.client;
    } finally {
      this.isConnecting = false;
    }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.quit();
      this.client = null;
      console.log('[REDIS] Disconnected');
    }
  }
}

export const redisClient = new RedisClient();
