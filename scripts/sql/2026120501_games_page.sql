-- =========================================================================
-- Games page (games): fun activities for gatherings, starting with the
-- Roulette, which draws names from an activity's attendees.
--
-- No new tables. The page reads activities through /api/ogd/activities
-- (?for=games), which returns only each activity's name, date and attendee
-- names, and only for the chapters the account can see.
--
-- Registers the page for Admin, MSG and Chapter Head. Other roles can be
-- granted it from Settings > Roles & Page Access.
--
-- Safe to re-run.
-- =========================================================================

INSERT INTO "public"."pages" ("key", "label", "sort_order") VALUES
    ('games', 'Games', 26)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "public"."role_pages" ("role_id", "page_key")
SELECT "id", 'games' FROM "public"."roles" WHERE "name" IN ('Admin', 'MSG', 'Chapter Head')
ON CONFLICT DO NOTHING;

-- Verify afterwards:
-- SELECT r.name, rp.page_key FROM public.role_pages rp JOIN public.roles r ON r.id = rp.role_id WHERE rp.page_key = 'games';
