import { spawn } from "node:child_process";

export type GitErrorKind =
  "auth" | "blocked" | "cancelled" | "missing" | "notFound" | "offline" | "rejected" | "unknown";

export class GitError extends Error {
  constructor(
    readonly kind: GitErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export type GitOptions = {
  /** Where to run. Leave it out to clone. */
  directory?: string;
  /** Used when Git has no name and email of its own. */
  identity?: { email: string; name: string };
  input?: string;
  log?: (line: string) => void;
  onProgress?: (percent: number) => void;
  path?: string;
  signal?: AbortSignal;
  /** A GitHub token. It only reaches github.com, and never the command line, the log, or the disk. */
  token?: string;
};

/** Commands that only look something up. Many run at once, and some fail by design, so they stay out of the log. */
const lookups = new Set(["config", "diff", "ls-files", "merge-base", "rev-list", "rev-parse", "symbolic-ref"]);

const errorPatterns: [GitErrorKind, RegExp][] = [
  ["blocked", /would be overwritten by|not uptodate|cannot be (?:updated|reset)|Entry '.*' would/i],
  ["notFound", /repository .*not found|does not appear to be a git repository|error: 404/i],
  [
    "auth",
    /authentication failed|could not read (?:username|password)|permission to .* denied|permission denied \(|error: 40[13]|SAML/i,
  ],
  [
    "offline",
    /could ?n[o']t (?:resolve|connect)|could not resolve|failed to connect|network is (?:down|unreachable)|timed out|operation too slow|connection (?:refused|reset)|error: 5\d\d/i,
  ],
  ["rejected", /\[(?:remote )?rejected\]|non-fast-forward|fetch first|stale info/i],
];

export function getErrorKind(output: string): GitErrorKind {
  return errorPatterns.find(([, pattern]) => pattern.test(output))?.[0] ?? "unknown";
}

/** The environment for Git, with settings that must not show up in the process list or `.git/config`. */
export function getGitEnvironment(
  environment: NodeJS.ProcessEnv,
  { identity, token }: Pick<GitOptions, "identity" | "token">,
) {
  const settings: [string, string][] = [
    // Give up on a connection that has stalled for 20 seconds.
    ["http.lowSpeedLimit", "1"],
    ["http.lowSpeedTime", "20"],
    ["submodule.recurse", "false"],
  ];
  if (identity) {
    settings.push(["user.email", identity.email], ["user.name", identity.name]);
  }
  if (token) {
    const credentials = Buffer.from(`x-access-token:${token}`).toString("base64");
    settings.push(
      ["http.https://github.com/.extraHeader", `Authorization: Basic ${credentials}`],
      // Otherwise, Git erases the user's saved password when GitHub refuses the token.
      ["credential.helper", ""],
      ["credential.https://github.com.helper", ""],
    );
  }

  // These point Git at another repository when VS Code was started from a Git hook.
  const { GIT_DIR: _, GIT_INDEX_FILE: __, GIT_WORK_TREE: ___, ...rest } = environment;
  const offset = Number(environment.GIT_CONFIG_COUNT) || 0;
  return {
    ...rest,
    ...Object.fromEntries(
      settings.flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${offset + index}`, key],
        [`GIT_CONFIG_VALUE_${offset + index}`, value],
      ]),
    ),
    GIT_ASKPASS: "",
    GIT_CONFIG_COUNT: String(offset + settings.length),
    GIT_LITERAL_PATHSPECS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "en_US.UTF-8",
  };
}

/** Removes the passwords that addresses in the user's own Git settings can contain. */
function hidePasswords(text: string) {
  return text.replace(/\/\/[^/@\s]+@/g, "//");
}

/** Runs Git without a shell, and rejects with a `GitError` unless it succeeds. */
export function runGit(args: string[], options: GitOptions = {}) {
  const { directory, input, onProgress, path = "git", signal } = options;
  const log = lookups.has(args[0]) ? undefined : options.log;
  log?.(hidePasswords(`git ${args.join(" ")}`));

  return new Promise<string>((resolve, reject) => {
    // The folder goes through `-C`, because Windows would run a `git.exe` from the working directory.
    const child = spawn(path, directory ? ["-C", directory, ...args] : args, {
      env: getGitEnvironment(process.env, options),
      signal,
      windowsHide: true,
    });
    const output: Buffer[] = [];
    let errors = "";
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      errors += chunk;
      const percent = /Receiving objects:\s+(\d+)%/.exec(chunk)?.[1];
      if (percent) {
        onProgress?.(Number(percent));
      }
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      const kind = signal?.aborted ? "cancelled" : error.code === "ENOENT" ? "missing" : "unknown";
      reject(new GitError(kind, error.message));
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(output).toString("utf8"));
        return;
      }
      // Git writes progress over the same line, so keep only what is left at the end of each.
      const lines = `${errors}\n${Buffer.concat(output).toString("utf8")}`.replace(/[^\n]*\r(?!\n)/g, "");
      const message = hidePasswords(lines).trim();
      log?.(message);
      reject(new GitError(signal?.aborted ? "cancelled" : getErrorKind(message), message));
    });
    // Git can exit before it reads its input.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
