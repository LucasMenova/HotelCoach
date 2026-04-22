'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface ModalProps {
  open: boolean
  onClose: () => void
  title?: string
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg'
}

export function Modal({ open, onClose, title, children, footer, size = 'md' }: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = originalOverflow
    }
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  const widthClass = size === 'sm' ? 'max-w-sm' : size === 'lg' ? 'max-w-2xl' : 'max-w-lg'

  return createPortal(
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-ink-700/40 backdrop-blur-sm animate-[fadeIn_0.15s_ease-out]"
      onClick={e => { if (e.target === overlayRef.current) onClose() }}
    >
      <div
        className={cn(
          'bg-white dark:bg-[#1A2332] w-full rounded-t-2xl md:rounded-2xl shadow-luxury-lg overflow-hidden flex flex-col',
          'max-h-[90vh] md:max-h-[85vh]',
          widthClass,
          'md:mx-4',
        )}
        role="dialog"
        aria-modal="true"
      >
        {title && (
          <div className="flex items-center justify-between px-5 py-4 border-b border-bone-100">
            <h2 className="font-display text-lg text-ink-700">{title}</h2>
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-ink-400 hover:bg-bone-50 transition-colors"
              aria-label="Close"
            >
              <X size={18} strokeWidth={1.5} />
            </button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="px-5 py-4 border-t border-bone-100 safe-area-inset-bottom">{footer}</div>
        )}
      </div>
    </div>,
    document.body,
  )
}
