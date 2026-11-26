"use client";

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/utils/cn";

/**
 * Centered modal in a body portal (z-50: it may open ON TOP of the task
 * popup, which sits at z-40). Escape and backdrop click close it.
 */
export function Dialog({
  open,
  onClose,
  title,
  overline,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  overline?: string;
  children: ReactNode;
  className?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Don't let the task popup underneath close too.
        e.stopImmediatePropagation();
        onClose();
      }
    };
    // Capture phase: runs before the TaskModal's own Escape listener.
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", damping: 30, stiffness: 400 }}
            className={cn(
              "relative flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-canvas shadow-pop",
              className,
            )}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line bg-surface px-5 py-3.5">
              <div className="min-w-0">
                {overline && <p className="type-overline">{overline}</p>}
                <h2 className="text-base font-semibold text-ink">{title}</h2>
              </div>
              <IconButton label="Cerrar" onClick={onClose}>
                <X className="h-5 w-5" />
              </IconButton>
            </div>
            <div className="overflow-y-auto px-5 py-5">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
