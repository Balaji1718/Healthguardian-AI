import net from "node:net";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "./test-env-guard.mjs";

export function isPortOpen(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(400);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => {
      resolve(false);
    });
  });
}

export async function assertEmulatorPortsFree(
  firebaseConfig = null,
  checkPortFn = isPortOpen,
) {
  const cfg =
    firebaseConfig ||
    JSON.parse(readFileSync(new URL("../firebase.json", import.meta.url), "utf8"));
  const authHost = cfg?.emulators?.auth?.host || "127.0.0.1";
  const authPort = Number(cfg?.emulators?.auth?.port || 9099);
  const fsHost = cfg?.emulators?.firestore?.host || "127.0.0.1";
  const fsPort = Number(cfg?.emulators?.firestore?.port || 8080);

  if (await checkPortFn(authHost, authPort)) {
    throw new Error(
      `FAIL_CLOSED: Auth emulator port ${authHost}:${authPort} is already occupied by an unrelated process.`,
    );
  }
  if (await checkPortFn(fsHost, fsPort)) {
    throw new Error(
      `FAIL_CLOSED: Firestore emulator port ${fsHost}:${fsPort} is already occupied by an unrelated process.`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assertIsolatedTestEnv("unit", process.env);
  await assertEmulatorPortsFree();
  const nonce = randomUUID();
  const res = spawnSync(
    "firebase",
    [
      "emulators:exec",
      "--only",
      "auth,firestore",
      "--project",
      SYNTHETIC_PROJECT_ID,
      '"node scripts/run-emulator-tests.mjs"',
    ],
    {
      stdio: "inherit",
      shell: process.platform === "win32",
      env: { ...process.env, HG_EMULATOR_RUN_NONCE: nonce },
    },
  );
  process.exit(res.status ?? 1);
}
