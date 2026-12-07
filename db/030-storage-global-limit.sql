-- Raise the service default to 10 GB while honoring an operator's explicit setting.
CREATE OR REPLACE FUNCTION qb_storage_limit(setting text, fallback bigint) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN current_setting(setting, true) ~ '^[0-9]{1,18}$' THEN current_setting(setting, true)::bigint
    WHEN setting = 'questionbank.storage_global_bytes' THEN 10000000000::bigint
    ELSE fallback
  END
$$;
