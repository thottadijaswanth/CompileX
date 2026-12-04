import rateLimit from 'express-rate-limit';

export const executeRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: 'Too many execution requests from this client. Please wait a moment and try again.',
  },
});
