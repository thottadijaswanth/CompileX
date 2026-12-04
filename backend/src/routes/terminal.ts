import { Router } from 'express';
import type { ExecutionLimits } from '../types/execution.js';
import { executeRateLimiter } from '../middleware/rateLimit.js';
import {
  executeRestrictedTerminalCommand,
  TerminalExecSchema,
} from '../terminal/restrictedTerminal.js';

export function createTerminalRouter(limits: ExecutionLimits): Router {
  const router = Router();

  router.post('/exec', executeRateLimiter, async (req, res) => {
    const parsed = TerminalExecSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid terminal command payload.',
        details: parsed.error.issues.map((i) => i.message),
      });
      return;
    }

    try {
      const result = await executeRestrictedTerminalCommand(parsed.data, limits);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Terminal command failed.';
      res.status(400).json({ error: message });
    }
  });

  return router;
}
