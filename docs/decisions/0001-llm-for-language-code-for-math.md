# ADR 0001: The LLM handles language, code handles math

- Status: accepted (Phase 3a, 2026-12-13)
- Applies to: recipe parsing now (3a); the optimizer (3c) and the assistant (3f) later

## Context

VitalSub's promise is that every number it shows comes from real nutrition data and
adds up. An LLM is good at reading messy text, for example turning "a couple of tbsp oil,
1 big onion chopped fine" into structured lines. It is bad at that promise: it rounds,
invents values, and can give a different answer to the same input.

## Decision

An LLM may do only two things:

1. **Parse** free-text recipes into `{ servings, ingredients: [{ ingredient, quantity,
   quantityMax, unit, packageSize, preparation }] }`.
2. **Explain** results that our code computed (3f), quoting those numbers.

Everything else is plain, deterministic TypeScript: unit conversion, grams, nutrition
totals, goal checks and optimization. The same input always gives the same answer.

For parsing (`artifacts/api-server/src/services/quantities/llm-parser.ts`):

- **Temperature 0, plus a cache keyed by (model, text).** The same text parses the same
  way, and a repeat costs nothing.
- **A Zod schema** checks the reply. Quantities must be positive numbers, and there must
  be 1 to 60 ingredients. A reply that fails is thrown away.
- **No invented ingredients.** Every word of each ingredient name must appear in the
  user's text, or the whole reply is thrown away.
- **No arithmetic by the LLM.** For "2 (14 oz) cans" it returns quantity 2, unit can and
  package 14 oz. Our code multiplies.
- **A prompt-injection guard.** The text goes inside `<recipe>` tags, and tags the user
  types are stripped. The system prompt says the content is data, not instructions.
  Input over 4,000 characters skips the LLM. Phase 5 hardens this further.
- **Fallback.** Without an API key, or when anything above fails, the rule-based parser
  (`parse-recipe.ts`) is used. The result always says which parser ran and why
  (`parser`, `fallback`, and the `recipe_parses_total` metric).
- **The rule-based parser is the test oracle.** On simple lines, a live LLM must agree
  with it (`llm-parser.test.ts`, which runs only when `NVIDIA_API_KEY` is set).

## Consequences

- An LLM outage or bad reply never breaks a request. It only makes parsing less
  forgiving of messy text.
- The LLM never sees or produces grams or nutrition. Wrong numbers can only come from
  our data or our code, and both can be tested.
- The name check is strict. If the LLM renames "AP flour" to "all-purpose flour", the
  reply is thrown away even though it was right. We accept that trade-off: a wrong
  ingredient is worse than a fallback.
- The default model is the small `google/gemma-3n-e2b-it` already used for the
  substitute fallback. Set `LLM_PARSE_MODEL` to use a stronger one. The cache key
  includes the model.
