import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { corsOrigins, env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { adminRouter } from './modules/admin/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { avatarsRouter, myAvatarRouter } from './modules/avatars/routes.js';
import { chatRouter } from './modules/chat/routes.js';
import { chartingRouter, cyclesRouter, observationsRouter } from './modules/observations/routes.js';
import { internalRouter, pushRouter, remindersRouter } from './modules/reminders/routes.js';
import { coupleRouter } from './modules/couples/routes.js';
import { consentRouter } from './modules/consent/routes.js';
import { appointmentsRouter, calendarRouter } from './modules/appointments/routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: corsOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use('/api/auth/me/avatar', myAvatarRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/avatars', avatarsRouter);
  app.use('/api/observations', observationsRouter);
  app.use('/api/cycles', cyclesRouter);
  app.use('/api/charting', chartingRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/couple', coupleRouter);
  app.use('/api/consent', consentRouter);
  app.use('/api/appointments', appointmentsRouter);
  app.use('/api/calendar', calendarRouter);
  app.use('/api/push', pushRouter);
  app.use('/api/reminders', remindersRouter);
  app.use('/api/internal', internalRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
