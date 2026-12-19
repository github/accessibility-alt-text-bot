import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

const queriesPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "queries.sh",
);

const fork = {
  repository: { id: 1 },
  pull_request: { head: { repo: { id: 2, fork: true } } },
};

const runShell = (
  body,
  { event = fork, name = "pull_request", actor = "user" } = {},
) => {
  const temporaryDirectory = mkdtempSync(
    join(tmpdir(), "accessibility-alt-text-bot-"),
  );
  const summaryPath = join(temporaryDirectory, "summary.md");

  try {
    const eventPath = join(temporaryDirectory, "event.json");
    writeFileSync(eventPath, JSON.stringify(event));
    const result = spawnSync(
      "bash",
      [
        "-c",
        `set -e -o pipefail\nsource "$1"\n${body}`,
        "queries-test",
        queriesPath,
      ],
      {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          TMPDIR: temporaryDirectory,
          GITHUB_EVENT_PATH: eventPath,
          GITHUB_EVENT_NAME: name,
          GITHUB_ACTOR: actor,
          GITHUB_STEP_SUMMARY: summaryPath,
          TEST_MESSAGE: "Complete fallback message\nwith a second line.",
        },
      },
    );

    return {
      result,
      summary: existsSync(summaryPath)
        ? readFileSync(summaryPath, "utf8")
        : undefined,
    };
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
};

describe("postCommentWithFallback", () => {
  test("preserves successful command output without a fallback", () => {
    const { result, summary } = runShell(`
      postCommentWithFallback "$TEST_MESSAGE" bash -c \
        'printf "%s\\n" "$1"' comment-command "$TEST_MESSAGE"
    `);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe("Complete fallback message\nwith a second line.\n");
    expect(result.stderr).toBe("");
    expect(summary).toBeUndefined();
  });

  test("reports the full message when fork permissions prevent a comment", () => {
    const { result, summary } = runShell(`
      postCommentWithFallback "$TEST_MESSAGE" bash -c \
        'printf "GraphQL: Resource not accessible by integration (addComment)\\n" >&2; exit 1'
    `);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "::warning::Unable to post the accessibility alt text comment",
    );
    expect(result.stdout).toContain("Complete fallback message\nwith a second line.");
    expect(result.stderr).toBe("");
    expect(summary).toContain("# Accessibility alt text bot");
    expect(summary).toContain("Complete fallback message\nwith a second line.");
  });

  const denied = `
    postCommentWithFallback "$TEST_MESSAGE" bash -c \
      'printf "Resource not accessible by integration" >&2; exit 23'
  `;

  test.each([
    ["same repository", {
      event: { repository: { id: 1 }, pull_request: { head: { repo: { id: 1, fork: true } } } },
    }],
    ["unknown repository", { event: {} }],
    ["a different repository without the fork flag", {
      event: { repository: { id: 1 }, pull_request: { head: { repo: { id: 2 } } } },
    }],
    ["issue", { name: "issues" }],
    ["issue comment", { name: "issue_comment" }],
    ["pull request target", { name: "pull_request_target" }],
  ])("does not hide permission errors for %s", (_, context) => {
    const { result, summary } = runShell(denied, context);
    expect(result.status).toBe(23);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("Resource not accessible by integration");
    expect(summary).toBeUndefined();
  });

  test("reports a denied comment on a Dependabot pull request", () => {
    const { result, summary } = runShell(denied, {
      actor: "dependabot[bot]",
      event: { repository: { id: 1 }, pull_request: { head: { repo: { id: 1 } } } },
    });
    expect(result.status).toBe(0);
    expect(summary).toContain("Complete fallback message");
  });

  test.each([0, 17])("keeps stdout and stderr separate on exit %i", (code) => {
    const { result, summary } = runShell(`
      postCommentWithFallback "$TEST_MESSAGE" bash -c \
        'printf "data"; printf "warning\\n\\n" >&2; exit ${code}'
    `);
    expect(result.status).toBe(code);
    expect(result.stdout).toBe("data");
    expect(result.stderr).toBe("warning\n\n");
    expect(summary).toBeUndefined();
  });

  test("does not infer a permission error from stdout", () => {
    const { result, summary } = runShell(`
      postCommentWithFallback "$TEST_MESSAGE" bash -c \
        'printf "Resource not accessible by integration"; exit 13'
    `);
    expect(result.status).toBe(13);
    expect(result.stdout).toBe("Resource not accessible by integration");
    expect(result.stderr).toBe("");
    expect(summary).toBeUndefined();
  });

  test("preserves unexpected failures", () => {
    const { result, summary } = runShell(`
      postCommentWithFallback "$TEST_MESSAGE" bash -c \
        'printf "unexpected API failure\\n" >&2; exit 23'
    `);

    expect(result.status).toBe(23);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("unexpected API failure\n");
    expect(summary).toBeUndefined();
  });
});

describe("addDiscussionComment", () => {
  test("uses its explicit arguments for a top-level comment", () => {
    const { result } = runShell(`
      discussion_node_id="global-id"
      message="global message"
      gh() { printf '<%s>\\n' "$@"; }

      addDiscussionComment "argument-id" "$TEST_MESSAGE"
    `);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("<discussionId=argument-id>");
    expect(result.stdout).toContain(
      "<body=Complete fallback message\nwith a second line.>",
    );
    expect(result.stdout).not.toContain("global-id");
    expect(result.stdout).not.toContain("global message");
  });
});
