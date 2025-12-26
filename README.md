# Async Content Summarizer

Backend service that accepts URLs or text, processes them asynchronously, and returns AI-generated summaries.

## Tech Stack

| Component | Technology |
|-----------|------------|
| API | Express.js + TypeScript |
| Database | PostgreSQL + Prisma |
| Queue | Apache Kafka |
| Cache | Redis |
| LLM | Groq |

## Setup

### Step 1

```bash
# Set your Groq API key (or in .env)
export GROQ_API_KEY=your_key_here

# Start everything
docker compose up -d --build

# Run database migrations
docker compose exec api npx prisma db push
```

## API Endpoints

Base URL: `/api/v1`

### POST /api/v1/submit

Submit content for summarization.

```bash
curl -X POST http://localhost:3000/api/v1/submit \
  -H "Content-Type: application/json" \
  -d '{"text": "Your content here..."}'
```

### GET /api/v1/status/:id

Check job status.

```bash
curl http://localhost:3000/api/v1/status/<job_id>
```

Status: `queued` | `processing` | `completed` | `failed`

### GET /api/v1/result/:id

Get summary result.

```bash
curl http://localhost:3000/api/v1/result/<job_id>
```

### GET /health

Health check.

## Testing

```bash
# Demo flow
./scripts/demo.sh

# Load tests
./scripts/load-test.sh 10 50
```