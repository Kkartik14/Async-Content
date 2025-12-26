import express from 'express';
import cors from 'cors';
import { config } from './config';
import { prisma } from './lib/prisma';
import { kafka } from './lib/kafka';
import { redisClient } from './lib/redis';
import jobsRoutes from './routes/jobs.routes';

const app = express();

app.use(cors());
app.use(express.json({ limit: '100kb' }));

app.get('/health', (_req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    version: 'v1',
  });
});

app.use('/api/v1', jobsRoutes);

app.use('/', jobsRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[API] Error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

async function shutdown(): Promise<void> {
  console.log('[API] Shutting down...');
  
  try {
    await Promise.all([
      prisma.$disconnect(),
      kafka.disconnect(),
      redisClient.disconnect(),
    ]);
    console.log('[API] Connections closed');
    process.exit(0);
  } catch (error) {
    console.error('[API] Shutdown error:', error);
    process.exit(1);
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function start(): Promise<void> {
  try {
    await prisma.$connect();
    console.log('[API] Database connected');

    await kafka.connectProducer();
    await redisClient.getClient();

    app.listen(config.port, () => {
      console.log(`[API] Server running on http://localhost:${config.port}`);
      console.log('[API] Routes:');
      console.log('  POST /api/v1/submit     - Submit content');
      console.log('  GET  /api/v1/status/:id - Check status');
      console.log('  GET  /api/v1/result/:id - Get result');
      console.log('  GET  /health            - Health check');
    });
  } catch (error) {
    console.error('[API] Startup failed:', error);
    process.exit(1);
  }
}

start();
