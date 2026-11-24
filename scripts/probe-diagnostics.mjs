import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { release } from "node:os";
import { join } from "node:path";

function command(file, args) {
  try {
    return { output: execFileSync(file, args, {
      encoding: "utf8", timeout: 1000, maxBuffer: 512 * 1024, stdio: ["ignore", "pipe", "pipe"],
    }).trim() };
  } catch (error) {
    return { error: error.message, code: error.code ?? null };
  }
}

// Keep only owned groups and the runner; never retain unrelated command arguments.
export function probeProcessSnapshot(groupIds) {
  const result = command("ps", ["-ax", "-o", "pid=,ppid=,pgid=,uid=,stat=,comm="]);
  if (result.error) return result;
  return { processes: result.output.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!match) return [];
    const [, pid, ppid, pgid, uid, state, executable] = match;
    if (!groupIds.includes(Number(pgid)) && Number(pid) !== process.pid) return [];
    return [{ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), uid: Number(uid), state, executable }];
  }) };
}

export function probeEnvironmentSnapshot() {
  let framebuffers;
  if (process.platform === "darwin") {
    framebuffers = command("/usr/sbin/ioreg", ["-r", "-c", "IOMobileFramebuffer", "-d", "1"]);
    if (framebuffers.output !== undefined) {
      // Apple Silicon may omit power state on IODisplayWrangler. Keep the
      // framebuffer power/activity fields, excluding panel identifiers.
      framebuffers.output = framebuffers.output.split("\n").filter((line) =>
        line.startsWith("+-o ") || /"(?:IOPowerManagement|displayOn|displayOnContinuousTimestamp|NormalModeActive|SystemConsoleMode)"/.test(line)
      ).join("\n");
    }
  }
  return {
    timestamp: new Date().toISOString(), platform: process.platform, release: release(),
    node: process.version, runnerPid: process.pid, uid: process.getuid?.() ?? null,
    // Record WindowServer's display power state and console owner without asking
    // for Screen Recording or changing the desktop's sleep/permission settings.
    ...(process.platform === "darwin" ? {
      display: command("/usr/sbin/ioreg", ["-r", "-n", "IODisplayWrangler", "-d", "1"]),
      framebuffers,
      console: command("/usr/bin/stat", ["-f", "%u", "/dev/console"]),
    } : {}),
  };
}

export function probeErrorDetails(error) {
  if (!error) return null;
  return {
    name: error.name, message: error.message, stack: error.stack, code: error.code ?? null,
    details: error.details ?? null,
    ...(error.cause ? { cause: probeErrorDetails(error.cause) } : {}),
    ...(error.errors ? { errors: Array.from(error.errors, probeErrorDetails) } : {}),
  };
}

// A diagnostics write failure must not replace the original playback/cleanup error.
export async function saveProbeFailure(scratch, report, { write = writeFile } = {}) {
  const path = join(scratch, "failure.json");
  try {
    await write(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    return { path };
  } catch (error) {
    return { path, error: probeErrorDetails(error) };
  }
}
