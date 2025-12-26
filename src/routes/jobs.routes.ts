import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { jobService } from '../services/job.service';

const router = Router();

const MIN_TEXT_LENGTH = 100;
const MAX_TEXT_LENGTH = 50000;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const submitSchema = z.object({
  url: z.string().url().optional(),
  text: z.string().min(MIN_TEXT_LENGTH).max(MAX_TEXT_LENGTH).optional(),
}).refine(
  (data) => Boolean(data.url) !== Boolean(data.text),
  { message: 'Provide either url OR text, not both or neither' }
);

function isValidUuid(id: string): boolean {
  return UUID_REGEX.test(id);
}

function formatError(message: string, details?: string[]) {
  if (details) {
    return { error: message, details };
  }
  return { error: message };
}

/**
 * POST /submit
 */
router.post('/submit', async (req: Request, res: Response) => {
  try {
    const validation = submitSchema.safeParse(req.body);
    
    if (!validation.success) {
      return res.status(400).json(formatError(
        'Validation failed',
        validation.error.errors.map(e => e.message)
      ));
    }

    const { url, text } = validation.data;
    const result = await jobService.createJob({ url, text });

    const statusCode = result.cached ? 200 : 202;
    
    return res.status(statusCode).json({
      job_id: result.jobId,
      status: result.status,
      cached: result.cached,
      ...(result.summary && { summary: result.summary }),
    });
  } catch (error) {
    console.error('[API] Submit error:', error);
    return res.status(500).json(formatError('Failed to submit job'));
  }
});

/**
 * GET /status/:id
 */
router.get('/status/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json(formatError('Invalid job ID format'));
    }

    const status = await jobService.getJobStatus(id);

    if (!status) {
      return res.status(404).json(formatError('Job not found'));
    }

    return res.json({
      job_id: status.jobId,
      status: status.status,
      created_at: status.createdAt.toISOString(),
    });
  } catch (error) {
    console.error('[API] Status error:', error);
    return res.status(500).json(formatError('Failed to get status'));
  }
});

/**
 * GET /result/:id
 */
router.get('/result/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json(formatError('Invalid job ID format'));
    }

    const result = await jobService.getJobResult(id);

    if (!result) {
      return res.status(404).json(formatError('Job not found'));
    }

    if (result.status === 'queued' || result.status === 'processing') {
      return res.status(202).json({
        job_id: result.jobId,
        status: result.status,
        message: 'Job is still processing',
      });
    }

    if (result.status === 'failed') {
      return res.status(422).json({
        job_id: result.jobId,
        status: result.status,
        error: result.errorMessage || 'Processing failed',
      });
    }

    return res.json({
      job_id: result.jobId,
      original_url: result.originalUrl,
      original_text: result.originalText,
      summary: result.summary,
      cached: result.cached,
      processing_time_ms: result.processingTimeMs,
    });
  } catch (error) {
    console.error('[API] Result error:', error);
    return res.status(500).json(formatError('Failed to get result'));
  }
});

export default router;
