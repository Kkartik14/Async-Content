#!/bin/bash

BASE_URL="${BASE_URL:-http://localhost:3000}"
CONCURRENT_JOBS="${1:-10}"
TOTAL_JOBS="${2:-50}"
POLL_INTERVAL=0.5
TEMP_DIR=$(mktemp -d)

echo "Load Test"
echo "Base URL:        $BASE_URL"
echo "Concurrent Jobs: $CONCURRENT_JOBS"
echo "Total Jobs:      $TOTAL_JOBS"
echo ""

TEXTS=(
    "Artificial intelligence has revolutionized how we interact with technology. From voice assistants to recommendation systems, AI powers many modern applications. Machine learning algorithms analyze vast amounts of data to make predictions and automate decisions."
    "Cloud computing enables businesses to scale their infrastructure on demand. Services like AWS, Azure, and Google Cloud provide computing resources without upfront hardware investment. This flexibility has transformed how companies build and deploy applications."
    "Blockchain technology provides a decentralized ledger for recording transactions. Originally designed for cryptocurrency, blockchain now has applications in supply chain, healthcare, and voting systems. Its immutability and transparency make it valuable for trust-critical applications."
    "Microservices architecture breaks applications into small, independent services. Each service can be developed, deployed, and scaled independently. This approach improves resilience and allows teams to work on different components simultaneously."
    "DevOps practices combine development and operations to improve software delivery. Continuous integration and deployment pipelines automate testing and releases. Infrastructure as code enables reproducible and version-controlled environments."
)

now_ms() {
    python3 -c 'import time; print(int(time.time() * 1000))'
}

