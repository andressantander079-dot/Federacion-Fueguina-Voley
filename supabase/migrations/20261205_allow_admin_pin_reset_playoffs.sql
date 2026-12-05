-- Permitir que Administración reinicie/regenere la etapa de Play-Offs en cualquier momento
-- validando rol 'admin'/'superadmin' y el PIN de seguridad administrativo "1004".
-- Regla de integridad: solo elimina partidos con es_playoff = true; la fase regular permanece 100% intacta.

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
  v_deleted_count INTEGER;
BEGIN
  SELECT role INTO v_user_role FROM public.profiles WHERE id = auth.uid();
  IF v_user_role IS NULL OR v_user_role NOT IN ('admin', 'superadmin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No autorizado: se requiere rol de Administrador.');
  END IF;

  IF p_security_pin IS NULL OR TRIM(p_security_pin) <> '1004' THEN
    RETURN jsonb_build_object('success', false, 'error', 'PIN de seguridad administrativo incorrecto.');
  END IF;

  -- Desvincular auto-referencias y eliminar únicamente las llaves de Play-Off de este torneo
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
