export interface FriendlyErrorResult {
  message: string;
  isAuthError: boolean;
}

/**
 * Traduce errores técnicos de Supabase / PostgreSQL / Auth a mensajes simples y claros en español.
 */
export function translateSupabaseError(
  err: unknown,
  fallback = 'Ocurrió un error inesperado al guardar los datos. Intentá nuevamente.'
): FriendlyErrorResult {
  const rawMessage =
    typeof err === 'string'
      ? err
      : (err as any)?.message || (err as any)?.error_description || (err as any)?.details || '';
  const code = String((err as any)?.code || '');
  const lower = String(rawMessage).toLowerCase();

  // 1. Sesión vencida, token inválido o bloqueo por permisos (RLS)
  if (
    code === '42501' ||
    lower.includes('row-level security') ||
    lower.includes('violates row-level security') ||
    lower.includes('permission denied') ||
    lower.includes('invalid refresh token') ||
    lower.includes('refresh token not found') ||
    lower.includes('jwt expired') ||
    lower.includes('jwt') ||
    lower.includes('no autorizado') ||
    lower.includes('not authenticated')
  ) {
    return {
      isAuthError: true,
      message:
        'Tu sesión de administrador venció o se cerró en este navegador. Por seguridad, el sistema bloqueó la acción. Volvé a iniciar sesión e intentá nuevamente.',
    };
  }

  // 2. Problemas de conexión / red
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('timeout')
  ) {
    return {
      isAuthError: false,
      message:
        'No se pudo conectar con el servidor. Revisá tu conexión a internet e intentá de nuevo.',
    };
  }

  // 3. Clave duplicada
  if (code === '23505' || lower.includes('duplicate key') || lower.includes('already exists')) {
    return {
      isAuthError: false,
      message:
        'Estos datos ya estaban registrados (posible duplicado). Recargá la página para ver el estado actualizado.',
    };
  }

  // 4. Referencia inexistente (FK)
  if (code === '23503' || lower.includes('foreign key')) {
    return {
      isAuthError: false,
      message:
        'Uno de los equipos, canchas o referencias seleccionadas ya no existe en la base de datos. Recargá la página e intentá nuevamente.',
    };
  }

  // 5. Restricción de valores válidos (CHECK)
  if (code === '23514' || lower.includes('check constraint')) {
    return {
      isAuthError: false,
      message:
        'Alguno de los valores ingresados (fase, formato de sets o estado) no es válido. Revisá los campos e intentá nuevamente.',
    };
  }

  // 6. Columna o tabla faltante (PGRST / 42703)
  if (code === '42703' || code === '42P01' || lower.includes('does not exist')) {
    return {
      isAuthError: false,
      message:
        'Falta actualizar la estructura de la base de datos para esta función. Contactá a soporte técnico.',
    };
  }

  // 7. Si ya es un mensaje legible en español propio del negocio, conservarlo
  if (rawMessage && !/[a-z]+ [a-z]+ [a-z]+/.test(rawMessage)) {
    return { isAuthError: false, message: rawMessage };
  }

  // Detectar si el mensaje ya está claramente en español (ej. errores de validación propios)
  if (
    rawMessage &&
    /(equipos|llaves|partido|borrador|confirmado|bloqueado|pin|instancia|iniciados|finalizados|sesión|administrador)/i.test(
      rawMessage
    )
  ) {
    return { isAuthError: false, message: rawMessage };
  }

  return { isAuthError: false, message: fallback };
}
