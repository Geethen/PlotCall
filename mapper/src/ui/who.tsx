// Asked once, before anything can be saved: whose labels are these? The name decides which areas are theirs, so it cannot
// be left for later the way a note can.
import { useState } from "react";
import { CFG, ROSTER } from "../campaign.js";

export function Who({ onName }: { onName: (name: string) => void }) {
  const [typing, setTyping] = useState(ROSTER.length === 0);
  const [name, setName] = useState("");
  return (
    <div className="who-gate" role="dialog" aria-modal="true" aria-labelledby="who-title" data-testid="who">
      <div className="who-card">
        <h2 id="who-title">{CFG.heading || CFG.title || "PlotCall"}</h2>
        <p>Who is labelling?</p>
        {ROSTER.map((e) => <button key={e.id} type="button" onClick={() => onName(e.name)}>{e.name}</button>)}
        {typing ? (
          <div className="who-typed">
            <input autoFocus aria-label="Your name" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) onName(name.trim()); }} />
            <button type="button" disabled={!name.trim()} onClick={() => onName(name.trim())}>Start</button>
          </div>
        ) : <button type="button" className="other" onClick={() => setTyping(true)}>Someone else…</button>}
      </div>
    </div>
  );
}
