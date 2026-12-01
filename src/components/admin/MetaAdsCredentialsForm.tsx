"use client"

import { useActionState } from "react"
import {
  updateMetaMarketingAction,
  updateMetaMessagingAction,
  type MetaCredentialsActionResult,
} from "@/app/admin/integraciones/actions"
import type { MetaAdsSettingsDTO } from "@/server/services/store-settings.service"
import SyncAdSpendButton from "@/components/admin/SyncAdSpendButton"

interface MetaAdsCredentialsFormProps {
  settings: MetaAdsSettingsDTO
}

type FormState = MetaCredentialsActionResult | null

const inputClass =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-[#1C1C1C] focus:outline-none focus:ring-2 focus:ring-[#E31C23]"
const labelClass = "mb-1 block text-xs font-semibold text-[#4A4A4A]"
const hintClass = "mt-1 text-xs text-gray-400"

/** Parámetros de URL que deben llevar los anuncios para que el cruce funcione. */
const AD_URL_PARAMETERS =
  "utm_id={{campaign.id}}&utm_source=meta&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.id}}&utm_term={{adset.id}}"

/**
 * Credenciales de pauta en Meta que viven en Integraciones → Marketing:
 * la API de Marketing (inversión) y la API de Conversiones de mensajería.
 * Los tokens se escriben pero nunca vuelven al navegador: solo `••••1234`.
 */
export default function MetaAdsCredentialsForm({ settings }: MetaAdsCredentialsFormProps) {
  return (
    <div className="space-y-6">
      <MarketingCard settings={settings} />
      <MessagingCard settings={settings} />
    </div>
  )
}

function MarketingCard({ settings }: MetaAdsCredentialsFormProps) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    async (_previous, formData) => updateMetaMarketingAction(formData),
    null,
  )

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#1C1C1C]">Inversión publicitaria (API de Marketing)</h2>
          <p className="mt-1 text-sm text-gray-500">
            Baja de Meta lo invertido por campaña y por día para calcular el ROAS en Analítica.
          </p>
        </div>
        <StatusPill
          on={settings.marketingReady}
          onLabel="Inversión conectada"
          offLabel="Falta cuenta o token"
        />
      </header>

      <form action={formAction} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="meta-ad-account" className={labelClass}>
              ID de la cuenta publicitaria
            </label>
            <input
              id="meta-ad-account"
              name="adAccountId"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={settings.adAccountId ?? ""}
              placeholder="act_123456789012345"
              className={inputClass}
            />
            <p className={hintClass}>
              Configuración del negocio → Cuentas publicitarias. Sirve con o sin «act_».
            </p>
          </div>
          <div>
            <label htmlFor="meta-marketing-token" className={labelClass}>
              Token con permiso ads_read
            </label>
            <input
              id="meta-marketing-token"
              name="accessToken"
              type="password"
              autoComplete="new-password"
              placeholder={
                settings.marketingTokenMasked
                  ? `Guardado (${settings.marketingTokenMasked}). Deja vacío para conservarlo.`
                  : "Token de un usuario del sistema"
              }
              className={inputClass}
            />
            {settings.marketingTokenMasked && (
              <label className="mt-2 flex items-center gap-2 text-xs text-[#4A4A4A]">
                <input
                  type="checkbox"
                  name="clearAccessToken"
                  className="h-3.5 w-3.5 accent-[#E31C23]"
                />
                Eliminar el token guardado
              </label>
            )}
            <p className={hintClass}>Se guarda en el servidor y nunca se envía al navegador.</p>
          </div>
        </div>

        <div className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-[#4A4A4A]">
          <p className="font-semibold">El cruce es por id de campaña, no por nombre.</p>
          <p className="mt-1">
            Pega esto en «Parámetros de URL» de cada anuncio para que la venta llegue con el id:
          </p>
          <code className="mt-1 block break-all text-[11px] text-[#1C1C1C]">{AD_URL_PARAMETERS}</code>
        </div>

        <FormStatus state={state} successText="Cuenta publicitaria guardada." />

        <div className="flex flex-wrap items-start justify-end gap-3">
          <SyncAdSpendButton disabled={!settings.marketingReady} />
          <SubmitButton pending={pending} label="Guardar inversión" />
        </div>
      </form>
    </section>
  )
}

