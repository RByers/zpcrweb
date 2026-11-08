import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Where local secrets live: outside the repo, so no web server rooted in it can serve them
 * (README, "Dev server ports"). Every reader of `secrets.json` uses this same path.
 */
export const SECRETS_PATH = join(homedir(), ".secrets", "zpcrweb", "secrets.json");

/**
 * The shared CFX ZipCrypto password, from the local `~/.secrets/zpcrweb/secrets.json` (see
 * `pltd.md` §2 for what it's for and how to obtain it). Returns `undefined` when that file
 * isn't present, so the decryption-pipeline tests that need it can skip themselves instead of
 * failing — every other test works against the plaintext samples committed in `samples/` and
 * needs no secret at all.
 */
export function readCfxPassword(): string | undefined {
  if (!existsSync(SECRETS_PATH)) return undefined;
  const secrets = JSON.parse(readFileSync(SECRETS_PATH, "utf-8")) as { cfxPassword?: string };
  return secrets.cfxPassword;
}
