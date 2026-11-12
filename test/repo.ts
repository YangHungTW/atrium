// Test helper: throwaway git repositories.
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitAll, git } from "../src/hub/git.ts";

/** A fresh temp directory, with symlinks resolved so paths compare equal to what git prints. */
export const tmp = (prefix = "openplan-"): string => realpathSync(mkdtempSync(join(tmpdir(), prefix)));

/** A repository with one commit (README.md) and a local identity. */
export function makeRepo(): string {
  const root = tmp("openplan-git-");
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.name", "Test"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(root, "README.md"), "# Demo\n");
  commitAll(root, "initial");
  return root;
}
