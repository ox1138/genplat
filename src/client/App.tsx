import { useState } from "react";
import { PhaserGame } from "./game/PhaserGame";
import { HUD } from "./components/HUD";
import { TEST_SCHEMA, type GameSchema } from "../shared/gameSchema";

export function App() {
  const [schema, setSchema] = useState<GameSchema>(TEST_SCHEMA);

  return (
    <div className="app">
      <main className="canvas-wrap">
        <PhaserGame schema={schema} onSchemaUpdated={setSchema} />
        <HUD schema={schema} themeStatus="idle" />
      </main>
      <aside className="chat-panel">
        <header className="chat-header">
          <span className="dot" /> director
        </header>
        <div className="chat-body">
          <div className="msg msg-system">
            chat panel arrives in Day 3 — Phaser shell with hardcoded schema for now. WASD/arrows to move, W/up/space to jump, R to retry on death.
          </div>
        </div>
        <div className="chat-input">
          <input type="text" placeholder="(disabled until Day 3)" disabled />
        </div>
      </aside>
    </div>
  );
}
