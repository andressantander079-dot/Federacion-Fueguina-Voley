-- Fix: Un borrador que fue abierto con sets_history vacío [0-0, finished: false] NO debe bloquear el reseteo de llaves.
-- Solo se bloquea si algún partido está en curso, suspendido, finalizado, con planilla enviada o con al menos 1 punto/set jugado.

CREATE OR REPLACE FUNCTION public.rpc_reset_playoff_bracket(
  p_tournament_id UUID,
  p_security_pin  TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_role     TEXT;
  v_started_count INTEGER;
  v_deleted_count INTEGER;
BEGIN
  SELECT role INTO v_user_role FROM public.profiles WHERE id = auth.uid();
  IF v_user_role IS NULL OR v_user_role NOT IN ('admin', 'superadmin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No autorizado: se requiere rol de Administrador.');
  END IF;

  IF p_security_pin IS NULL OR TRIM(p_security_pin) <> '1004' THEN
    RETURN jsonb_build_object('success', false, 'error', 'PIN de seguridad administrativo incorrecto.');
  END IF;

  SELECT COUNT(*) INTO v_started_count
  FROM public.matches m
  WHERE m.tournament_id = p_tournament_id
    AND m.es_playoff = true
    AND m.es_bye = false
    AND (
      m.status IN ('en_curso', 'live', 'finalizado', 'finished', 'suspendido')
      OR m.sheet_status IN ('submitted', 'suspended')
      OR (
        m.sheet_data IS NOT NULL
        AND m.sheet_data ? 'sets_history'
        AND jsonb_typeof(m.sheet_data->'sets_history') = 'array'
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements(m.sheet_data->'sets_history') AS s
          WHERE COALESCE(NULLIF(s->>'home', '')::INTEGER, 0) > 0
             OR COALESCE(NULLIF(s->>'away', '')::INTEGER, 0) > 0
             OR COALESCE((s->>'finished')::BOOLEAN, false) = true
        )
      )
    );

  IF v_started_count > 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'No se pueden regenerar las llaves: ya existen partidos de Play-Off iniciados, suspendidos o finalizados.'
    );
  END IF;

  UPDATE public.matches
  SET siguiente_partido_ganador_id = NULL,
      siguiente_partido_perdedor_id = NULL
  WHERE tournament_id = p_tournament_id
    AND es_playoff = true;

  DELETE FROM public.matches
  WHERE tournament_id = p_tournament_id
    AND es_playoff = true;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  RETURN jsonb_build_object('success', true, 'deleted_count', v_deleted_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_reset_playoff_bracket(UUID, TEXT) TO authenticated;
