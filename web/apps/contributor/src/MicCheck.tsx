import { Check, Mic } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * Live microphone check before any recording work (audit C11): shows an input level meter and
 * passes once the person has spoken loudly enough for a moment. Stops the mic when unmounted.
 */
export function MicCheck({ ok, onOk }: { ok: boolean; onOk: () => void }) {
  const [level, setLevel] = useState(0);
  const [state, setState] = useState<"idle" | "listening" | "blocked">("idle");
  const stop = useRef<() => void>(() => undefined);
  const heard = useRef(0);

  useEffect(() => () => stop.current(), []);

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let raf = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        const l = Math.min(1, peak / 64);
        setLevel(l);
        heard.current = l > 0.25 ? heard.current + 1 : heard.current;
        if (heard.current > 20) onOk(); // ~1/3 s of clear speech at 60 fps
        raf = requestAnimationFrame(tick);
      };
      tick();
      stop.current = () => {
        cancelAnimationFrame(raf);
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close();
      };
      setState("listening");
    } catch {
      setState("blocked");
    }
  }

  return (
    <div className="st-rec" style={{ flexWrap: "wrap" }}>
      {state === "idle" ? (
        <button type="button" className="st-btn st-btn-sm st-btn-primary" onClick={() => void start()}>
          <Mic size={14} /> Test my microphone
        </button>
      ) : state === "blocked" ? (
        <span className="st-small" style={{ color: "var(--st-red)" }}>
          Microphone is blocked. Allow mic access in your browser settings, then reload.
        </span>
      ) : (
        <>
          <span className="st-small">{ok ? "Sounds good" : "Say a few words…"}</span>
          <div className="st-progress" style={{ flex: 1, minWidth: 120, height: 8 }} aria-label="Input level" role="meter" aria-valuenow={Math.round(level * 100)} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${Math.round(level * 100)}%`, transition: "width 60ms linear" }} />
          </div>
        </>
      )}
      {ok && (
        <span className="st-badge green">
          <Check size={11} /> Mic works
        </span>
      )}
    </div>
  );
}
