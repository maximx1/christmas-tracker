import { existsSync } from "node:fs";
import { hashPassword, validatePassword } from "./auth.ts";
import { all, get, run } from "./db.ts";
import { HttpError } from "./util.ts";

const USERNAME_RE = /^[a-zA-Z0-9_.-]{2,32}$/;

const usage = `Usage:
  npm run cli -- create-user <username> <display_name> <password>
  npm run cli -- reset-password <username> <password>
  npm run cli -- list-users
  npm run cli -- backup <path for the copy>`;

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case "create-user": {
      const [username, displayName, password] = args;
      if (!username || !displayName || !password) return fail(usage);
      if (!USERNAME_RE.test(username)) return fail("username must be 2-32 characters: letters, numbers, _ . -");
      validatePassword(password);
      if (get("SELECT 1 FROM users WHERE username = ?", username)) return fail(`username "${username}" is taken`);
      const id = run("INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)", username, displayName.trim(), await hashPassword(password)).id;
      console.log(`created user ${username} (id ${id})`);
      return;
    }
    case "reset-password": {
      const [username, password] = args;
      if (!username || !password) return fail(usage);
      validatePassword(password);
      const user = get<{ id: number }>("SELECT id FROM users WHERE username = ?", username);
      if (!user) return fail(`no such user: ${username}`);
      run("UPDATE users SET password_hash = ? WHERE id = ?", await hashPassword(password), user.id);
      run("DELETE FROM sessions WHERE user_id = ?", user.id);
      console.log(`password reset for ${username}; existing sessions signed out`);
      return;
    }
    case "list-users": {
      const rows = all<{ id: number; username: string; display_name: string; created_at: string }>(
        "SELECT id, username, display_name, created_at FROM users ORDER BY id",
      );
      for (const u of rows) console.log(`${u.id}\t${u.username}\t${u.display_name}\t${u.created_at}`);
      if (!rows.length) console.log("(no users)");
      return;
    }
    case "backup": {
      const [target] = args;
      if (!target) return fail(usage);
      if (existsSync(target)) return fail(`${target} already exists; choose a new file name`);
      // VACUUM INTO writes a consistent snapshot in one transaction, safe while the server runs.
      run("VACUUM INTO ?", target);
      console.log(`backed up to ${target}`);
      return;
    }
    default:
      return fail(usage);
  }
}

function fail(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof HttpError ? err.message : err);
  process.exitCode = 1;
});
