export const invalidConfig = (path: string, detail: string): Error =>
  new Error(
    `Bash Stall Guard configuration error in ${path}: ${detail} Fix the file and /reload.`,
  );

export const invalidTimeout = (): Error =>
  new Error("Expected a finite, positive timeout in seconds");

export const aborted = (): Error => new Error("aborted");

export const tooManySymlinks = (path: string): Error =>
  new Error(`Too many symbolic links watching ${path}`);
