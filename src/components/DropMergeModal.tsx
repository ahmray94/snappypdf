import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpDown,
  Files,
  FolderOpen,
  Printer,
  Trash2,
  X,
} from "lucide-react";
import { DropInsertPosition, PendingDropItem } from "../types/editor";
import { naturalSortByName } from "../utils/dropPrefs";

export type { PendingDropItem };

export interface DropMergePacketOptions {
  addBookmarks: boolean;
  addTocPage: boolean;
  addPageNumbers: boolean;
}

interface DropMergeModalProps {
  targetTitle: string;
  items: PendingDropItem[];
  position: DropInsertPosition;
  rememberAutoMerge: boolean;
  busy?: boolean;
  progressText?: string;
  onChangeItems: (next: PendingDropItem[]) => void;
  onChangePosition: (pos: DropInsertPosition) => void;
  onChangeRememberAutoMerge: (val: boolean) => void;
  onMerge: (printAfter: boolean, packetOpts: DropMergePacketOptions) => void;
  onOpenSeparateTabs: () => void;
  onCancel: () => void;
}

export const DropMergeModal: React.FC<DropMergeModalProps> = ({
  targetTitle,
  items,
  position,
  rememberAutoMerge,
  busy = false,
  progressText = "",
  onChangeItems,
  onChangePosition,
  onChangeRememberAutoMerge,
  onMerge,
  onOpenSeparateTabs,
  onCancel,
}) => {
  const [addBookmarks, setAddBookmarks] = useState(true);
  const [addTocPage, setAddTocPage] = useState(false);
  const [addPageNumbers, setAddPageNumbers] = useState(false);

  const packetOpts: DropMergePacketOptions = {
    addBookmarks,
    addTocPage,
    addPageNumbers,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (busy) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      } else if (e.key === "Enter" && items.length > 0) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== "BUTTON" && tag !== "INPUT" && tag !== "SELECT") {
          e.preventDefault();
          onMerge(false, packetOpts);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, items.length, onCancel, onMerge, addBookmarks, addTocPage, addPageNumbers]);

  const moveItem = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    onChangeItems(copy);
  };

  const removeItem = (id: string) => {
    const next = items.filter((it) => it.id !== id);
    if (next.length === 0) {
      onCancel();
    } else {
      onChangeItems(next);
    }
  };

  const sortNatural = () => onChangeItems(naturalSortByName(items));
  const reverseOrder = () => onChangeItems([...items].reverse());

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onCancel}>
      <div
        className="modal-card"
        style={{ width: 560, maxHeight: "86vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <Files size={18} color="var(--accent)" style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <h3 style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.25 }}>
                Merge {items.length} Dropped {items.length === 1 ? "File" : "Files"} into Open PDF
              </h3>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  marginTop: 2,
                }}
                title={targetTitle}
              >
                Target: <strong style={{ color: "var(--text-primary)" }}>{targetTitle}</strong>
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onCancel} disabled={busy} title="Cancel (Esc)">
            <X size={16} />
          </button>
        </div>

        {/* Order toolbar & Insert Position */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              className="icon-btn"
              style={{ height: 26, fontSize: 11.5 }}
              onClick={sortNatural}
              disabled={busy || items.length < 2}
              title="Sort naturally (1, 2, ..., 10)"
            >
              <ArrowDownAZ size={13} /> Sort 1–10
            </button>
            <button
              className="icon-btn"
              style={{ height: 26, fontSize: 11.5 }}
              onClick={reverseOrder}
              disabled={busy || items.length < 2}
              title="Reverse file order"
            >
              <ArrowUpDown size={13} /> Reverse
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>Insert:</span>
            <select
              className="subbar-select"
              value={position}
              disabled={busy}
              onChange={(e) => onChangePosition(e.target.value as DropInsertPosition)}
            >
              <option value="end">At End of PDF</option>
              <option value="afterCurrent">After Current Page</option>
            </select>
          </div>
        </div>

        {/* File list */}
        <div
          style={{
            border: "1px solid var(--border)",
            borderRadius: 10,
            background: "var(--bg-subtle)",
            maxHeight: 260,
            overflowY: "auto",
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          {items.map((item, idx) => (
            <div
              key={item.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "5px 8px",
                borderRadius: 7,
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
              }}
            >
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: "var(--text-muted)",
                  minWidth: 20,
                  textAlign: "right",
                }}
              >
                {idx + 1}.
              </span>
              <span className={`tab-kind-pill ${item.kind}`}>{item.kind}</span>
              <span
                style={{
                  flex: 1,
                  fontSize: 12.5,
                  fontWeight: 500,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={item.path || item.name}
              >
                {item.name}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                <button
                  className="mini-icon-btn"
                  disabled={busy || idx === 0}
                  onClick={() => moveItem(idx, -1)}
                  title="Move Up"
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  className="mini-icon-btn"
                  disabled={busy || idx === items.length - 1}
                  onClick={() => moveItem(idx, 1)}
                  title="Move Down"
                >
                  <ArrowDown size={13} />
                </button>
                <button
                  className="mini-icon-btn danger"
                  disabled={busy}
                  onClick={() => removeItem(item.id)}
                  title="Remove from drop"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Smart Packet Options */}
        <div
          style={{
            border: "1px solid var(--border)",
            borderRadius: 9,
            background: "var(--bg-subtle)",
            padding: "8px 10px",
            display: "flex",
            flexDirection: "column",
            gap: 6,
            fontSize: 12,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-muted)" }}>
            Smart Packet Options
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: busy ? "default" : "pointer", color: "var(--text-secondary)" }}>
            <input
              type="checkbox"
              checked={addBookmarks}
              disabled={busy}
              onChange={(e) => setAddBookmarks(e.target.checked)}
            />
            <span>Auto-create PDF Bookmarks named after each merged file</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: busy ? "default" : "pointer", color: "var(--text-secondary)" }}>
            <input
              type="checkbox"
              checked={addTocPage}
              disabled={busy}
              onChange={(e) => setAddTocPage(e.target.checked)}
            />
            <span>Insert Table of Contents cover page (Page 1)</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: busy ? "default" : "pointer", color: "var(--text-secondary)" }}>
            <input
              type="checkbox"
              checked={addPageNumbers}
              disabled={busy}
              onChange={(e) => setAddPageNumbers(e.target.checked)}
            />
            <span>Add continuous Page Numbers (Page 1 of N)</span>
          </label>
        </div>

        {/* Tip + Auto-merge preference */}
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 12,
            color: "var(--text-secondary)",
            cursor: busy ? "default" : "pointer",
            userSelect: "none",
          }}
        >
          <input
            type="checkbox"
            checked={rememberAutoMerge}
            disabled={busy}
            onChange={(e) => onChangeRememberAutoMerge(e.target.checked)}
          />
          <span>
            Always merge dropped files straight into the open PDF{" "}
            <span style={{ color: "var(--text-muted)" }}>(toggle anytime in Tools)</span>
          </span>
        </label>

        {busy && progressText && (
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--accent)" }}>{progressText}</div>
        )}

        {/* Footer actions */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
            marginTop: 2,
          }}
        >
          <button
            className="icon-btn"
            onClick={onOpenSeparateTabs}
            disabled={busy}
            title="Open each dropped file in its own separate tab instead"
          >
            <FolderOpen size={14} /> Open as Separate Tabs
          </button>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              className="icon-btn"
              onClick={() => onMerge(true, packetOpts)}
              disabled={busy || items.length === 0}
              title="Merge all files into this PDF and open Print dialog"
            >
              <Printer size={14} /> Merge &amp; Print
            </button>
            <button
              className="icon-btn primary"
              onClick={() => onMerge(false, packetOpts)}
              disabled={busy || items.length === 0}
              title="Merge into open PDF (Enter) • Undoable with Ctrl+Z"
            >
              <Files size={14} /> {busy ? "Merging..." : `Merge (${items.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
