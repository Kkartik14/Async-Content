#!/usr/bin/env bash
set -e

BASE_URL="${BASE_URL:-http://localhost:3000/api/v1}"

echo "Submitting URL for summarization..."
echo

submit_response=$(curl -s -X POST "$BASE_URL/submit" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://jamesclear.com/creative-thinking"}')

echo "$submit_response" | jq

job_id=$(echo "$submit_response" | jq -r '.job_id')

if [[ -z "$job_id" || "$job_id" == "null" ]]; then
  echo "Failed to get job_id"
  exit 1
fi

echo
echo "Job ID: $job_id"
echo "Waiting for completion..."
echo
for ((i=1; i<=60; i++)); do
  status_response=$(curl -s "$BASE_URL/status/$job_id")
  status=$(echo "$status_response" | jq -r '.status')

  if [[ "$status" == "completed" || "$status" == "failed" ]]; then
    echo "$status_response" | jq
    break
  fi

  echo "[$i] Status: $status"
  sleep 1
done

echo
echo "Fetching summary result..."
echo

curl -s "$BASE_URL/result/$job_id" | jq

echo
echo "Submitting another URL (expecting cache behavior)..."
echo

curl -s -X POST "$BASE_URL/submit" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://jamesclear.com/five-step-creative-process"}' \
  | jq
