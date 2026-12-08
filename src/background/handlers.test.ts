import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { installChromeMock, type ChromeMock } from "@/test/chrome-mock";
import {
  bytesToBase64,
  deriveKey,
  encryptJSON,
  randomBytes,
} from "@/lib/crypto";
import type { Account, EncryptedVault, Vault } from "@/types";
import type { AccountWithCode, VaultState } from "@/lib/messages";

const PASSWORD = "main-vault-password";
const FOREIGN_PASSWORD = "attacker-backup-pw";

let mock: ChromeMock;

/** Build a valid shardpass-export blob encrypted with `password`. Uses a low
 * iteration count (honored by the import path) to keep the test fast. */
async function makeExportBlob(password: string, accounts: Account[]): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 1_000);
  const vault: Vault = { version: 1, accounts };
  const { iv, ciphertext } = await encryptJSON(vault, key);
  return JSON.stringify({
    type: "shardpass-export",
    version: 1,
    salt: bytesToBase64(salt),
    iv,
    ciphertext,
    iterations: 1_000,
    createdAt: 0,
    updatedAt: 0,
  });
}

function foreignAccount(id: string): Account {
  return {
    id,
    issuer: "Foreign",
    label: "foreign@example.com",
    secret: "JBSWY3DPEHPK3PXP",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    tags: [],
    createdAt: 1,
  };
}

beforeAll(async () => {
  mock = installChromeMock();
  await import("@/background/index");
});

describe("background message handlers", () => {
  test("setup creates and unlocks a vault", async () => {
    const res = await mock.sendMessage({ kind: "setup", password: PASSWORD });
    expect(res.ok).toBe(true);
  }, 30_000);

  test("listAccounts exposes the account algorithm (edit dialog needs it)", async () => {
    const add = await mock.sendMessage({
      kind: "addAccount",
      account: {
        issuer: "GitHub",
        label: "het@example.com",
        secret: "JBSWY3DPEHPK3PXP",
        algorithm: "SHA256",
        digits: 6,
        period: 30,
        tags: [],
      },
    });
    expect(add.ok).toBe(true);

    const list = await mock.sendMessage<AccountWithCode[]>({ kind: "listAccounts" });
    if (!list.ok) throw new Error(list.error);
    expect(list.data).toHaveLength(1);
    expect(list.data[0]!.algorithm).toBe("SHA256");
  });

  test("updateAccount without an algorithm in the patch preserves it", async () => {
    const list = await mock.sendMessage<AccountWithCode[]>({ kind: "listAccounts" });
    if (!list.ok) throw new Error(list.error);
    const id = list.data[0]!.id;

    const res = await mock.sendMessage({
      kind: "updateAccount",
      id,
      patch: { issuer: "GitHub renamed" },
    });
    expect(res.ok).toBe(true);

    const after = await mock.sendMessage<AccountWithCode[]>({ kind: "listAccounts" });
    if (!after.ok) throw new Error(after.error);
    expect(after.data[0]!.algorithm).toBe("SHA256");
  });

  test("importVault while LOCKED refuses to replace the existing vault", async () => {
    const lock = await mock.sendMessage({ kind: "lock" });
    expect(lock.ok).toBe(true);

    const before = mock.local.get("vault") as EncryptedVault;
    const blob = await makeExportBlob(FOREIGN_PASSWORD, [foreignAccount("foreign-1")]);
    const res = await mock.sendMessage({
      kind: "importVault",
      data: blob,
      password: FOREIGN_PASSWORD,
    });

    expect(res.ok).toBe(false);
    // The stored encrypted vault must be untouched.
    const after = mock.local.get("vault") as EncryptedVault;
    expect(after.ciphertext).toBe(before.ciphertext);
    expect(after.salt).toBe(before.salt);
  });

  test("original password still unlocks the original vault after the refused import", async () => {
    const res = await mock.sendMessage({ kind: "unlock", password: PASSWORD });
    expect(res.ok).toBe(true);

    const list = await mock.sendMessage<AccountWithCode[]>({ kind: "listAccounts" });
    if (!list.ok) throw new Error(list.error);
    expect(list.data).toHaveLength(1);
    expect(list.data[0]!.issuer).toBe("GitHub renamed");
  }, 30_000);

  test("importVault while UNLOCKED merges new accounts", async () => {
    const blob = await makeExportBlob(FOREIGN_PASSWORD, [foreignAccount("foreign-2")]);
    const res = await mock.sendMessage<{ merged: boolean; count: number }>({
      kind: "importVault",
      data: blob,
      password: FOREIGN_PASSWORD,
    });
    if (!res.ok) throw new Error(res.error);
    expect(res.data.merged).toBe(true);

    const list = await mock.sendMessage<AccountWithCode[]>({ kind: "listAccounts" });
    if (!list.ok) throw new Error(list.error);
    expect(list.data).toHaveLength(2);
  });

  test("importVault with no vault at all creates one", async () => {
    await mock.sendMessage({ kind: "lock" });
    mock.local.clear();
    mock.session.clear();

    const blob = await makeExportBlob(FOREIGN_PASSWORD, [foreignAccount("foreign-3")]);
    const res = await mock.sendMessage<{ merged: boolean; count: number }>({
      kind: "importVault",
      data: blob,
      password: FOREIGN_PASSWORD,
    });
    if (!res.ok) throw new Error(res.error);
    expect(res.data.merged).toBe(false);
    expect(res.data.count).toBe(1);
  }, 30_000);
});

