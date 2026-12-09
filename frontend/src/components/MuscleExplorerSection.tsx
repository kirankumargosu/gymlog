import { useEffect, useRef } from "react";

export default function MuscleExplorerSection() {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  function resizeFrame() {
    observerRef.current?.disconnect();
    const frame = frameRef.current;
    const content = frame?.contentDocument;
    if (!frame || !content?.body) return;

    const appTheme = document.documentElement;
    const frameTheme = content.documentElement;
    frameTheme.dataset.theme = appTheme.dataset.theme || "light";
    const appStyles = getComputedStyle(appTheme);
    for (const property of [
      "--accent",
      "--body-background",
      "--button-primary",
      "--line",
      "--surface",
      "--surface-highlight",
      "--surface-raised",
      "--text",
      "--text-muted",
      "--error",
    ]) {
      frameTheme.style.setProperty(property, appStyles.getPropertyValue(property));
    }
    const updateHeight = () => {
      frame.style.height = `${Math.max(content.body.scrollHeight, content.documentElement.scrollHeight)}px`;
    };
    updateHeight();
    observerRef.current = new ResizeObserver(updateHeight);
    observerRef.current.observe(content.body);
    observerRef.current.observe(content.documentElement);
  }

  useEffect(() => () => observerRef.current?.disconnect(), []);

  return (
    <details className="plan-muscle-explorer">
      <summary>
        <span>Explore exercises by muscle</span>
        <span className="muted">Choose areas to find exercises</span>
      </summary>
      <iframe
        ref={frameRef}
        className="plan-muscle-explorer-frame"
        src="/muscle-selector.html"
        title="Muscle Explorer. Select muscles to find matching exercises from your plan."
        loading="lazy"
        onLoad={resizeFrame}
      />
    </details>
  );
}
