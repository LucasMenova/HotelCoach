// Centraliza tradução de erros que vêm do banco (RAISE EXCEPTION em
// inglês nas RPCs SQL) pras chaves de translations.ts. Assim o usuário
// nunca vê string hardcoded em outro idioma — sempre passa pelo t().
//
// Uso:
//   const { t } = useTheme()
//   const msg = translateRpcError(error, t)
//   toast.error(msg)
//
// Os patterns vêm dos `RAISE EXCEPTION ... USING ERRCODE = '22023'`
// das migrations 030/031/041 etc. Códigos Postgres conhecidos:
//   42883 = undefined_function (RPC não migrada)
//   23P01 = exclusion_violation (overbooking)
//   22023 = invalid_parameter_value (regra de negócio violada)

export type RpcError = { code?: string; message?: string } | null | undefined

export function translateRpcError(
  err: RpcError,
  t: (k: string) => string,
): string {
  if (!err) return t('common.error')

  const code = err.code
  const msg = err.message ?? ''

  // Códigos Postgres bem definidos
  if (code === '42883') return t('res.rpcMissing')
  if (code === '23P01') return t('res.overbookingBlocked')

  // Status-locked operations — RAISE EXCEPTION em inglês nas RPCs.
  // Match em ordem de especificidade: mais específicos primeiro.
  if (/Cannot move (?:a )?reservation in status/i.test(msg)) {
    return t('res.statusLocked.move')
  }
  if (/Cannot check in reservation in status/i.test(msg)) {
    return t('res.statusLocked.checkIn')
  }
  if (/Cannot check out reservation in status/i.test(msg)) {
    return t('res.statusLocked.checkOut')
  }
  if (/Cannot cancel reservation/i.test(msg)) {
    return t('res.statusLocked.cancel')
  }
  if (/Cannot edit reservation in status/i.test(msg)) {
    return t('res.editStatusLocked')
  }
  if (/Cannot split folio in status/i.test(msg)) {
    return t('res.splitStatusLocked')
  }
  if (/Cannot mark.*no.?show/i.test(msg)) {
    return t('res.statusLocked.noShow')
  }
  if (/Cannot revert (?:from |reservation )?status/i.test(msg)) {
    return t('res.statusLocked.revert')
  }
  if (/Folio balance/i.test(msg)) {
    return t('res.balanceDue')
  }
  if (/(?:leave source folio empty|Cannot move all)/i.test(msg)) {
    return t('res.splitItemsAll')
  }
  if (/folio_item_ids must not be empty/i.test(msg)) {
    return t('res.splitItemsEmpty')
  }
  if (/(?:exceeds? max|Tipo de quarto aceita)/i.test(msg)) {
    return t('res.editOccupancyExceeded')
  }
  if (/check_out.*posterior|check_out_date.*check_in_date/i.test(msg)) {
    return t('res.editInvalidDates')
  }
  if (/Assign a room before check-?in/i.test(msg)) {
    return t('res.assignRoomFirst')
  }
  if (/Reservation .* not found/i.test(msg)) {
    return t('res.notFound')
  }
  if (/has no items/i.test(msg)) {
    return t('res.statusLocked.noItems')
  }

  // Sprint 12 — Pricing avançado (apply_promo_code / remove_promo_code)
  if (/promo_code_not_found/i.test(msg)) return t('promo.errorNotFound')
  if (/promo_already_applied/i.test(msg)) return t('promo.errorAlreadyApplied')
  if (/promo_not_yet_valid/i.test(msg)) return t('promo.errorNotYetValid')
  if (/promo_expired/i.test(msg)) return t('promo.errorExpired')
  if (/promo_usage_limit_reached/i.test(msg)) return t('promo.errorLimitReached')
  if (/promo_min_amount_not_met/i.test(msg)) return t('promo.errorMinAmount')
  if (/promo_min_nights_not_met/i.test(msg)) return t('promo.errorMinNights')
  if (/promo_channel_not_allowed/i.test(msg)) return t('promo.errorChannel')
  if (/no_promo_to_remove/i.test(msg)) return t('promo.errorNoPromo')
  if (/reservation_status_invalid/i.test(msg)) return t('promo.errorReservationStatus')

  // Fallback — devolve a mensagem do banco se nada bateu.
  return msg || t('common.error')
}
