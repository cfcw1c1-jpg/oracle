-- =========================================================================
-- Leaders' 2-on-2 summary: OGD's "Leaders conducting 2 on 2 Summary Report"
-- (same page, form and table as the 1 to 1 one) is kept in
-- ogd_one_on_one_reports too, told apart by report_kind.
--
-- Existing rows are the 1-on-1 report. One row per chapter, year and kind.
--
-- Run once, after 20261129020000_ogd_one_on_one_reports.sql. Safe to re-run.
-- =========================================================================

ALTER TABLE public.ogd_one_on_one_reports
  ADD COLUMN IF NOT EXISTS report_kind text NOT NULL DEFAULT 'one-on-one';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ogd_one_on_one_reports_kind_check') THEN
    ALTER TABLE public.ogd_one_on_one_reports
      ADD CONSTRAINT ogd_one_on_one_reports_kind_check CHECK (report_kind IN ('one-on-one', 'two-on-two'));
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.ogd_one_on_one_reports'::regclass
       AND conname = 'ogd_one_on_one_reports_pkey'
       AND pg_get_constraintdef(oid) = 'PRIMARY KEY (area_id, report_year)'
  ) THEN
    ALTER TABLE public.ogd_one_on_one_reports DROP CONSTRAINT ogd_one_on_one_reports_pkey;
    ALTER TABLE public.ogd_one_on_one_reports ADD CONSTRAINT ogd_one_on_one_reports_pkey PRIMARY KEY (area_id, report_year, report_kind);
  END IF;
END $$;
