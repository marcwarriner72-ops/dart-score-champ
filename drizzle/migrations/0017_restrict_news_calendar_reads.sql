DROP POLICY IF EXISTS "news readable" ON public.news_updates;
CREATE POLICY "news readable by league members" ON public.news_updates FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'user'::public.app_role) OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "calendar readable" ON public.calendar_events;
CREATE POLICY "calendar readable by league members" ON public.calendar_events FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'user'::public.app_role) OR public.has_role(auth.uid(), 'admin'::public.app_role));