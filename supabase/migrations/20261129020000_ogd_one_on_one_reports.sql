-- =========================================================================
-- Leaders' 1-on-1 summary: OGD's Reports > 1 to 1 / 2 on 2 Reports >
-- "Leaders conducting 1 to 1 Summary Report", generated per chapter for a
-- year and the chosen Services, and kept here as read (OGD's column headings
-- and rows: names, service, area, each month, actual and standard counts).
--
-- Like ogd_celebrant_reports: RLS on with no policies, so only the
-- /api/ogd functions (service role) read and write it.
--
-- Run once, after 20261129010000_ogd_connections_per_person.sql. Safe to re-run.
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.ogd_one_on_one_reports (
  area_id bigint NOT NULL REFERENCES public.areas(id) ON DELETE CASCADE,
  report_year integer NOT NULL CHECK (report_year BETWEEN 2000 AND 2100),
  services text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('generated', 'failed')),
  headers jsonb,
  records jsonb,
  failure_code text,
  status_detail text,
  generated_at timestamptz NOT NULL DEFAULT now(),
  generated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  PRIMARY KEY (area_id, report_year)
);

ALTER TABLE public.ogd_one_on_one_reports ENABLE ROW LEVEL SECURITY;
