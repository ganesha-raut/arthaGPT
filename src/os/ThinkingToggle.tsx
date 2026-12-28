import { Brain } from "lucide-react";
import { useChatStore } from "../store/chatStore";

export function ThinkingToggle() {
  const active = useChatStore((s) => s.thinking);
  const set = useChatStore((s) => s.setThinking);
  const busy = useChatStore((s) => s.isStreaming);
  return (
    <button
      type="button"
      className="thinking-toggle"
      aria-label="Thinking"
      aria-pressed={active}
      disabled={busy}
      title={
        active
          ? "Thinking on · request a short plan when sending"
          : "Thinking off · send without a separate plan"
      }
      onClick={() => set(!active)}
    >
      <Brain size={17} />
      <span>Thinking</span>
    </button>
  );
}
