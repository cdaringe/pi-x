import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Result } from "@praha/byethrow";

export type T = { pid: number; bootId: string; start: string };

const query = (file: string, args: string[]): string =>
  execFileSync(file, args, {
    encoding: "utf8",
    env: { LC_ALL: "C", TZ: "UTC" },
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 1500,
  }).trim();

const started = (pid: number): string => {
  if (process.platform === "darwin")
    return query("/bin/ps", ["-p", String(pid), "-o", "lstart="]);
  // Field 22 is start time in ticks. Field 2 can contain spaces and parentheses.
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
};

export const current = (): T => ({
  bootId:
    process.platform === "darwin"
      ? query("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"])
      : readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(),
  pid: process.pid,
  start: started(process.pid),
});

export const live = (owner: T, self: T): boolean => {
  if (owner.bootId !== self.bootId) return false;
  // An inaccessible process is not proof that the session stopped.
  const probe = Result.try({
    catch: (e) => e instanceof Error && "code" in e && e.code === "ESRCH",
    try: () => process.kill(owner.pid, 0),
  });
  if (Result.isFailure(probe)) return !probe.error;
  return Result.unwrap(
    Result.try({
      catch: String,
      try: () => started(owner.pid) === owner.start,
    }),
    true,
  );
};
