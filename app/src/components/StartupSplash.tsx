import { useEffect, useState } from "react";
import "./StartupSplash.css";

const SPLASH_DURATION_MS = 5000;
const REDUCED_MOTION_DURATION_MS = 1000;

export function StartupSplash() {
  const [visible, setVisible] = useState(true);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const reducedMotion = typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reducedMotion ? REDUCED_MOTION_DURATION_MS : SPLASH_DURATION_MS;
    const exitTimer = window.setTimeout(() => setExiting(true), duration - 500);
    const removeTimer = window.setTimeout(() => setVisible(false), duration);
    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(removeTimer);
    };
  }, []);

  if (!visible) return null;

  return (
    <div className={`startup-splash${exiting ? " startup-splash--exit" : ""}`} aria-hidden="true">
      <div className="startup-splash__grid" />
      <div className="startup-splash__beam startup-splash__beam--one" />
      <div className="startup-splash__beam startup-splash__beam--two" />
      <div className="startup-splash__particles">
        {Array.from({ length: 18 }, (_, index) => (
          <i key={index} style={{ "--particle-index": index } as React.CSSProperties} />
        ))}
      </div>
      <div className="startup-splash__composition">
        <div className="startup-splash__mark">
          <img src={`${import.meta.env.BASE_URL}assets/logo.webp`} alt="" />
          <span className="startup-splash__sweep" />
        </div>
        <div className="startup-splash__wordmark">PLAYGRID</div>
        <div className="startup-splash__tagline">EVERY GAME. ONE PLATFORM.</div>
        <div className="startup-splash__rule" />
      </div>
      <span className="startup-splash__corner">THE GAME STARTS HERE</span>
    </div>
  );
}
