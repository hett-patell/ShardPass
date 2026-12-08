import { useState, type FormEvent } from "react";
import { send } from "@/lib/messages";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";

export function UnlockScreen({
  pinAvailable,
  onStateChange,
}: {
  pinAvailable: boolean;
  onStateChange: () => void;
}) {
  const [usePassword, setUsePassword] = useState(false);
  const [credential, setCredential] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usingPin = pinAvailable && !usePassword;
  const label = usingPin ? "PIN" : "Master password";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await send(usingPin
      ? { kind: "unlockWithPin", pin: credential }
      : { kind: "unlock", password: credential });
    setBusy(false);
    setCredential("");
    if (!res.ok) {
      setError(res.error === "Invalid password" ? "Incorrect master password" : res.error);
      if (usingPin) onStateChange();
      return;
    }
    onStateChange();
  }

  function switchUnlockMethod() {
    setUsePassword(usingPin);
    setCredential("");
    setError(null);
  }

  return (
    <div className="flex h-full flex-col animate-fade-in">
      {/* Header */}
      <header className="flex shrink-0 items-center gap-2 border-b border-border-soft px-4 pt-4 pb-3">
        <div
          className="grid size-6 place-items-center rounded-[2px] bg-primary text-primary-foreground"
          aria-hidden
        >
          <span className="text-[13px] font-bold leading-none tracking-[-0.04em]">
            S
          </span>
        </div>
        <span className="text-[14.5px] font-semibold leading-none tracking-[-0.02em] text-foreground">
          ShardPass
        </span>
        <span className="ml-auto code-mono text-[10px] text-warning flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-warning" aria-hidden />
          Locked
        </span>
      </header>

      <div className="flex-1 flex flex-col px-6 pt-10 pb-6">
        {/* Title */}
        <div className="mb-6">
          <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
            Vault locked
          </h1>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
            {usingPin ? "Enter your PIN to continue." : "Enter your master password to continue."}
          </p>
        </div>

        {/* Form */}
        <form className="space-y-3" onSubmit={onSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="vault-unlock-credential">{label}</Label>
            <Input
              id="vault-unlock-credential"
              autoFocus
              type="password"
              autoComplete="off"
              value={credential}
              onChange={(e) => setCredential(e.target.value)}
              placeholder={usingPin ? "Enter your PIN" : "Enter your password"}
              className="h-9"
            />
          </div>

          {error && <Alert variant="destructive">{error}</Alert>}

          <Button
            type="submit"
            disabled={busy || !credential}
            className="mt-1 w-full"
            size="lg"
          >
            {busy ? "Unlocking…" : "Unlock vault"}
          </Button>
          {pinAvailable && (
            <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={switchUnlockMethod}>
              {usingPin ? "Use master password" : "Use PIN"}
            </Button>
          )}
        </form>

        {/* Footer info */}
        <div className="mt-auto pt-6 code-mono text-[10px] text-muted-foreground/70 flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-success" aria-hidden />
          Encrypted locally on this device
        </div>
      </div>
    </div>
  );
}