describe("PIN unlock", () => {
  const PIN = "123456";

  beforeEach(async () => {
    await mock.sendMessage({ kind: "lock" });
    mock.local.clear();
    expect(await mock.sendMessage({ kind: "setup", password: PASSWORD })).toMatchObject({ ok: true });
  });

  test("unlocks an existing vault and keeps the PIN out of its backup", async () => {
    const original = mock.local.get("vault") as EncryptedVault;
    expect(await mock.sendMessage({ kind: "setPin", pin: PIN })).toMatchObject({ ok: true });
    expect(mock.local.get("vault")).toEqual(original);

    const backup = await mock.sendMessage<string>({ kind: "exportVault" });
    expect(backup).toEqual({
      ok: true, data: JSON.stringify({ type: "shardpass-export", ...original }),
    });

    await mock.sendMessage({ kind: "lock" });
    expect(await mock.sendMessage<VaultState>({ kind: "getState" })).toMatchObject({
      ok: true, data: { state: "locked", pinAvailable: true },
    });
    expect(await mock.sendMessage({ kind: "unlockWithPin", pin: PIN })).toMatchObject({
      ok: true, data: { state: "unlocked" },
    });
    expect(await mock.sendMessage<VaultState>({ kind: "getState" })).toMatchObject({
      ok: true, data: { state: "unlocked" },
    });
    expect(mock.session.has("session_key")).toBe(true);

    expect(await mock.sendMessage({ kind: "removePin" })).toMatchObject({ ok: true });
    expect(await mock.sendMessage<VaultState>({ kind: "getState" })).toMatchObject({
      ok: true, data: { pinAvailable: false },
    });
  });

  test("counts overlapping wrong PIN submissions and allows password fallback", async () => {
    await mock.sendMessage({ kind: "setPin", pin: PIN });
    await mock.sendMessage({ kind: "lock" });

    const attempts = await Promise.all(
      ["0", "1111", "2222", "3333", "4444"].map((pin) =>
        mock.sendMessage({ kind: "unlockWithPin", pin }),
      ),
    );
    expect(attempts.slice(0, 4)).toEqual(Array(4).fill({ ok: false, error: "Incorrect PIN." }));
    expect(attempts[4]).toEqual({
      ok: false, error: "PIN removed after five incorrect attempts. Use your master password.",
    });
    expect(await mock.sendMessage<VaultState>({ kind: "getState" })).toMatchObject({
      ok: true, data: { state: "locked", pinAvailable: false },
    });
    expect(await mock.sendMessage({ kind: "unlockWithPin", pin: PIN })).toMatchObject({ ok: false });
    expect(await mock.sendMessage({ kind: "unlock", password: PASSWORD })).toMatchObject({ ok: true });
  });

  test("rejects PIN requests from content scripts and requires an unlocked vault for setup", async () => {
    const contentScript = { url: "https://example.com/" };
    expect(await mock.sendMessage({ kind: "setPin", pin: PIN }, contentScript)).toMatchObject({ ok: false });
    await mock.sendMessage({ kind: "lock" });
    expect(await mock.sendMessage({ kind: "setPin", pin: PIN })).toMatchObject({ ok: false });
    await mock.sendMessage({ kind: "unlock", password: PASSWORD });
    await mock.sendMessage({ kind: "setPin", pin: PIN });
    expect(await mock.sendMessage({ kind: "removePin" }, contentScript)).toMatchObject({ ok: false });
    await mock.sendMessage({ kind: "lock" });
    expect(await mock.sendMessage({ kind: "unlockWithPin", pin: PIN }, contentScript)).toMatchObject({ ok: false });
    expect(await mock.sendMessage({ kind: "unlockWithPin", pin: PIN })).toMatchObject({ ok: true });
  });

  test("changing the master password clears the PIN", async () => {
    const newPassword = "new-master-password";
    await mock.sendMessage({ kind: "setPin", pin: PIN });
    expect(await mock.sendMessage({
      kind: "changePassword", oldPassword: PASSWORD, newPassword,
    })).toMatchObject({ ok: true });
    await mock.sendMessage({ kind: "lock" });
    expect(await mock.sendMessage<VaultState>({ kind: "getState" })).toMatchObject({
      ok: true, data: { state: "locked", pinAvailable: false },
    });
    expect(await mock.sendMessage({ kind: "unlockWithPin", pin: PIN })).toMatchObject({ ok: false });
    expect(await mock.sendMessage({ kind: "unlock", password: newPassword })).toMatchObject({ ok: true });
  });
});
