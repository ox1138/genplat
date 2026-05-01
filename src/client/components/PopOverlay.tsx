import { useEffect, useState } from "react";

interface Props {
  trigger: number; // increment to fire a POP
  onComplete?: () => void;
}

/**
 * 600ms POP transition: white flash (2 frames) → CRT scanline sweep (200ms) →
 * (assets swap underneath) → 3px shake handled in PlayScene → done.
 */
export function PopOverlay({ trigger, onComplete }: Props) {
  const [phase, setPhase] = useState<"idle" | "flash" | "scan" | "done">("idle");

  useEffect(() => {
    if (trigger === 0) return;
    setPhase("flash");
    const t1 = window.setTimeout(() => setPhase("scan"), 50);
    const t2 = window.setTimeout(() => {
      setPhase("done");
      onComplete?.();
    }, 600);
    const t3 = window.setTimeout(() => setPhase("idle"), 800);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [trigger, onComplete]);

  if (phase === "idle") return null;

  return (
    <>
      {phase === "flash" && <div className="pop-flash" />}
      {phase === "scan" && <div className="pop-scan" />}
    </>
  );
}
