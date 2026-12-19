import markdownIt from "markdown-it";
import { lint } from "markdownlint/sync";
import githubMarkdownLint from "@github/markdownlint-github";
import { load } from "js-yaml";
const markdownItFactory = () => markdownIt({ html: true });

export const validate = (markdown, config) => {
  return (
    lint({
      strings: {
        content: markdown,
      },
      config: config
        ? { default: false, ...load(config) }
        : {
            default: false,
            "no-default-alt-text": true,
            "no-alt-text": true,
            "no-empty-alt-text": true,
          },
      handleRuleFailures: true,
      markdownItFactory,
      customRules: githubMarkdownLint,
    }).content?.map((error) => {
      return `- ${error.ruleDescription} at line ${error.lineNumber}`;
    }) ?? []
  ).join("\n");
};
