"use client"

import * as React from "react"
import { AlertCircle, CheckCircle2, Info } from "lucide-react"

import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  type ToastProps,
} from "~/components/ui/toast"
import { useToast } from "~/components/ui/use-toast"

type Variant = NonNullable<ToastProps["variant"]>

const ICONS: Record<Variant, React.ReactNode> = {
  default: <Info className="mt-px h-5 w-5 shrink-0 text-info-solid" aria-hidden />,
  success: (
    <CheckCircle2 className="mt-px h-5 w-5 shrink-0 text-success-solid" aria-hidden />
  ),
  destructive: (
    <AlertCircle className="mt-px h-5 w-5 shrink-0 text-danger-solid" aria-hidden />
  ),
}

/**
 * How long each kind stays up (Radix pauses the timer while the toast is hovered or
 * focused). Errors stay until dismissed or replaced by the next toast, so nobody
 * misses one because they read slowly or were looking away (WCAG 2.2.1).
 */
const DURATION_MS: Record<Variant, number> = {
  success: 4000,
  default: 5000,
  destructive: Infinity,
}

/**
 * While a toast is showing, publishes the toast area's height as `--toast-inset` on
 * `<html>`, so layouts can reserve that much space at the bottom and whatever a toast
 * would cover stays reachable. Errors stay up until dismissed, so without this they could
 * hide the button needed to retry.
 *
 * - The root `main` reserves it at every width: some pages, and the workspaces' lists, end
 *   in a button at the bottom left, under the toast. The page then scrolls past it.
 * - `ActionDrawerFooter` reserves it below `lg`, where a toast can overlap the drawer.
 * - The eligibility flag review sheet reserves it whenever it's open.
 * - The full-height workspaces and `DialogContent` reserve it on phones (`max-sm:`), where
 *   toasts span the full width.
 */
export const TOAST_INSET_VAR = "--toast-inset"

function useToastInset(
  viewportRef: React.RefObject<HTMLOListElement | null>,
  showing: boolean,
) {
  React.useEffect(() => {
    const viewport = viewportRef.current
    if (!showing || !viewport) return

    const root = document.documentElement
    const apply = () => {
      root.style.setProperty(
        TOAST_INSET_VAR,
        `${Math.ceil(viewport.getBoundingClientRect().height)}px`,
      )
    }
    apply()
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply)
    observer?.observe(viewport)

    return () => {
      observer?.disconnect()
      root.style.removeProperty(TOAST_INSET_VAR)
    }
  }, [viewportRef, showing])
}

export function Toaster() {
  const { toasts } = useToast()
  const viewportRef = React.useRef<HTMLOListElement>(null)
  // A dismissed toast stays listed while it fades out, so the space is released
  // only after it has gone and content doesn't jump behind it.
  useToastInset(viewportRef, toasts.length > 0)

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, variant, duration, ...props }) {
        const kind: Variant = variant ?? "default"
        return (
          <Toast
            key={id}
            variant={kind}
            duration={duration ?? DURATION_MS[kind]}
            // Errors interrupt (assertive); everything else is polite, so it queues
            // behind whatever the screen reader is saying, such as a focus move.
            type={kind === "destructive" ? "foreground" : "background"}
            {...props}
          >
            {ICONS[kind]}
            <div className="grid min-w-0 flex-1 gap-0.5">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
              {action}
            </div>
            <ToastClose />
          </Toast>
        )
      })}
      <ToastViewport ref={viewportRef} />
    </ToastProvider>
  )
}
