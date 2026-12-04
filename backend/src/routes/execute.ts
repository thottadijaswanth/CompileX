import { Router } from 'express';
import type { BatchRunner } from '../types/execution.js';
import { ExecuteRequestSchema } from '../security/validation.js';
import { executeRateLimiter } from '../middleware/rateLimit.js';

export function createExecuteRouter(batchRunner: BatchRunner): Router {
  const router = Router();

  router.post('/', executeRateLimiter, async (req, res) => {
    const parsed = ExecuteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid execution request payload.',
        details: parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
      });
      return;
    }

    try {
      const result = await batchRunner.executeBatch(parsed.data);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Execution failed.';
      res.status(400).json({ error: message });
    }
  });

  return router;
}
