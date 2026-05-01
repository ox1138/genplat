import { useEffect, useRef, useState } from "react";

export type Msg = { from: "system" | "director" | "player"; text: string };

interface Props {
  transcript: Msg[];
  streamingDirector: string | null;
  onSend: (text: string) => void;
  onNewTheme: () => void;
  canSend: boolean;
  showNewThemeBtn: boolean;
  newThemeDisabled: boolean;
}

export function ChatPanel({
  transcript,
  streamingDirector,
  onSend,
  onNewTheme,
  canSend,
  showNewThemeBtn,
  newThemeDisabled,
}: Props) {
  const [value, setValue] = useState("");
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [transcript, streamingDirector]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = value.trim();
    if (!text || !canSend) return;
    onSend(text);
    setValue("");
  };

  return (
    <aside className="chat-panel">
      <header className="chat-header">
        <span className="dot" /> director
        {showNewThemeBtn && (
          <button
            type="button"
            className="chat-header-btn"
            onClick={onNewTheme}
            disabled={newThemeDisabled}
            title="discard this world and pick a new theme"
          >
            new theme
          </button>
        )}
      </header>
      <div className="chat-body" ref={bodyRef}>
        {transcript.map((m, i) => (
          <div key={i} className={`msg msg-${m.from}`}>
            {m.text}
          </div>
        ))}
        {streamingDirector !== null && (
          <div className="msg msg-director">
            {streamingDirector}
            <span className="caret" />
          </div>
        )}
      </div>
      <form className="chat-input" onSubmit={submit}>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={canSend ? "talk to the director…" : "(generate a theme first)"}
          disabled={!canSend}
        />
      </form>
    </aside>
  );
}