submit_job() {
    local job_num=$1
    local output_file=$2
    local text_idx=$((job_num % ${#TEXTS[@]}))
    local text="${TEXTS[$text_idx]} Job number $job_num submitted for load testing."
    
    local start_time=$(now_ms)
    
    local response=$(curl -s -X POST "$BASE_URL/api/v1/submit" \
        -H "Content-Type: application/json" \
        -d "{\"text\": \"$text\"}")
    
    local job_id=$(echo "$response" | grep -o '"job_id":"[^"]*"' | cut -d'"' -f4)
    local status=$(echo "$response" | grep -o '"status":"[^"]*"' | cut -d'"' -f4)
    local cached=$(echo "$response" | grep -o '"cached":true')
    
    if [ -n "$job_id" ]; then
        echo "$job_id|$start_time|$status|${cached:-false}" >> "$output_file"
    fi
}

poll_job() {
    local job_id=$1
    local start_time=$2
    local max_polls=120
    local polls=0
    
    while [ $polls -lt $max_polls ]; do
        local response=$(curl -s "$BASE_URL/api/v1/status/$job_id")
        local status=$(echo "$response" | grep -o '"status":"[^"]*"' | cut -d'"' -f4)
        
        if [ "$status" = "completed" ]; then
            local end_time=$(now_ms)
            local duration=$((end_time - start_time))
            
            local result=$(curl -s "$BASE_URL/api/v1/result/$job_id")
            local proc_time=$(echo "$result" | grep -o '"processing_time_ms":[0-9]*' | cut -d':' -f2)
            
            echo "completed|$duration|${proc_time:-0}"
            return 0
        elif [ "$status" = "failed" ]; then
            local end_time=$(now_ms)
            local duration=$((end_time - start_time))
            echo "failed|$duration|0"
            return 1
        fi
        
        polls=$((polls + 1))
        sleep $POLL_INTERVAL
    done
    
    echo "timeout|0|0"
    return 1
}

cleanup() {
    rm -rf "$TEMP_DIR"
}
trap cleanup EXIT

TEST_START=$(now_ms)

echo "[1/3] Submitting $TOTAL_JOBS jobs ($CONCURRENT_JOBS concurrent)..."
echo ""

JOBS_FILE="$TEMP_DIR/jobs.txt"
touch "$JOBS_FILE"

submitted=0
batch_num=0

while [ $submitted -lt $TOTAL_JOBS ]; do
    batch_num=$((batch_num + 1))
    batch_size=$CONCURRENT_JOBS
    remaining=$((TOTAL_JOBS - submitted))
    
    if [ $remaining -lt $batch_size ]; then
        batch_size=$remaining
    fi
    
    echo "  Batch $batch_num: Submitting $batch_size jobs..."
    
    for i in $(seq 1 $batch_size); do
        job_num=$((submitted + i))
        submit_job $job_num "$JOBS_FILE" &
    done
    
    wait
    
    submitted=$((submitted + batch_size))
done

SUBMIT_END=$(now_ms)
SUBMIT_DURATION=$((SUBMIT_END - TEST_START))

TOTAL_SUBMITTED=$(wc -l < "$JOBS_FILE" | tr -d ' ')

echo ""
echo "  Submitted $TOTAL_SUBMITTED jobs in ${SUBMIT_DURATION}ms"

if [ "$TOTAL_SUBMITTED" -gt 0 ] && [ "$SUBMIT_DURATION" -gt 0 ]; then
    echo "  Throughput: $(echo "scale=2; $TOTAL_SUBMITTED * 1000 / $SUBMIT_DURATION" | bc) jobs/sec"
fi
echo ""

echo "[2/3] Waiting for jobs to complete..."
echo ""

completed=0
failed=0
cached_count=0
total_e2e_time=0
total_proc_time=0
job_count=0

while IFS='|' read -r job_id start_time status cached_flag; do
    job_count=$((job_count + 1))
    
    if [ "$cached_flag" = "true" ] || [ "$status" = "completed" ]; then
        cached_count=$((cached_count + 1))
        completed=$((completed + 1))
        printf "  Job %d/%d: cached (instant)\n" $job_count $TOTAL_SUBMITTED
        continue
    fi
    
    result=$(poll_job "$job_id" "$start_time")
    poll_status=$(echo "$result" | cut -d'|' -f1)
    e2e_time=$(echo "$result" | cut -d'|' -f2)
    proc_time=$(echo "$result" | cut -d'|' -f3)
    
    if [ "$poll_status" = "completed" ]; then
        completed=$((completed + 1))
        total_e2e_time=$((total_e2e_time + e2e_time))
        total_proc_time=$((total_proc_time + proc_time))
        printf "  Job %d/%d: completed in %dms (processing: %dms)\n" $job_count $TOTAL_SUBMITTED $e2e_time $proc_time
    else
        failed=$((failed + 1))
        printf "  Job %d/%d: %s\n" $job_count $TOTAL_SUBMITTED $poll_status
    fi
done < "$JOBS_FILE"

TEST_END=$(now_ms)
TOTAL_DURATION=$((TEST_END - TEST_START))

echo ""
echo "[3/3] Results"
echo ""
echo "  Total Submitted:$TOTAL_SUBMITTED"
echo "  Completed$completed"
echo "  Cached$cached_count"
echo "  Failed$failed"

echo ""
echo "Total Test Time: $TOTAL_DURATION ms ($(echo "scale=1; $TOTAL_DURATION / 1000" | bc)s)"
echo "Submit Phase: $SUBMIT_DURATION ms"
echo ""

non_cached=$((completed - cached_count))
if [ "$non_cached" -gt 0 ]; then
    avg_e2e=$((total_e2e_time / non_cached))
    avg_proc=$((total_proc_time / non_cached))
    queue_wait=$((avg_e2e - avg_proc))
    
    echo "Latency (non-cached jobs)"
    echo "End-to-End: $avg_e2e ms"
    echo "Processing: $avg_proc ms"
    echo "Queue Wait: $queue_wait ms"
    echo ""
fi

if [ "$TOTAL_SUBMITTED" -gt 0 ] && [ "$TOTAL_DURATION" -gt 0 ]; then
    submit_rate=$(echo "scale=2; $TOTAL_SUBMITTED * 1000 / $SUBMIT_DURATION" | bc)
    completion_rate=$(echo "scale=2; $completed * 1000 / $TOTAL_DURATION" | bc)
    
    echo "Throughput"
    echo "Submit Rate: $submit_rate jobs/sec"
    echo "Completion Rate: $completion_rate jobs/sec"
fi

echo "" 

if [ "$failed" -eq 0 ] && [ "$TOTAL_SUBMITTED" -gt 0 ]; then
    echo "ALL TESTS PASSED"
else
    if [ "$TOTAL_SUBMITTED" -eq 0 ]; then
        echo "NO JOBS SUBMITTED - Check API connection"
    else
        echo "$failed JOBS FAILED"
    fi
fi
