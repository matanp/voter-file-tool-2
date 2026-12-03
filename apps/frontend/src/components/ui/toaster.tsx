"use client"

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

export function Toaster() {
  const { toasts } = useToast()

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
      <ToastViewport />
    </ToastProvider>
  )
}
