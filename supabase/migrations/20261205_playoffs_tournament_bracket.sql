-- ============================================================================
-- MIGRACIÓN: FASES FINALES / TOURNAMENT BRACKET (PLAY-OFFS)
-- Rama: feature/05-12-fases-de-las-finales
-- Regla de integridad: NO modifica ningún partido finalizado, resultado ni tabla histórica.
-- ============================================================================

-- 1. Columnas de Play-Offs en public.matches
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS es_playoff BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fase_playoff TEXT,
  ADD COLUMN IF NOT EXISTS ronda_playoff_numero INTEGER,
  ADD COLUMN IF NOT EXISTS orden_llave INTEGER,
  ADD COLUMN IF NOT EXISTS siguiente_partido_ganador_id UUID REFERENCES public.matches(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS slot_siguiente_ganador TEXT,
  ADD COLUMN IF NOT EXISTS siguiente_partido_perdedor_id UUID REFERENCES public.matches(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS slot_siguiente_perdedor TEXT,
  ADD COLUMN IF NOT EXISTS cantidad_sets INTEGER,
  ADD COLUMN IF NOT EXISTS es_bye BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS seed_local INTEGER,
  ADD COLUMN IF NOT EXISTS seed_visitante INTEGER,
  ADD COLUMN IF NOT EXISTS cancha_id UUID REFERENCES public.venues(id) ON DELETE SET NULL;

-- Constraints de integridad (idempotentes)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'matches_fase_playoff_check') THEN
    ALTER TABLE public.matches
      ADD CONSTRAINT matches_fase_playoff_check
      CHECK (fase_playoff IS NULL OR fase_playoff IN ('octavos', 'cuartos', 'semifinal', 'tercer_puesto', 'final'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'matches_slot_siguiente_ganador_check') THEN
    ALTER TABLE public.matches
      ADD CONSTRAINT matches_slot_siguiente_ganador_check
      CHECK (slot_siguiente_ganador IS NULL OR slot_siguiente_ganador IN ('local', 'visitante'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'matches_slot_siguiente_perdedor_check') THEN
    ALTER TABLE public.matches
      ADD CONSTRAINT matches_slot_siguiente_perdedor_check
      CHECK (slot_siguiente_perdedor IS NULL OR slot_siguiente_perdedor IN ('local', 'visitante'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'matches_cantidad_sets_check') THEN
    ALTER TABLE public.matches
      ADD CONSTRAINT matches_cantidad_sets_check
      CHECK (cantidad_sets IS NULL OR cantidad_sets IN (3, 5));
  END IF;
END $$;

COMMENT ON COLUMN public.matches.es_playoff IS 'true si el partido pertenece al árbol de eliminación directa (excluido de tabla regular y fixture regular)';
COMMENT ON COLUMN public.matches.fase_playoff IS 'Instancia: octavos | cuartos | semifinal | tercer_puesto | final';
COMMENT ON COLUMN public.matches.ronda_playoff_numero IS 'Orden de columna izquierda->derecha: 1=octavos, 2=cuartos, 3=semifinal, 4=final/tercer_puesto';
COMMENT ON COLUMN public.matches.orden_llave IS 'Posición vertical de la llave dentro de la ronda (1..8)';
COMMENT ON COLUMN public.matches.cantidad_sets IS 'Al mejor de 3 o 5 sets específico de este encuentro (NULL hereda de tournaments.best_of_sets)';
COMMENT ON COLUMN public.matches.es_bye IS 'true si el equipo clasificado recibe pase directo sin disputar partido';

-- 1.b Etiquetar exclusivamente los borradores vacíos de prueba ("Semifinal - Llave ...")
-- Sin tocar jamás partidos finalizados, en curso ni programados
UPDATE public.matches
SET es_playoff = true,
    fase_playoff = 'semifinal',
    ronda_playoff_numero = 3,
    orden_llave = CASE
                    WHEN round ILIKE '%Llave 1%' THEN 1
                    WHEN round ILIKE '%Llave 2%' THEN 2
                    ELSE 1
                  END
WHERE status = 'borrador'
  AND sheet_status = 'pending'
  AND round ILIKE 'Semifinal - Llave%'
  AND es_playoff = false;

-- Índices para consultas rápidas de árbol, fixture regular y designaciones
CREATE INDEX IF NOT EXISTS idx_matches_tournament_playoff
  ON public.matches (tournament_id, es_playoff, ronda_playoff_numero, orden_llave);

CREATE INDEX IF NOT EXISTS idx_matches_next_winner
  ON public.matches (siguiente_partido_ganador_id)
  WHERE siguiente_partido_ganador_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_matches_next_loser
  ON public.matches (siguiente_partido_perdedor_id)
  WHERE siguiente_partido_perdedor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_matches_status_playoff
  ON public.matches (status, es_playoff, es_bye);

-- 2. Trigger atómico de avance al cerrar planilla digital
CREATE OR REPLACE FUNCTION public.fn_advance_playoff_bracket()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_home_score   INTEGER;
  v_away_score   INTEGER;
  v_winner_id    UUID;
  v_loser_id     UUID;
  v_winner_seed  INTEGER;
  v_loser_seed   INTEGER;
BEGIN
  IF NEW.es_playoff IS NOT TRUE OR NEW.es_bye IS TRUE THEN
    RETURN NEW;
  END IF;

  IF NEW.status <> 'finalizado' OR NEW.sheet_status <> 'submitted' THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'finalizado' AND OLD.sheet_status = 'submitted' THEN
    RETURN NEW;
  END IF;

  v_home_score := COALESCE(NEW.home_score, NULLIF(NEW.sheet_data->'final_score'->>'home', '')::INTEGER, 0);
  v_away_score := COALESCE(NEW.away_score, NULLIF(NEW.sheet_data->'final_score'->>'away', '')::INTEGER, 0);

  IF v_home_score > v_away_score THEN
    v_winner_id   := NEW.home_team_id;
    v_loser_id    := NEW.away_team_id;
    v_winner_seed := NEW.seed_local;
    v_loser_seed  := NEW.seed_visitante;
  ELSIF v_away_score > v_home_score THEN
    v_winner_id   := NEW.away_team_id;
    v_loser_id    := NEW.home_team_id;
    v_winner_seed := NEW.seed_visitante;
    v_loser_seed  := NEW.seed_local;
  ELSE
    RAISE WARNING '[Playoffs] Partido % finalizado sin diferencia de sets (% - %).', NEW.id, v_home_score, v_away_score;
    RETURN NEW;
  END IF;

  -- Promover ganador al siguiente partido (pendiente de logística en 'borrador')
  IF NEW.siguiente_partido_ganador_id IS NOT NULL AND v_winner_id IS NOT NULL THEN
    IF NEW.slot_siguiente_ganador = 'local' THEN
      UPDATE public.matches
      SET home_team_id = v_winner_id,
          seed_local   = v_winner_seed,
          status       = CASE WHEN status IN ('en_curso', 'finalizado', 'suspendido', 'programado') THEN status ELSE 'borrador' END,
          is_published = CASE WHEN status IN ('en_curso', 'finalizado', 'suspendido', 'programado') THEN is_published ELSE false END
      WHERE id = NEW.siguiente_partido_ganador_id
        AND status NOT IN ('en_curso', 'finalizado');
    ELSIF NEW.slot_siguiente_ganador = 'visitante' THEN
      UPDATE public.matches
      SET away_team_id   = v_winner_id,
          seed_visitante = v_winner_seed,
          status         = CASE WHEN status IN ('en_curso', 'finalizado', 'suspendido', 'programado') THEN status ELSE 'borrador' END,
          is_published   = CASE WHEN status IN ('en_curso', 'finalizado', 'suspendido', 'programado') THEN is_published ELSE false END
      WHERE id = NEW.siguiente_partido_ganador_id
        AND status NOT IN ('en_curso', 'finalizado');
    END IF;
  END IF;

  -- Promover perdedor al nodo de 3er y 4to puesto (mantiene 'sugerido' o 'borrador')
  IF NEW.siguiente_partido_perdedor_id IS NOT NULL AND v_loser_id IS NOT NULL THEN
    IF NEW.slot_siguiente_perdedor = 'local' THEN
      UPDATE public.matches
      SET home_team_id = v_loser_id,
          seed_local   = v_loser_seed
      WHERE id = NEW.siguiente_partido_perdedor_id
        AND status NOT IN ('cancelado', 'en_curso', 'finalizado');
    ELSIF NEW.slot_siguiente_perdedor = 'visitante' THEN
      UPDATE public.matches
      SET away_team_id   = v_loser_id,
          seed_visitante = v_loser_seed
      WHERE id = NEW.siguiente_partido_perdedor_id
        AND status NOT IN ('cancelado', 'en_curso', 'finalizado');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_advance_playoff_bracket ON public.matches;

CREATE TRIGGER trigger_advance_playoff_bracket
AFTER UPDATE OF status, sheet_status, home_score, away_score
ON public.matches
FOR EACH ROW
EXECUTE FUNCTION public.fn_advance_playoff_bracket();

-- 3. RPC atómica: Resetear / Regenerar llaves con PIN "1004"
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
  FROM public.matches
  WHERE tournament_id = p_tournament_id
    AND es_playoff = true
    AND es_bye = false
    AND (
      status IN ('en_curso', 'live', 'finalizado', 'finished', 'suspendido')
      OR sheet_status IN ('submitted', 'suspended')
      OR (
        sheet_data IS NOT NULL
        AND sheet_data ? 'sets_history'
        AND jsonb_typeof(sheet_data->'sets_history') = 'array'
        AND jsonb_array_length(sheet_data->'sets_history') > 0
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

-- 4. RPC atómica: Intercambiar equipos en borrador con bloqueo y sincronización de BYEs
CREATE OR REPLACE FUNCTION public.rpc_swap_playoff_slots(
  p_match_a_id UUID,
  p_slot_a     TEXT,
  p_match_b_id UUID,
  p_slot_b     TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_role     TEXT;
  v_a             public.matches%ROWTYPE;
  v_b             public.matches%ROWTYPE;
  v_team_a        UUID;
  v_seed_a        INTEGER;
  v_team_b        UUID;
  v_seed_b        INTEGER;
  v_next_a_status TEXT;
  v_next_b_status TEXT;
BEGIN
  SELECT role INTO v_user_role FROM public.profiles WHERE id = auth.uid();
  IF v_user_role IS NULL OR v_user_role NOT IN ('admin', 'superadmin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No autorizado.');
  END IF;

  IF p_slot_a NOT IN ('local', 'visitante') OR p_slot_b NOT IN ('local', 'visitante') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Slot inválido.');
  END IF;

  SELECT * INTO v_a FROM public.matches WHERE id = p_match_a_id FOR UPDATE;
  SELECT * INTO v_b FROM public.matches WHERE id = p_match_b_id FOR UPDATE;

  IF v_a.id IS NULL OR v_b.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Partido no encontrado.');
  END IF;

  IF v_a.tournament_id <> v_b.tournament_id OR v_a.es_playoff IS NOT TRUE OR v_b.es_playoff IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Solo se pueden intercambiar equipos dentro del mismo Play-Off.');
  END IF;

  IF v_a.fase_playoff IS DISTINCT FROM v_b.fase_playoff THEN
    RETURN jsonb_build_object('success', false, 'error', 'Solo se pueden intercambiar equipos dentro de la misma ronda.');
  END IF;

  IF v_a.status NOT IN ('borrador', 'bye') OR v_b.status NOT IN ('borrador', 'bye') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Bloqueado: no se pueden mover equipos de un partido confirmado. Pásalo a borrador primero.');
  END IF;

  IF v_a.es_bye AND v_a.siguiente_partido_ganador_id IS NOT NULL THEN
    SELECT status INTO v_next_a_status FROM public.matches WHERE id = v_a.siguiente_partido_ganador_id;
    IF v_next_a_status IS NOT NULL AND v_next_a_status <> 'borrador' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Bloqueado: el partido de la siguiente ronda ya fue confirmado.');
    END IF;
  END IF;

  IF v_b.es_bye AND v_b.siguiente_partido_ganador_id IS NOT NULL THEN
    SELECT status INTO v_next_b_status FROM public.matches WHERE id = v_b.siguiente_partido_ganador_id;
    IF v_next_b_status IS NOT NULL AND v_next_b_status <> 'borrador' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Bloqueado: el partido de la siguiente ronda ya fue confirmado.');
    END IF;
  END IF;

  v_team_a := CASE WHEN p_slot_a = 'local' THEN v_a.home_team_id ELSE v_a.away_team_id END;
  v_seed_a := CASE WHEN p_slot_a = 'local' THEN v_a.seed_local   ELSE v_a.seed_visitante END;
  v_team_b := CASE WHEN p_slot_b = 'local' THEN v_b.home_team_id ELSE v_b.away_team_id END;
  v_seed_b := CASE WHEN p_slot_b = 'local' THEN v_b.seed_local   ELSE v_b.seed_visitante END;

  IF p_match_a_id = p_match_b_id THEN
    IF p_slot_a = p_slot_b THEN
      RETURN jsonb_build_object('success', true);
    END IF;
    UPDATE public.matches
    SET home_team_id   = v_a.away_team_id,
        seed_local     = v_a.seed_visitante,
        away_team_id   = v_a.home_team_id,
        seed_visitante = v_a.seed_local
    WHERE id = p_match_a_id;
  ELSE
    IF p_slot_a = 'local' THEN
      UPDATE public.matches SET home_team_id = v_team_b, seed_local = v_seed_b WHERE id = p_match_a_id;
    ELSE
      UPDATE public.matches SET away_team_id = v_team_b, seed_visitante = v_seed_b WHERE id = p_match_a_id;
    END IF;

    IF p_slot_b = 'local' THEN
      UPDATE public.matches SET home_team_id = v_team_a, seed_local = v_seed_a WHERE id = p_match_b_id;
    ELSE
      UPDATE public.matches SET away_team_id = v_team_a, seed_visitante = v_seed_a WHERE id = p_match_b_id;
    END IF;
  END IF;

  -- Recalcular BYEs y sincronizar avance en ronda siguiente
  FOR v_a IN SELECT * FROM public.matches WHERE id IN (p_match_a_id, p_match_b_id) LOOP
    IF (v_a.home_team_id IS NULL) <> (v_a.away_team_id IS NULL) THEN
      v_team_a := COALESCE(v_a.home_team_id, v_a.away_team_id);
      v_seed_a := CASE WHEN v_a.home_team_id IS NOT NULL THEN v_a.seed_local ELSE v_a.seed_visitante END;

      UPDATE public.matches SET es_bye = true, status = 'bye' WHERE id = v_a.id;

      IF v_a.siguiente_partido_ganador_id IS NOT NULL THEN
        IF v_a.slot_siguiente_ganador = 'local' THEN
          UPDATE public.matches SET home_team_id = v_team_a, seed_local = v_seed_a
          WHERE id = v_a.siguiente_partido_ganador_id AND status = 'borrador';
        ELSIF v_a.slot_siguiente_ganador = 'visitante' THEN
          UPDATE public.matches SET away_team_id = v_team_a, seed_visitante = v_seed_a
          WHERE id = v_a.siguiente_partido_ganador_id AND status = 'borrador';
        END IF;
      END IF;
    ELSE
      IF v_a.es_bye IS TRUE AND v_a.siguiente_partido_ganador_id IS NOT NULL THEN
        IF v_a.slot_siguiente_ganador = 'local' THEN
          UPDATE public.matches SET home_team_id = NULL, seed_local = NULL
          WHERE id = v_a.siguiente_partido_ganador_id AND status = 'borrador';
        ELSIF v_a.slot_siguiente_ganador = 'visitante' THEN
          UPDATE public.matches SET away_team_id = NULL, seed_visitante = NULL
          WHERE id = v_a.siguiente_partido_ganador_id AND status = 'borrador';
        END IF;
      END IF;

      UPDATE public.matches SET es_bye = false, status = 'borrador' WHERE id = v_a.id;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_swap_playoff_slots(UUID, TEXT, UUID, TEXT) TO authenticated;

-- 5. Vista pública segura para el portal de Play-Offs (con nombres/escudos incluidos)
CREATE OR REPLACE VIEW public.public_playoff_bracket_view
WITH (security_barrier = true) AS
SELECT
  m.id,
  m.tournament_id,
  m.category_id,
  m.round,
  m.fase_playoff,
  m.ronda_playoff_numero,
  m.orden_llave,
  m.siguiente_partido_ganador_id,
  m.slot_siguiente_ganador,
  m.siguiente_partido_perdedor_id,
  m.slot_siguiente_perdedor,
  m.es_bye,
  m.seed_local,
  m.seed_visitante,
  m.home_team_id,
  ht.name AS home_team_name,
  ht.shield_url AS home_team_shield_url,
  m.away_team_id,
  at.name AS away_team_name,
  at.shield_url AS away_team_shield_url,
  m.status,
  m.is_published,
  CASE WHEN m.status IN ('programado', 'en_curso', 'live', 'finalizado', 'finished', 'suspendido') THEN m.scheduled_time ELSE NULL END AS scheduled_time,
  CASE WHEN m.status IN ('programado', 'en_curso', 'live', 'finalizado', 'finished', 'suspendido') THEN m.court_name     ELSE NULL END AS court_name,
  CASE WHEN m.status IN ('programado', 'en_curso', 'live', 'finalizado', 'finished', 'suspendido') THEN m.cantidad_sets  ELSE NULL END AS cantidad_sets,
  m.home_score,
  m.away_score,
  m.set_scores
FROM public.matches m
LEFT JOIN public.teams ht ON ht.id = m.home_team_id
LEFT JOIN public.teams at ON at.id = m.away_team_id
WHERE m.es_playoff = true
  AND m.status NOT IN ('sugerido', 'cancelado')
  AND EXISTS (
    SELECT 1
    FROM public.matches pub
    WHERE pub.tournament_id = m.tournament_id
      AND pub.es_playoff = true
      AND pub.es_bye = false
      AND pub.status IN ('programado', 'en_curso', 'live', 'finalizado', 'finished', 'suspendido')
  );

GRANT SELECT ON public.public_playoff_bracket_view TO anon, authenticated;

-- 6. Refuerzo de RLS en public.matches (ocultar borradores/sugeridos a usuarios anónimos)
DROP POLICY IF EXISTS "Public Read Matches" ON public.matches;
DROP POLICY IF EXISTS "Enable read access for all users" ON public.matches;

CREATE POLICY "Public Read Published Matches"
ON public.matches
FOR SELECT
USING (
  auth.role() = 'authenticated'
  OR status NOT IN ('borrador', 'sugerido', 'cancelado')
);
