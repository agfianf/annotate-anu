# Quality Metrics Workflow

> Background processing system for computing image quality metrics with real-time progress tracking.

**Implementation Status**: ✅ COMPLETE (2026-01-02)

## Table of Contents

- [Overview](#overview)
- [Implementation Status](#implementation-status)
- [Problem Statement](#problem-statement)
- [Architecture](#architecture)
- [Database Schema](#database-schema)
- [API Endpoints](#api-endpoints)
- [Frontend Components](#frontend-components)
- [Workflow Diagrams](#workflow-diagrams)
- [Implementation Details](#implementation-details)
- [Testing](#testing)

---

## Overview

The Quality Metrics Workflow provides automated computation of image quality metrics (sharpness, brightness, contrast, uniqueness) for datasets. It supports:

- **Automatic Processing**: Triggered on image upload
- **Manual Processing**: User-initiated from the Analytics panel
- **Real-time Progress**: polled every second, with accurate counts
- **Cancellation**: Stop running jobs at any time; what was measured is kept
- **Scalability**: Handles thousands of images via batch processing

### Key Features

| Feature | Description |
|---------|-------------|
| Background Processing | Celery workers handle computation asynchronously |
| Progress Tracking | Saved about once a second, together with the measured images |
| Accurate Counts | Server-side totals prevent display bugs |
| Job Management | Start, monitor, and cancel jobs per project |
| Auto-trigger | New uploads automatically queue for processing |

---

## Implementation Status

| Feature | Status | Notes |
|---------|--------|-------|
| Background job system | ✅ Complete | Celery task `process_quality_metrics_task` |
| Progress tracking | ✅ Complete | About once a second |
| Quality metrics computation | ✅ Complete | Sharpness, brightness, contrast, uniqueness |
| Perceptual hash duplicate detection | ✅ Complete | imagehash.phash |
| Start/Cancel job API | ✅ Complete | POST endpoints with job management |
| Progress polling API | ✅ Complete | GET endpoint with 2-second frontend polling |
| useQualityProgress hook | ✅ Complete | React Query with auto-refetch |
| Board *Images* in Explore | ✅ Complete | See [Explore gallery](explore-gallery.md#charts) |
| Filters from a chart | ✅ Complete | Every bar finds the images it counts |
| Issue detection | ✅ Complete | Auto-detects blur, brightness, contrast issues |

**Measured twice:** `laplacian_variance` is the sharpness before it is cut off at 1.00, and `pixel_histogram` has the part of all pixels in 32 steps of red, green and blue, in ten-thousandths. Images of an earlier version lack both. They count as waiting (`NOT_MEASURED` in `repositories/image_quality.py`), and a new check only adds what is missing.

---

## Problem Statement

### Original Bug: "4850 / 562 images processed"

The previous implementation had a critical display bug where `processed > total`:

```
┌─────────────────────────────────────────────────────────────────┐
│  BEFORE (Broken)                                                │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  1. Frontend estimates totalToProcess = 562 (initial pending)   │
│                                                                 │
│  2. Frontend loops: POST /compute-quality (batch of 50)         │
│     └─> Backend processes 50, returns { processed: 50 }        │
│     └─> Frontend: processedCount += 50  (accumulating)         │
│                                                                 │
│  3. Backend discovers MORE untracked images each batch          │
│     └─> Creates new pending records                             │
│     └─> Returns remaining: 500 (new images found!)             │
│                                                                 │
│  4. Loop continues... processedCount keeps growing              │
│     └─> Eventually: "4850 / 562" (processed > original total)  │
│                                                                 │
│  ROOT CAUSE: Frontend accumulates locally, backend discovers    │
│              new images, no single source of truth              │
└─────────────────────────────────────────────────────────────────┘
```

### Solution: Server-Side Job Management

```
┌─────────────────────────────────────────────────────────────────┐
│  AFTER (Fixed)                                                  │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  1. Frontend: POST /start-quality-job                           │
│     └─> Backend creates job with accurate COUNT(*) total       │
│     └─> Returns { job_id, total: 5000 }                        │
│                                                                 │
│  2. Celery worker processes batches in background               │
│     └─> Saves its progress: { processed: 250, total: 5000 }    │
│     └─> Total NEVER changes mid-job                            │
│                                                                 │
│  3. Frontend polls: GET /quality-progress (every second)        │
│     └─> Returns server-provided counts                         │
│     └─> Display: "250 / 5000" (always accurate)                │
│                                                                 │
│  SOLUTION: Single source of truth on server, frontend only     │
│            displays what server provides                        │
└─────────────────────────────────────────────────────────────────┘
```

---

## Architecture

### High-Level Architecture

```mermaid
flowchart TB
    subgraph Frontend["Frontend (React)"]
        UI[Analytics Panel]
        Hook[useQualityProgress Hook]
        Client[analytics-client.ts]
    end

    subgraph Backend["Backend (FastAPI)"]
        Router[analytics.py Router]
        Service[ImageQualityService]
        Repo[QualityJobRepository]
    end

    subgraph Workers["Background Workers"]
        Celery[Celery Worker]
        Task[process_quality_metrics_task]
    end

    subgraph Storage["Data Storage"]
        Postgres[(PostgreSQL)]
        Redis[(Redis)]
    end

    UI --> Hook
    Hook --> Client
    Client -->|HTTP| Router
    Router --> Service
    Router --> Repo
    Service --> Postgres
    Repo --> Postgres

    Router -->|Dispatch| Celery
    Celery --> Task
    Task --> Service
    Task -->|Progress of a job| Postgres
    Task -->|Progress after an upload| Redis

    Hook -->|Poll| Router
    Router -->|Read Progress| Redis
```

### Component Interaction Sequence

```mermaid
sequenceDiagram
    participant U as User
    participant F as Frontend
    participant A as API (FastAPI)
    participant C as Celery Worker
    participant DB as PostgreSQL

    U->>F: Click "Process Quality"
    F->>A: POST /start-quality-job
    A->>DB: COUNT pending images
    A->>DB: INSERT quality_job (status=pending)
    A->>C: Dispatch task (job_id, project_id)
    A-->>F: { job_id, total: 5000 }

    loop Every second
        F->>A: GET /quality-progress
        A->>DB: SELECT the active quality_job
        DB-->>A: { processed: 250, total: 5000 }
        A-->>F: { processed: 250, total: 5000, status: processing }
        F->>F: Update progress bar
    end

    C->>DB: UPDATE job status = processing
    loop For each batch, about a second
        C->>DB: SELECT pending images (LIMIT 50)
        C->>C: Compute metrics (sharpness, brightness, etc.)
        C->>DB: UPDATE image_quality_metrics
        C->>DB: UPDATE job processed_count, WHERE status = processing
    end

    C->>DB: UPDATE job status = completed

    F->>A: GET /quality-progress
    A-->>F: { status: completed }
    F->>F: Stop polling, refresh stats
```

---

## Database Schema

### Entity Relationship Diagram

```mermaid
erDiagram
    projects ||--o{ quality_jobs : "has"
    projects ||--o{ project_images : "contains"
    project_images ||--|| shared_images : "references"
    shared_images ||--o| image_quality_metrics : "has"

    projects {
        int id PK
        string name
        uuid owner_id FK
        timestamp created_at
    }

    quality_jobs {
        uuid id PK
        int project_id FK
        enum status
        int total_images
        int processed_count
        int failed_count
        string celery_task_id
        timestamp started_at
        timestamp completed_at
        string error_message
        timestamp created_at
        timestamp updated_at
    }

    shared_images {
        uuid id PK
        string file_path
        int width
        int height
        bigint file_size
        timestamp created_at
    }

    image_quality_metrics {
        uuid id PK
        uuid shared_image_id FK
        float sharpness
        float brightness
        float contrast
        float uniqueness
        float red_avg
        float green_avg
        float blue_avg
        float overall_quality
        string perceptual_hash
        jsonb issues
        enum status
        string error_message
        timestamp computed_at
        timestamp created_at
        timestamp updated_at
    }
```

### Table Definitions

#### `quality_jobs` - Job Tracking Table

```sql
CREATE TABLE quality_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    status quality_job_status NOT NULL DEFAULT 'pending',
    total_images INTEGER NOT NULL DEFAULT 0,
    processed_count INTEGER NOT NULL DEFAULT 0,
    failed_count INTEGER NOT NULL DEFAULT 0,
    celery_task_id VARCHAR(50),
    started_at TIMESTAMP WITH TIME ZONE,
    completed_at TIMESTAMP WITH TIME ZONE,
    error_message VARCHAR(500),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX ix_quality_jobs_project_id ON quality_jobs(project_id);
CREATE INDEX ix_quality_jobs_status ON quality_jobs(status);
CREATE INDEX ix_quality_jobs_created_at ON quality_jobs(created_at);

-- Enum type
CREATE TYPE quality_job_status AS ENUM (
    'pending',
    'processing',
    'completed',
    'failed',
    'cancelled'
);
```

#### `image_quality_metrics` - Per-Image Metrics Table

```sql
CREATE TABLE image_quality_metrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shared_image_id UUID NOT NULL UNIQUE REFERENCES shared_images(id) ON DELETE CASCADE,

    -- Quality metrics (normalized 0-1)
    sharpness FLOAT,          -- Laplacian variance cut off at 1, higher = sharper
    laplacian_variance FLOAT, -- The same before it is cut off
    pixel_histogram SMALLINT[], -- 32 steps each of red, green and blue, in ten-thousandths of the pixels
    brightness FLOAT,         -- Mean pixel intensity, 0.3-0.7 optimal
    contrast FLOAT,           -- Std dev of pixels, higher = more contrast
    uniqueness FLOAT,         -- 1 - max similarity, 1 = unique

    -- RGB channel averages
    red_avg FLOAT,
    green_avg FLOAT,
    blue_avg FLOAT,

    -- Composite score
    overall_quality FLOAT,    -- Weighted average of individual metrics

    -- Duplicate detection
    perceptual_hash VARCHAR(64),  -- pHash for similarity comparison

    -- Detected issues
    issues JSONB DEFAULT '[]',    -- Array: blur, low_brightness, duplicate, etc.

    -- Processing status
    status quality_status NOT NULL DEFAULT 'pending',
    error_message VARCHAR(500),
    computed_at TIMESTAMP WITH TIME ZONE,

    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Indexes for filtering and querying
CREATE UNIQUE INDEX ix_image_quality_metrics_shared_image_id ON image_quality_metrics(shared_image_id);
CREATE INDEX ix_image_quality_metrics_status ON image_quality_metrics(status);
CREATE INDEX ix_image_quality_metrics_overall_quality ON image_quality_metrics(overall_quality);
CREATE INDEX ix_image_quality_metrics_sharpness ON image_quality_metrics(sharpness);
CREATE INDEX ix_image_quality_metrics_uniqueness ON image_quality_metrics(uniqueness);
CREATE INDEX ix_image_quality_metrics_perceptual_hash ON image_quality_metrics(perceptual_hash);

-- Enum type
CREATE TYPE quality_status AS ENUM (
    'pending',
    'processing',
    'completed',
    'failed'
);
```

### Where the progress is

A job that somebody started keeps its progress in its row of `quality_jobs`: `processed_count`, `failed_count`, and `updated_at` as its sign of life. The worker writes it after about a second and the image that was begun by then, in the same rhythm in which it commits the measured images.

The check after an upload has no row. It reports to the Redis hash `quality:progress:{project_id}` (`total`, `processed`, `failed`, `status`, `started_at`), which is deleted at the end and expires two minutes after its last update when the worker died.

---

## API Endpoints

### Start Quality Job

```http
POST /api/v1/projects/{project_id}/analytics/start-quality-job
```

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| batch_size | int | 50 | Images per batch |

**Response:**
```json
{
    "success": true,
    "message": "Quality processing job started",
    "data": {
        "job_id": "550e8400-e29b-41d4-a716-446655440000",
        "total_images": 5000,
        "status": "pending",
        "message": "Job started, processing 5000 images"
    }
}
```

### Get Quality Progress

```http
GET /api/v1/projects/{project_id}/analytics/quality-progress
```

**Response:**
```json
{
    "success": true,
    "message": "Quality progress retrieved",
    "data": {
        "job_id": "550e8400-e29b-41d4-a716-446655440000",
        "total": 5000,
        "processed": 2350,
        "failed": 12,
        "remaining": 2638,
        "status": "processing",
        "progress_pct": 47.2,
        "started_at": "2026-01-02T10:00:00Z",
        "is_stalled": false
    }
}
```

**Status Values:**
| Status | Description |
|--------|-------------|
| `idle` | No active job |
| `pending` | Job created, waiting for worker |
| `processing` | Worker is processing batches |
| `completed` | All images processed |
| `failed` | Job failed with error |
| `cancelled` | User cancelled the job, or a new job replaced it after it stalled |

`is_stalled` is true when an active job showed no sign of life for a minute (`STALLED_AFTER` in `services/quality_job.py`): its worker is gone, or it never got one. Starting a job then replaces it.

### Cancel Quality Job

```http
POST /api/v1/projects/{project_id}/analytics/cancel-quality-job
```

**Response:**
```json
{
    "success": true,
    "message": "Quality job cancelled",
    "data": {
        "cancelled": true,
        "message": "Job cancelled successfully"
    }
}
```

---

## Frontend Components

### useQualityProgress Hook

Location: `apps/web/src/hooks/useQualityProgress.ts`

```typescript
interface UseQualityProgressOptions {
  projectId: string;
  enabled?: boolean;
}

interface UseQualityProgressReturn {
  // Progress data
  progress: QualityProgressResponse | undefined;
  isLoading: boolean;
  isFetching: boolean;
  error: Error | null;
  refetch: () => void;

  // Derived state
  isProcessing: boolean;  // status === 'processing' || 'pending'
  isComplete: boolean;    // status === 'completed'
  isFailed: boolean;      // status === 'failed'
  isCancelled: boolean;   // status === 'cancelled'
  isIdle: boolean;        // status === 'idle' || no progress

  // Job actions
  startJob: (batchSize?: number) => void;
  startJobAsync: (batchSize?: number) => Promise<StartQualityJobResponse>;
  isStarting: boolean;
  startError: Error | null;

  cancelJob: () => void;
  cancelJobAsync: () => Promise<CancelQualityJobResponse>;
  isCancelling: boolean;
  cancelError: Error | null;

  // Convenience accessors
  processed: number;
  failed: number;
  total: number;
  remaining: number;
  progressPct: number;
  status: string;
  jobId: string | null;
  startedAt: string | null;
}
```

**Usage Example:**

```tsx
function QualityPanel({ projectId }: { projectId: string }) {
  const {
    isProcessing,
    processed,
    total,
    progressPct,
    startJob,
    cancelJob,
    isCancelling,
  } = useQualityProgress({ projectId });

  return (
    <div>
      {isProcessing ? (
        <div>
          <ProgressBar value={progressPct} />
          <span>{processed} / {total} images</span>
          <button onClick={() => cancelJob()} disabled={isCancelling}>
            {isCancelling ? 'Cancelling...' : 'Cancel'}
          </button>
        </div>
      ) : (
        <button onClick={() => startJob(50)}>
          Process Quality Metrics
        </button>
      )}
    </div>
  );
}
```

### Analytics Client

Location: `apps/web/src/lib/analytics-client.ts`

```typescript
export const analyticsApi = {
  // Start background quality job
  async startQualityJob(
    projectId: string,
    batchSize: number = 50
  ): Promise<StartQualityJobResponse>;

  // Poll for progress (call every 2 seconds)
  async getQualityProgress(
    projectId: string
  ): Promise<QualityProgressResponse>;

  // Cancel running job
  async cancelQualityJob(
    projectId: string
  ): Promise<CancelQualityJobResponse>;
};
```

---

## Workflow Diagrams

### Complete System Flow (ASCII)

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                       IMAGE QUALITY METRICS WORKFLOW                            │
└─────────────────────────────────────────────────────────────────────────────────┘

                              TRIGGER SOURCES
    ┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐
    │   Image Upload   │   │  Manual Trigger  │   │  (Future) Cron   │
    │  POST /images    │   │ POST /start-job  │   │   Celery Beat    │
    └────────┬─────────┘   └────────┬─────────┘   └────────┬─────────┘
             │                      │                      │
             └──────────────────────┼──────────────────────┘
                                    │
                                    ▼
    ┌─────────────────────────────────────────────────────────────────────────────┐
    │                         CELERY TASK QUEUE (Redis)                           │
    │  ┌─────────────────────────────────────────────────────────────────────┐    │
    │  │  process_quality_metrics_task(job_id, project_id, batch_size=50)    │    │
    │  └─────────────────────────────────────────────────────────────────────┘    │
    └─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
    ┌─────────────────────────────────────────────────────────────────────────────┐
    │                         CELERY WORKER PROCESSING                            │
    │                                                                             │
    │   ┌─────────────┐    ┌─────────────┐    ┌─────────────┐    ┌─────────────┐  │
    │   │ 1. COUNT    │───▶│ 2. FETCH    │───▶│ 3. COMPUTE  │───▶│ 4. UPDATE   │  │
    │   │ Total Work  │    │ Batch (50)  │    │ Metrics     │    │ Progress    │  │
    │   │ (accurate)  │    │ from DB     │    │ for ~1 s    │    │ in the row  │  │
    │   └─────────────┘    └─────────────┘    └─────────────┘    └──────┬──────┘  │
    │                                                                   │         │
    │   ┌─────────────────────────────────────────────────────────────┐ │         │
    │   │                      LOOP UNTIL DONE                        │◀┘         │
    │   │  • Look whether the job is still `processing`               │           │
    │   │  • If remaining > 0: process next batch                     │           │
    │   │  • If remaining = 0: mark job complete                      │           │
    │   │  • If somebody stopped it: end, the work is saved           │           │
    │   └─────────────────────────────────────────────────────────────┘           │
    └─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
    ┌─────────────────────────────────────────────────────────────────────────────┐
    │                         FRONTEND POLLING (1s)                               │
    │                                                                             │
    │   GET /api/v1/projects/{id}/analytics/quality-progress                      │
    │                                                                             │
    │   ┌─────────────────────────────────────────────────────────────────────┐   │
    │   │  Progress Bar:  ████████████░░░░░░░░  47% (2350/5000)               │   │
    │   │  Status: Processing... | Failed: 12 | [Cancel]                      │   │
    │   └─────────────────────────────────────────────────────────────────────┘   │
    └─────────────────────────────────────────────────────────────────────────────┘
```

### State Machine Diagram

```mermaid
stateDiagram-v2
    [*] --> idle: Initial state

    idle --> pending: POST /start-quality-job

    pending --> processing: Worker picks up task
    pending --> failed: Worker error on startup

    processing --> processing: Batch completed
    processing --> completed: All images done
    processing --> failed: Unrecoverable error
    processing --> cancelled: POST /cancel-quality-job

    completed --> idle: New job can start
    failed --> idle: New job can start
    cancelled --> idle: New job can start

    note right of processing
        About once a second:
        - measured images committed
        - quality_jobs row updated
        - Frontend polls
    end note
```

### Quality Metrics Computation Flow

```mermaid
flowchart LR
    subgraph Input
        IMG[Image File]
    end

    subgraph Preprocessing
        LOAD[Load Image<br/>Pillow]
        GRAY[Convert to<br/>Grayscale]
        RESIZE[Resize for<br/>Hash]
    end

    subgraph Metrics
        SHARP[Sharpness<br/>Laplacian Variance]
        BRIGHT[Brightness<br/>Mean Intensity]
        CONTRAST[Contrast<br/>Std Deviation]
        HASH[Perceptual Hash<br/>imagehash.phash]
    end

    subgraph Analysis
        UNIQUE[Uniqueness<br/>Compare Hashes]
        ISSUES[Detect Issues<br/>Thresholds]
        OVERALL[Overall Score<br/>Weighted Avg]
    end

    subgraph Output
        DB[(PostgreSQL)]
    end

    IMG --> LOAD --> GRAY --> SHARP
    LOAD --> BRIGHT
    LOAD --> CONTRAST
    LOAD --> RESIZE --> HASH

    SHARP --> OVERALL
    BRIGHT --> OVERALL
    BRIGHT --> ISSUES
    CONTRAST --> OVERALL
    CONTRAST --> ISSUES
    HASH --> UNIQUE
    UNIQUE --> OVERALL
    SHARP --> ISSUES

    OVERALL --> DB
    ISSUES --> DB
    HASH --> DB
```

---

## Implementation Details

### File Structure

```
apps/
├── api-core/
│   └── src/
│       └── app/
│           ├── models/
│           │   └── image_quality.py          # SQLAlchemy models
│           ├── repositories/
│           │   ├── image_quality.py          # Metrics CRUD
│           │   └── quality_job.py            # Job CRUD
│           ├── services/
│           │   └── image_quality_service.py  # Metric computation
│           ├── routers/
│           │   └── analytics.py              # API endpoints
│           ├── schemas/
│           │   └── analytics.py              # Pydantic schemas
│           └── tasks/
│               ├── main.py                   # Celery app config
│               └── quality.py                # Background task
│
└── web/
    └── src/
        ├── hooks/
        │   └── useQualityProgress.ts         # React Query hook
        ├── lib/
        │   └── analytics-client.ts           # API client
        └── components/
            └── analytics/
                └── panels/
                    └── boards/CheckStrip.tsx  # Starts the check and shows how far it is
```

### Key Design Decisions

| Decision | Rationale |
|----------|-----------|
| **Celery for background processing** | Matches existing export job pattern; proven scalability |
| **Progress in the row of the job** | One truth for progress, Stop and the sign of life |
| **Single job per project** | Prevents resource contention; simpler state management |
| **Batches end after a second** | 50 small images take less than that, one photo of 12 megapixels more |
| **1-second polling** | Responsive UI without overwhelming server |
| **Server-side totals** | Single source of truth; prevents display bugs |

### Error Handling

```python
# Celery task with retry logic
@celery_app.task(bind=True, max_retries=3, default_retry_delay=60)
def process_quality_metrics_task(self, job_id, project_id, batch_size=50):
    try:
        # ... processing logic
    except Exception as exc:
        # Update job status to failed
        # Log error details
        # Retry if retries remaining
        raise self.retry(exc=exc)
```

### Several images at once

`ImageQualityService` measures up to 8 images at a time, in threads (`IMAGES_AT_ONCE`, fewer on a machine with fewer cores). Only the measuring runs in them; the database gets the results one after the other. At most 100 megapixels are measured at the same time (`PIXELS_AT_ONCE`): eight photos of 12 megapixels, four of 24, or one larger image. That keeps the memory below 2 GB, unless a single image needs more.

- All measures but the sharpness come from how often each of the 256 values occurs, which OpenCV counts in one pass. The numbers are those of the earlier NumPy code.
- `keep_freed_memory` in `helpers/memory.py` lets the worker use the memory of one picture again for the next. Without it, half as many photos are measured in the same time.
- Celery replaces a process that needed more than 500 MB after its task (`worker_max_memory_per_child`), so that the memory is free again.
- Every upload queues a check of all waiting images of its project. A lock in Postgres lets only one of them work, and the others end at once. Before it ends, the one at work looks for images that came meanwhile. An upload that meets a check that was just stopped waits for its end and goes on itself.
- A job takes the same lock. The check after an upload hands over to a job that waits, after about a second.

369 photos, three quarters of them with 12 megapixels, take about 20 seconds on a desktop processor with 20 threads that does other work too. Most of what is left is reading the JPEG files.

### Cancellation Mechanism

*Stop* sets the job to `cancelled` and takes its task out of the queue, should it still wait there. The worker is not killed. It commits what it has measured and then updates its row with `WHERE status = 'processing'`. When that finds nothing, somebody stopped the job, and the worker ends. The images it was at are saved too.

The check after an upload has no job. *Stop* writes the time into `quality:stop:{project_id}` in Redis, and a check that began before that ends.

---

## Testing

### Manual Testing Steps

1. **Start the application**
   ```bash
   make docker-up
   ```

2. **Navigate to Analytics**
   - Go to http://localhost:5173
   - Log in and select a project
   - Click "Explore" tab → Analytics panel → "Quality" tab

3. **Test Manual Trigger**
   - Click "Process" button
   - Observe the progress moving after every image or every second
   - Verify counts are accurate (processed <= total)

4. **Test Cancellation**
   - Start a processing job
   - Click "Cancel" button
   - Verify job stops and status shows "cancelled"

5. **Test Auto-trigger (Upload)**
   - Upload new images to a project
   - Check Celery worker logs for task dispatch
   - Verify progress appears in Quality tab

### Verify Database State

```sql
-- Check job history
SELECT id, status, total_images, processed_count, failed_count,
       started_at, completed_at
FROM quality_jobs
WHERE project_id = 11
ORDER BY created_at DESC
LIMIT 5;

-- Check metrics status distribution
SELECT status, COUNT(*)
FROM image_quality_metrics iqm
JOIN shared_images si ON si.id = iqm.shared_image_id
JOIN project_images pi ON pi.shared_image_id = si.id
WHERE pi.project_id = 11
GROUP BY status;

-- Check computed metrics
SELECT sharpness, brightness, contrast, uniqueness, overall_quality
FROM image_quality_metrics
WHERE status = 'completed'
LIMIT 10;
```

### Verify Celery Worker

```bash
# Check registered tasks
docker logs anu-api-core-worker-dev 2>&1 | grep "tasks"

# Expected output:
# [tasks]
#   . app.tasks.export.generate_export_task
#   . app.tasks.quality.process_quality_metrics_task

# Monitor task execution
docker logs -f anu-api-core-worker-dev
```

---

## Related Documentation

- [Explore Gallery](./explore-gallery.md) - Analytics panels in the Explore view
- [Data Management](./data-management.md) - Image pool and task workflow
- [Export Workflow](./export-workflow.md) - Dataset export with quality filtering

## Best Practices

### Performance Optimization
- Single job per project prevents resource contention

### Error Handling
- Per-image failures don't stop the job
- Failed images are counted separately from processed
- Error messages stored per-image for debugging

### Frontend Integration
- Poll every second during an active job
- Stop polling when status is `completed`, `failed`, or `cancelled`
- Invalidate React Query cache on job completion to refresh stats

---

*Last updated: 2026-01-07*
