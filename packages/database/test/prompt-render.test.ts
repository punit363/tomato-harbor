import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compilePrompt,
  renderPrompt,
  PromptTemplateError,
} from "@tomato/contracts";

test("templates compile unique variables and render once without interpreting inserted syntax", () => {
  assert.deepEqual(
    compilePrompt("{{issue}} / {{status}} / {{issue}}").variables,
    ["issue", "status"],
  );
  assert.equal(
    renderPrompt("Issue: {{issue}}", { issue: "{{status}} $& <script>" })
      .rendered,
    "Issue: {{status}} $& <script>",
  );
  assert.equal(
    renderPrompt('Literal JSON: {"ok":true}', {}).rendered,
    'Literal JSON: {"ok":true}',
  );
});

for (const template of [
  "{{ user }}",
  "{{user.name}}",
  "{{constructor}}",
  "{{x",
  "x}}",
  "{{{x}}}",
  " ",
  "x".repeat(16385),
]) {
  test(`invalid template is rejected: ${template.slice(0, 40)}`, () => {
    assert.throws(() => compilePrompt(template), PromptTemplateError);
  });
}

test("missing, extra, prototype and non-string variables cannot render; output expansion is bounded", () => {
  for (const values of [
    {},
    { issue: "x", extra: "y" },
    { issue: 1 },
    JSON.parse('{"issue":"x","constructor":"y"}'),
  ]) {
    assert.throws(() => renderPrompt("{{issue}}", values), PromptTemplateError);
  }

  assert.throws(
    () => renderPrompt("{{issue}}".repeat(5), { issue: "x".repeat(16384) }),
    (e) => e instanceof PromptTemplateError && e.code === "prompt_output_limit",
  );
});
