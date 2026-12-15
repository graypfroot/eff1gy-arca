import { useEffect, useState } from "react";
import { normalize, pretty } from "./cloud";

export function SaveYourNumber({ number, onDone }: { number: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [wait, setWait] = useState(8);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  return (
    <div className="scrim loud-scrim">
      <div className="loud" role="alertdialog" aria-labelledby="loud-title">
        <h1 id="loud-title">⚠ WRITE THIS DOWN NOW ⚠</h1>
        <div className="loud-number" aria-label="Your Arca account number">{number}</div>
        <ul>
          <li>TAKE PICS WITH YOUR PHONE</li>
          <li>SAVE IT TO YOUR NOTES</li>
          <li>SAVE IT TO ONEDRIVE AND ICLOUD</li>
          <li>KEEP THIS SAFE OR IT IS GONE FOREVER</li>
        </ul>
        <p>
          This number is the only key to your Arca cloud. There's no email, no password reset and nobody who can look it up for you.
          Lose it and your cloud backup is gone for good.
        </p>
        <button
          className="btn"
          onClick={() => {
            void navigator.clipboard?.writeText(number);
            setCopied(true);
          }}
        >
          {copied ? "Copied. Now paste it somewhere safe." : "Copy it"}
        </button>
        <label className="loud-check">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          I saved it in more than one place
        </label>
        <button className="btn lg danger-solid" disabled={!saved || wait > 0} onClick={onDone}>
          {wait > 0 ? `Read it again (${wait})` : "I have it saved"}
        </button>
      </div>
    </div>
  );
}

interface PanelProps {
  number: string | null;
  status: string;
  busy: boolean;
  onStart: () => void;
  onJoin: (number: string) => void;
  onBackup: () => void;
  onLeave: () => void;
  onForget: () => void;
  onClose: () => void;
}

export function CloudPanel({ number, status, busy, onStart, onJoin, onBackup, onLeave, onForget, onClose }: PanelProps) {
  const [typed, setTyped] = useState("");
  const [show, setShow] = useState(false);
  const ok = normalize(typed);

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog cloud-dialog">
        <h2>Arca cloud</h2>
        {number ? (
          <>
            <div className="cloud-number">
              <code>{show ? number : number.replace(/[0-9A-Z]/g, "•")}</code>
              <button className="btn sm ghost" onClick={() => setShow((s) => !s)}>{show ? "Hide" : "Show"}</button>
            </div>
            <p className="muted">{status}</p>
            <div className="row">
              <button className="btn primary" disabled={busy} onClick={onBackup}>Back up now</button>
              <button className="btn" disabled={busy} onClick={onLeave}>Sign out on this PC</button>
            </div>
            <button className="btn sm ghost danger" disabled={busy} onClick={onForget}>Delete my cloud backup</button>
          </>
        ) : (
          <>
            <p className="muted">No email, no password, just a number only you have. The server only takes real Pokémon and locks your bank so nothing opens it without that number.</p>
            <button className="btn primary lg" disabled={busy} onClick={onStart}>Turn on cloud backup</button>
            <div className="join">
              <input placeholder="Already have a number? Type it here" value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} />
              <button className="btn" disabled={!ok || busy} onClick={() => ok && onJoin(pretty(ok))}>Use it</button>
            </div>
          </>
        )}
        <button className="btn ghost sm" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
