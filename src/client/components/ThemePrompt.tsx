import { useState } from "react";

interface Props {
  onSubmit: (theme: string) => void;
  status: "idle" | "generating" | "ready" | "error";
  errorMessage?: string;
}

const SUGGESTIONS = [
  "ancient Japanese temple, cherry blossoms, spirit enemies",
  "deep sea ruins, glowing coral, jellyfish wisps",
  "volcanic caverns, magma cracks, fire imps",
  "neon-lit cyberpunk rooftops, holo billboards, drone enemies",
];

export function ThemePrompt({ onSubmit, status, errorMessage }: Props) {
  const [value, setValue] = useState("");

  const submit = (theme: string) => {
    if (status === "generating") return;
    if (theme.trim().length < 2) return;
    onSubmit(theme.trim());
  };

  return (
    <div className="theme-prompt">
      <div className="theme-prompt-card">
        <div className="theme-prompt-eyebrow">themegen / engine v0</div>
        <h1 className="theme-prompt-title">describe a world.</h1>
        <p className="theme-prompt-sub">
          The director will draft a playable schema, then skin it with generated assets.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(value);
          }}
        >
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. deep sea ruins, glowing coral"
            disabled={status === "generating"}
          />
          <button type="submit" disabled={status === "generating"}>
            {status === "generating" ? "generating schema…" : "generate"}
          </button>
        </form>
        {status === "error" && errorMessage && (
          <div className="theme-prompt-error">error: {errorMessage}</div>
        )}
        <div className="theme-prompt-suggestions">
          <span>try:</span>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className="suggestion"
              disabled={status === "generating"}
              onClick={() => {
                setValue(s);
                submit(s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
