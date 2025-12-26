import { JobStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { kafka } from '../lib/kafka';
import { cacheService } from './cache.service';

interface CreateJobInput {
  url?: string;
  text?: string;
}

interface CreateJobResult {
  jobId: string;
  status: string;
  cached: boolean;
  summary?: string;
}

interface JobStatusResult {
  jobId: string;
  status: JobStatus;
  createdAt: Date;
}

interface JobResult {
  jobId: string;
  status: JobStatus;
  originalUrl: string | null;
  originalText: string | null;
  summary: string | null;
  cached: boolean;
  processingTimeMs: number | null;
  errorMessage: string | null;
  createdAt: Date;
}

export class JobService {
  /**
   * Create a new summarization job
   */
  async createJob(input: CreateJobInput): Promise<CreateJobResult> {
    const content = input.url || input.text;
    if (!content) {
      throw new Error('Content is required');
    }

    const contentHash = cacheService.generateContentHash(content);

    // Check cache first
    const cached = await cacheService.getCachedSummary(contentHash);
    if (cached) {
      return {
        jobId: cached.jobId,
        status: 'completed',
        cached: true,
        summary: cached.summary,
      };
    }

    // Check DB for completed job
    const existingJob = await this.findCompletedJob(contentHash);
    if (existingJob) {
      await cacheService.cacheSummary(
        contentHash,
        existingJob.summary!,
        existingJob.id,
        existingJob.processingTimeMs || 0
      );
      return {
        jobId: existingJob.id,
        status: 'completed',
        cached: true,
        summary: existingJob.summary!,
      };
    }

    // Check for pending job (deduplication)
    const pendingJob = await this.findPendingJob(contentHash);
    if (pendingJob) {
      return {
        jobId: pendingJob.id,
        status: pendingJob.status,
        cached: false,
      };
    }

    // Create new job
    const job = await prisma.job.create({
      data: {
        url: input.url,
        text: input.text,
        contentHash,
        status: 'queued',
      },
    });

    await kafka.publishJob(job.id);

    return {
      jobId: job.id,
      status: job.status,
      cached: false,
    };
  }

  /**
   * Get job status
   */
  async getJobStatus(jobId: string): Promise<JobStatusResult | null> {
    const job = await prisma.job.findUnique({
      where: { id: jobId },
      select: { id: true, status: true, createdAt: true },
    });

    if (!job) return null;

    return {
      jobId: job.id,
      status: job.status,
      createdAt: job.createdAt,
    };
  }

  /**
   * Get job result
   */
  async getJobResult(jobId: string): Promise<JobResult | null> {
    const job = await prisma.job.findUnique({
      where: { id: jobId },
    });

    if (!job) return null;

    return {
      jobId: job.id,
      status: job.status,
      originalUrl: job.url,
      originalText: job.text ? this.truncateText(job.text, 100) : null,
      summary: job.summary,
      cached: false,
      processingTimeMs: job.processingTimeMs,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
    };
  }

  /**
   * Mark job as processing (idempotent)
   */
  async markProcessing(jobId: string): Promise<boolean> {
    const result = await prisma.job.updateMany({
      where: { id: jobId, status: 'queued' },
      data: { status: 'processing', updatedAt: new Date() },
    });
    return result.count > 0;
  }

  /**
   * Mark job as completed
   */
  async markCompleted(jobId: string, summary: string, processingTimeMs: number): Promise<void> {
    const job = await prisma.job.update({
      where: { id: jobId },
      data: {
        status: 'completed',
        summary,
        processingTimeMs,
        completedAt: new Date(),
      },
    });

    await cacheService.cacheSummary(job.contentHash, summary, jobId, processingTimeMs);
  }

  /**
   * Mark job as failed
   */
  async markFailed(jobId: string, errorMessage: string): Promise<void> {
    await prisma.job.update({
      where: { id: jobId },
      data: {
        status: 'failed',
        errorMessage,
        completedAt: new Date(),
      },
    });
  }

  /**
   * Reset job to queued for retry
   */
  async resetToQueued(jobId: string): Promise<void> {
    await prisma.job.update({
      where: { id: jobId },
      data: {
        status: 'queued',
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Get job by ID
   */
  async getJob(jobId: string) {
    return prisma.job.findUnique({ where: { id: jobId } });
  }

  /**
   * Reset stuck jobs
   */
  async resetStuckJobs(timeoutMinutes: number = 10): Promise<number> {
    const threshold = new Date(Date.now() - timeoutMinutes * 60 * 1000);

    const result = await prisma.job.updateMany({
      where: {
        status: 'processing',
        updatedAt: { lt: threshold },
      },
      data: {
        status: 'failed',
        errorMessage: `Timed out after ${timeoutMinutes} minutes`,
        completedAt: new Date(),
      },
    });

    if (result.count > 0) {
      console.log(`[JOB] Reset ${result.count} stuck jobs`);
    }

    return result.count;
  }

  // Private helpers
  private async findCompletedJob(contentHash: string) {
    return prisma.job.findFirst({
      where: { contentHash, status: 'completed' },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async findPendingJob(contentHash: string) {
    return prisma.job.findFirst({
      where: {
        contentHash,
        status: { in: ['queued', 'processing'] },
      },
    });
  }

  private truncateText(text: string, maxLength: number): string {
    return text.length > maxLength ? text.substring(0, maxLength) + '...' : text;
  }
}

export const jobService = new JobService();
