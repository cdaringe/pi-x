// Run from the project root. No dependencies, Pi session or Git required.
import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

const ledger = ".research";
const manifest = `${ledger}/import.md`;
const header =
  "State | Encoded source | SHA256 | Lines covered | Targets or reason";
const [operation, directory] = process.argv.slice(2);
const local = (path) =>
  path &&
  !isAbsolute(path) &&
  !path.split(/[\\/]/).includes("..") &&
  !/[\r\n]/.test(path);
const stat = (path) =>
  lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });

async function checkPath(path) {
  if (!local(path))
    throw new Error(`Expected a project-relative path: ${path}`);
  let current = ".";
  for (const part of path.split(/[\\/]/)) {
    current += `/${part}`;
    if ((await stat(current))?.isSymbolicLink())
      throw new Error(`Refusing symlink: ${current}`);
  }
}

async function* sources(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
  for (const entry of entries) {
    const path = `${dir}/${entry.name}`;
    if (entry.name === ".git") continue;
    if (entry.isSymbolicLink()) throw new Error(`Refusing symlink: ${path}`);
    if (entry.isDirectory()) yield* sources(path);
    if (entry.isFile() && /\.(md|markdown)$/i.test(path)) yield path;
  }
}

function parse(text, heading) {
  const records = new Map();
  if (!text) return records;
  const [title, columns, ...lines] = text.trimEnd().split(/\r?\n/);
  if (title !== heading || header !== columns)
    throw new Error(
      `Unexpected format or source root in ${manifest}; not overwriting.`,
    );
  for (const line of lines) {
    const [state, path, hash, coverage, targets, ...rest] = line.split(" | ");
    if (
      !targets ||
      rest.length ||
      !path ||
      records.has(path) ||
      !/^[a-f0-9]{64}$/.test(hash)
    )
      throw new Error(`Invalid or duplicate row: ${line}`);
    records.set(path, { coverage, hash, path, state, targets });
  }
  return records;
}

async function inspect(row) {
  const source = decodeURIComponent(row.path);
  if (row.coverage !== "all") return `incomplete (${row.coverage})`;
  if (row.state === "skipped")
    return !row.targets.trim() || row.targets === "-"
      ? "missing reason"
      : undefined;
  if (row.state !== "done") return row.state || "missing state";
  for (const target of row.targets.split(",").map((s) => s.trim())) {
    if (!local(target) || !target.endsWith(".md") || target === "import.md")
      return `bad target: ${target}`;
    const path = `${ledger}/${target}`;
    await checkPath(path);
    if (!(await stat(path))?.isFile()) return `missing target: ${target}`;
    const text = await readFile(path, "utf8");
    const citation = `Source: ${source} @ ${row.hash} # `;
    if (
      !text
        .split(/\r?\n/)
        .some(
          (line) =>
            line.startsWith(citation) && line.slice(citation.length).trim(),
        )
    )
      return `missing citation: ${target}`;
  }
}

async function run() {
  if (!["scan", "check", "preview"].includes(operation) || !directory)
    throw new Error(
      "Usage: node inventory.mjs preview|scan|check <project-relative notes directory>",
    );
  await checkPath(directory);
  const root = relative(process.cwd(), resolve(directory)).split(sep).join("/");
  if (!local(root) || [ledger, ".git"].includes(root.split("/")[0]))
    throw new Error(
      "Choose a dedicated notes subdirectory outside .research and .git.",
    );
  await checkPath(manifest);
  const heading = `# Research inventory: ${encodeURIComponent(root)}`;
  const existing = await stat(manifest);
  if (existing && !existing.isFile())
    throw new Error(`Expected file: ${manifest}`);
  const before = existing ? await readFile(manifest, "utf8") : "";
  const previous = parse(before, heading);
  const rows = [];
  const problems = [];
  for await (const source of sources(root)) {
    if (!local(source)) throw new Error(`Unsupported source path: ${source}`);
    const path = encodeURIComponent(source);
    const hash = createHash("sha256")
      .update(await readFile(source))
      .digest("hex");
    const old = previous.get(path);
    previous.delete(path);
    const row =
      old?.hash === hash
        ? old
        : {
            coverage: "0",
            hash,
            path,
            state: old ? "changed" : "pending",
            targets: old?.targets ?? "-",
          };
    rows.push(row);
    const error = await inspect(row);
    if (error) problems.push(`${source}: ${row.state} — ${error}`);
  }
  if (!rows.length) problems.push("No Markdown sources found");
  for (const row of previous.values())
    problems.push(`Missing source: ${decodeURIComponent(row.path)}`);
  if (operation === "scan" && rows.length && !previous.size) {
    await mkdir(ledger, { recursive: true });
    const output = [
      heading,
      header,
      ...rows.map((r) =>
        [r.state, r.path, r.hash, r.coverage, r.targets].join(" | "),
      ),
      "",
    ].join("\n");
    if (output !== before) {
      const temp = `${manifest}.${randomUUID()}.tmp`;
      try {
        await writeFile(temp, output, { flag: "wx" });
        await rename(temp, manifest);
      } finally {
        await rm(temp, { force: true });
      }
    }
  }
  process.stdout.write(
    `${rows.length} sources; ${problems.length} issues. ${manifest}\n`,
  );
  for (const problem of problems.slice(0, 20))
    process.stdout.write(`${problem}\n`);
  if (
    problems.length &&
    (operation === "check" || previous.size || !rows.length)
  )
    process.exitCode = 1;
}

run().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
