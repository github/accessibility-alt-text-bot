#!/bin/bash

# A permission error alone can also mean the workflow is misconfigured.
function isReadOnlyPullRequest() {
  [[ "${GITHUB_EVENT_NAME:-}" == "pull_request" ]] || return 1
  [[ "${GITHUB_ACTOR:-}" == "dependabot[bot]" ]] && return 0
  [[ -r "${GITHUB_EVENT_PATH:-}" ]] || return 1

  jq -e '
    .pull_request.head.repo as $head |
    $head.fork == true and $head.id != null and
    .repository.id != null and $head.id != .repository.id
  ' "$GITHUB_EVENT_PATH" >/dev/null 2>&1
}

function postCommentWithFallback() (
  local MESSAGE=$1
  shift

  if ! isReadOnlyPullRequest; then
    "$@"
    return
  fi

  # Leave stdout untouched. A file preserves stderr, including trailing newlines.
  local ERRORS EXIT_CODE=0
  ERRORS=$(mktemp) || return 1
  trap 'rm -f -- "$ERRORS"' EXIT
  "$@" 2>"$ERRORS" || EXIT_CODE=$?

  if [[ $EXIT_CODE -ne 0 ]] && grep -qF "Resource not accessible by integration" "$ERRORS"; then
    printf '%s\n' "::warning::Unable to post the accessibility alt text comment with this workflow token. The message follows."
    printf '\n%s\n' "$MESSAGE"

    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
      {
        printf '# Accessibility alt text bot\n\n'
        printf '%s\n' "$MESSAGE"
      } >> "$GITHUB_STEP_SUMMARY"
    fi
    return 0
  fi

  cat "$ERRORS" >&2
  return "$EXIT_CODE"
)

# Given a node_id for a discussion comment that is a reply in thread, return the parent comment's node ID.
function getDiscussionReplyToId() {
  local NODE_ID=$1
  local REPLY_TO_DATA=$(gh api graphql -f query='
  query($nodeId: ID!) {
    node(id: $nodeId) {
      ... on DiscussionComment {
        replyTo {
          id
        }
      }
    }
  }' -F nodeId=$NODE_ID)
  echo $REPLY_TO_DATA | jq -r '.data.node.replyTo.id'
}

# Given a discussion node ID, a message, and an optional reply to node ID, adds a discussion comment.
function addDiscussionComment() {
  local DISCUSSION_NODE_ID=$1
  local MESSAGE=$2
  local REPLY_TO_ID=$3

  if [ -n "$REPLY_TO_ID" ]; then
    gh api graphql -F discussionId="$DISCUSSION_NODE_ID" -F replyToId="$REPLY_TO_ID" -F body="$MESSAGE" -f query='
      mutation($discussionId: ID!, $replyToId: ID, $body: String!) {
          addDiscussionComment(input: {discussionId: $discussionId, replyToId: $replyToId, body: $body}) {
          comment {
              id
          }
        }
      }
    '
  else
    gh api graphql -F discussionId="$DISCUSSION_NODE_ID" -F body="$MESSAGE" -f query='
      mutation($discussionId: ID!, $body: String!) {
        addDiscussionComment(input: {discussionId: $discussionId, body: $body}) {
          comment {
            id
          }
        }
      }
    '
  fi
}
