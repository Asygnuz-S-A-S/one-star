"use client"

import { useState, useTransition } from "react"
import { syncAdSpendAction, type SyncAdSpendActionResult } from "@/app/admin/analitica/actions"

interface SyncAdSpendButtonProps {
  /** Sin credenciales no tiene sentido pedirle nada a Meta. */
  disabled?: boolean
}

/** Botón «Sincronizar inversión»: baja de Meta los últimos 30 días y los guarda. */
export default function SyncAdSpendButton({ disabled = false }: SyncAdSpendButtonProps) {
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<SyncAdSpendActionResult | null>(null)

  function handleClick() {
    setResult(null)
    startTransition(async () => {
      setResult(await syncAdSpendAction())
    })
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        onClick={handleClick}
        disabled={disabled || pending}
        className="rounded-lg border border-[#1C1C1C] px-4 py-2 font-barlow text-xs font-bold uppercase tracking-widest text-[#1C1C1C] transition-colors hover:bg-[#1C1C1C] hover:text-white disabled:cursor-not-allowed disabled:opacity-50 dark:border-white dark:text-white dark:hover:bg-white dark:hover:text-black"
      >
        {pending ? "Sincronizando…" : "Sincronizar inversión"}
      </button>
      {result && (
        <p
          role="status"
          className={`max-w-md rounded-lg px-3 py-2 text-right font-montserrat text-xs ${
            result.success
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
              : "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300"
          }`}
        >
          {result.message}
        </p>
      )}
    </div>
  )
}
