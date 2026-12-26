import { normalizeTopicText, type BlockedTopic } from "@tomato/contracts";
import { TopicGuardError } from "./topic-error.js";

const escapeLiteral = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const createTopicMatcher = (topics: readonly BlockedTopic[]) => {
  const expressions = topics.flatMap((topic) =>
    topic.phrases.map(
      (phrase) =>
        new RegExp(
          `(?<![\\p{L}\\p{N}\\p{M}_])${escapeLiteral(normalizeTopicText(phrase))}(?![\\p{L}\\p{N}\\p{M}_])`,
          "u",
        ),
    ),
  );
  let work = 0;

  return (text: string) => {
    const normalized = normalizeTopicText(text);

    work += normalized.length * expressions.length;

    if (work > 8_388_608) throw new TopicGuardError("topics_scan_limit", 400);

    return expressions.some((expression) => expression.test(normalized));
  };
};
