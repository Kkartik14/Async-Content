import { config } from './config';
import { prisma } from './lib/prisma';
import { kafka } from './lib/kafka';
import { redisClient } from './lib/redis';
import { jobService } from './services/job.service';
import { contentService } from './services/content.service';
import { llmService } from './services/llm.service';

const STUCK_JOB_INTERVAL = 5 * 60 * 1000;
const STUCK_JOB_TIMEOUT = 10;

/**
 * Process a job
 */
async function processJob(jobId: string, retryCount: number): Promise<void> {
  const startTime = Date.now();
  
  const job = await jobService.getJob(jobId);
  
  if (!job) {
    console.log(`[WORKER] Job not found: ${jobId}`);
    return;
  }

  if (job.status === 'completed' || job.status === 'failed') {
    console.log(`[WORKER] Job already ${job.status}: ${jobId}`);
    return;
  }

  const updated = await jobService.markProcessing(jobId);
  if (!updated) {
    console.log(`[WORKER] Job already being processed: ${jobId}`);
    return;
  }

  console.log(`[WORKER] Processing: ${jobId} (attempt ${retryCount + 1})`);

  let content: string;
  if (job.url) {
    console.log(`[WORKER] Fetching URL: ${job.url}`);
    content = await contentService.fetchUrlContent(job.url);
  } else if (job.text) {
    content = job.text;
  } else {
    throw new Error('No content');
  }

  console.log(`[WORKER] Generating summary...`);
  const summary = await llmService.summarize(content);
  
  const processingTime = Date.now() - startTime;
  await jobService.markCompleted(jobId, summary, processingTime);
  
  console.log(`[WORKER] Completed: ${jobId} (${processingTime}ms)`);
}

/**
 * Start worker
 */
async function start(): Promise<void> {
  console.log('[WORKER] Starting...');
  console.log(`[WORKER] Topic: ${config.kafka.topic}`);

  try {
    await prisma.$connect();
    console.log('[WORKER] Database connected');

    await redisClient.getClient();
    console.log('[WORKER] Redis connected');
    await jobService.resetStuckJobs(STUCK_JOB_TIMEOUT);
    setInterval(() => {
      jobService.resetStuckJobs(STUCK_JOB_TIMEOUT).catch(console.error);
    }, STUCK_JOB_INTERVAL);
    await kafka.consumeJobs(async (jobId: string, retryCount: number) => {
      try {
        await processJob(jobId, retryCount);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        console.error(`[WORKER] Failed: ${jobId} - ${message}`);
        
        const willRetry = await kafka.retryOrDLT(jobId, message, retryCount);
        
        if (!willRetry) {
          await jobService.markFailed(jobId, `Max retries exceeded: ${message}`);
        } else {
          await jobService.resetToQueued(jobId);
        }
      }
    });
    
    console.log('[WORKER] Ready');
  } catch (error) {
    console.error('[WORKER] Startup failed:', error);
    process.exit(1);
  }
}

async function shutdown(): Promise<void> {
  console.log('[WORKER] Shutting down...');
  
  try {
    await Promise.all([
      prisma.$disconnect(),
      kafka.disconnect(),
      redisClient.disconnect(),
    ]);
    console.log('[WORKER] Stopped');
    process.exit(0);
  } catch (error) {
    console.error('[WORKER] Shutdown error:', error);
    process.exit(1);
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start();