function MessagingCard({ settings }: MetaAdsCredentialsFormProps) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    async (_previous, formData) => updateMetaMessagingAction(formData),
    null,
  )
  const hasAny = Boolean(
    settings.whatsappDatasetIdMasked ||
      settings.whatsappBusinessIdMasked ||
      settings.messagingTokenMasked,
  )

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#1C1C1C]">Conversiones de WhatsApp (mensajería)</h2>
          <p className="mt-1 text-sm text-gray-500">
            Avisa a Meta de las ventas que nacen en anuncios de Click-to-WhatsApp. Es otro canal que
            el píxel, con su propio conjunto de datos y token.
          </p>
        </div>
        <StatusPill
          on={settings.messagingReady}
          onLabel="Mensajería conectada"
          offLabel="Faltan credenciales"
        />
      </header>

      <form action={formAction} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SecretField
            id="meta-wa-dataset"
            name="datasetId"
            label="ID del conjunto de datos"
            masked={settings.whatsappDatasetIdMasked}
            emptyPlaceholder="Conjunto de datos de la cuenta de WhatsApp"
            numeric
          />
          <SecretField
            id="meta-wa-business"
            name="whatsappBusinessId"
            label="ID de la cuenta de WhatsApp Business"
            masked={settings.whatsappBusinessIdMasked}
            emptyPlaceholder="WhatsApp Manager → Cuenta"
            numeric
          />
        </div>
        <SecretField
          id="meta-wa-token"
          name="accessToken"
          label="Token con permiso whatsapp_business_manage_events"
          masked={settings.messagingTokenMasked}
          emptyPlaceholder="Token con acceso avanzado al permiso"
          password
        />
        <p className={hintClass}>
          Los tres valores se guardan en el servidor y nunca se muestran completos. Un campo vacío
          conserva lo guardado.
        </p>
        {hasAny && (
          <label className="flex items-center gap-2 text-xs text-[#4A4A4A]">
            <input type="checkbox" name="clear" className="h-3.5 w-3.5 accent-[#E31C23]" />
            Eliminar las tres credenciales de WhatsApp
          </label>
        )}

        <FormStatus state={state} successText="Credenciales de WhatsApp guardadas." />

        <div className="flex justify-end">
          <SubmitButton pending={pending} label="Guardar WhatsApp" />
        </div>
      </form>
    </section>
  )
}

function SecretField({
  id,
  name,
  label,
  masked,
  emptyPlaceholder,
  numeric = false,
  password = false,
}: {
  id: string
  name: string
  label: string
  masked: string | null
  emptyPlaceholder: string
  numeric?: boolean
  password?: boolean
}) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={password ? "password" : "text"}
        inputMode={numeric ? "numeric" : undefined}
        autoComplete={password ? "new-password" : "off"}
        placeholder={masked ? `Guardado (${masked}). Deja vacío para conservarlo.` : emptyPlaceholder}
        className={inputClass}
      />
    </div>
  )
}

function FormStatus({ state, successText }: { state: FormState; successText: string }) {
  if (!state) return null
  return (
    <p
      role="status"
      className={`rounded-lg px-3 py-2 text-sm ${
        state.success ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
      }`}
    >
      {state.success ? successText : state.error}
    </p>
  )
}

function SubmitButton({ pending, label }: { pending: boolean; label: string }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-lg bg-[#E31C23] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {pending ? "Guardando…" : label}
    </button>
  )
}

function StatusPill({ on, onLabel, offLabel }: { on: boolean; onLabel: string; offLabel: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
        on ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-500"
      }`}
    >
      <span
        className={`inline-block h-2 w-2 rounded-full ${on ? "bg-emerald-500" : "bg-gray-400"}`}
        aria-hidden
      />
      {on ? onLabel : offLabel}
    </span>
  )
}
