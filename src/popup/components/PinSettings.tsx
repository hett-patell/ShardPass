import { useState, type FormEvent } from "react";
import { isValidPin, send } from "@/lib/messages";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function PinSettings({
  pinAvailable,
  onPinChange,
  disabled,
}: {
  pinAvailable: boolean;
  onPinChange: (enabled: boolean) => void;
  disabled: boolean;
}) {
  const [pin, setPin] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function savePin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isValidPin(pin)) {
      setError("Use at least 4 characters and at most 64 bytes.");
      return;
    }
    if (pin !== confirmation) {
      setError("The PINs do not match.");
      return;
    }
    await updatePin(true);
  }

  async function updatePin(enabled: boolean) {
    setBusy(true);
    setError(null);
    const result = await send(enabled ? { kind: "setPin", pin } : { kind: "removePin" });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setPin("");
    setConfirmation("");
    onPinChange(enabled);
  }

  return (
    <section className="space-y-2.5 border-t border-border-soft pt-4">
      <h2 className="text-[14px] font-semibold tracking-tight">PIN unlock</h2>
      <p className="text-[12px] leading-relaxed text-muted-foreground">
        A PIN works only in this browser profile. After five incorrect attempts, use your master password.
        Choose a hard-to-guess PIN to protect against someone with a copy of your browser data.
      </p>
      {pinAvailable ? (
        <Button type="button" variant="outline" disabled={disabled || busy} onClick={() => void updatePin(false)}>
          Remove PIN
        </Button>
      ) : (
        <form className="space-y-2.5" onSubmit={savePin}>
          <div className="space-y-1.5">
            <Label htmlFor="new-vault-pin">New PIN</Label>
            <Input
              id="new-vault-pin"
              type="password"
              autoComplete="off"
              value={pin}
              onChange={(event) => setPin(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-vault-pin">Confirm PIN</Label>
            <Input
              id="confirm-vault-pin"
              type="password"
              autoComplete="off"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={disabled || busy || !pin || !confirmation}>Set PIN</Button>
        </form>
      )}
      {error && <Alert variant="destructive">{error}</Alert>}
    </section>
  );
}
