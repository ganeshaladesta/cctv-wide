-- ==============================================================================
-- SCC - EAGLE EYES: Initial Admin Role Provisioning
-- Target Auth User: sccdlafbi@gmail.com (4ed20017-5def-47af-a524-73be2cf85ca5)
-- Idempotent: inserts 'admin' if absent, no-ops if already 'admin', and
-- raises a conflict error instead of silently overwriting a different role.
-- ==============================================================================

DO $$
DECLARE
  v_user_id UUID := '4ed20017-5def-47af-a524-73be2cf85ca5';
  v_expected_email TEXT := 'sccdlafbi@gmail.com';
  v_actual_email TEXT;
  v_existing_role TEXT;
BEGIN
  SELECT email
  INTO v_actual_email
  FROM auth.users
  WHERE id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auth user % does not exist in auth.users. Provisioning aborted.', v_user_id;
  END IF;

  IF LOWER(COALESCE(v_actual_email, '')) <> LOWER(v_expected_email) THEN
    RAISE EXCEPTION 'Auth user % email mismatch: expected ''%'', found ''%''. Provisioning aborted.', v_user_id, v_expected_email, v_actual_email;
  END IF;

  SELECT role
  INTO v_existing_role
  FROM public.user_roles
  WHERE user_id = v_user_id;

  IF NOT FOUND THEN
    INSERT INTO public.user_roles (user_id, role, is_active)
    VALUES (v_user_id, 'admin', TRUE);
    RAISE NOTICE 'Provisioned initial admin role for user % (%).', v_user_id, v_actual_email;
  ELSIF v_existing_role = 'admin' THEN
    RAISE NOTICE 'User % (%) already has role ''admin''; no change made.', v_user_id, v_actual_email;
  ELSE
    RAISE EXCEPTION 'Role conflict for user %: existing role is ''%'', expected ''admin''. Manual review required.', v_user_id, v_existing_role;
  END IF;
END $$;

