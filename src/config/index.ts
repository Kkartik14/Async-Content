import dotenv from 'dotenv';

dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    cacheTtl: parseInt(process.env.CACHE_TTL || '86400', 10),
  },
  
  kafka: {
    brokers: (process.env.KAFKA_BROKERS || 'localhost:9094').split(','),
    topic: process.env.KAFKA_TOPIC || 'summarization-jobs',
    groupId: process.env.KAFKA_GROUP_ID || 'summarizer-workers',
  },
  
  groq: {
    apiKey: process.env.GROQ_API_KEY || '',
    model: process.env.GROQ_MODEL || 'llama-3.1-70b-versatile',
  },
} as const;
