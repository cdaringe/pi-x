import { Result } from "@praha/byethrow";

export interface Draft {
  readonly checkerModel?: string;
  readonly defaults: boolean;
  readonly implementerModel?: string;
  readonly kind: "goal" | "oracle";
  readonly oracleCommand?: string;
  readonly prompt?: string;
}

type ParseResult = Result.Result<Draft, string>;

type TokenizeResult = Result.Result<readonly string[], string>;

// Small shell-like tokenizer for quoted flag values. It does not expand variables.
function tokenize(input: string): TokenizeResult {
  const tokens: string[] = [];
  let current = "";
  let started = false;
  let quote: "'" | '"' | undefined;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];

    if (quote) {
      if (char === quote) {
        quote = undefined;
        started = true;
      } else if (char === "\\" && quote === '"') {
        index += 1;
        if (index >= input.length)
          return Result.fail("unfinished escape sequence");
        current += input[index];
        started = true;
      } else {
        current += char;
        started = true;
      }
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (char === "\\") {
      index += 1;
      if (index >= input.length)
        return Result.fail("unfinished escape sequence");
      current += input[index];
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += char;
    started = true;
  }

  if (quote) return Result.fail(`unterminated ${quote} quote`);
  if (started) tokens.push(current);
  return Result.succeed(tokens);
}

export const parse = (
  input: string,
  { allowMissing = false } = {},
): ParseResult =>
  Result.pipe(
    tokenize(input.trim()),
    Result.andThen((tokens) => parseTokens(tokens, allowMissing)),
  );

function parseTokens(
  tokens: readonly string[],
  allowMissing: boolean,
): ParseResult {
  let prompt: string | undefined;
  let implementerModel: string | undefined;
  let checkerModel: string | undefined;
  let defaults = false;
  let oracleCommand: string | undefined;
  const seen = new Set<string>();

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const equal = token.indexOf("=");
    const name = equal >= 0 ? token.slice(0, equal) : token;
    if (name === "--defaults" || name === "-d") {
      if (equal >= 0) return Result.fail(`${name} does not take a value`);
      if (defaults)
        return Result.fail("--defaults was specified more than once");
      defaults = true;
      continue;
    }
    if (
      name !== "--goal" &&
      name !== "--prompt" &&
      name !== "--oracle" &&
      name !== "-g" &&
      name !== "--implementer-model" &&
      name !== "--checker-model"
    ) {
      return Result.fail(
        token.startsWith("-")
          ? `unknown flag ${JSON.stringify(name)}`
          : 'positional arguments are not supported; use --goal "<prompt>" and quote values containing spaces',
      );
    }
    const field = name === "-g" || name === "--prompt" ? "--goal" : name;
    if (seen.has(field))
      return Result.fail(`${field} was specified more than once`);
    seen.add(field);

    let value: string | undefined;
    if (equal >= 0) value = token.slice(equal + 1);
    else if (
      tokens[index + 1] !== undefined &&
      !tokens[index + 1].startsWith("-")
    )
      value = tokens[++index];

    value = value?.trim();
    if (!value) {
      if (allowMissing) continue;
      return Result.fail(
        field === "--goal"
          ? '--goal requires a non-empty value; use --goal "<prompt>"'
          : field === "--oracle"
            ? "--oracle requires a non-empty shell command"
            : `${field} requires a provider/model value`,
      );
    }
    if (field === "--goal") prompt = value;
    else if (field === "--implementer-model") implementerModel = value;
    else if (field === "--oracle") oracleCommand = value;
    else checkerModel = value;
  }

  if (!allowMissing && prompt === undefined)
    return Result.fail('--goal is required; use --goal "<prompt>"');

  const oracle = seen.has("--oracle");
  if (oracle && seen.has("--checker-model"))
    return Result.fail("--checker-model is not used with --oracle");
  return Result.succeed({
    ...(oracleCommand ? { oracleCommand } : {}),
    checkerModel,
    defaults,
    implementerModel,
    kind: oracle ? "oracle" : "goal",
    prompt,
  });
}
