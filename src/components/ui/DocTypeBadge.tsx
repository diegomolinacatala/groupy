import type { CSSProperties, ReactNode } from "react";
import { DOC_TYPE_META, type TaskDocType } from "@/lib/data/types";
import { cn } from "@/lib/utils/cn";

// The tool a task is done in, drawn as its app's mark: Word blue with a W,
// PowerPoint orange with a P, the GitHub cat, Excel green… Not the official
// artwork — close enough to recognise at a glance, drawn here so it stays
// crisp at any size and needs no asset.

/** Brand-ish gradient + glyph per type. */
const TOOL_ART: Record<
  TaskDocType,
  { gradient: string; glyph: ReactNode; label: string }
> = {
  doc: {
    label: "Word",
    gradient: "linear-gradient(140deg, #5fb2f5 0%, #2a6fdb 48%, #163f9c 100%)",
    glyph: (
      <path
        d="M4.2 6.6 7.4 17.6 12 10.2l4.6 7.4 3.2-11"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ),
  },
  slides: {
    label: "PowerPoint",
    gradient: "linear-gradient(140deg, #ff9a6e 0%, #e0532a 50%, #a9331a 100%)",
    glyph: (
      <path
        d="M8.5 18.2V5.8h4.6a3.9 3.9 0 0 1 0 7.8H8.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ),
  },
  sheet: {
    label: "Excel",
    gradient: "linear-gradient(140deg, #4fd690 0%, #16884a 52%, #0b5a31 100%)",
    glyph: (
      <path
        d="m7.2 6.2 9.6 11.6m0-11.6-9.6 11.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    ),
  },
  pdf: {
    label: "PDF",
    gradient: "linear-gradient(140deg, #ff7b7b 0%, #db2f2f 55%, #a51c1c 100%)",
    glyph: (
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M7 3.8h7l4 4v12.4H7z" />
        <path d="M13.6 3.8v4.4H18" />
        <path d="M9.6 13.4h5M9.6 16.4h3.4" strokeLinecap="round" />
      </g>
    ),
  },
  code: {
    label: "GitHub",
    gradient: "linear-gradient(140deg, #4b525d 0%, #24292f 50%, #0d1117 100%)",
    glyph: (
      <path
        fill="currentColor"
        d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.3 4.7 18.3 5 18.3 5c.7 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .3"
      />
    ),
  },
  image: {
    label: "Imagen",
    gradient: "linear-gradient(140deg, #d59bff 0%, #8b48ea 52%, #5b21b6 100%)",
    glyph: (
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <rect x="4" y="5" width="16" height="14" rx="2.5" />
        <circle cx="9.2" cy="10" r="1.6" fill="currentColor" stroke="none" />
        <path d="m5 17.4 4.6-4.4 3.2 3 2.4-2.2 3.8 3.6" strokeLinecap="round" />
      </g>
    ),
  },
};

function Glyph({ docType, size }: { docType: TaskDocType; size: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden
      className="drop-shadow-[0_1px_0.5px_rgba(0,0,0,0.25)] transition-transform duration-300 ease-[var(--ease-spring)]"
    >
      {TOOL_ART[docType].glyph}
    </svg>
  );
}

/**
 * Compact app mark (a rounded tile) for a task's tool. Renders nothing when
 * the task has no type. `scale` follows a size-by-importance context, softly
 * clamped so it stays legible small and never shouts big.
 */
export function DocTypeBadge({
  docType,
  className,
  scale = 1,
}: {
  docType: TaskDocType | null;
  className?: string;
  scale?: number;
}) {
  if (!docType) return null;
  const s = Math.min(Math.max(scale, 0.85), 1.6);
  const box = Math.round(18 * s);
  return (
    <span
      title={DOC_TYPE_META[docType].label}
      style={{ width: box, height: box, backgroundImage: TOOL_ART[docType].gradient }}
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-[6px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_1px_2px_rgba(0,0,0,0.15)]",
        className,
      )}
    >
      <Glyph docType={docType} size={Math.round(box * 0.68)} />
    </span>
  );
}

/**
 * The same mark as a full-height TAB glued to the card's left wall: it
 * cancels the card's padding (pass the card's own padding as `inset`) so the
 * colour runs edge to edge, top to bottom. Hovering the card (`group/node`
 * or `group/chip`) nudges the glyph.
 */
export function ToolTab({
  docType,
  scale = 1,
  inset,
  radius = 6,
  clearPort = false,
}: {
  docType: TaskDocType | null;
  scale?: number;
  /** The card's padding, which the tab swallows to reach the walls. */
  inset: { top: number; left: number; bottom: number };
  /** Inner radius of the card's left corners. */
  radius?: number;
  /** The card has a connection port on its left wall (map nodes). */
  clearPort?: boolean;
}) {
  if (!docType) return null;
  const s = Math.min(Math.max(scale, 0.85), 1.7);
  const width = Math.round((clearPort ? 32 : 28) * s);
  const style: CSSProperties = {
    width,
    // The card's "depende de" port sits on the left wall: keep the glyph
    // clear of it.
    paddingLeft: clearPort ? Math.round(7 * s) : 0,
    marginTop: -inset.top,
    marginBottom: -inset.bottom,
    marginLeft: -inset.left,
    borderTopLeftRadius: radius,
    borderBottomLeftRadius: radius,
    backgroundImage: TOOL_ART[docType].gradient,
  };
  return (
    <span
      title={TOOL_ART[docType].label}
      style={style}
      className="tool-tab relative grid shrink-0 place-items-center self-stretch overflow-hidden text-white shadow-[inset_-1px_0_0_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.25)] [&_svg]:group-hover/node:scale-115 [&_svg]:group-hover/chip:scale-115"
    >
      <Glyph docType={docType} size={Math.round(width * 0.5)} />
    </span>
  );
}

/** Display name of the app behind a type ("Word", "GitHub"…). */
export function toolLabel(docType: TaskDocType): string {
  return TOOL_ART[docType].label;
}
