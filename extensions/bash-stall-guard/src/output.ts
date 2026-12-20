import { StringDecoder } from "node:string_decoder";
import { isFile, type Checkpoint, type OutputCheckpoint } from "./config.js";
import { isReport, maxLine } from "./protocol.js";

interface Observer {
  data: (chunk: Buffer) => void;
  end: () => void;
}
type Stream = OutputCheckpoint["stream"];
export type OutputObservers = Partial<Record<Stream, Observer>>;
type Confirm = (matches: OutputCheckpoint[]) => void;
interface Matcher {
  active: () => boolean;
  limit: number;
  match: (line: string) => OutputCheckpoint | undefined;
}

// Keep one possible marker between writes. Ignore an oversized line through
// its newline so a matching suffix cannot earn time.
interface LineReader {
  confirm: Confirm;
  decoder: StringDecoder;
  matcher: Matcher;
  partial?: string;
}

function consume(reader: LineReader, text: string): void {
  const parts = text.split("\n");
  const matches: OutputCheckpoint[] = [];
  for (const [index, part] of parts.entries()) {
    const { partial, matcher } = reader;
    const fits =
      partial !== undefined &&
      partial.length + part.length <= matcher.limit + 1; // possible CR
    reader.partial = fits ? partial + part : undefined;
    if (index === parts.length - 1) break;
    const point =
      reader.partial === undefined
        ? undefined
        : matcher.match(reader.partial.replace(/\r$/, ""));
    if (point) matches.push(point);
    reader.partial = "";
  }
  if (matches.length) reader.confirm(matches);
}

function lines(matcher: Matcher, confirm: Confirm): Observer {
  const reader: LineReader = {
    confirm,
    decoder: new StringDecoder("utf8"),
    matcher,
    partial: "",
  };
  return {
    data: (chunk) => {
      if (matcher.active()) consume(reader, reader.decoder.write(chunk));
    },
    end: () => consume(reader, reader.decoder.end() + "\n"),
  };
}

function takeMatch(
  remaining: Map<string, OutputCheckpoint>,
  line: string,
): OutputCheckpoint | undefined {
  const point = remaining.get(line);
  remaining.delete(line);
  return point;
}

function configured(
  points: OutputCheckpoint[],
  confirm: Confirm,
): Observer | undefined {
  if (!points.length) return undefined;
  const remaining = new Map(points.map((point) => [point.equals, point]));
  return lines(
    {
      active: () => remaining.size > 0,
      limit: Math.max(...points.map((point) => point.equals.length)),
      match: (line) => takeMatch(remaining, line),
    },
    confirm,
  );
}

export function observeOutput(
  points: readonly Checkpoint[],
  confirm: Confirm,
): OutputObservers {
  const markers = points.filter(
    (point): point is OutputCheckpoint => !isFile(point),
  );
  return {
    stderr: configured(
      markers.filter((p) => p.stream === "stderr"),
      confirm,
    ),
    stdout: configured(
      markers.filter((p) => p.stream === "stdout"),
      confirm,
    ),
  };
}

function reportStream(
  stream: Stream,
  { active, confirm }: { active: Matcher["active"]; confirm: Confirm },
): Observer {
  return lines(
    {
      active,
      limit: maxLine,
      match: (line) => (isReport(line) ? { equals: line, stream } : undefined),
    },
    confirm,
  );
}

export function observeReports(
  active: Matcher["active"],
  confirm: Confirm,
): OutputObservers {
  return {
    stderr: reportStream("stderr", { active, confirm }),
    stdout: reportStream("stdout", { active, confirm }),
  };
}
