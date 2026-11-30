'use client'

/**
 * Mostra os códigos de recuperação UMA vez (copiar / baixar .txt) e pede a
 * confirmação de que foram guardados antes de fechar.
 */
import { useState } from 'react'
import { Check, Copy, Download, KeyRound } from 'lucide-react'
import toast from 'react-hot-toast'
import { cn } from '@/lib/utils'

export function RecoveryCodesPanel({ codes, onDone, email }: { codes: string[]; onDone: () => void; email?: string }) {
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const text = [
    'Mobius Hotel · códigos de recuperação',
    email ? `Conta: ${email}` : '',
    `Gerados em ${new Date().toLocaleString('pt-BR')}`,
    'Cada código vale uma vez.',
    '',
    ...codes,
  ]
    .filter((l, i) => l !== '' || i === 4)
    .join('\n')

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      setCopied(true)
      toast.success('Códigos copiados.')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error('Não foi possível copiar.')
    }
  }

  const download = () => {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'mobius-hotel-codigos-de-recuperacao.txt'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-clay-400/10 text-clay-500">
          <KeyRound size={18} strokeWidth={1.5} />
        </span>
        <div>
          <p className="font-display text-[20px] leading-tight text-ink-700">Guarde estes 10 códigos.</p>
          <p className="mt-1 text-sm text-ink-400">
            Servem para entrar se você perder o celular. Cada um vale uma vez. Não aparecem de novo.
          </p>
        </div>
      </div>

      <ol className="grid grid-cols-2 gap-2 rounded-[18px] border border-bone-200 bg-bone-100 p-4">
        {codes.map((c, i) => (
          <li key={c} className="flex items-center gap-2 font-mono text-[14px] tracking-[0.08em] text-ink-700">
            <span className="w-5 text-right text-[10px] text-ink-300">{String(i + 1).padStart(2, '0')}</span>
            <span className="select-all">{c}</span>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copy} className="cc-btn-secondary !py-2 !text-xs">
          {copied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
          {copied ? 'Copiados' : 'Copiar'}
        </button>
        <button type="button" onClick={download} className="cc-btn-secondary !py-2 !text-xs">
          <Download size={14} strokeWidth={1.5} />
          Baixar .txt
        </button>
      </div>

      <label
        className={cn(
          'flex cursor-pointer items-start gap-3 rounded-[14px] border px-3.5 py-3 transition-colors duration-mh-fast',
          saved ? 'border-sage-500/30 bg-sage-500/[0.07]' : 'border-bone-200',
        )}
      >
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-0.5 h-4 w-4 accent-clay-500" />
        <span className="text-sm text-ink-700">Guardei os códigos em lugar seguro.</span>
      </label>

      <div className="flex justify-end">
        <button type="button" onClick={onDone} disabled={!saved} className="cc-btn-primary">
          <Check size={14} strokeWidth={1.5} />
          Concluir
        </button>
      </div>
    </div>
  )
}
