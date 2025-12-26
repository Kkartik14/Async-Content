import { Kafka, Producer, Consumer, EachMessagePayload, logLevel } from 'kafkajs';
import { config } from '../config';

const MAX_RETRIES = 3;
const SUBSCRIPTION_RETRY_DELAY = 2000;

interface JobMessage {
  jobId: string;
  retryCount: number;
}

class KafkaClient {
  private kafka: Kafka;
  private producer: Producer | null = null;
  private consumer: Consumer | null = null;

  constructor() {
    this.kafka = new Kafka({
      clientId: 'content-summarizer',
      brokers: config.kafka.brokers,
      retry: { initialRetryTime: 300, retries: 10 },
      logLevel: logLevel.WARN,
    });
  }

  async connectProducer(): Promise<Producer> {
    if (this.producer) return this.producer;

    this.producer = this.kafka.producer({
      allowAutoTopicCreation: true,
    });

    await this.producer.connect();
    console.log('[KAFKA] Producer connected');
    return this.producer;
  }

  /**
   * Publish job to main topic
   */
  async publishJob(jobId: string, retryCount = 0): Promise<void> {
    const producer = await this.connectProducer();
    const message: JobMessage = { jobId, retryCount };
    
    await producer.send({
      topic: config.kafka.topic,
      messages: [{ key: jobId, value: JSON.stringify(message) }],
    });
    
    console.log(`[KAFKA] Published: ${jobId} (retry: ${retryCount})`);
  }

  /**
   * Send failed job to DLT after max retries
   */
  async sendToDLT(jobId: string, error: string, retryCount: number): Promise<void> {
    const producer = await this.connectProducer();
    const dltTopic = `${config.kafka.topic}.dlt`;
    
    await producer.send({
      topic: dltTopic,
      messages: [{
        key: jobId,
        value: JSON.stringify({
          jobId,
          error,
          retryCount,
          failedAt: new Date().toISOString(),
        }),
      }],
    });
    
    console.log(`[KAFKA] Sent to DLT: ${jobId} (error: ${error})`);
  }

  /**
   * Retry job with incremented count
   */
  async retryOrDLT(jobId: string, error: string, currentRetry: number): Promise<boolean> {
    if (currentRetry >= MAX_RETRIES) {
      await this.sendToDLT(jobId, error, currentRetry);
      return false; // Sent to DLT
    }
    
    await this.publishJob(jobId, currentRetry + 1);
    console.log(`[KAFKA] Retry ${currentRetry + 1}/${MAX_RETRIES}: ${jobId}`);
    return true;
  }

  async consumeJobs(handler: (jobId: string, retryCount: number) => Promise<void>): Promise<void> {
    this.consumer = this.kafka.consumer({
      groupId: config.kafka.groupId,
      sessionTimeout: 30000,
      heartbeatInterval: 3000,
    });

    await this.consumer.connect();
    console.log('[KAFKA] Consumer connected');
    for (let i = 1; i <= MAX_RETRIES; i++) {
      try {
        await this.consumer.subscribe({ topic: config.kafka.topic, fromBeginning: false });
        console.log(`[KAFKA] Subscribed: ${config.kafka.topic}`);
        break;
      } catch (error) {
        if (i === MAX_RETRIES) throw error;
        console.log(`[KAFKA] Subscribe retry ${i}/${MAX_RETRIES}...`);
        await new Promise(r => setTimeout(r, SUBSCRIPTION_RETRY_DELAY));
      }
    }

    await this.consumer.run({
      autoCommit: false,
      eachMessage: async ({ topic, partition, message }: EachMessagePayload) => {
        if (!message.value) return;

        const parsed: JobMessage = JSON.parse(message.value.toString());
        const { jobId, retryCount = 0 } = parsed;
        
        console.log(`[KAFKA] Received: ${jobId} (retry: ${retryCount})`);

        try {
          await handler(jobId, retryCount);
        } catch (error) {
          console.error(`[KAFKA] Handler error: ${jobId}`);
        }
        
        await this.consumer!.commitOffsets([
          { topic, partition, offset: (BigInt(message.offset) + 1n).toString() },
        ]);
      },
    });
  }

  async disconnect(): Promise<void> {
    await this.producer?.disconnect();
    await this.consumer?.disconnect();
    this.producer = null;
    this.consumer = null;
    console.log('[KAFKA] Disconnected');
  }
}

export const kafka = new KafkaClient();
