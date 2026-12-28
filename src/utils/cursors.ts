import { ToolType } from "../types/document";

function svgCursor(svg: string, hotX: number, hotY: number, fallback: string): string {
  const encoded = encodeURIComponent(svg.trim());
  return `url("data:image/svg+xml,${encoded}") ${hotX} ${hotY}, ${fallback}`;
}

export function getHighContrastCursor(tool: ToolType, color = "#e11d48"): string {
  if (tool === "hand") return "grab";
  if (tool === "select") return "default";

  // High-contrast dark-outlined pen cursor with live ink color dot at the tip
  if (tool === "pen") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">
      <circle cx="4" cy="22" r="3.4" fill="#ffffff" stroke="#111827" stroke-width="1.4"/>
      <circle cx="4" cy="22" r="2" fill="${color}"/>
      <path d="M7 19 L19.5 6.5 L22.5 9.5 L10 22 L6 23 Z" fill="#111827" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M17.5 8.5 L20.5 11.5" stroke="#ffffff" stroke-width="1.4"/>
    </svg>`;
    return svgCursor(svg, 4, 22, "crosshair");
  }

  // High-contrast highlighter marker cursor with live highlight color tip
  if (tool === "highlighter") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">
      <rect x="2" y="18" width="7" height="5" rx="1.2" fill="${color}" stroke="#111827" stroke-width="1.4"/>
      <path d="M8 18 L18.5 7.5 L22.5 11.5 L12 22 Z" fill="#111827" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/>
    </svg>`;
    return svgCursor(svg, 5, 21, "crosshair");
  }

  // Bold dark I-beam with crisp white halo — clearly visible on pure white PDFs!
  if (tool === "text") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
      <path d="M8 4 H16 M8 20 H16 M12 4 V20" stroke="#ffffff" stroke-width="5" stroke-linecap="round"/>
      <path d="M8 4 H16 M8 20 H16 M12 4 V20" stroke="#111827" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`;
    return svgCursor(svg, 12, 12, "text");
  }

  // High-contrast sticky note pin cursor
  if (tool === "stickyNote") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
      <rect x="3" y="3" width="18" height="18" rx="3" fill="#fef3c7" stroke="#b45309" stroke-width="2"/>
      <path d="M7 9 H17 M7 13 H14" stroke="#92400e" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M15 21 L21 15 H15 Z" fill="#f59e0b"/>
    </svg>`;
    return svgCursor(svg, 4, 4, "crosshair");
  }

  // Bold dark-outlined eraser cursor
  if (tool === "eraser") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="8" fill="#ffffff" fill-opacity="0.85" stroke="#111827" stroke-width="2"/>
      <path d="M9 9 L15 15 M15 9 L9 15" stroke="#e11d48" stroke-width="2" stroke-linecap="round"/>
    </svg>`;
    return svgCursor(svg, 12, 12, "pointer");
  }

  // High-contrast precision crosshair for shapes, whiteout, redact, signature, image stamp
  const accent = tool === "redact" ? "#111827" : tool === "whiteout" ? "#2563eb" : "#e11d48";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path d="M12 2 V9 M12 15 V22 M2 12 H9 M15 12 H22" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M12 2 V9 M12 15 V22 M2 12 H9 M15 12 H22" stroke="#111827" stroke-width="2" stroke-linecap="round"/>
    <circle cx="12" cy="12" r="2.2" fill="${accent}" stroke="#ffffff" stroke-width="1"/>
  </svg>`;
  return svgCursor(svg, 12, 12, "crosshair");
}
